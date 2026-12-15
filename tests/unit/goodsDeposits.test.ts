// Goods deposits (owner 2026-12-04): the pure helpers of the screens. The server rules are tested by supabase/tests/goods_deposits.sql.
import { describe, expect, it } from 'vitest';
import {
  anyPickedUp, draftToLines, emptyDraft, everythingLeft, itemsSummary, leftOf, lineText, linesNow, outOf, pickupsOf, pickupToLines, qtyText, takesEverything, twoDecimals,
} from '../../src/deposits/view';

describe('quantities and items as text', () => {
  it('no needless decimals, with the unit', () => { expect(qtyText(10, 'แพ็ค')).toBe('10 แพ็ค'); expect(qtyText(2.5, null)).toBe('2.5'); expect(qtyText(1.25, 'kg')).toBe('1.25 kg'); expect(qtyText(3.1, '')).toBe('3.1'); });
  it('one item', () => expect(lineText({ item_name: 'น้ำดื่ม', qty: 10, unit: 'แพ็ค' })).toBe('น้ำดื่ม × 10 แพ็ค'));
  it('a list row shows two items, then how many more', () => {
    const l = [{ item_name: 'A', qty: 1, unit: null }, { item_name: 'B', qty: 2, unit: null }, { item_name: 'C', qty: 3, unit: null }, { item_name: 'D', qty: 4, unit: null }];
    expect(itemsSummary(l.slice(0, 2))).toBe('A × 1, B × 2'); expect(itemsSummary(l)).toBe('A × 1, B × 2 +2'); expect(itemsSummary(l, (n) => `และอีก ${n} รายการ`)).toBe('A × 1, B × 2 และอีก 2 รายการ');
  });
});

describe('the new deposit form', () => {
  const row = (p: Partial<ReturnType<typeof emptyDraft>>) => ({ ...emptyDraft(), ...p });
  it('needs a customer', () => expect(draftToLines('', [row({ name: 'x', qty: '1' })])).toEqual({ ok: false, problem: 'no_customer' }));
  it('needs at least one item; empty rows are ignored', () => { expect(draftToLines('c', [emptyDraft(), emptyDraft()])).toEqual({ ok: false, problem: 'no_items' }); });
  it('a product or a name on every used row', () => expect(draftToLines('c', [row({ qty: '2' })])).toEqual({ ok: false, problem: 'item_name', row: 0 }));
  it('a quantity above 0 with at most 2 decimals', () => {
    for (const q of ['', '0', '-1', 'abc', '1.234', '100001']) expect(draftToLines('c', [row({ name: 'x', qty: q })])).toEqual({ ok: false, problem: 'item_qty', row: 0 });
    expect(draftToLines('c', [emptyDraft(), row({ name: 'x', qty: '1,000' })])).toEqual({ ok: true, lines: [{ sku_code: null, item_name: 'x', qty: 1000, unit: null }] });
  });
  it('sends products by code and typed items by name, trimmed', () => {
    expect(draftToLines('c', [row({ sku: 'FG-1', qty: '10' }), row({ name: ' น้ำแข็ง ', qty: '2.5', unit: ' ถุง ' }), emptyDraft()])).toEqual({ ok: true, lines: [
      { sku_code: 'FG-1', item_name: null, qty: 10, unit: null }, { sku_code: null, item_name: 'น้ำแข็ง', qty: 2.5, unit: 'ถุง' }] });
  });
  it('the row of the problem counts empty rows too (so the screen can point at it)', () => expect(draftToLines('c', [emptyDraft(), row({ name: 'x', qty: '0' })])).toEqual({ ok: false, problem: 'item_qty', row: 1 }));
});

describe('pick-ups (20261217100000)', () => {
  const L = (line_no: number, qty: number, qty_out?: number, item_name = `I${line_no}`) => ({ line_no, qty, qty_out, left: qty_out == null ? undefined : qty - qty_out, item_name, unit: 'ขวด', sku_code: null });
  it('a database without the pick-ups migration reads as nothing picked up', () => {
    const old = { line_no: 1, qty: 10, item_name: 'x', unit: null, sku_code: null };
    expect(outOf(old)).toBe(0); expect(leftOf(old)).toBe(10); expect(pickupsOf({})).toEqual([]); expect(anyPickedUp({ lines: [old] })).toBe(false);
  });
  it('what is left and what was picked up', () => { expect(leftOf(L(1, 10, 3))).toBe(7); expect(outOf(L(1, 10, 3))).toBe(3); expect(leftOf({ qty: 1.3, qty_out: 1.1 })).toBe(0.2); });
  it('the lines now: what is left of a kept deposit, as deposited otherwise', () => {
    const lines = [L(1, 10, 3, 'น้ำ'), L(2, 2, 2, 'น้ำแข็ง')];
    expect(linesNow({ status: 'active', lines })).toEqual([{ item_name: 'น้ำ', unit: 'ขวด', qty: 7 }]);
    expect(linesNow({ status: 'closed', lines })).toBe(lines);
    const fresh = [L(1, 10, 0)]; expect(linesNow({ status: 'active', lines: fresh })).toBe(fresh);
  });
  it('two decimals at most, without floating point surprises', () => { for (const q of [1.1, 0.29, 1.15, 10, 99999.99]) expect(twoDecimals(q)).toBe(true); expect(twoDecimals(1.005)).toBe(false); });
  it('the pick-up form: empty boxes are not taken, the others go as numbers', () => {
    const lines = [L(1, 10, 3), L(2, 2, 0), L(3, 5, 5)];
    expect(pickupToLines(lines, {})).toEqual({ ok: false, problem: 'none' });
    expect(pickupToLines(lines, { 1: ' ', 2: '0' })).toEqual({ ok: false, problem: 'none' });
    expect(pickupToLines(lines, { 1: '3', 2: '1.1' })).toEqual({ ok: true, lines: [{ line_no: 1, qty: 3 }, { line_no: 2, qty: 1.1 }] });
  });
  it('the pick-up form: a bad number or more than is left points at the line', () => {
    const lines = [L(1, 10, 3), L(2, 2, 0)];
    for (const s of ['abc', '-1', '1.234']) expect(pickupToLines(lines, { 2: s })).toEqual({ ok: false, problem: 'qty', line: 2 });
    expect(pickupToLines(lines, { 1: '8' })).toEqual({ ok: false, problem: 'too_much', line: 1 });
    expect(pickupToLines(lines, { 1: '7' })).toEqual({ ok: true, lines: [{ line_no: 1, qty: 7 }] });
  });
  it('"everything left" fills every line that still has something', () => expect(everythingLeft([L(1, 10, 3), L(2, 2, 2), L(3, 1.5, 0)])).toEqual({ 1: '7', 3: '1.5' }));
  it('knows when a pick-up takes everything (the deposit then ends)', () => {
    const lines = [L(1, 10, 3), L(2, 2, 2)];
    expect(takesEverything(lines, [{ line_no: 1, qty: 7 }])).toBe(true);
    expect(takesEverything(lines, [{ line_no: 1, qty: 6 }])).toBe(false);
  });
});
