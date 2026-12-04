// Pure helpers of the goods deposit screens (no React; unit-tested in tests/unit/goodsDeposits.test.ts). The server decides and checks; these only shape what is shown and sent.
import type { DepositLine, NewLine } from './api';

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
    if (!d.qty.trim() || !Number.isFinite(q) || q <= 0 || q > 100000 || Math.round(q * 100) !== q * 100) return { ok: false, problem: 'item_qty', row: i };
    lines.push({ sku_code: d.sku || null, item_name: d.name.trim() || null, qty: q, unit: d.unit.trim() || null });
  }
  return lines.length ? { ok: true, lines } : { ok: false, problem: 'no_items' };
}
