// Customer debtors from the server (supabase/migrations/20261219120000_ar_debtors_credit.sql): one row per debtor across the two ledgers that hold real
// customer debt — opening balances carried forward (customers + ar_open_items) and the central ledger (finance_customers + finance_invoices).
// Every amount here comes from the server; this file only filters, sorts and adds up rows for the screen.
import { useCallback, useEffect, useState } from 'react';
import { rpc, ShopError } from '../shop/api';
import { DEMO_SEED } from '../domain/demo';
import { isMissingFunction } from './centralAr';
import { r2 } from '../lib/util';

export type DebtorKind = 'line_member' | 'store' | 'opening';
export interface Debtor {
  key: string; finance_customer_id: string | null; opening_customer_id: string | null;
  code: string; opening_code: string | null; name: string; phone: string | null; has_line: boolean; kind: DebtorKind;
  credit_allowed: boolean; credit_limit: number | null; credit_days: number; credit_status: 'active' | 'suspended' | null; credit_note: string | null; credit_updated_at: string | null;
  opening_balance: number; opening_received: number; opening_left: number; opening_items: number;
  credit_sales: number; central_paid: number; central_outstanding: number; confirmed_pending: number; open_invoices: number; overdue: number;
  outstanding: number; payments: number; available_credit: number | null; over_limit: boolean;
  age_0_30: number; age_31_60: number; age_61_90: number; age_90_plus: number; age_unknown: number;
  oldest_open_date: string | null; last_payment_date: string | null; last_activity_date: string | null;
}
export type HistoryKind = 'opening' | 'opening_receipt' | 'opening_receipt_voided' | 'invoice' | 'invoice_cancelled' | 'payment' | 'payment_reversed';
export interface HistoryLine { date: string | null; kind: HistoryKind; ref: string; description: string; debit: number; credit: number; info: number | null; method: string | null }
export interface CreditTerms { allowed: boolean; limit: number | null; days: number; status: 'active' | 'suspended'; note: string; reason: string }

const NUMS: (keyof Debtor)[] = ['credit_limit', 'opening_balance', 'opening_received', 'opening_left', 'credit_sales', 'central_paid', 'central_outstanding', 'confirmed_pending', 'overdue',
  'outstanding', 'payments', 'available_credit', 'age_0_30', 'age_31_60', 'age_61_90', 'age_90_plus', 'age_unknown'];
/** numeric(14,2) arrives as a number or a string; null stays null (no limit / no available credit) */
export function toDebtor(raw: Record<string, unknown>): Debtor {
  const d = { ...raw } as Record<string, unknown>;
  for (const k of NUMS) d[k] = d[k] == null ? (k === 'credit_limit' || k === 'available_credit' ? null : 0) : Number(d[k]);
  for (const k of ['credit_days', 'opening_items', 'open_invoices'] as const) d[k] = Number(d[k] ?? 0);
  return d as unknown as Debtor;
}
const toLine = (x: Record<string, unknown>): HistoryLine => ({ ...(x as unknown as HistoryLine), debit: Number(x.debit ?? 0), credit: Number(x.credit ?? 0), info: x.info == null ? null : Number(x.info) });

export const debtorsApi = {
  overview: async () => (await rpc<Record<string, unknown>[]>('ar_debtor_overview')).map(toDebtor),
  history: async (d: Pick<Debtor, 'finance_customer_id' | 'opening_customer_id'>) =>
    (await rpc<Record<string, unknown>[]>('ar_debtor_history', { p_customer: d.finance_customer_id, p_opening: d.finance_customer_id ? null : d.opening_customer_id })).map(toLine),
  setTerms: async (customerId: string, t: CreditTerms) => toDebtor(await rpc<Record<string, unknown>>('ar_set_credit_terms', {
    p_customer: customerId, p_allowed: t.allowed, p_limit: t.limit, p_days: t.days, p_status: t.status, p_note: t.note.trim() || null, p_reason: t.reason.trim() })),
  linkOpening: async (openingId: string, p: { customerId?: string | null; create?: boolean; phone?: string; reason?: string }) => toDebtor(await rpc<Record<string, unknown>>('ar_link_opening_customer', {
    p_opening: openingId, p_customer: p.customerId ?? null, p_create: !!p.create, p_phone: p.phone?.trim() || null, p_reason: p.reason?.trim() || null })),
};

