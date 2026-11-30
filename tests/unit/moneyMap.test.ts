// Money map: where a product's money goes in the chart of accounts, and one ledger account per bank account / cash wallet.
import { describe, expect, it } from 'vitest';
import { CHART, defaultPostingMap } from '../../src/domain/accounting';
import { moneyRows, productCodes, productMoneyMap, resolveRole, subAccountPlan, type BankLike, type WalletLike } from '../../src/finance/moneyMap';
import { coaFit } from '../../src/finance/accountRules';
import { planFinanceRow } from '../../src/domain/financeLedger';
import type { DB } from '../../src/domain/types';

const db = () => ({ accounts: CHART.map((a) => ({ ...a })), postingMap: defaultPostingMap() });
// the live records on 2026-12-01: two banks, neither linked, no cash wallet
const SCB: BankLike = { id: 'b-scb', code: 'SCB', account_no: '1234566251', gl_account_code: null, active: true, sort_order: 10 };
const BBL: BankLike = { id: 'b-bbl', code: 'BBL', account_no: '9999999542', gl_account_code: null, active: true, sort_order: 20 };
const codeOf = (steps: ReturnType<typeof productMoneyMap>, key: string, side: 'dr' | 'cr', i = 0) => steps.find((s) => s.key === key)!.lines.filter((l) => l.side === side)[i];

describe('the product side: the same for every bank account', () => {
  it('goods for resale: bought into 1210, sold to 4010 with output VAT 2200, cost 5010 out of 1210', () => {
    const m = productMoneyMap(db(), 'resale');
    expect(m.map((s) => s.key)).toEqual(['buy', 'pay', 'sell', 'cost']);
    expect(codeOf(m, 'buy', 'dr').r?.code).toBe('1210');
    expect(codeOf(m, 'buy', 'dr', 1).r?.code).toBe('1300');
    expect(codeOf(m, 'buy', 'cr').r?.code).toBe('2100');
    expect(codeOf(m, 'sell', 'dr').money).toBe('in');
    expect(codeOf(m, 'sell', 'cr').r?.code).toBe('4010');
    expect(codeOf(m, 'sell', 'cr', 1).r?.code).toBe('2200');
    expect(codeOf(m, 'cost', 'dr').r?.code).toBe('5010');
    expect(codeOf(m, 'cost', 'cr').r?.code).toBe('1210');
    expect(m.flatMap((s) => s.lines).every((l) => !l.r?.problem)).toBe(true);
  });
  it('materials and packaging use the materials stock account 1200', () => {
    expect(codeOf(productMoneyMap(db(), 'material'), 'buy', 'dr').r?.code).toBe('1200');
    expect(productCodes(db(), 'packaging').stock).toBe('1200');
  });
  it('a recipe (menu) is not bought: no buy/pay step, the cost comes out of materials', () => {
    const m = productMoneyMap(db(), 'menu');
    expect(m.map((s) => s.key)).toEqual(['sell', 'cost']);
    expect(codeOf(m, 'cost', 'cr').r?.code).toBe('1200');
    expect(codeOf(m, 'cost', 'cr', 1).r?.code).toBe('5400');
  });
  it('follows the mapping: a role moved to another account shows that account', () => {
    const d = db();
    d.postingMap.sales = [{ code: '4020', from: '2020-01-01T00:00:00.000Z' }];
    expect(codeOf(productMoneyMap(d, 'finished'), 'sell', 'cr').r?.code).toBe('4020');
  });
  it('an unmapped role or a switched-off account is reported (it would block the posting)', () => {
    const d = db();
    d.postingMap.cogs = [];
    expect(resolveRole(d, 'cogs').problem?.th).toMatch(/ยังไม่ได้ผูก/);
    d.accounts.find((a) => a.code === '4010')!.active = false;
    expect(resolveRole(d, 'sales').problem?.th).toMatch(/ปิดใช้งาน/);
  });
});

describe('the money side', () => {
  it('unlinked bank accounts all land on the ledger\'s 1110 and are reported as sharing it', () => {
    const rows = moneyRows(db(), [SCB, BBL], []);
    expect(rows.map((r) => [r.label, r.code, r.viaDefault])).toEqual([['SCB ••6251', '1110', true], ['BBL ••9542', '1110', true]]);
    expect(rows[0].sharedWith).toEqual(['BBL ••9542']);
  });
  it('switched-off accounts are left out', () => {
    expect(moneyRows(db(), [SCB, { ...BBL, active: false }], []).map((r) => r.label)).toEqual(['SCB ••6251']);
  });
});

