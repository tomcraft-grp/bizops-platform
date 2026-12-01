// Money moved on this device that the central bank / cash books must also hold (migrations 20261202100000, 20261202110000): a supplier paid
// from a bank account or a cash wallet (Purchasing) and a transfer / QR taken at the POS into a bank account. Each carries a key made once on this device, so sending it again
// after a lost connection never moves the money twice; a cancelled payment / voided receipt takes its movement back.
// The work list is pure (tested); sending goes through finance_bank_device_* or finance_cash_device_*.
import { useEffect } from 'react';
import { supabase } from '../lib/supabase';
import { act, useStore } from '../domain/store';
import type { BankSync, DB, ID } from '../domain/types';

export type BankDoc = 'supplierPayments' | 'receipts';
export type Book = 'bank' | 'cash';
export interface BankTask { doc: BankDoc; book: Book; id: ID; no: string; kind: 'SUPPLIER_PAYMENT' | 'POS_RECEIPT'; action: 'send' | 'undo'; amount: number; day: string; note: string; reason?: string; sync: BankSync }

/** yyyy-mm-dd of an instant in Bangkok (the day the money moved). */
export const bangkokDay = (iso: string) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Bangkok', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iso));

/** What still has to reach the bank book: movements not sent (or failed), and cancellations not taken back yet. Oldest first. */
export function bankTasks(d: DB): BankTask[] {
  const out: BankTask[] = [];
  for (const p of d.supplierPayments) {
    for (const book of ['bank', 'cash'] as const) {
      const s = p[book]; if (!s) continue;
      const sup = d.suppliers.find((x) => x.id === p.supplierId)?.name ?? '';
      const base = { doc: 'supplierPayments' as const, book, id: p.id, no: p.no, kind: 'SUPPLIER_PAYMENT' as const, amount: p.amount, day: bangkokDay(p.ts), note: sup, sync: s };
      if (p.reversal) { if (s.undo !== 'done') out.push({ ...base, action: 'undo', reason: p.reversal.reason }); }
      else if (s.state === 'pending' || s.state === 'failed') out.push({ ...base, action: 'send' });
    }
  }
  for (const r of d.receipts) {
    const s = r.bank; if (!s) continue;
    const base = { doc: 'receipts' as const, book: 'bank' as const, id: r.id, no: r.no, kind: 'POS_RECEIPT' as const, amount: r.amount, day: bangkokDay(r.ts), note: r.reference ?? '', sync: s };
    if (r.status === 'void') { if (s.undo !== 'done') out.push({ ...base, action: 'undo', reason: r.voidReason || 'Receipt voided' }); }
    else if (s.state === 'pending' || s.state === 'failed') out.push({ ...base, action: 'send' });
  }
  return out;
}
/** How many movements of this device are not in the bank / cash book yet (for a badge). */
export const bankUnsent = (d: DB) => bankTasks(d).length;

const setSync = (doc: BankDoc, book: Book, id: ID, patch: Partial<BankSync>) => act((d) => {
  const x = (d[doc] as { id: ID; bank?: BankSync; cash?: BankSync }[]).find((y) => y.id === id);
  const s = x?.[book]; if (s) Object.assign(s, patch);
});
const errText = (e: unknown) => (e && typeof e === 'object' && 'message' in e ? String((e as { message: unknown }).message) : String(e));

let running: Promise<{ done: number; failed: number }> | null = null;
/** Sends everything waiting, one at a time. A second call while one runs waits for it. Never throws: failures stay on the document. */
export function syncBank(): Promise<{ done: number; failed: number }> {
  if (running) return running;
  running = (async () => {
    let done = 0, failed = 0;
    for (const t of bankTasks(useStore.getState().db)) {
      try {
        if (t.action === 'send') {
          const args = { p_kind: t.kind, p_amount: t.amount, p_date: t.day, p_ref_no: t.no, p_key: t.sync.key, p_note: t.note || null };
          const r = t.book === 'cash' ? await supabase.rpc('finance_cash_device_move', { p_wallet: t.sync.bankId, ...args }) : await supabase.rpc('finance_bank_device_move', { p_bank: t.sync.bankId, ...args });
          if (r.error) throw r.error;
          setSync(t.doc, t.book, t.id, { state: 'done', txnNo: String((r.data as { txn_no?: string } | null)?.txn_no ?? ''), error: undefined });
        } else {
          const r = await supabase.rpc(t.book === 'cash' ? 'finance_cash_device_reverse' : 'finance_bank_device_reverse', { p_key: t.sync.key, p_reason: (t.reason ?? '').padEnd(5, '.') });
          if (r.error) throw r.error;
          const res = (r.data as { result?: string } | null)?.result;
          // never reached the book: nothing to take back, and it must not be sent any more
          setSync(t.doc, t.book, t.id, res === 'not_found' ? { undo: 'done', state: 'skipped', undoError: undefined } : { undo: 'done', state: 'done', undoError: undefined });
        }
        done++;
      } catch (e) {
        failed++;
        setSync(t.doc, t.book, t.id, t.action === 'send' ? { state: 'failed', error: errText(e) } : { undo: 'failed', undoError: errText(e) });
      }
    }
    return { done, failed };
  })().finally(() => { running = null; });
  return running;
}

/** While signed in: send what waits when the app opens, when the tab comes back, and every 5 minutes (quietly; failures stay on the documents). */
export function useBankSync(on: boolean) {
  useEffect(() => {
    if (!on) return undefined;
    const go = () => { if (bankUnsent(useStore.getState().db)) void syncBank(); };
    go();
    const i = setInterval(go, 5 * 60_000);
    const vis = () => { if (document.visibilityState === 'visible') go(); };
    document.addEventListener('visibilitychange', vis);
    return () => { clearInterval(i); document.removeEventListener('visibilitychange', vis); };
  }, [on]);
}