// ---------------------------------------------------------------------------------------------- the list
export type DebtorsState = { status: 'loading' } | { status: 'unavailable' } | { status: 'error'; message: string } | { status: 'ready'; rows: Debtor[] };
/** unavailable = the demo, a database without the migration, or a session without a finance role: the page then shows the device's own receivables only */
export function useDebtors() {
  const [state, setState] = useState<DebtorsState>(DEMO_SEED ? { status: 'unavailable' } : { status: 'loading' });
  const load = useCallback(async (quiet = false) => {
    if (DEMO_SEED) return;
    if (!quiet) setState({ status: 'loading' });
    try { setState({ status: 'ready', rows: await debtorsApi.overview() }); }
    catch (e) {
      if (isMissingFunction(e) || (e instanceof ShopError && e.code === 'FORBIDDEN') || /not allowed/i.test((e as Error)?.message ?? '')) setState({ status: 'unavailable' });
      else setState({ status: 'error', message: (e as Error)?.message || 'Could not load the debtors.' });
    }
  }, []);
  useEffect(() => { void load(); }, [load]);
  return { state, reload: load };
}

export type ShowFilter = 'owing' | 'all';
export type CreditFilter = 'any' | 'allowed' | 'not_allowed';
export type StatusFilter = 'any' | 'active' | 'suspended' | 'over_limit' | 'overdue';
export interface DebtorFilter { q: string; show: ShowFilter; credit: CreditFilter; status: StatusFilter }
export const OWING = 0.004;

/** Owing customers by default; a search, or "all", also finds customers who owe nothing (credit customers with a zero balance stay findable). */
export function filterDebtors(rows: Debtor[], f: DebtorFilter): Debtor[] {
  const q = f.q.trim().toLowerCase();
  return rows.filter((d) => {
    if (f.show === 'owing' && !q && d.outstanding <= OWING) return false;
    if (q && ![d.name, d.code, d.opening_code ?? '', d.phone ?? ''].some((s) => s.toLowerCase().includes(q))) return false;
    if (f.credit === 'allowed' && !d.credit_allowed) return false;
    if (f.credit === 'not_allowed' && d.credit_allowed) return false;
    if (f.status === 'active' && !(d.credit_allowed && d.credit_status === 'active')) return false;
    if (f.status === 'suspended' && d.credit_status !== 'suspended') return false;
    if (f.status === 'over_limit' && !d.over_limit) return false;
    if (f.status === 'overdue' && !(d.overdue > OWING)) return false;
    return true;
  });
}

export function debtorTotals(rows: Debtor[]) {
  const owing = rows.filter((d) => d.outstanding > OWING);
  return {
    outstanding: r2(rows.reduce((s, d) => s + d.outstanding, 0)),
    customers: owing.length,
    opening: r2(rows.reduce((s, d) => s + d.opening_left, 0)),
    central: r2(rows.reduce((s, d) => s + d.central_outstanding, 0)),
    overdue: r2(rows.reduce((s, d) => s + d.overdue, 0)),
    overLimit: rows.filter((d) => d.over_limit).length,
    /** owing without being allowed credit (opening balances from before, unpaid online orders): shown, never hidden */
    owingWithoutCredit: owing.filter((d) => !d.credit_allowed).length,
  };
}

/** What a debtor is, in one word for the list: the account status the brief asks for. */
export type AccountStatus = 'over_limit' | 'suspended' | 'overdue' | 'owing' | 'paid_up';
export function accountStatus(d: Debtor): AccountStatus {
  if (d.over_limit) return 'over_limit';
  if (d.credit_status === 'suspended') return 'suspended';
  if (d.overdue > OWING) return 'overdue';
  return d.outstanding > OWING ? 'owing' : 'paid_up';
}

/** The statement with a running balance (only debit/credit move it; voided, cancelled and reversed lines are shown with their amount as information). */
export function runningBalance(lines: HistoryLine[]): (HistoryLine & { balance: number })[] {
  let b = 0;
  return lines.map((l) => { b = r2(b + l.debit - l.credit); return { ...l, balance: b }; });
}

/** Validate the credit form before sending (the server checks the same and more). Returns English problems for t(). */
export function creditProblems(t: { allowed: boolean; limit: string; days: string; reason: string }, changed: boolean): string[] {
  const p: string[] = [];
  if (t.limit.trim() !== '') { const n = Number(t.limit); if (!(n >= 0) || Math.round(n * 100) !== n * 100) p.push('The credit limit must be 0 or more, in baht and satang (or empty for no limit).'); }
  const days = Number(t.days);
  if (!Number.isInteger(days) || days < 0 || days > 365) p.push('Payment terms are 0 to 365 days.');
  if (changed && t.reason.trim().length < 3) p.push('Say why the credit terms change (at least 3 characters).');
  return p;
}
