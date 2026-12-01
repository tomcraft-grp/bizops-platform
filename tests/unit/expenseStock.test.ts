// Stock bought as a daily expense arrives in a warehouse when the accounting device posts its queue row (src/domain/financeLedger.ts).
import { describe, expect, it } from 'vitest';
import { ctx, tx, expectIntegrity } from '../helpers';
import { EXPENSE_STOCK_REF, expenseStockPlan, postFinanceRow, type FinanceQueueRow } from '../../src/domain/financeLedger';
import { getBal } from '../../src/domain/inventory';
import { resolveRole } from '../../src/finance/moneyMap';
import { r2 } from '../../src/lib/util';
import type { DB } from '../../src/domain/types';

const S = { invoice_vat_mode: 'none' as const, vat_rate: 7 };
const W3 = 'W3';
const material = (d: DB) => d.products.find((p) => p.kind === 'material')!;
/** an EXPENSE_PAYMENT row as expense_post_one queues it: Dr stock (+ input VAT) / Cr cash */
const pay = (d: DB, id: string, amount: number, o: { vat?: number; treatment?: string; sku?: string | null } = {}): FinanceQueueRow => {
  const vat = o.vat ?? 0;
  return {
    id, event_type: 'EXPENSE_PAYMENT', ref_no: 'EXP-2026-000020', event_date: ctx.now, amount,
    plan: [{ side: 'dr', role: 'inv_materials', amount: r2(amount - vat) }, ...(vat ? [{ side: 'dr' as const, role: 'input_vat', amount: vat }] : []), { side: 'cr', role: 'cash', amount }],
    detail: { expense_no: 'EXP-2026-000020', description: 'Green beans', vat, paid_from: 'cash', treatment: o.treatment ?? 'inventory', sku_code: o.sku === undefined ? material(d).sku : o.sku, claim_id: 'claim-1' },
  };
};
const reversal = (orig: FinanceQueueRow, id: string): FinanceQueueRow => ({
  ...orig, id, event_type: 'EXPENSE_REVERSAL', plan: orig.plan.map((l) => ({ ...l, side: l.side === 'dr' ? 'cr' : 'dr' })), depends_on: orig.id,
  detail: { ...orig.detail, reverses_queue_id: orig.id, reason: 'Wrong supplier invoice' },
});
const invGl = (d: DB) => { const code = resolveRole(d, 'inv_materials').code; return r2(d.journals.flatMap((j) => j.lines).filter((l) => l.account === code).reduce((s, l) => s + l.debit - l.credit, 0)); };

describe('stock bought as an expense', () => {
  it('posting receives the quantity into the warehouse at the value debited to inventory; stock and the inventory account move together; posting again receives nothing twice', () => {
    tx((d) => {
      const p = material(d), q0 = getBal(d, W3, p.id).qty, v0 = getBal(d, W3, p.id).value, gl0 = invGl(d);
      const row = pay(d, 'q-1', 1070, { vat: 70 });
      const r = postFinanceRow(d, ctx, row, S, { receive: { warehouseId: W3, qty: 4 } });
      expect(r.received).toMatchObject({ productId: p.id, qty: 4, warehouseId: W3, value: 1000 });
      expect(getBal(d, W3, p.id).qty).toBe(q0 + 4);
      expect(r2(getBal(d, W3, p.id).value - v0)).toBe(1000);                      // net of the claimable VAT
      expect(r2(invGl(d) - gl0)).toBe(1000);
      const m = d.movements[d.movements.length - 1];
      expect(m).toMatchObject({ type: 'receipt', refType: EXPENSE_STOCK_REF, refId: 'q-1', qty: 4, value: 1000 });
      expect(postFinanceRow(d, ctx, row, S, { receive: { warehouseId: W3, qty: 4 } }).already).toBe(true);
      expect(getBal(d, W3, p.id).qty).toBe(q0 + 4);
      expectIntegrity(d);
    });
  });
  it('a reversal takes the same quantity and value out again, even when part of it was used since', () => {
    tx((d) => {
      const p = material(d), q0 = getBal(d, W3, p.id).qty, v0 = getBal(d, W3, p.id).value, gl0 = invGl(d);
      const row = pay(d, 'q-2', 500);
      postFinanceRow(d, ctx, row, S, { receive: { warehouseId: W3, qty: 2 } });
      postFinanceRow(d, ctx, reversal(row, 'q-2r'), S);
      expect(getBal(d, W3, p.id).qty).toBe(q0);
      expect(r2(getBal(d, W3, p.id).value)).toBe(r2(v0));
      expect(invGl(d)).toBe(gl0);
      expect(d.movements[d.movements.length - 1]).toMatchObject({ type: 'return_out', refType: EXPENSE_STOCK_REF, refId: 'q-2r', qty: -2, value: -500 });
      expectIntegrity(d);
    });
  });
  it('no quantity, a product this device does not have, or an expense that is not stock: the entry posts as before and nothing is received', () => {
    tx((d) => {
      const moves = d.movements.length;
      expect(postFinanceRow(d, ctx, pay(d, 'q-3', 100), S, { receive: { warehouseId: W3, qty: null } }).received).toBeNull();
      expect(postFinanceRow(d, ctx, pay(d, 'q-4', 100, { sku: 'FG-999999' }), S, { receive: { warehouseId: W3, qty: 1 } }).received).toBeNull();
      expect(postFinanceRow(d, ctx, pay(d, 'q-5', 100, { treatment: 'expense' }), S, { receive: { warehouseId: W3, qty: 1 } }).received).toBeNull();
      expect(postFinanceRow(d, ctx, pay(d, 'q-6', 100), S).received).toBeNull();          // an older screen that does not ask
      expect(d.movements.length).toBe(moves);
    });
  });
  it('the plan says what will happen, or why nothing will be received', () => {
    tx((d) => {
      const p = material(d);
      expect(expenseStockPlan(d, pay(d, 'a', 300), { warehouseId: W3, qty: 3 }).stock).toMatchObject({ productId: p.id, qty: 3, value: 300 });
      expect(expenseStockPlan(d, pay(d, 'a', 300), { warehouseId: W3, qty: 0 }).note).toMatch(/No quantity/);
      expect(expenseStockPlan(d, pay(d, 'a', 300, { sku: 'FG-999999' }), { warehouseId: W3, qty: 3 })).toMatchObject({ stock: null, vars: { sku: 'FG-999999' } });
      expect(expenseStockPlan(d, pay(d, 'a', 300), { warehouseId: 'NOPE', qty: 3 }).note).toMatch(/warehouse/);
      expect(expenseStockPlan(d, pay(d, 'a', 300, { treatment: 'expense' }), { warehouseId: W3, qty: 3 })).toEqual({ stock: null, note: null });
      expect(expenseStockPlan(d, pay(d, 'a', 300, { sku: null }), { warehouseId: W3, qty: 3 })).toEqual({ stock: null, note: null });
    });
  });
});
