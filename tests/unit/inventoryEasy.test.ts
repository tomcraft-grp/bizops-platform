// Inventory made easy: "I counted it", move-and-receive in one step, count sheets that keep progress and take extra items.
import { describe, expect, it } from 'vitest';
import { ctx, tx, stock, codeOf, expectIntegrity, at } from '../helpers';
import { addCountLine, adjustStock, createTransfer, reservedMap, getBal, moveNow, postCount, reconcileStock, saveCountProgress, setActualStock, startCount } from '../../src/domain/inventory';
import { r2 } from '../../src/lib/util';
import { EMPTY_STOCK_FILTERS } from '../../src/domain/stockFilters';
import { bestWarehouse, expiringMap, levelFill, otherWarehouse, rowStatus, stockNote, transitMap, viewRows } from '../../src/inventory/model';
import { resolveRole } from '../../src/finance/moneyMap';
import type { DB } from '../../src/domain/types';

const W1 = 'W1', W3 = 'W3';
const glOf = (d: DB, role: string) => { const code = resolveRole(d, role).code; return r2(d.journals.filter((j) => j.status === 'posted').flatMap((j) => j.lines).filter((l) => l.account === code).reduce((s, l) => s + l.debit - l.credit, 0)); };

describe('I counted it (setActualStock)', () => {
  it('posts the difference down and up, as a stock adjustment with the count in the note', () => {
    tx((d) => {
      stock(d, 'R07', W1, 12);
      const had = getBal(d, W1, 'R07').qty;
      setActualStock(d, ctx, { productId: 'R07', warehouseId: W1, actual: had - 3, reason: 'shelf' });
      expect(getBal(d, W1, 'R07').qty).toBe(had - 3);
      const m = d.movements[d.movements.length - 1];
      expect(m.type).toBe('adjust');
      expect(m.qty).toBe(-3);
      expect(m.note).toContain(`Counted ${had - 3}`);
      expect(m.note).toContain('shelf');
      setActualStock(d, ctx, { productId: 'R07', warehouseId: W1, actual: had + 1 });
      expect(getBal(d, W1, 'R07').qty).toBe(had + 1);
      expect(reconcileStock(d).diffs).toEqual([]);
      expectIntegrity(d);
    });
  });
  it('refuses a negative count and a count equal to the system', () => {
    tx((d) => {
      stock(d, 'R07', W1, 5);
      expect(codeOf(() => setActualStock(d, ctx, { productId: 'R07', warehouseId: W1, actual: -1 }))).toBe('INVALID');
      expect(codeOf(() => setActualStock(d, ctx, { productId: 'R07', warehouseId: W1, actual: getBal(d, W1, 'R07').qty }))).toBe('INVALID');
    });
  });
  it('can bring an item with nothing in the system up to what is on the shelf', () => {
    tx((d) => {
      const before = getBal(d, W3, 'R07').qty;
      setActualStock(d, ctx, { productId: 'R07', warehouseId: W3, actual: before + 4 });
      expect(getBal(d, W3, 'R07').qty).toBe(before + 4);
      expectIntegrity(d);
    });
  });
});

describe('move that has arrived (moveNow)', () => {
  it('dispatches and receives in one step: stock moves, nothing stays in transit, value is kept', () => {
    tx((d) => {
      stock(d, 'R07', W3, 20);
      const from0 = getBal(d, W3, 'R07').qty, to0 = getBal(d, W1, 'R07').qty;
      const value0 = r2(Object.values(d.balances).reduce((s, b) => s + b.value, 0));
      const transit0 = glOf(d, 'inv_transit');
      const id = moveNow(d, ctx, { fromWh: W3, toWh: W1, lines: [{ productId: 'R07', qty: 6 }] });
      const t = d.transfers.find((x) => x.id === id)!;
      expect(t.status).toBe('received');
      expect(getBal(d, W3, 'R07').qty).toBe(from0 - 6);
      expect(getBal(d, W1, 'R07').qty).toBe(to0 + 6);
      expect(r2(Object.values(d.balances).reduce((s, b) => s + b.value, 0))).toBe(value0);
      expect(glOf(d, 'inv_transit')).toBe(transit0);
      expectIntegrity(d);
    });
  });
  it('refuses the same warehouse and more than there is', () => {
    tx((d) => {
      stock(d, 'R07', W3, 2);
      expect(codeOf(() => moveNow(d, ctx, { fromWh: W3, toWh: W3, lines: [{ productId: 'R07', qty: 1 }] }))).toBe('INVALID');
      expect(codeOf(() => moveNow(d, ctx, { fromWh: W3, toWh: W1, lines: [{ productId: 'R07', qty: getBal(d, W3, 'R07').qty + 1 }] }))).toBe('INSUFFICIENT_STOCK');
    });
  });
});

