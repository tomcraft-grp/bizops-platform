// Ledger queue → the accounting ledger on THIS device, without pressing "Post all that are ready".
// The general ledger lives on each device (IndexedDB), so only the device chosen for accounting posts automatically: the
// switch is kept in that device's own books (org.glAutoPost). Elsewhere nothing happens, as before.
// Same steps as the button: oldest first, a row waits for the one it depends on, a row that cannot be posted yet (no account
// mapped, quantity of bought stock unreadable) is left for a person, and the first failure stops the run until the next one.
// Posting is idempotent on the device (the journal is found by its queue id), so a run cut short is finished by the next run.
import { useEffect } from 'react';
import { act, useStore } from '../domain/store';
import type { DB } from '../domain/types';
import { planFinanceRow, postFinanceRow, type StockReceiveOpts } from '../domain/financeLedger';
import { claimQuantities } from '../expenses/api';
import { walletAdmin, type GlRow } from './api';

/** the expense claim behind a row that buys stock (its quantity is read from the claim) */
export const stockClaimOf = (row: GlRow): string | null => {
  const dt = row.detail ?? {};
  return row.event_type === 'EXPENSE_PAYMENT' && dt.treatment === 'inventory' && typeof dt.sku_code === 'string' && dt.sku_code && typeof dt.claim_id === 'string' ? dt.claim_id : null;
};
/** where bought stock arrives on this device: the chosen warehouse, else the central one */
export const stockWarehouseOf = (db: DB): string =>
  (db.org.expenseWarehouseId && db.warehouses.some((w) => w.id === db.org.expenseWarehouseId) ? db.org.expenseWarehouseId : (db.warehouses.find((w) => w.kind === 'central') ?? db.warehouses[0])?.id) ?? '';

export interface AutoPostResult { posted: number; left: number; error?: string }
const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

let running: Promise<AutoPostResult> | null = null;

/** Post every row that is ready. One run at a time in this tab; another tab of this device waits its turn (Web Locks). */
export function autoPostReady(): Promise<AutoPostResult> {
  if (running) return running;
  const run = async (): Promise<AutoPostResult> => {
    const data = await walletAdmin.glQueue('pending', 300);
    const rows = [...data.items].sort((a, b) => a.seq - b.seq);
    const claims = [...new Set(rows.map(stockClaimOf).filter((x): x is string => !!x))];
    let qty: Record<string, number | null> | null = {};
    if (claims.length) qty = await claimQuantities(claims).catch(() => null);   // unreadable: those rows wait for a person
    const done = new Set<string>();
    let posted = 0;
    for (const row of rows) {
      if (row.blocked_by && !done.has(row.blocked_by.id)) continue;
      const claim = stockClaimOf(row);
      if (claim && qty === null) continue;
      const db = useStore.getState().db;
      if (!planFinanceRow(db, row, data.settings, {}).ok) continue;
      const receive: StockReceiveOpts = { warehouseId: stockWarehouseOf(db), qty: claim ? qty?.[claim] ?? null : null };
      let journalNo: string;
      try { journalNo = act((d, ctx) => postFinanceRow(d, ctx, row, data.settings, { receive }), { perm: 'accounting:create' }).journalNo; }
      catch (e) { return { posted, left: rows.length - posted, error: `${row.ref_no ?? row.event_type}: ${errText(e)}` }; }
      try { await walletAdmin.glMarkPosted(row.id, journalNo); }
      catch (e) { return { posted, left: rows.length - posted, error: `${journalNo}: ${errText(e)}` }; }
      posted++; done.add(row.id);
    }
    return { posted, left: rows.length - posted };
  };
  const locks = (navigator as Navigator & { locks?: { request: <T>(n: string, cb: () => Promise<T>) => Promise<T> } }).locks;
  running = (locks ? locks.request('tc.gl-auto-post', run) : run())
    .then((r) => { useStore.setState({ glAuto: { at: new Date().toISOString(), ...r } }); return r; },
      (e) => { const r = { posted: 0, left: -1, error: errText(e) }; useStore.setState({ glAuto: { at: new Date().toISOString(), ...r } }); return r; })
    .finally(() => { running = null; });
  return running;
}

/** On the accounting device: post when the app opens, when it comes back to the screen, and every 5 minutes. */
export function useGlAutoPost(on: boolean) {
  useEffect(() => {
    if (!on) return undefined;
    const go = () => { void autoPostReady(); };
    go();
    const i = setInterval(go, 5 * 60_000);
    const vis = () => { if (document.visibilityState === 'visible') go(); };
    document.addEventListener('visibilitychange', vis);
    return () => { clearInterval(i); document.removeEventListener('visibilitychange', vis); };
  }, [on]);
}
