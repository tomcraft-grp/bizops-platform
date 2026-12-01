// What this device still has to send to the central bank book (src/finance/bankSync.ts): pure work list.
import { describe, expect, it } from 'vitest';
import { bangkokDay, bankTasks } from '../../src/finance/bankSync';
import { syncKey } from '../../src/domain/core';
import { createReceipt, voidReceipt } from '../../src/domain/payments';
import { ctx, tx, expectIntegrity } from '../helpers';
import type { BankSync, DB } from '../../src/domain/types';

const sp = (id: string, bank: BankSync | undefined, reversal?: string) => ({
  id, no: `SPY-${id}`, supplierId: 'S1', ts: '2026-12-01T18:30:00.000Z', amount: 500, method: 'transfer', allocations: [], deposit: 0, bank,
  ...(reversal ? { reversal: { ts: '2026-12-02T03:00:00.000Z', by: 'U1', reason: reversal } } : {}),
});
const rc = (id: string, bank: BankSync | undefined, status: 'posted' | 'void' = 'posted') => ({ id, no: `RCP-${id}`, ts: '2026-12-02T03:00:00.000Z', amount: 250, method: 'transfer', status, reference: 'K-1', createdBy: 'U1', bank, voidReason: status === 'void' ? 'Wrong customer' : undefined });
const db = (payments: unknown[], receipts: unknown[] = []) => ({ supplierPayments: payments, receipts, suppliers: [{ id: 'S1', name: 'Coffee Co' }] }) as unknown as DB;
const B = (o: Partial<BankSync> = {}): BankSync => ({ key: 'sp-key-000001', bankId: 'scb', state: 'pending', ...o });

describe('the bank book work list', () => {
  it('sends what is waiting or failed, oldest first, with the supplier as note and the Bangkok day', () => {
    const t = bankTasks(db([sp('1', B()), sp('2', B({ state: 'failed', error: 'offline' })), sp('3', B({ state: 'done', txnNo: 'BTX-1' })), sp('4', undefined)]));
    expect(t.map((x) => [x.id, x.action, x.kind])).toEqual([['1', 'send', 'SUPPLIER_PAYMENT'], ['2', 'send', 'SUPPLIER_PAYMENT']]);
    expect(t[0]).toMatchObject({ amount: 500, note: 'Coffee Co', day: '2026-12-02' });       // 18:30 UTC on the 1st is 01:30 on the 2nd in Bangkok
  });
  it('a cancelled payment is taken back until that is done, whether or not it was ever sent; never sent again', () => {
    const t = bankTasks(db([sp('1', B({ state: 'done' }), 'paid twice'), sp('2', B({ state: 'failed' }), 'wrong supplier'), sp('3', B({ state: 'done', undo: 'done' }), 'x'), sp('4', B({ state: 'skipped', undo: 'done' }), 'x'), sp('5', B({ undo: 'failed' }), 'retry')]));
    expect(t.map((x) => [x.id, x.action, x.reason])).toEqual([['1', 'undo', 'paid twice'], ['2', 'undo', 'wrong supplier'], ['5', 'undo', 'retry']]);
  });
  it('POS receipts into a bank: sent, and a voided one taken back', () => {
    const t = bankTasks(db([], [rc('1', B({ key: 'pos-key-0001' })), rc('2', B({ key: 'pos-key-0002', state: 'done' }), 'void'), rc('3', undefined)]));
    expect(t.map((x) => [x.id, x.kind, x.action, x.amount])).toEqual([['1', 'POS_RECEIPT', 'send', 250], ['2', 'POS_RECEIPT', 'undo', 250]]);
    expect(t[1].reason).toBe('Wrong customer');
  });
  it('keys are unique and long enough for the database (8 to 100 characters)', () => {
    const keys = Array.from({ length: 200 }, () => syncKey('sp'));
    expect(new Set(keys).size).toBe(200);
    expect(keys.every((k) => k.length >= 8 && k.length <= 100 && k.startsWith('sp-'))).toBe(true);
    expect(bangkokDay('2026-12-31T17:00:00.000Z')).toBe('2027-01-01');
  });
});


