// finance/arDebtors.ts: the screen-side rules of the debtor list. The amounts themselves come from ar_debtor_overview (proven in supabase/tests/ar_debtors_credit.sql).
import { describe, expect, it } from 'vitest';
import { accountStatus, creditProblems, debtorTotals, filterDebtors, runningBalance, toDebtor, type Debtor } from '../../src/finance/arDebtors';

const base = (o: Partial<Debtor>): Debtor => toDebtor({
  key: 'fc:1', finance_customer_id: '1', opening_customer_id: null, code: 'C1', opening_code: null, name: 'Test', phone: null, has_line: false, kind: 'store',
  credit_allowed: false, credit_limit: null, credit_days: 0, credit_status: 'active', credit_note: null, credit_updated_at: null,
  opening_balance: 0, opening_received: 0, opening_left: 0, opening_items: 0, credit_sales: 0, central_paid: 0, central_outstanding: 0, confirmed_pending: 0, open_invoices: 0, overdue: 0,
  outstanding: 0, payments: 0, available_credit: null, over_limit: false, age_0_30: 0, age_31_60: 0, age_61_90: 0, age_90_plus: 0, age_unknown: 0,
  oldest_open_date: null, last_payment_date: null, last_activity_date: null, ...o,
} as unknown as Record<string, unknown>);

// the scenarios of the brief, as rows the server returns for them
const opening = base({ key: 'op:a', finance_customer_id: null, opening_customer_id: 'a', code: 'CUST-MK-00502', opening_code: 'CUST-MK-00502', name: 'ยังเอ', kind: 'opening', credit_status: null,
  opening_balance: 10000, opening_left: 10000, outstanding: 10000, age_90_plus: 10000 });
const mixed = base({ key: 'fc:b', name: 'Mixed', credit_allowed: true, credit_limit: 20000, credit_days: 30, opening_balance: 10000, opening_left: 10000, credit_sales: 5000, central_paid: 3000,
  central_outstanding: 2000, payments: 3000, outstanding: 12000, available_credit: 8000 });
const creditZero = base({ key: 'fc:c', name: 'Credit, owes nothing', credit_allowed: true, credit_limit: 5000, credit_days: 15, available_credit: 5000, phone: '0812345678' });
const lineOwing = base({ key: 'fc:d', name: 'LINE owing', kind: 'line_member', has_line: true, credit_sales: 300, central_outstanding: 300, outstanding: 300, overdue: 300 });
const over = base({ key: 'fc:e', name: 'Over', credit_allowed: true, credit_limit: 1000, outstanding: 1500, central_outstanding: 1500, available_credit: -500, over_limit: true });
const suspended = base({ key: 'fc:f', name: 'Suspended', credit_allowed: true, credit_status: 'suspended', outstanding: 50, central_outstanding: 50 });
const all = [opening, mixed, creditZero, lineOwing, over, suspended];
const F = { q: '', show: 'owing' as const, credit: 'any' as const, status: 'any' as const };

describe('debtor rows from the server', () => {
  it('numbers arrive as numbers (numeric comes as text); an empty limit stays empty, not 0', () => {
    const d = toDebtor({ ...opening, outstanding: '10000.00', credit_limit: null, available_credit: null, credit_days: '0' } as unknown as Record<string, unknown>);
    expect(d.outstanding).toBe(10000);
    expect(d.credit_limit).toBeNull();
    expect(d.available_credit).toBeNull();
    expect(d.credit_days).toBe(0);
  });
});

