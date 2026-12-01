// Daily expenses as bills: a header (shop, tax ID, receipt no., how it was paid) shared by the lines of one receipt (src/expenses/sheet.ts).
import { describe, expect, it } from 'vitest';
import {
  billKeyOf, blankRow, copyBill, filterSuggestions, groupBills, headerOf, isDirty, lineFor, mergeDay, pastBills, rowFromClaim, setBillHeader, validateHeader, validateRow, vendorsFrom, withDefaults,
  type SheetRow,
} from '../../src/expenses/sheet';
import type { Category, Claim } from '../../src/expenses/api';

const cat = (id: string, o: Partial<Category> = {}): Category => ({
  id, code: id, name_en: `Cat ${id}`, name_th: `หมวด ${id}`, icon: 'receipt', sort: 1, treatment: 'expense', account_code: '6300', default_tax_type: 'none', default_wht_rate: null,
  hint_en: null, hint_th: null, active: true, ...o,
});
let n = 0;
const claim = (o: Partial<Claim> = {}): Claim => ({
  id: `c${++n}`, expense_no: null, created_by: 'u', created_by_name: 'U', expense_date: '2026-11-26', payment_date: '2026-11-26', category_id: 'food', description: 'Coffee', vendor: null, vendor_tax_id: null,
  reference_no: null, notes: null, payment_method: 'cash', paid_from: 'cash', tax_type: 'none', vat_rate: 0, amount_paid: 80, vat_amount: 0, wht_rate: 0, wht_amount: 0, treatment: 'expense',
  account_override: null, branch_id: null, status: 'draft', submitted_at: null, approved_by: null, approved_at: null, approval_note: null, rejected_at: null, reject_reason: null, reviewed_at: null,
  review_note: null, posted_at: null, posting_date: null, journal_no: null, posted_ref: null, cancelled_at: null, cancel_reason: null, reversal_journal_no: null, created_at: `2026-11-26T01:0${n % 10}:00Z`, ...o,
});
const cats = { food: cat('food'), office: cat('office') };

describe('bills are put back together from what their lines share', () => {
  it('lines with the same shop, receipt and way of paying are one bill; a different shop or way of paying is another', () => {
    const rows = [
      rowFromClaim(claim({ vendor: 'Makro', reference_no: 'INV-1', amount_paid: 100 })),
      rowFromClaim(claim({ vendor: 'makro ', reference_no: 'inv-1', amount_paid: 50 })),          // spelled a little differently: same bill
      rowFromClaim(claim({ vendor: 'Makro', reference_no: 'INV-1', payment_method: 'card', paid_from: 'bank', amount_paid: 30 })),
      rowFromClaim(claim({ vendor: '7-Eleven', amount_paid: 20 })),
    ];
    const bills = groupBills(rows);
    expect(bills.map((b) => [b.header.vendor, b.header.method, b.count, b.total])).toEqual([['Makro', 'cash', 2, 150], ['Makro', 'card', 1, 30], ['7-Eleven', 'cash', 1, 20]]);
  });
  it('a bill with a line that is sent or posted has a locked header; blank lines are not counted', () => {
    const b = groupBills([rowFromClaim(claim({ vendor: 'A', status: 'posted' })), lineFor({ key: billKeyOf({ vendor: 'A', vendorTaxId: '', referenceNo: '', method: 'cash', bankId: '', walletId: '' }), header: { vendor: 'A', vendorTaxId: '', referenceNo: '', method: 'cash', bankId: '', walletId: '' } })]);
    expect(b).toHaveLength(1);
    expect(b[0]).toMatchObject({ locked: true, count: 1 });
  });
  it('the bank account / wallet only count for the way of paying that uses them', () => {
    const h = { vendor: '', vendorTaxId: '', referenceNo: '', bankId: 'scb', walletId: 'w1' };
    expect(billKeyOf({ ...h, method: 'cash' })).toBe(billKeyOf({ ...h, method: 'cash', bankId: 'bbl' }));
    expect(billKeyOf({ ...h, method: 'qr' })).not.toBe(billKeyOf({ ...h, method: 'qr', bankId: 'bbl' }));
  });
});