describe('count sheets', () => {
  it('a category narrows the sheet', () => {
    tx((d) => {
      const allId = startCount(d, ctx, W1);
      const all = d.counts.find((c) => c.id === allId)!;
      const cat = d.products.find((p) => p.id === all.lines[0].productId)!.category;
      const someId = startCount(d, ctx, W1, undefined, { category: cat });
      const some = d.counts.find((c) => c.id === someId)!;
      expect(some.lines.length).toBeGreaterThan(0);
      expect(some.lines.length).toBeLessThanOrEqual(all.lines.length);
      expect(some.lines.every((l) => d.products.find((p) => p.id === l.productId)!.category === cat)).toBe(true);
    });
  });
  it('progress is kept without changing stock; posting later uses it; an item can be added', () => {
    tx((d) => {
      const id = startCount(d, ctx, W1);
      const c = d.counts.find((x) => x.id === id)!;
      const first = c.lines[0];
      const sys = getBal(d, W1, first.productId).qty;
      const moves = d.movements.length;
      expect(saveCountProgress(d, ctx, id, { [first.productId]: sys + 2 })).toBe(1);
      expect(d.movements.length).toBe(moves);
      expect(c.lines[0].countedQty).toBe(sys + 2);
      // an item not on the sheet
      const extra = d.products.find((p) => p.kind !== 'menu' && !c.lines.some((l) => l.productId === p.id))!;
      addCountLine(d, ctx, id, extra.id);
      expect(codeOf(() => addCountLine(d, ctx, id, extra.id))).toBe('INVALID');
      const extra0 = getBal(d, W1, extra.id).qty;
      saveCountProgress(d, ctx, id, { [extra.id]: extra0 + 3 });
      // blanking a box takes the count back
      saveCountProgress(d, ctx, id, { [first.productId]: null });
      expect(c.lines[0].countedQty).toBeNull();
      saveCountProgress(d, ctx, id, { [first.productId]: sys + 2 });
      expect(codeOf(() => saveCountProgress(d, ctx, id, { [first.productId]: -1 }))).toBe('INVALID');
      expect(postCount(d, at('2026-11-13T12:00:00+07:00'), id, {})).toBe(2);
      expect(getBal(d, W1, first.productId).qty).toBe(sys + 2);
      expect(getBal(d, W1, extra.id).qty).toBe(extra0 + 3);
      expect(codeOf(() => saveCountProgress(d, ctx, id, {}))).toBe('INVALID');
      expect(codeOf(() => addCountLine(d, ctx, id, extra.id))).toBe('INVALID');
      expectIntegrity(d);
    });
  });
  it('a recipe cannot be added, an unknown warehouse cannot be counted', () => {
    tx((d) => {
      const id = startCount(d, ctx, W1);
      const menu = d.products.find((p) => p.kind === 'menu')!;
      expect(codeOf(() => addCountLine(d, ctx, id, menu.id))).toBe('INVALID');
      expect(codeOf(() => startCount(d, ctx, 'NOPE'))).toBe('NOT_FOUND');
    });
  });
});


