// Goods deposits (owner 2026-12-04): the pure helpers of the screens. The server rules are tested by supabase/tests/goods_deposits.sql.
import { describe, expect, it } from 'vitest';
import { draftToLines, emptyDraft, itemsSummary, lineText, qtyText } from '../../src/deposits/view';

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
