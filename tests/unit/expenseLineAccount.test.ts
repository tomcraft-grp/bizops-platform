// Expense bills: one account for the whole bill (header mode) or one per line (by-line mode), and F8 = copy the line above
// (src/expenses/sheet.ts; migration 20261218120000 keeps each line's account in expense_claims.account_override).
import { beforeEach, describe, expect, it } from 'vitest';
import {
  billAccount, billAccounts, copyLineAbove, groupBills, isBlank, isDirty, lineAccount, lineFor, mergeDay, rowFromClaim, setBillAccount, setBillMode, setStockCategories,
  type SheetRow,
} from '../../src/expenses/sheet';
import type { Claim } from '../../src/expenses/api';

let n = 0;
const claim = (o: Partial<Claim> = {}): Claim => ({
  id: `c${++n}`, expense_no: null, created_by: 'u', created_by_name: 'U', expense_date: '2026-12-18', payment_date: '2026-12-18', category_id: 'office', description: 'Paper', vendor: 'Makro', vendor_tax_id: null,
  reference_no: 'INV-9', notes: null, payment_method: 'cash', paid_from: 'cash', tax_type: 'none', vat_rate: 0, amount_paid: 100, vat_amount: 0, wht_rate: 0, wht_amount: 0, treatment: 'expense',
  account_override: null, branch_id: null, status: 'draft', submitted_at: null, approved_by: null, approved_at: null, approval_note: null, rejected_at: null, reject_reason: null, reviewed_at: null,
  review_note: null, posted_at: null, posting_date: null, journal_no: null, posted_ref: null, cancelled_at: null, cancel_reason: null, reversal_journal_no: null, created_at: new Date(Date.UTC(2026, 11, 18, 1, 0, 0, n)).toISOString(), ...o,
});
/** a day as the sheet shows it: the saved lines of one bill plus the empty line waiting at the end */
const day = (...cs: Claim[]) => mergeDay(cs, [], 'cash').rows;
const typed = (r: SheetRow, o: Partial<SheetRow>): SheetRow => ({ ...r, ...o });

beforeEach(() => setStockCategories(['stock']));

describe('the account mode of a bill', () => {
  it('lines without an account: header mode, "category account" (exactly what the sheet did before)', () => {
    const b = groupBills(day(claim(), claim()))[0];
    expect(b.mode).toBe('header'); expect(b.account).toBe('');
  });
  it('every line on the same account: header mode with that account', () => {
    const b = groupBills(day(claim({ account_override: '6300' }), claim({ account_override: '6300' })))[0];
    expect(b.mode).toBe('header'); expect(b.account).toBe('6300');
  });
  it('lines on different accounts: by-line mode after a reload', () => {
    const b = groupBills(day(claim({ account_override: '6300' }), claim({ account_override: '6200' })))[0];
    expect(b.mode).toBe('line'); expect(billAccounts(b)).toEqual(['6300', '6200']);
  });
  it('the mode chosen on screen wins over what the lines say', () => {
    const rows = day(claim({ account_override: '6300' })).map((r) => ({ ...r, acctMode: 'line' as const }));
    expect(billAccount(rows).mode).toBe('line');
  });
  it('a stock line has no account and does not make a bill "by line"', () => {
    const b = groupBills(day(claim({ account_override: '6300' }), claim({ category_id: 'stock', account_override: null })))[0];
    expect(b.mode).toBe('header'); expect(b.account).toBe('6300');
  });
});

