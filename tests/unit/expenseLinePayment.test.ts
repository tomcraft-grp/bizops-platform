// Expense bills paid from one account for the whole bill (header mode) or each line from its own cash wallet / bank account (by-line mode)
// (src/expenses/sheet.ts; migration 20261219110000 keeps each line's bill in expense_claims.bill_id).
import { beforeEach, describe, expect, it } from 'vitest';
import {
  billPayMode, billPaySplit, billUuid, copyBill, copyLineAbove, groupBills, isBlank, isDirty, lineFor, mergeDay, newBillKey, newUuid, pastBills, payKind, rowFromClaim,
  setBillHeader, setBillPayMode, setLinePay, setStockCategories, validateRow, type SheetRow,
} from '../../src/expenses/sheet';
import type { Category, Claim } from '../../src/expenses/api';

let n = 0;
const claim = (o: Partial<Claim> = {}): Claim => ({
  id: `c${++n}`, expense_no: null, created_by: 'u', created_by_name: 'U', expense_date: '2026-12-18', payment_date: '2026-12-18', category_id: 'office', description: 'Paper', vendor: 'Makro', vendor_tax_id: null,
  reference_no: 'INV-9', notes: null, payment_method: 'cash', paid_from: 'cash', tax_type: 'none', vat_rate: 0, amount_paid: 100, vat_amount: 0, wht_rate: 0, wht_amount: 0, treatment: 'expense',
  account_override: null, branch_id: null, status: 'draft', submitted_at: null, approved_by: null, approved_at: null, approval_note: null, rejected_at: null, reject_reason: null, reviewed_at: null,
  review_note: null, posted_at: null, posting_date: null, journal_no: null, posted_ref: null, cancelled_at: null, cancel_reason: null, reversal_journal_no: null, created_at: new Date(Date.UTC(2026, 11, 18, 1, 0, 0, n)).toISOString(), ...o,
});
const BILL = '11111111-2222-4333-8444-555555555555';
const scb = (o: Partial<Claim> = {}) => claim({ payment_method: 'bank_transfer', paid_from: 'bank', bank_account_id: 'bank-scb', ...o });
const kbank = (o: Partial<Claim> = {}) => claim({ payment_method: 'qr', paid_from: 'bank', bank_account_id: 'bank-kbank', ...o });
const oil = (o: Partial<Claim> = {}) => claim({ cash_wallet_id: 'w-oil', ...o });
const ek = (o: Partial<Claim> = {}) => claim({ cash_wallet_id: 'w-ek', ...o });
const day = (...cs: Claim[]) => mergeDay(cs, [], 'cash').rows;
const cats = { office: { id: 'office', active: true } as Category };

beforeEach(() => setStockCategories([]));