describe('status cards (src/inventory/model.ts)', () => {
  const T = (s: string, v?: Record<string, string | number>) => s.replace(/\{(\w+)\}/g, (_, k) => String(v?.[k] ?? ''));
  it('each card lists what it says: reorder, out of stock, on the way', () => {
    tx((d) => {
      const res = reservedMap(d);
      const low = viewRows(d, EMPTY_STOCK_FILTERS, res, 'low', {}, {});
      expect(low.every((r) => r.min != null && r.qty < r.min)).toBe(true);
      const out = viewRows(d, EMPTY_STOCK_FILTERS, res, 'out', {}, {});
      expect(out.every((r) => r.qty <= 0)).toBe(true);
      stock(d, 'R07', W3, 10);
      createTransfer(d, ctx, { fromWh: W3, toWh: W1, lines: [{ productId: 'R07', qty: 4 }] });
      const tr = transitMap(d);
      expect(tr['W1|R07']).toBe(4);
      const rows = viewRows(d, EMPTY_STOCK_FILTERS, res, 'transit', tr, {});
      expect(rows.map((r) => `${r.w!.id}|${r.p.id}`)).toEqual(Object.keys(tr).sort((a, b) => d.products.find((p) => p.id === a.split('|')[1])!.name.localeCompare(d.products.find((p) => p.id === b.split('|')[1])!.name)));
      expect(viewRows(d, { ...EMPTY_STOCK_FILTERS, warehouse: W3 }, res, 'transit', tr, {}).some((r) => r.p.id === 'R07')).toBe(false);
    });
  });
  it('expiring takes lots that expired or expire within 7 days, and nothing later', () => {
    tx((d) => {
      const now = new Date('2026-11-13T10:00:00Z');
      const pid = d.products.find((p) => p.kind !== 'menu')!.id;
      adjustLot(d, pid, '2026-11-15', 'SOON'); adjustLot(d, pid, '2027-03-01', 'LATER');
      const m = expiringMap(d, now);
      expect(m[`W1|${pid}`]?.slice(0, 10)).toBe('2026-11-15');
      const ex = viewRows(d, EMPTY_STOCK_FILTERS, reservedMap(d), 'expiring', {}, m);
      expect(ex.some((r) => r.p.id === pid && r.w!.id === W1)).toBe(true);
    });
  });
  it('helpers: status, level bar, where the item is, the other warehouse, notes in words', () => {
    expect(rowStatus({ qty: 0 })).toBe('out');
    expect(rowStatus({ qty: 2, min: 5 })).toBe('low');
    expect(rowStatus({ qty: 5, min: 5 })).toBe('ok');
    expect(levelFill(5, 2, 10)).toBe(0.5);
    expect(levelFill(5, 5)).toBe(0.5);
    expect(levelFill(5)).toBeNull();
    tx((d) => {
      stock(d, 'R07', W3, 500);
      expect(bestWarehouse(d, 'R07')).toBe(W3);
      expect(bestWarehouse(d, 'R07', W1)).toBe(W1);
      expect(otherWarehouse(d, W1)).not.toBe(W1);
    });
    expect(stockNote(T, 'Counted 9 kg (system 12) · shelf')).toBe('Counted 9 kg (system 12) · shelf');
    expect(stockNote((s, v) => (s === 'Counted {q} {u} (system {s})' ? `นับได้ ${v!.q} ${v!.u} (ในระบบ ${v!.s})` : s), 'Counted 9 kg (system 12)')).toBe('นับได้ 9 kg (ในระบบ 12)');
    expect(stockNote(T, 'Count CNT-000004')).toBe('Count sheet CNT-000004');
    expect(stockNote(T, 'typed by a person')).toBe('typed by a person');
  });
});

/** A receipt with a lot and an expiry, the way a goods receipt records one. */
function adjustLot(d: DB, pid: string, expiry: string, lot: string) { adjustStock(d, ctx, { productId: pid, warehouseId: W1, qty: 3, reason: 'lot test', kind: 'adjust', lot, expiry }); }