describe('the default list shows who owes', () => {
  it('scenario 3: an opening debt with no sale is listed', () => {
    expect(filterDebtors(all, F).map((d) => d.key)).toContain('op:a');
  });
  it('scenario 5: a credit customer who owes nothing is not in the default list, but stays findable by search or "all"', () => {
    expect(filterDebtors(all, F).map((d) => d.key)).not.toContain('fc:c');
    expect(filterDebtors(all, { ...F, q: 'owes nothing' }).map((d) => d.key)).toEqual(['fc:c']);
    expect(filterDebtors(all, { ...F, q: '081234' }).map((d) => d.key)).toEqual(['fc:c']);
    expect(filterDebtors(all, { ...F, show: 'all' }).length).toBe(all.length);
  });
  it('search by code (also the opening code)', () => {
    expect(filterDebtors(all, { ...F, q: 'mk-00502' }).map((d) => d.key)).toEqual(['op:a']);
  });
  it('filters: credit eligibility, suspended, over the limit, overdue', () => {
    expect(filterDebtors(all, { ...F, show: 'all', credit: 'allowed' }).map((d) => d.key).sort()).toEqual(['fc:b', 'fc:c', 'fc:e', 'fc:f']);
    expect(filterDebtors(all, { ...F, credit: 'not_allowed' }).map((d) => d.key).sort()).toEqual(['fc:d', 'op:a']);
    expect(filterDebtors(all, { ...F, status: 'suspended' }).map((d) => d.key)).toEqual(['fc:f']);
    expect(filterDebtors(all, { ...F, status: 'over_limit' }).map((d) => d.key)).toEqual(['fc:e']);
    expect(filterDebtors(all, { ...F, status: 'overdue' }).map((d) => d.key)).toEqual(['fc:d']);
    expect(filterDebtors(all, { ...F, show: 'all', status: 'active' }).map((d) => d.key).sort()).toEqual(['fc:b', 'fc:c', 'fc:e']);
  });
});

describe('totals and status', () => {
  it('totals add what each row owes once; opening and invoices are shown apart', () => {
    const t = debtorTotals(all);
    expect(t.outstanding).toBe(10000 + 12000 + 300 + 1500 + 50);
    expect(t.customers).toBe(5);
    expect(t.opening).toBe(20000);
    expect(t.central).toBe(2000 + 300 + 1500 + 50);
    expect(t.overdue).toBe(300);
    expect(t.overLimit).toBe(1);
    expect(t.owingWithoutCredit).toBe(2);           // the opening debtor and the LINE member: owe, but not allowed credit
  });
  it('account status: over the limit first, then suspended, overdue, owing, paid up', () => {
    expect([over, suspended, lineOwing, opening, creditZero].map(accountStatus)).toEqual(['over_limit', 'suspended', 'overdue', 'owing', 'paid_up']);
  });
});

describe('statement', () => {
  it('scenario 4 as a statement: 10,000 + 5,000 - 3,000 = 12,000; a voided payment is shown but not counted', () => {
    const lines = runningBalance([
      { date: '2026-09-10', kind: 'opening', ref: '#1', description: '', debit: 10000, credit: 0, info: null, method: null },
      { date: '2026-12-19', kind: 'invoice', ref: 'INV-1', description: '', debit: 5000, credit: 0, info: null, method: null },
      { date: '2026-12-19', kind: 'opening_receipt_voided', ref: 'RC-9', description: '', debit: 0, credit: 0, info: 700, method: 'cash' },
      { date: '2026-12-19', kind: 'payment', ref: 'PAY-1', description: '', debit: 0, credit: 3000, info: null, method: 'cash' },
    ]);
    expect(lines.map((l) => l.balance)).toEqual([10000, 15000, 15000, 12000]);
  });
  it('scenarios 1 and 2: partial then full payment', () => {
    const lines = runningBalance([
      { date: null, kind: 'invoice', ref: 'INV-1', description: '', debit: 5000, credit: 0, info: null, method: null },
      { date: null, kind: 'payment', ref: 'PAY-1', description: '', debit: 0, credit: 2000, info: null, method: null },
      { date: null, kind: 'payment', ref: 'PAY-2', description: '', debit: 0, credit: 3000, info: null, method: null },
    ]);
    expect(lines.map((l) => l.balance)).toEqual([5000, 3000, 0]);
  });
});

describe('credit form', () => {
  it('a limit is 0 or more in satang, or empty; terms 0-365 days; a change needs a reason', () => {
    expect(creditProblems({ allowed: true, limit: '20000', days: '30', reason: 'agreed' }, true)).toEqual([]);
    expect(creditProblems({ allowed: true, limit: '', days: '0', reason: '' }, false)).toEqual([]);
    expect(creditProblems({ allowed: true, limit: '-1', days: '30', reason: 'x' }, true).length).toBe(2);
    expect(creditProblems({ allowed: true, limit: '10.005', days: '30', reason: 'agreed' }, true).length).toBe(1);
    expect(creditProblems({ allowed: true, limit: '', days: '400', reason: 'agreed' }, true).length).toBe(1);
    expect(creditProblems({ allowed: true, limit: '', days: '1.5', reason: 'agreed' }, true).length).toBe(1);
  });
});
