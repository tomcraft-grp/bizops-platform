// DIME PORT ledger rows (src/dimeport/ledgerRows.ts, src/dimeport/dec.ts): exact decimals and the numbers of the owner's brief (2026-12-19), which the
// database computes the same way (supabase/tests/dime_port_ledger.sql).
import { describe, expect, it } from 'vitest';
import { add, dec, div, mul, round, str } from '../../src/dimeport/dec';
import { computeRow, isBlankRow, normDate, normKind, parseClipboard, pasteInto, rowOfError, rowProblem, toPayload, type LRow } from '../../src/dimeport/ledgerRows';

const row = (p: Partial<LRow>): LRow => ({ k: 1, key: 'k-1', editId: null, kind: 'BUY', date: '2026-12-19', symbol: 'NVDA', name: 'NVIDIA', exchange: 'NASDAQ', currency: 'USD',
  qty: '', price: '', amount: '', fee: '', vatRate: '0', vatMode: 'excl', vatAmount: '', wht: '', fx: '', note: '', ...p });
const s = (d: ReturnType<typeof dec>, min = 0) => (d ? str(d, min) : null);
const ctx = { today: '2026-12-19', held: null, stockCurrency: 'USD', newStock: false };

describe('exact decimals', () => {
  it('adds and multiplies without floating-point error', () => {
    expect(str(add(dec('0.1')!, dec('0.2')!))).toBe('0.3');
    expect(str(mul(dec('1805.35')!, dec('32.50')!))).toBe('58673.875');
    expect(str(mul(dec('1.1')!, dec('1.1')!))).toBe('1.21');
  });
  it('rounds half away from zero, like PostgreSQL', () => {
    expect(str(round(dec('2.5')!, 0))).toBe('3');
    expect(str(round(dec('-2.5')!, 0))).toBe('-3');
    expect(str(round(dec('58673.875')!, 2))).toBe('58673.88');
    expect(str(div(dec('200')!, dec('1.0685807')!, 6)!)).toBe('187.164151');
  });
  it('reads typed numbers with commas, refuses the rest', () => {
    expect(str(dec('1,234.50')!)).toBe('1234.5');
    expect(dec('abc')).toBeNull(); expect(dec('')).toBeNull(); expect(dec('1.2.3')).toBeNull();
  });
});

describe('a row', () => {
  it('Test A: THB, 10 × 100, no VAT = 1,000 THB', () => {
    const c = computeRow(row({ currency: 'THB', symbol: 'PTT', qty: '10', price: '100' }));
    expect(s(c.total)).toBe('1000'); expect(s(c.totalThb)).toBe('1000');
  });
  it('Test B: USD, 10 NVDA × 180 at 32.50 = 1,800 USD and 58,500 THB', () => {
    const c = computeRow(row({ qty: '10', price: '180', fx: '32.50' }));
    expect(s(c.amount)).toBe('1800'); expect(s(c.total)).toBe('1800'); expect(s(c.totalThb)).toBe('58500');
  });
  it('Test C: a fee of 1,000 THB with 7% VAT on top: VAT 70, the fee costs 1,070', () => {
    const c = computeRow(row({ currency: 'THB', qty: '1', price: '0', fee: '1000', vatRate: '7', vatMode: 'excl' }));
    expect(s(c.vat)).toBe('70'); expect(s(c.charges)).toBe('1070'); expect(s(c.total)).toBe('1070');
  });
  it('VAT inside the fee: 1,070 holds 70 of VAT, the fee costs 1,070', () => {
    const c = computeRow(row({ currency: 'THB', qty: '1', price: '0', fee: '1070', vatRate: '7', vatMode: 'incl' }));
    expect(s(c.vat)).toBe('70'); expect(s(c.total)).toBe('1070');
  });
  it('the brief\'s cost example: 10 × 180 + commission 5 + VAT 0.35 = 1,805.35 USD = 58,673.875 THB (the brief wrote 58,674.875: 1,805.35 × 32.50 is 58,673.875)', () => {
    const c = computeRow(row({ qty: '10', price: '180', fee: '5', vatRate: '7', fx: '32.50' }));
    expect(s(c.vat)).toBe('0.35'); expect(s(c.total)).toBe('1805.35'); expect(s(c.totalThb)).toBe('58673.875');
  });
  it('the amount typed instead of the price (Dime! fractions): the price is worked out, the amount is kept exactly', () => {
    const c = computeRow(row({ qty: '1.0685807', amount: '200', fee: '8.92', fx: '34.07' }));
    expect(c.priceDerived).toBe(true); expect(s(c.price)).toBe('187.164151');
    expect(s(c.total)).toBe('208.92'); expect(s(c.totalThb)).toBe('7117.9044');
  });
  it('a VAT amount typed from the broker\'s note wins', () => {
    expect(s(computeRow(row({ qty: '1', price: '10', fee: '10', vatRate: '7', vatAmount: '0.69' })).total)).toBe('20.69');
  });
  it('a sale: amount − fee − VAT', () => {
    expect(s(computeRow(row({ kind: 'SELL', qty: '4', price: '200', fee: '2', vatRate: '7', fx: '34' })).total)).toBe('797.86');
  });
  it('Test F: a USD dividend: 10 × 0.50 − 0.75 withholding tax = 4.25, × 33 = 140.25 THB; no VAT', () => {
    const c = computeRow(row({ kind: 'DIVIDEND', qty: '10', price: '0.5', wht: '0.75', fx: '33', vatRate: '7', fee: '' }));
    expect(s(c.amount)).toBe('5'); expect(s(c.total)).toBe('4.25'); expect(s(c.totalThb)).toBe('140.25'); expect(c.vat).toBeNull();
  });
});