describe('header mode: one account for the whole bill', () => {
  it('choosing it puts it on every editable line, the empty waiting line too, and marks them unsaved', () => {
    const rows = day(claim(), claim(), claim());
    const out = setBillAccount(rows, rows[0].bill!, '6400');
    expect(out.map((r) => r.account)).toEqual(['6400', '6400', '6400', '6400']);
    expect(out.slice(0, 3).every(isDirty)).toBe(true);
    expect(groupBills(out)[0]).toMatchObject({ mode: 'header', account: '6400' });
  });
  it('a posted line keeps what was posted', () => {
    const rows = day(claim({ status: 'posted', account_override: '6300' }), claim());
    const out = setBillAccount(rows, rows[0].bill!, '6400');
    expect(out[0].account).toBe('6300'); expect(out[1].account).toBe('6400');
  });
  it('a stock line never takes it', () => {
    const rows = day(claim(), claim({ category_id: 'stock' }));
    expect(setBillAccount(rows, rows[0].bill!, '6400').map((r) => r.account)).toEqual(['6400', '', '6400']);
  });
  it('a new line of the bill starts with the bill account', () => {
    const rows = setBillAccount(day(claim()), day(claim())[0].bill!, '6400');
    const b = groupBills(rows)[0];
    expect(lineFor(b)).toMatchObject({ account: '6400', acctMode: 'header' });
  });
  it('the account saved for a line is the bill account, whatever the line holds', () => {
    const rows = day(claim(), claim());
    const b = { ...groupBills(rows)[0], mode: 'header' as const, account: '6130' };
    expect(lineAccount(rows[1], b)).toBe('6130');
  });
});

describe('by-line mode', () => {
  it('switching to it starts every line with the bill account; then each line changes on its own', () => {
    let rows = setBillAccount(day(claim(), claim(), claim()), '', '');
    const key = rows[0].bill!;
    rows = setBillAccount(rows, key, '6300');
    rows = setBillMode(rows, key, 'line', '6300');
    expect(rows.slice(0, 3).map((r) => [r.account, r.acctMode])).toEqual([['6300', 'line'], ['6300', 'line'], ['6300', 'line']]);
    rows = rows.map((r, i) => (i === 1 ? typed(r, { account: '6200' }) : r));
    expect(rows.map((r) => r.account).slice(0, 3)).toEqual(['6300', '6200', '6300']);
    const b = groupBills(rows)[0];
    expect(b.mode).toBe('line');
    expect(rows.slice(0, 3).map((r) => lineAccount(r, b))).toEqual(['6300', '6200', '6300']);
  });
  it('back to header mode: every line takes the account given (the screen asks first when they differ)', () => {
    const rows = day(claim({ account_override: '6300' }), claim({ account_override: '6200' }));
    const key = rows[0].bill!;
    expect(billAccounts(groupBills(rows)[0])).toHaveLength(2);
    const out = setBillMode(rows, key, 'header', '6300');
    expect(out.slice(0, 2).map((r) => r.account)).toEqual(['6300', '6300']);
    expect(groupBills(out)[0]).toMatchObject({ mode: 'header', account: '6300' });
  });
  it('descriptions, quantities and amounts are untouched by switching', () => {
    const rows = day(claim({ description: 'Paper', amount_paid: 120, quantity: 3, unit_price: 40 }));
    const out = setBillMode(setBillMode(rows, rows[0].bill!, 'line', '6300'), rows[0].bill!, 'header', '6300');
    expect(out[0]).toMatchObject({ description: 'Paper', amount: '120.00', qty: '3', unitPrice: '40.00' });
  });
  it('a changed account alone makes a saved line unsaved; the stored account comes back on reload', () => {
    const r = rowFromClaim(claim({ account_override: '6300' }));
    expect(r.account).toBe('6300'); expect(isDirty(r)).toBe(false);
    expect(isDirty({ ...r, account: '6200' })).toBe(true);
  });
});