describe('a bill paid from several accounts stays one bill', () => {
  it('the brief\'s example: SCB, cash of Oil, KBANK and cash of Ek in one bill come back as ONE bill paid by line, total 11,300', () => {
    const bills = groupBills(day(
      scb({ bill_id: BILL, description: 'Office supplies', amount_paid: 2500 }), oil({ bill_id: BILL, description: 'Transportation', amount_paid: 500 }),
      kbank({ bill_id: BILL, description: 'Raw materials', amount_paid: 8000 }), ek({ bill_id: BILL, description: 'Meals', amount_paid: 300 }),
    ));
    expect(bills).toHaveLength(1);
    expect(bills[0].key).toBe(`id:${BILL}`);
    expect(bills[0].payMode).toBe('line');
    expect(bills[0].total).toBe(11300);
    expect(billPaySplit(bills[0]).map((p) => [p.kind, p.id, p.total])).toEqual([['bank', 'bank-scb', 2500], ['cash', 'w-oil', 500], ['bank', 'bank-kbank', 8000], ['cash', 'w-ek', 300]]);
  });
  it('two lines from the same account add up under that account', () => {
    const b = groupBills(day(scb({ bill_id: BILL, amount_paid: 2500 }), oil({ bill_id: BILL, amount_paid: 500 }), scb({ bill_id: BILL, amount_paid: 100 })))[0];
    expect(billPaySplit(b).map((p) => [p.id, p.n, p.total])).toEqual([['bank-scb', 2, 2600], ['w-oil', 1, 500]]);
    expect(billPaySplit(b).reduce((t, p) => t + p.total, 0)).toBe(b.total);
  });
  it('every line from one account: the bill is paid as a whole (header mode)', () => {
    expect(groupBills(day(scb({ bill_id: BILL }), scb({ bill_id: BILL })))[0].payMode).toBe('header');
  });
  it('older lines without a bill id are still grouped by their header (shop, receipt, way of paying, account)', () => {
    const bills = groupBills(day(oil(), oil(), scb()));
    expect(bills.map((b) => b.rows.filter((r) => !isBlank(r)).length)).toEqual([2, 1]);
    expect(bills.every((b) => b.payMode === 'header')).toBe(true);
  });
  it('a new bill key is "id:" + a UUID, which is the id it is saved with', () => {
    const k = newBillKey();
    expect(k).toMatch(/^id:[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(newUuid()).not.toBe(newUuid());
    expect(billUuid({ key: k, rows: [] })).toBe(k.slice(3));
  });
  it('an older bill takes the id a saved line of it already has; none yet = null (the sheet makes one)', () => {
    const rows = day(oil(), oil({ bill_id: BILL }));
    expect(billUuid({ key: 'b:x', rows })).toBe(BILL);
    expect(billUuid({ key: 'b:x', rows: day(oil()) })).toBeNull();
  });
});

describe('switching how a bill is paid', () => {
  const two = () => day(scb({ bill_id: BILL }), scb({ bill_id: BILL }));
  it('whole bill → by line keeps every line\'s way and account (nothing is overwritten)', () => {
    const out = setBillPayMode(two(), `id:${BILL}`, 'line');
    expect(out.filter((r) => !isBlank(r)).every((r) => r.payMode === 'line' && r.method === 'bank_transfer' && r.bankId === 'bank-scb')).toBe(true);
    expect(out.filter((r) => !isBlank(r)).some(isDirty)).toBe(false);   // a mode switch alone saves nothing
  });
  it('changing one line changes only that line', () => {
    const rows = setBillPayMode(two(), `id:${BILL}`, 'line');
    const k = rows[1].key;
    const out = rows.map((r) => (r.key === k ? setLinePay(r, 'cash', 'w-oil') : r));
    expect(out[0]).toMatchObject({ method: 'bank_transfer', bankId: 'bank-scb', walletId: '' });
    expect([out[1].method, out[1].bankId, out[1].walletId]).toEqual(['cash', '', 'w-oil']);
    expect(isDirty(out[1])).toBe(true); expect(isDirty(out[0])).toBe(false);
    expect(groupBills(out)[0].payMode).toBe('line');
  });
  it('a bank line keeps QR when it was QR; a cash line becoming bank turns into a transfer', () => {
    const [q] = day(kbank());
    expect(setLinePay(q, 'bank', 'bank-scb')).toMatchObject({ method: 'qr', bankId: 'bank-scb', walletId: '' });
    const [c] = day(oil());
    expect(setLinePay(c, 'bank', 'bank-scb')).toMatchObject({ method: 'bank_transfer', bankId: 'bank-scb', walletId: '' });
  });
  it('by line → whole bill: every editable line takes the given account; posted lines keep theirs', () => {
    const rows = day(scb({ bill_id: BILL }), oil({ bill_id: BILL }), ek({ bill_id: BILL, status: 'posted' }));
    const out = setBillPayMode(rows, `id:${BILL}`, 'header', { method: 'bank_transfer', bankId: 'bank-scb', walletId: '' });
    expect(out.slice(0, 2).map((r) => [r.method, r.bankId, r.walletId])).toEqual([['bank_transfer', 'bank-scb', ''], ['bank_transfer', 'bank-scb', '']]);
    expect([out[2].method, out[2].walletId]).toEqual(['cash', 'w-ek']);
  });
  it('a header change (shop, receipt no.) leaves each line\'s own account alone', () => {
    const rows = setBillPayMode(day(scb({ bill_id: BILL }), oil({ bill_id: BILL })), `id:${BILL}`, 'line');
    const out = setBillHeader(rows, `id:${BILL}`, { vendor: 'Lotus' });
    expect(out.slice(0, 2).map((r) => [r.vendor, r.method, r.bankId || r.walletId])).toEqual([['Lotus', 'bank_transfer', 'bank-scb'], ['Lotus', 'cash', 'w-oil']]);
  });
});

describe('new and copied lines of a bill paid by line', () => {
  it('a new line is paid like the last line typed', () => {
    const b = groupBills(day(scb({ bill_id: BILL }), oil({ bill_id: BILL })))[0];
    const r = lineFor(b);
    expect([r.method, r.walletId, r.payMode, r.bill]).toEqual(['cash', 'w-oil', 'line', `id:${BILL}`]);
  });
  it('F8 copies the account of the line above', () => {
    const rows = day(scb({ bill_id: BILL }), kbank({ bill_id: BILL, description: 'Flour', amount_paid: 80 }));
    const res = copyLineAbove(rows, rows[2].key);
    if ('error' in res) throw new Error(res.error);
    const copy = res.rows.find((r) => r.key === res.key)!;
    expect([copy.description, copy.method, copy.bankId, copy.payMode, copy.id]).toEqual(['Flour', 'qr', 'bank-kbank', 'line', null]);
  });
  it('"get lines from an earlier bill" keeps each line\'s account when that bill was paid from several', () => {
    const past = pastBills([scb({ bill_id: BILL, expense_date: '2026-12-10', amount_paid: 50 }), oil({ bill_id: BILL, expense_date: '2026-12-10', amount_paid: 20 })]);
    expect(past).toHaveLength(1); expect(past[0].mixed).toBe(true);
    const lines = copyBill(past[0], new Set(['office']));
    expect(lines.map((r) => [r.method, r.bankId || r.walletId, r.payMode])).toEqual([['bank_transfer', 'bank-scb', 'line'], ['cash', 'w-oil', 'line']]);
    expect(new Set(lines.map((r) => r.bill)).size).toBe(1);
    expect(lines[0].bill).not.toBe(`id:${BILL}`);   // a new bill
  });
});

describe('every line names a real source of money', () => {
  const line = (o: Partial<SheetRow>): SheetRow => ({ ...rowFromClaim(claim()), id: null, status: null, saved: null, base: null, ...o });
  it('a cash line must name its wallet once the business has wallets', () => {
    expect(validateRow(line({ method: 'cash', walletId: '' }), cats, { walletRequired: true }).wallet).toBe('required');
    expect(validateRow(line({ method: 'cash', walletId: 'w-oil' }), cats, { walletRequired: true }).wallet).toBeUndefined();
    expect(validateRow(line({ method: 'cash', walletId: '' }), cats).wallet).toBeUndefined();   // no wallets yet (or an older database): cash on hand
  });
  it('a bank line must name its bank account', () => {
    expect(validateRow(line({ method: 'bank_transfer', bankId: '' }), cats, { walletRequired: true }).bank).toBe('required');
    expect(validateRow(line({ method: 'qr', bankId: 'bank-scb' }), cats, { walletRequired: true }).bank).toBeUndefined();
  });
  it('the kind of a way of paying', () => {
    expect([payKind('cash'), payKind('bank_transfer'), payKind('qr'), payKind('card')]).toEqual(['cash', 'bank', 'bank', 'card']);
  });
  it('a pay mode chosen on screen wins over what the lines say', () => {
    expect(billPayMode(day(scb()).map((r) => ({ ...r, payMode: 'line' as const })))).toBe('line');
  });
});