describe('the header is changed once for the whole bill', () => {
  it('every editable line of the bill takes the new header; other bills and locked lines do not change', () => {
    const a = { ...blankRow('cash', '', '', { bill: 'B1' }), description: 'Tea', categoryId: 'food', amount: '20' };
    const b = { ...blankRow('cash', '', '', { bill: 'B1' }), description: 'Ice', categoryId: 'food', amount: '10' };
    const other = { ...blankRow('cash', '', '', { bill: 'B2' }), description: 'Pen', categoryId: 'office', amount: '5' };
    const locked = { ...rowFromClaim(claim({ status: 'posted' })), bill: 'B1' };
    const out = setBillHeader([a, b, other, locked], 'B1', { vendor: 'Lotus', method: 'bank_transfer', bankId: 'scb', referenceNo: 'R-9' });
    expect(out.slice(0, 2).map((r) => [r.vendor, r.method, r.bankId, r.referenceNo])).toEqual([['Lotus', 'bank_transfer', 'scb', 'R-9'], ['Lotus', 'bank_transfer', 'scb', 'R-9']]);
    expect(out[2]).toBe(other);
    expect(out[3]).toBe(locked);
    expect(setBillHeader(out, 'B1', { method: 'cash' })[0].bankId).toBe('');                // back to cash: no bank account
  });
  it('a saved line whose header changed is unsaved again', () => {
    const r = rowFromClaim(claim({ vendor: 'A', vendor_tax_id: '0105559012345', reference_no: 'X1' }));
    expect(isDirty(r)).toBe(false);
    expect(isDirty({ ...r, vendor: 'B' })).toBe(true);
    expect(isDirty({ ...r, referenceNo: 'X2' })).toBe(true);
    expect(isDirty({ ...r, vendorTaxId: '' })).toBe(true);
    expect(isDirty({ ...r, vendor: ' A ' })).toBe(false);
  });
});

describe('header checks are the database checks', () => {
  it('shop at most 200, tax ID 13 digits when given, receipt number at most 100', () => {
    expect(validateHeader({ vendor: '', vendorTaxId: '', referenceNo: '' })).toEqual({});
    expect(validateHeader({ vendor: 'x'.repeat(201), vendorTaxId: '', referenceNo: '' }).vendor).toBe('too_long');
    expect(validateHeader({ vendor: '', vendorTaxId: '12345', referenceNo: '' }).vendorTaxId).toBe('invalid');
    expect(validateHeader({ vendor: '', vendorTaxId: '0105559012345', referenceNo: '' })).toEqual({});
    expect(validateHeader({ vendor: '', vendorTaxId: '', referenceNo: 'r'.repeat(101) }).referenceNo).toBe('too_long');
    const line: SheetRow = { ...blankRow('cash'), description: 'Tea', categoryId: 'food', amount: '20', vendorTaxId: '99' };
    expect(validateRow(line, cats).vendorTaxId).toBe('invalid');
  });
});

describe('unsaved lines kept by an older version, and the day as the server has it', () => {
  it('an old kept row gets its bill from what it has', () => {
    const old = { ...blankRow('cash'), description: 'Tea' } as SheetRow;
    delete old.bill; delete old.vendor;
    const r = withDefaults(old);
    expect(r.vendor).toBe('');
    expect(r.bill).toBe(billKeyOf(headerOf(r)));
  });
  it('the blank line to type into joins the last bill when it is still editable, else starts a new one', () => {
    const open = mergeDay([claim({ vendor: 'A' })], [], 'cash').rows;
    expect(open).toHaveLength(2);
    expect(open[1].bill).toBe(open[0].bill);
    expect(open[1].vendor).toBe('A');
    const shut = mergeDay([claim({ vendor: 'A', status: 'posted' })], [], 'cash').rows;
    expect(shut[1].bill).not.toBe(shut[0].bill);
    expect(shut[1].vendor).toBe('');
  });
});

describe('getting lines from an earlier bill', () => {
  const history = [
    claim({ expense_date: '2026-11-20', vendor: 'Makro', vendor_tax_id: '0105536092641', reference_no: 'M-1', description: 'Cups', category_id: 'office', amount_paid: 300, sku_code: 'RM-000001', created_at: '2026-11-20T01:00:00Z' }),
    claim({ expense_date: '2026-11-20', vendor: 'Makro', vendor_tax_id: '0105536092641', reference_no: 'M-1', description: 'Milk', category_id: 'old', amount_paid: 120, created_at: '2026-11-20T01:01:00Z' }),
    claim({ expense_date: '2026-11-22', vendor: 'Lotus', description: 'Ice', amount_paid: 40, created_at: '2026-11-22T01:00:00Z' }),
    claim({ expense_date: '2026-11-23', vendor: 'Lotus', description: 'Gone', status: 'cancelled', created_at: '2026-11-23T01:00:00Z' }),
  ];
  it('earlier bills are listed newest first with their lines and totals; cancelled ones are left out', () => {
    const p = pastBills(history);
    expect(p.map((b) => [b.day, b.header.vendor, b.lines.length, b.total])).toEqual([['2026-11-22', 'Lotus', 1, 40], ['2026-11-20', 'Makro', 2, 420]]);
  });
  it('copying makes new unsaved lines of a new bill: same shop and way of paying, no receipt number, closed categories left to choose', () => {
    const lines = copyBill(pastBills(history)[1], new Set(['food', 'office']));
    expect(lines).toHaveLength(2);
    expect(new Set(lines.map((l) => l.bill)).size).toBe(1);
    expect(lines.map((l) => [l.id, l.vendor, l.vendorTaxId, l.referenceNo, l.description, l.amount, l.categoryId, l.sku])).toEqual([
      [null, 'Makro', '0105536092641', '', 'Cups', '300.00', 'office', 'RM-000001'], [null, 'Makro', '0105536092641', '', 'Milk', '120.00', '', null]]);
    expect(lines.every(isDirty)).toBe(true);
  });
  it('shops paid before come most used first, with the tax ID used last', () => {
    expect(vendorsFrom(history)).toEqual([{ name: 'Makro', taxId: '0105536092641', uses: 2 }, { name: 'Lotus', taxId: '', uses: 1 }]);
  });
});

