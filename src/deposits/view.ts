// Pure helpers of the goods deposit screens (no React; unit-tested in tests/unit/goodsDeposits.test.ts). The server decides and checks; these only shape what is shown and sent.
import type { DepositLine, DepositPickup, GoodsDeposit, NewLine, PickupItem } from './api';

// ------------------------------------------------------------------------------------------------ pick-ups (20261217100000)
// A database without the pick-ups migration sends no qty_out / left / pickups: that reads as "nothing picked up yet".
const r2 = (n: number) => Math.round(n * 100) / 100;
/** At most 2 decimals, as the database keeps them ("1.1" is fine although 1.1 * 100 is 110.00000000000001 in floating point). */
export const twoDecimals = (q: number): boolean => Math.abs(q * 100 - Math.round(q * 100)) < 1e-6;
/** How much of a line has been picked up. */
export const outOf = (l: Pick<DepositLine, 'qty' | 'qty_out'>): number => r2(Number(l.qty_out ?? 0));
/** How much of a line is still kept by the shop. */
export const leftOf = (l: Pick<DepositLine, 'qty' | 'qty_out' | 'left'>): number => r2(l.left != null ? Number(l.left) : Number(l.qty) - outOf(l));
export const pickupsOf = (d: Pick<GoodsDeposit, 'pickups'>): DepositPickup[] => d.pickups ?? [];
/** Something of this deposit has been picked up already. */
export const anyPickedUp = (d: Pick<GoodsDeposit, 'lines'>): boolean => d.lines.some((l) => outOf(l) > 0);
/** The lines as they are now: for a kept deposit with pick-ups, what is left (lines with nothing left are dropped); otherwise as deposited. */
export const linesNow = (d: Pick<GoodsDeposit, 'lines' | 'status'>): Pick<DepositLine, 'item_name' | 'qty' | 'unit'>[] =>
  d.status === 'active' && anyPickedUp(d) ? d.lines.filter((l) => leftOf(l) > 0).map((l) => ({ item_name: l.item_name, unit: l.unit, qty: leftOf(l) })) : d.lines;

export type PickupProblem = 'none' | 'qty' | 'too_much';
/**
 * The pick-up form as typed (one box per line of the deposit, keyed by line_no; empty = not taken now) to what is sent. Checked the way the server will:
 * a number above 0 with at most 2 decimals, never more than what is left. Returns the items, or the first problem and its line_no.
 */
export function pickupToLines(lines: Pick<DepositLine, 'line_no' | 'qty' | 'qty_out' | 'left'>[], typed: Record<number, string>):
  { ok: true; lines: PickupItem[] } | { ok: false; problem: PickupProblem; line?: number } {
  const out: PickupItem[] = [];
  for (const l of lines) {
    const s = (typed[l.line_no] ?? '').trim().replace(/,/g, '');
    if (!s) continue;
    const q = Number(s);
    if (!Number.isFinite(q) || q < 0 || !twoDecimals(q)) return { ok: false, problem: 'qty', line: l.line_no };
    if (q === 0) continue;
    if (q > leftOf(l)) return { ok: false, problem: 'too_much', line: l.line_no };
    out.push({ line_no: l.line_no, qty: q });
  }
  return out.length ? { ok: true, lines: out } : { ok: false, problem: 'none' };
}
/** The pick-up form filled with everything that is left (the "all" button). */
export const everythingLeft = (lines: Pick<DepositLine, 'line_no' | 'qty' | 'qty_out' | 'left'>[]): Record<number, string> =>
  Object.fromEntries(lines.filter((l) => leftOf(l) > 0).map((l) => [l.line_no, String(leftOf(l))]));
/** After this pick-up nothing would be left (the deposit then ends by itself). */
export const takesEverything = (lines: Pick<DepositLine, 'line_no' | 'qty' | 'qty_out' | 'left'>[], items: PickupItem[]): boolean =>
  lines.every((l) => r2(leftOf(l) - (items.find((i) => i.line_no === l.line_no)?.qty ?? 0)) <= 0);

/** "2 แพ็ค" / "2.5": a quantity without needless decimals, with its unit when there is one. */
export const qtyText = (qty: number, unit: string | null | undefined): string => {
  const n = Number(qty); const v = Number.isInteger(n) ? String(n) : n.toFixed(2).replace(/0+$/, '').replace(/\.$/, '');
  return unit ? `${v} ${unit}` : v;
};
/** One line per item: "น้ำดื่ม × 10 แพ็ค". */
export const lineText = (l: Pick<DepositLine, 'item_name' | 'qty' | 'unit'>): string => `${l.item_name} × ${qtyText(l.qty, l.unit)}`;
/** A short summary of the items for a list row: the first two, then "+N". */
export function itemsSummary(lines: Pick<DepositLine, 'item_name' | 'qty' | 'unit'>[], more: (n: number) => string = (n) => `+${n}`): string {
  const head = lines.slice(0, 2).map(lineText).join(', ');
  return lines.length > 2 ? `${head} ${more(lines.length - 2)}` : head;
}

/** A row of the "new deposit" form as typed. */
export interface DraftLine { sku: string; name: string; qty: string; unit: string }
export const emptyDraft = (): DraftLine => ({ sku: '', name: '', qty: '', unit: '' });
const isBlank = (d: DraftLine) => !d.sku && !d.name.trim() && !d.qty.trim() && !d.unit.trim();
export type DraftProblem = 'no_customer' | 'no_items' | 'item_name' | 'item_qty';
/**
 * Checks the form the way the server will, so the person sees what to fix before sending. Empty rows are ignored (the grid keeps a waiting empty row).
 * Returns the lines to send, or the first problem and the row it is on (0-based among all rows).
 */
export function draftToLines(customer: string, rows: DraftLine[]): { ok: true; lines: NewLine[] } | { ok: false; problem: DraftProblem; row?: number } {
  if (!customer) return { ok: false, problem: 'no_customer' };
  const lines: NewLine[] = [];
  for (let i = 0; i < rows.length; i++) {
    const d = rows[i]; if (isBlank(d)) continue;
    if (!d.sku && !d.name.trim()) return { ok: false, problem: 'item_name', row: i };
    const q = Number(d.qty.trim().replace(/,/g, ''));
    if (!d.qty.trim() || !Number.isFinite(q) || q <= 0 || q > 100000 || !twoDecimals(q)) return { ok: false, problem: 'item_qty', row: i };
    lines.push({ sku_code: d.sku || null, item_name: d.name.trim() || null, qty: q, unit: d.unit.trim() || null });
  }
  return lines.length ? { ok: true, lines } : { ok: false, problem: 'no_items' };
}