describe('F8: copy the line above', () => {
  const three = () => day(claim({ description: 'Office paper', amount_paid: 1500, account_override: '6300' }), claim({ description: 'Fuel', amount_paid: 2000, account_override: '6200', notes: 'car', tax_type: 'vat_included', quantity: 40, unit_price: 50 }),
    claim({ description: 'Internet', amount_paid: 890, account_override: '6130' }));
  it('on the third line: the second line is copied into a new line right below, which gets the focus', () => {
    const rows = three();
    const res = copyLineAbove(rows, rows[2].key);
    if ('error' in res) throw new Error(res.error);
    expect(res.rows).toHaveLength(rows.length + 1);
    const copy = res.rows[3];
    expect(res.key).toBe(copy.key);
    expect(copy).toMatchObject({ id: null, status: null, saved: null, base: null, description: 'Fuel', amount: '2,000.00', notes: 'car', qty: '40', unitPrice: '50.00', account: '6200', taxType: 'vat_included', taxCopied: true });
    expect(copy.key).not.toBe(rows[1].key);
    expect(copy.bill).toBe(rows[1].bill);
  });
  it('on the empty line waiting at the end: the line above is copied into it (no extra line)', () => {
    const rows = three();
    const last = rows[rows.length - 1];
    expect(isBlank(last)).toBe(true);
    const res = copyLineAbove(rows, last.key);
    if ('error' in res) throw new Error(res.error);
    expect(res.rows).toHaveLength(rows.length);
    expect(res.rows[rows.length - 1]).toMatchObject({ description: 'Internet', amount: '890.00', account: '6130', id: null });
  });
  it('the copy is independent: changing it leaves the original as it was, and the other way round', () => {
    const rows = three();
    const res = copyLineAbove(rows, rows[2].key);
    if ('error' in res) throw new Error(res.error);
    const edited = res.rows.map((r, i) => (i === 3 ? { ...r, description: 'Fuel (van)', amount: '1,200.00', account: '6400' } : r));
    expect(edited[1]).toMatchObject({ description: 'Fuel', amount: '2,000.00', account: '6200' });
    expect(isDirty(edited[1])).toBe(false);
    const edited2 = edited.map((r, i) => (i === 1 ? { ...r, notes: 'changed' } : r));
    expect(edited2[3].notes).toBe('car');
  });
  it('on the first line of a bill: nothing to copy', () => {
    const rows = three();
    expect(copyLineAbove(rows, rows[0].key)).toEqual({ error: 'first' });
  });
  it('no line focused (an unknown key): nothing happens', () => {
    expect(copyLineAbove(three(), 'nope')).toEqual({ error: 'none' });
  });
  it('a posted bill takes no new lines', () => {
    const rows = day(claim({ status: 'posted' }), claim({ status: 'posted' }));
    expect(copyLineAbove(rows, rows[1].key)).toEqual({ error: 'locked' });
  });
  it('the amount comes again from quantity × unit price', () => {
    const rows = day(claim({ quantity: 3, unit_price: 12.5, amount_paid: 37.5 }), claim());
    const res = copyLineAbove(rows, rows[1].key);
    if ('error' in res) throw new Error(res.error);
    expect(res.rows[2].amount).toBe('37.50');
  });
  it('in header mode the copy takes the bill account; "VAT added on top" becomes "VAT included" (a sheet line is the money paid)', () => {
    const rows = day(claim({ account_override: '6300', tax_type: 'vat_included' }), claim({ account_override: '6300' }));
    const res = copyLineAbove(rows, rows[1].key);
    if ('error' in res) throw new Error(res.error);
    expect(res.rows[2]).toMatchObject({ account: '6300', acctMode: 'header' });
    const v = day(claim({ tax_type: 'vat_excluded' }), claim());
    const r2 = copyLineAbove(v, v[1].key);
    expect('error' in r2).toBe(true);   // a "VAT added on top" line is edited in the full form only: its bill is locked here
  });
  it('a copied stock line carries no account', () => {
    const rows = setBillMode(day(claim({ category_id: 'stock' }), claim({ account_override: '6300' })), '', 'line', '');
    const res = copyLineAbove(rows, rows[1].key);
    if ('error' in res) throw new Error(res.error);
    expect(res.rows[2]).toMatchObject({ categoryId: 'stock', account: '' });
  });
});