describe('the item box finds a product by its SKU code too', () => {
  it('typing the code finds the entry whose name does not contain it', () => {
    const list = [{ text: 'Sugar', keys: 'RM-000001' }, { text: 'Coffee' }];
    expect(filterSuggestions(list, 'rm-0000').map((x) => x.text)).toEqual(['Sugar']);
    expect(filterSuggestions(list, 'cof').map((x) => x.text)).toEqual(['Coffee']);
  });
});

import { formatPrice, formatQty, lineAmount, parsePrice, parseQty, qtyAmount } from '../../src/expenses/sheet';

describe('quantity × unit price (migration 20261201100000)', () => {
  it('reads quantities (above 0, 3 decimals) and unit prices (0 or more, 4 decimals)', () => {
    expect([parseQty('3'), parseQty('1.5'), parseQty('1,000'), parseQty('0'), parseQty('1.2345'), parseQty('-1'), parseQty('')]).toEqual([3, 1.5, 1000, null, null, null, null]);
    expect([parsePrice('12.5'), parsePrice('฿ 0.3333'), parsePrice('0'), parsePrice('1.23456'), parsePrice('abc')]).toEqual([12.5, 0.3333, 0, null, null]);
  });
  it('the line amount is rounded to the satang exactly like the database, without floating-point drift', () => {
    expect(lineAmount(3, 12.5)).toBe(37.5);
    expect(lineAmount(3, 0.3333)).toBe(1);
    expect(lineAmount(1.5, 80)).toBe(120);
    expect(lineAmount(1, 1.005)).toBe(1.01);          // half a satang goes up, as round() in Postgres
    expect(lineAmount(0.333, 3)).toBe(1);
    expect(lineAmount(9_999_999, 99_999_999)).toBe(999_999_890_000_001);   // exact even far beyond what floats multiply exactly
  });
  it('formats for the boxes', () => {
    expect([formatQty(1.5), formatQty(1000), formatPrice(12.5), formatPrice(0.3333)]).toEqual(['1.5', '1000', '12.50', '0.3333']);
  });
  it('a line with both makes an amount; one without the other is refused; a saved quantity counts for unsaved changes', () => {
    const line = (o: Partial<SheetRow>): SheetRow => ({ ...blankRow('cash'), description: 'Cups', categoryId: 'food', amount: '37.50', ...o });
    expect(qtyAmount(line({ qty: '3', unitPrice: '12.5' }))).toBe(37.5);
    expect(qtyAmount(line({ qty: '3' }))).toBeNull();
    expect(validateRow(line({ qty: '3', unitPrice: '12.5' }), cats)).toEqual({});
    expect(validateRow(line({ qty: '3' }), cats).unitPrice).toBe('required');
    expect(validateRow(line({ unitPrice: '5' }), cats).qty).toBe('required');
    expect(validateRow(line({ qty: '0', unitPrice: '5' }), cats).qty).toBe('invalid');
    expect(validateRow(line({ qty: '2', unitPrice: '0', amount: '' }), cats).amount).toBe('required');
    const saved = rowFromClaim(claim({ quantity: 3, unit_price: 12.5, amount_paid: 37.5 }));
    expect([saved.qty, saved.unitPrice]).toEqual(['3', '12.50']);
    expect(isDirty(saved)).toBe(false);
    expect(isDirty({ ...saved, qty: '4' })).toBe(true);
    expect(isDirty({ ...saved, qty: '', unitPrice: '' })).toBe(true);
    expect(isDirty(rowFromClaim(claim()))).toBe(false);                     // a claim from before the migration (no quantity)
  });
  it('copying an earlier bill keeps the quantities', () => {
    const p = pastBills([claim({ vendor: 'Makro', description: 'Cups', quantity: 3, unit_price: 12.5, amount_paid: 37.5 })]);
    const [l] = copyBill(p[0], new Set(['food']));
    expect([l.qty, l.unitPrice, l.amount]).toEqual(['3', '12.50', '37.50']);
  });
});
