// Inventory page, the easy version: pure helpers (status cards, "on the way", "expiring", sensible defaults, words for movement types).
// Everything is computed from the in-browser ledger, so the number on a card is always the length of the list it opens.
import type { DB, ID, MoveType, Product } from '../domain/types';
import { bkey, lotsFor } from '../domain/inventory';
import { buildStockRows, productMatches, type StockFilters, type StockRow } from '../domain/stockFilters';
import { r3 } from '../lib/util';

export type StockView = 'all' | 'low' | 'out' | 'transit' | 'expiring';
export const STOCK_VIEWS: { id: StockView; label: string }[] = [
  { id: 'all', label: 'All items' },
  { id: 'low', label: 'Reorder now' },
  { id: 'out', label: 'Out of stock' },
  { id: 'transit', label: 'On the way' },
  { id: 'expiring', label: 'Expiring' },
];
export const EXPIRING_DAYS = 7;

/** Movement types in words (the ledger keeps the codes). */
export const MOVE_LABEL: Record<MoveType, string> = {
  receipt: 'Received', sale: 'Sold', backflush: 'Used by a recipe', adjust: 'Adjusted', count: 'Counted', transfer_out: 'Moved out', transfer_in: 'Moved in',
  prod_issue: 'Used in production', prod_output: 'Produced', waste: 'Waste', return_in: 'Customer return', return_out: 'Returned to supplier', opening: 'Opening stock',
};
export const MOVE_TONE: Record<MoveType, 'good' | 'bad' | 'info' | 'warn' | ''> = {
  receipt: 'good', sale: '', backflush: '', adjust: 'warn', count: 'warn', transfer_out: 'info', transfer_in: 'info', prod_issue: '', prod_output: 'good', waste: 'bad', return_in: 'good', return_out: 'bad', opening: '',
};

/** Quick reasons offered as chips, per kind of adjustment. */
export const REASONS: Record<'count' | 'waste' | 'adjust', string[]> = {
  count: ['Shelf count', 'Monthly count', 'Counted wrong before'],
  waste: ['Expired', 'Damaged', 'Spilled or broken', 'Used in the shop', 'Tasting / sample'],
  adjust: ['Opening stock', 'Found more', 'Lost', 'Recorded wrong before', 'Gift from a supplier'],
};

/** What is still travelling to each warehouse: key bkey(toWh, productId) → quantity. */
export function transitMap(d: Pick<DB, 'transfers'>): Record<string, number> {
  const out: Record<string, number> = {};
  for (const t of d.transfers) {
    if (t.status !== 'in_transit' && t.status !== 'partial') continue;
    for (const l of t.lines) {
      const q = r3(l.qty - l.receivedQty - (l.shortClosed || 0));
      if (q > 0.0005) { const k = bkey(t.toWh, l.productId); out[k] = r3((out[k] || 0) + q); }
    }
  }
  return out;
}

/** Lots that have expired or expire within `days`: key bkey(wh, productId) → the nearest expiry. */
export function expiringMap(d: DB, now: Date, days = EXPIRING_DAYS): Record<string, string> {
  const limit = new Date(now.getTime() + days * 86_400_000).toISOString().slice(0, 10);
  const out: Record<string, string> = {};
  for (const l of lotsFor(d)) {
    if (!l.expiry || l.expiry.slice(0, 10) > limit) continue;
    const k = bkey(l.warehouseId, l.productId);
    if (!out[k] || l.expiry < out[k]) out[k] = l.expiry;
  }
  return out;
}

export type RowStatus = 'out' | 'low' | 'ok';
export const rowStatus = (r: Pick<StockRow, 'qty' | 'min'>): RowStatus => (r.qty <= 0 ? 'out' : r.min != null && r.qty < r.min ? 'low' : 'ok');

/** The rows of one card, with the filters of the panel (search, warehouse, kind, …) applied. */
export function viewRows(d: DB, f: StockFilters, reserved: Record<string, number>, view: StockView, transit: Record<string, number>, expiring: Record<string, string>): StockRow[] {
  if (view === 'low') return buildStockRows(d, { ...f, low: true }, reserved);
  // items still sold that have nothing left (switched-off items are only listed when the status filter asks for them)
  if (view === 'out') return buildStockRows(d, { ...f, stock: 'out', status: f.status || 'active' }, reserved);
  if (view === 'expiring') return buildStockRows(d, f, reserved).filter((r) => r.w && expiring[bkey(r.w.id, r.p.id)]);
  if (view === 'transit') {
    const out: StockRow[] = [];
    for (const k of Object.keys(transit)) {
      const [wh, pid] = k.split('|');
      if (f.warehouse && f.warehouse !== wh) continue;
      const p = d.products.find((x) => x.id === pid), w = d.warehouses.find((x) => x.id === wh);
      if (!p || !w || !productMatches(p, f)) continue;
      const b = d.balances[k], lv = p.levels[wh];
      out.push({ p, w, qty: b?.qty ?? 0, value: b?.value ?? 0, res: reserved[k] || 0, min: lv?.min, max: lv?.max });
    }
    return out.sort((a, b) => a.p.name.localeCompare(b.p.name));
  }
  return buildStockRows(d, f, reserved);
}

/** Where an item most likely is: the warehouse holding most of it, else the first warehouse. */
export function bestWarehouse(d: Pick<DB, 'warehouses' | 'balances'>, productId: ID | undefined, prefer?: ID): ID {
  if (prefer && d.warehouses.some((w) => w.id === prefer)) return prefer;
  let best = d.warehouses[0]?.id ?? '', most = 0;
  if (productId) for (const w of d.warehouses) { const q = d.balances[bkey(w.id, productId)]?.qty ?? 0; if (q > most) { most = q; best = w.id; } }
  return best;
}
/** The other warehouse for a move: the first one that is not `from`. */
export const otherWarehouse = (d: Pick<DB, 'warehouses'>, from: ID) => d.warehouses.find((w) => w.id !== from)?.id ?? from;

/** Stock of an item in every warehouse (for the item card). */
export function perWarehouse(d: DB, p: Product, reserved: Record<string, number>, transit: Record<string, number>) {
  return d.warehouses.map((w) => {
    const k = bkey(w.id, p.id), b = d.balances[k], lv = p.levels[w.id];
    const qty = b?.qty ?? 0, res = reserved[k] || 0;
    return { w, qty, res, avail: r3(qty - res), transit: transit[k] || 0, min: lv?.min, max: lv?.max, value: b?.value ?? 0 };
  });
}

/** Fill of the level bar, 0..1, against max (or 2 × min when only a minimum is kept). */
export function levelFill(qty: number, min?: number, max?: number): number | null {
  const top = max && max > 0 ? max : min && min > 0 ? min * 2 : 0;
  if (!top) return null;
  return Math.max(0, Math.min(1, qty / top));
}

type Tr = (s: string, v?: Record<string, string | number>) => string;
const COUNTED = /^Counted (-?[\d.]+) (\S+) \(system (-?[\d.]+)\)(?: · ([\s\S]*))?$/;
const COUNT_SHEET = /^Count (CNT-\S+)$/;
/** Notes the system wrote, in the language of the screen; whatever a person typed stays as it is. */
export function stockNote(T: Tr, s: string, engine: (T: Tr, s: string) => string = (_t, x) => x): string {
  const c = COUNTED.exec(s);
  if (c) return T('Counted {q} {u} (system {s})', { q: c[1], u: c[2], s: c[3] }) + (c[4] ? ` · ${c[4]}` : '');
  const k = COUNT_SHEET.exec(s);
  if (k) return T('Count sheet {no}', { no: k[1] });
  return engine(T, s);
}