describe('one ledger account per bank account and wallet', () => {
  it('the live case: SCB and BBL share 1110, so they get 1111 and 1112 under Cash & bank, both suitable', () => {
    const d = db();
    const plan = subAccountPlan(d, [SCB, BBL], []);
    expect(plan.map((p) => [p.label, p.code, p.create, p.link])).toEqual([['SCB ••6251', '1111', true, true], ['BBL ••9542', '1112', true, true]]);
    expect(plan[0].account).toMatchObject({ nameTh: 'เงินฝากธนาคาร – SCB ••6251', type: 'asset', fsLine: 'cash', parent: '1010', control: 'cash_bank' });
    for (const p of plan) d.accounts.push({ ...p.account, posting: true, active: true });
    expect(coaFit(d, '1111', 'bank').level).toBe('good');
    expect(coaFit(d, '1112', 'bank').level).toBe('good');
  });
  it('once applied there is nothing left to do', () => {
    const d = db();
    const plan = subAccountPlan(d, [SCB, BBL], []);
    for (const p of plan) d.accounts.push({ ...p.account, posting: true, active: true });
    expect(subAccountPlan(d, [{ ...SCB, gl_account_code: '1111' }, { ...BBL, gl_account_code: '1112' }], [])).toEqual([]);
  });
  it('a single unlinked bank account is left alone (nothing to split)', () => {
    expect(subAccountPlan(db(), [SCB], [])).toEqual([]);
  });
  it('another device: the codes are linked but missing from this chart, so they are created with the same code and not relinked', () => {
    const plan = subAccountPlan(db(), [{ ...SCB, gl_account_code: '1111' }, { ...BBL, gl_account_code: '1112' }], []);
    expect(plan.map((p) => [p.code, p.create, p.link])).toEqual([['1111', true, false], ['1112', true, false]]);
  });
  it('never takes a code that is in the chart or used by a record', () => {
    const d = db();
    d.accounts.push({ ...CHART.find((a) => a.code === '1110')!, code: '1111', name: 'Mine', nameTh: 'ของเดิม', system: false });
    const plan = subAccountPlan(d, [SCB, BBL, { id: 'b3', code: 'KBANK', account_no: '0001113333', gl_account_code: '1113', active: true }], []);
    expect(plan.filter((p) => p.link).map((p) => p.code)).toEqual(['1112', '1114']);
  });
  it('cash wallets sharing 1100 get 1101, 1102', () => {
    const w = (id: string, name: string): WalletLike => ({ id, code: id.toUpperCase(), name, gl_account_code: '1100', active: true });
    expect(subAccountPlan(db(), [], [w('front', 'Front till'), w('van', 'Delivery van')]).map((p) => [p.code, p.account.nameTh])).toEqual([['1101', 'เงินสด – Front till'], ['1102', 'เงินสด – Delivery van']]);
  });
});

describe('end to end on the device ledger', () => {
  it('a customer transfer into BBL posts to BBL\'s own account once the plan is applied; old dated receipts still post', () => {
    const d = db() as unknown as DB;
    Object.assign(d, { journals: [], meta: {} });
    const plan = subAccountPlan(d, [SCB, BBL], []);
    for (const p of plan) d.accounts.push({ ...p.account, posting: true, active: true });
    const row = { id: 'q1', event_type: 'BANK_RECEIPT', ref_no: 'RC-1', event_date: '2026-11-20', amount: 320, plan: [{ side: 'dr' as const, role: 'bank', amount: 320, bank_account_id: 'b-bbl' }, { side: 'cr' as const, role: 'ar', amount: 320 }],
      banks: { 'b-bbl': { code: 'BBL', gl_account_code: '1112' } } };
    const p = planFinanceRow(d, row, { invoice_vat_mode: 'none', vat_rate: 7 });
    expect(p.errors).toEqual([]);
    expect(p.lines.find((l) => l.debit > 0)?.account).toBe('1112');
  });
});