describe('a transfer taken at the POS into a chosen bank account', () => {
  const gl = (d: DB, code: string) => Math.round(d.journals.flatMap((j) => j.lines).filter((l) => l.account === code).reduce((s, l) => s + l.debit - l.credit, 0) * 100) / 100;
  it("debits that bank's own ledger code, waits for the bank book, and a void takes it back", () => {
    tx((d) => {
      const base = d.accounts.find((a) => a.code === '1110')!;
      d.accounts.push({ ...base, code: '1112', name: 'Bank – BBL', nameTh: 'เงินฝากธนาคาร – BBL', system: false });
      const g0 = gl(d, '1112'), m0 = gl(d, '1110');
      const id = createReceipt(d, ctx, { customerId: 'C006', amount: 250, method: 'transfer', reference: 'K-1', allocations: 'fifo', bank: { id: 'bank-bbl', code: '1112' } });
      const r = d.receipts.find((x) => x.id === id)!;
      expect(gl(d, '1112') - g0).toBe(250); expect(gl(d, '1110')).toBe(m0);
      expect(r.bank).toMatchObject({ bankId: 'bank-bbl', state: 'pending' }); expect(r.bank!.key).toMatch(/^pos-/);
      expect(bankTasks(d).filter((t) => t.doc === 'receipts').map((t) => [t.id, t.action, t.amount])).toEqual([[id, 'send', 250]]);
      voidReceipt(d, ctx, id, 'Wrong customer chosen');
      expect(r.bank!.undo).toBe('pending');
      expect(bankTasks(d).filter((t) => t.doc === 'receipts').map((t) => t.action)).toEqual(['undo']);
      expectIntegrity(d);
    });
  });
  it('a bank code this device does not have falls back to the ledger bank account; cash and card never name a bank', () => {
    tx((d) => {
      const m0 = gl(d, '1110');
      const id = createReceipt(d, ctx, { customerId: 'C006', amount: 40, method: 'qr', allocations: 'fifo', bank: { id: 'bank-scb', code: '1199' } });
      expect(gl(d, '1110') - m0).toBe(40);
      expect(d.receipts.find((x) => x.id === id)!.bank?.bankId).toBe('bank-scb');
      const c = createReceipt(d, ctx, { customerId: 'C006', amount: 10, method: 'cash', allocations: 'fifo', bank: { id: 'bank-scb', code: '1112' } });
      const k = createReceipt(d, ctx, { customerId: 'C006', amount: 10, method: 'card', allocations: 'fifo', bank: { id: 'bank-scb', code: '1112' } });
      expect(d.receipts.find((x) => x.id === c)!.bank).toBeUndefined();
      expect(d.receipts.find((x) => x.id === k)!.bank).toBeUndefined();
    });
  });
});

describe('a supplier paid from a cash wallet goes to the cash book', () => {
  it('the work list names the cash book, sends it and takes it back like the bank book', () => {
    const cashPay = (id: string, cash: BankSync, reversal?: string) => ({ ...sp(id, undefined, reversal), cash });
    const t = bankTasks(db([cashPay('1', B({ key: 'spc-key-0001', bankId: 'wallet-shop' })), cashPay('2', B({ key: 'spc-key-0002', state: 'done' }), 'wrong wallet'), cashPay('3', B({ state: 'done' }))]));
    expect(t.map((x) => [x.id, x.book, x.action, x.kind])).toEqual([['1', 'cash', 'send', 'SUPPLIER_PAYMENT'], ['2', 'cash', 'undo', 'SUPPLIER_PAYMENT']]);
    expect(t[0].sync.bankId).toBe('wallet-shop');
    expect(bankTasks(db([sp('9', B())])).map((x) => x.book)).toEqual(['bank']);
  });
});