describe('what stops a row', () => {
  it('the screenshot of 2026-12-19: shares and fee typed, no price and no amount', () => {
    const r = row({ qty: '1.0685807', fee: '8.92', fx: '34.07' });
    expect(rowProblem(r, computeRow(r), ctx)?.[0]).toBe('Enter the price per share or the amount paid.');
  });
  it('a sale of more than held, a future date, a new stock with no name, a THB row of a USD stock', () => {
    const sell = row({ kind: 'SELL', qty: '20', price: '1', fx: '33' });
    expect(rowProblem(sell, computeRow(sell), { ...ctx, held: 15 })?.[0]).toBe('You hold {n} shares on that day: you cannot sell more.');
    const fut = row({ date: '2026-12-20', qty: '1', price: '1', fx: '33' });
    expect(rowProblem(fut, computeRow(fut), ctx)?.[0]).toBe('The date cannot be after today.');
    const nn = row({ name: '', qty: '1', price: '1', fx: '33' });
    expect(rowProblem(nn, computeRow(nn), { ...ctx, newStock: true, stockCurrency: null })?.[0]).toBe('{s} is a new stock: enter the company name.');
    const thb = row({ currency: 'THB', qty: '1', price: '1' });
    expect(rowProblem(thb, computeRow(thb), ctx)?.[0]).toBe('{s} is recorded in {c}: choose {c}.');
  });
  it('a complete row has no problem', () => {
    const r = row({ qty: '10', price: '180', fee: '5', vatRate: '7', fx: '32.5' });
    expect(rowProblem(r, computeRow(r), ctx)).toBeNull();
  });
});

describe('to the database and back', () => {
  it('a new row sends its key; an edited one its id; a new stock its symbol, name, market and currency', () => {
    expect(toPayload(row({ qty: '1,000', price: '1', fx: '33' }), 2, 'st-1')).toMatchObject({ row: '2', op: 'add', key: 'k-1', stock_id: 'st-1', qty: '1000', vat_rate: '0', vat_mode: 'excl' });
    expect(toPayload(row({ editId: 'tr-9', kind: 'DIVIDEND', qty: '1', price: '1', fx: '33', wht: '' }), 1, 'st-1')).toMatchObject({ op: 'edit', id: 'tr-9', wht: '0' });
    expect(toPayload(row({ symbol: 'rklb', name: 'Rocket Lab', qty: '1', price: '1', fx: '33' }), 1, null).stock).toEqual({ symbol: 'RKLB', name: 'Rocket Lab', exchange: 'NASDAQ', currency: 'USD' });
  });
  it('reads the row out of a database error', () => {
    expect(rowOfError('DP_BAD_QTY: the quantity must be more than 0 [row 3]')).toEqual({ row: 3, message: 'DP_BAD_QTY: the quantity must be more than 0' });
    expect(rowOfError('DP_OVERSELL: on 2026-02-02 you would hold -2 shares of RKLB; x').row).toBeNull();
  });
});

describe('pasting from Excel', () => {
  it('splits rows and cells', () => {
    expect(parseClipboard('19/12/2026\tBuy\tNVDA\r\n20/12/2026\tขาย\tTSLA\r\n')).toEqual([['19/12/2026', 'Buy', 'NVDA'], ['20/12/2026', 'ขาย', 'TSLA']]);
  });
  it('understands dates (Buddhist years too) and kinds', () => {
    expect(normDate('19/12/2026')).toBe('2026-12-19'); expect(normDate('19/12/2569')).toBe('2026-12-19'); expect(normDate('2026-1-5')).toBe('2026-01-05');
    expect(normDate('31/02/2026')).toBe(''); expect(normKind('ปันผล')).toBe('DIVIDEND'); expect(normKind('SELL')).toBe('SELL'); expect(normKind('x')).toBeNull();
  });
  it('fills a row cell by cell', () => {
    let r = row({});
    r = pasteInto(r, 'currency', 'thb'); r = pasteInto(r, 'qty', '1,000'); r = pasteInto(r, 'price', '฿ 34.25'); r = pasteInto(r, 'vatRate', '7%');
    expect([r.currency, r.fx, r.qty, r.price, r.vatRate]).toEqual(['THB', '1', '1,000', '34.25', '7']);
  });
});

describe('isBlankRow', () => {
  it('a row with only the symbol is typed on the portfolio page, but empty on the page of one stock (its symbol is filled in for every row)', () => {
    const r = row({ symbol: 'NVDA' });
    expect(isBlankRow(r)).toBe(false);
    expect(isBlankRow(r, true)).toBe(true);
    expect(isBlankRow({ ...r, qty: '4' }, true)).toBe(false);
  });
});
