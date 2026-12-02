// Pure helpers of the back-office Get Reward page (no React; unit-tested in tests/unit/getReward.test.ts). The database enforces every rule again; these decide what
// the form says before it asks, and turn a server refusal into a sentence. Texts are English source keys translated by lib/i18n.getreward.ts.
import { ShopError } from '../shop/api';
import type { AdminRedemption, AdminReward, RedemptionStatus, RewardPatch, RewardStatus, RewardType } from './getRewardApi';

export interface Msg { key: string; vars: Record<string, string | number> }
const msg = (key: string, vars: Record<string, string | number> = {}): Msg => ({ key, vars });

export const TYPE_LABEL: Record<RewardType, string> = {
  physical_product: 'Physical product', free_product: 'Free product', merchandise_gift: 'Merchandise / gift', discount_coupon: 'Discount coupon',
  special_promotion: 'Special promotion', custom: 'Custom reward',
};
export const STATUS_LABEL: Record<RedemptionStatus, string> = {
  pending: 'Pending', approved: 'Approved', preparing: 'Preparing', ready: 'Ready for pickup', completed: 'Completed', rejected: 'Rejected', cancelled: 'Cancelled',
};
export const statusTone = (s: RedemptionStatus): 'warn' | 'info' | 'good' | 'bad' | '' =>
  s === 'pending' ? 'warn' : s === 'completed' ? 'good' : s === 'rejected' || s === 'cancelled' ? '' : 'info';
/** The hand-over side of a redemption (the brief's "fulfilment status"). */
export const fulfilment = (s: RedemptionStatus): string =>
  s === 'pending' || s === 'approved' ? 'Not started' : s === 'preparing' ? 'Preparing' : s === 'ready' ? 'Ready for pickup' : s === 'completed' ? 'Handed over' : 'Points returned';
export const REWARD_STATUS_LABEL: Record<RewardStatus, string> = { draft: 'Draft', active: 'Active', inactive: 'Inactive' };
export const stateLabel = (r: Pick<AdminReward, 'status' | 'state'>): { label: string; tone: 'good' | 'warn' | 'bad' | 'info' | '' } =>
  r.status === 'draft' ? { label: 'Draft', tone: '' } : r.status === 'inactive' ? { label: 'Inactive', tone: '' }
    : r.state === 'sold_out' ? { label: 'Out of stock', tone: 'bad' } : r.state === 'expired' ? { label: 'Expired', tone: 'warn' }
      : r.state === 'not_started' ? { label: 'Starts later', tone: 'info' } : { label: 'Active', tone: 'good' };

/** The status buttons staff get for a redemption, in the usual order (the database allows exactly these). */
export function nextSteps(s: RedemptionStatus): Exclude<RedemptionStatus, 'pending' | 'rejected' | 'cancelled'>[] {
  switch (s) {
    case 'pending': return ['approved', 'preparing', 'ready', 'completed'];
    case 'approved': return ['preparing', 'ready', 'completed'];
    case 'preparing': return ['ready', 'completed'];
    case 'ready': return ['completed'];
    default: return [];
  }
}
export const canReject = (s: RedemptionStatus) => s === 'pending';
export const canCancel = (s: RedemptionStatus) => s === 'pending' || s === 'approved' || s === 'preparing' || s === 'ready';
export const STEP_LABEL: Record<'approved' | 'preparing' | 'ready' | 'completed', string> = { approved: 'Approve', preparing: 'Preparing', ready: 'Ready for pickup', completed: 'Mark completed' };

// ------------------------------------------------------------------------------------------------ dates (Bangkok wall clock in a datetime-local input)
const pad = (n: number) => String(n).padStart(2, '0');
/** ISO -> "2026-12-03T14:30" in Bangkok time. */
export function toInput(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(new Date(iso).getTime() + 7 * 3600_000);
  if (Number.isNaN(d.getTime())) return '';
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}T${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
}
/** "2026-12-03T14:30" (Bangkok) -> ISO with +07:00; '' -> null. */
export const fromInput = (v: string): string | null => (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(v) ? `${v}:00+07:00` : null);

// ------------------------------------------------------------------------------------------------ the reward form
export interface RewardDraft {
  name: string; description: string; image_path: string | null; category: string; type: RewardType; points: string; unlimited: boolean; stock: string;
  maxPer: string; starts: string; ends: string; instructions: string; sku: string; status: RewardStatus;
}
export const emptyDraft = (category = 'product'): RewardDraft => ({
  name: '', description: '', image_path: null, category, type: 'physical_product', points: '', unlimited: false, stock: '', maxPer: '', starts: '', ends: '', instructions: '', sku: '', status: 'draft',
});
export const toDraft = (r: AdminReward): RewardDraft => ({
  name: r.name, description: r.description ?? '', image_path: r.image_path, category: r.category, type: r.type, points: String(r.points), unlimited: r.stock_total == null,
  stock: r.stock_total == null ? '' : String(r.stock_total), maxPer: r.max_per_customer == null ? '' : String(r.max_per_customer), starts: toInput(r.starts_at), ends: toInput(r.ends_at),
  instructions: r.instructions ?? '', sku: r.sku_code ?? '', status: r.status,
});
const whole = (s: string) => /^\d+$/.test(s.trim()) ? Number(s.trim()) : NaN;
/** null = fine; otherwise the first thing to fix. `isNew`: the quantity is part of the form only when creating. */
export function checkDraft(d: RewardDraft, isNew: boolean): Msg | null {
  if (!d.name.trim()) return msg('Give the reward a name.');
  if (d.name.trim().length > 120) return msg('The name is longer than 120 characters.');
  const p = whole(d.points);
  if (!Number.isFinite(p) || p < 1 || p > 1_000_000) return msg('Points must be a whole number from 1 to 1,000,000.');
  if (isNew && !d.unlimited) { const s = whole(d.stock); if (!Number.isFinite(s) || s < 0 || s > 1_000_000) return msg('Enter the quantity available, or tick Unlimited.'); }
  if (d.maxPer.trim()) { const m = whole(d.maxPer); if (!Number.isFinite(m) || m < 1 || m > 1000) return msg('The limit per customer is a whole number from 1 to 1000, or empty for no limit.'); }
  const s = fromInput(d.starts); const e = fromInput(d.ends);
  if (d.starts && !s) return msg('The start date is not valid.');
  if (d.ends && !e) return msg('The end date is not valid.');
  if (s && e && new Date(e) <= new Date(s)) return msg('The end must be after the start.');
  if (d.description.length > 2000 || d.instructions.length > 2000) return msg('The description and the instructions are at most 2000 characters each.');
  return null;
}
/** What to send: everything for a new reward, only what changed for an existing one (never the stock: that has its own dialog with a reason). */
export function draftPatch(d: RewardDraft, before: AdminReward | null): RewardPatch {
  const full: RewardPatch = {
    name: d.name.trim(), description: d.description.trim() || null, image_path: d.image_path, category: d.category, type: d.type, points: whole(d.points),
    max_per_customer: d.maxPer.trim() ? whole(d.maxPer) : null, starts_at: fromInput(d.starts), ends_at: fromInput(d.ends), instructions: d.instructions.trim() || null,
    sku_code: d.sku.trim() || null, status: d.status,
  };
  if (!before) return { ...full, stock_total: d.unlimited ? null : whole(d.stock) };
  const was = draftPatch(toDraft(before), null);
  const out: RewardPatch = {};
  for (const k of Object.keys(full) as (keyof RewardPatch)[]) {
    const a = full[k]; const b = was[k];
    const same = k === 'starts_at' || k === 'ends_at' ? (a == null && b == null) || (a != null && b != null && new Date(a as string).getTime() === new Date(b as string).getTime()) : a === b;
    if (!same) (out as Record<string, unknown>)[k] = a;
  }
  return out;
}

/** The stock dialog: null = fine. `total` null = unlimited. */
export function checkStock(unlimited: boolean, total: string, used: number, reason: string): Msg | null {
  if (!unlimited) {
    const n = whole(total);
    if (!Number.isFinite(n) || n < 0 || n > 1_000_000) return msg('Enter a whole number from 0 to 1,000,000, or tick Unlimited.');
    if (n < used) return msg('{used} have already been redeemed, so the quantity cannot be lower than {used}.', { used });
  }
  if (reason.trim().length < 3) return msg('Write a reason (at least 3 characters).');
  return null;
}

/** "seasonal_gifts" from "Seasonal gifts" (a category code; the database wants 2-30 of a-z, 0-9, _). */
export function slug(s: string): string {
  const v = s.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 30);
  return v.length >= 2 ? v : '';
}

export const shortId = (id: string) => id.slice(0, 8);
export const customerLine = (r: Pick<AdminRedemption, 'customer'>) => r.customer.name || r.customer.phone || shortId(r.customer.id);

export function adminError(e: unknown): Msg {
  if (e instanceof ShopError) {
    const detail = e.message.replace(/^[A-Z][A-Z_]{2,}:?\s*/, '').trim();
    switch (e.code) {
      case 'FORBIDDEN': return msg('You are not allowed to do this.');
      case 'NETWORK': return msg('No connection. Check the internet and try again.');
      case 'REASON_REQUIRED': return msg('Write a reason (at least 3 characters).');
      case 'NOT_FOUND': return msg('It was not found. The list was refreshed.');
      case 'STOCK_BELOW_COMMITTED': return msg('{used} have already been redeemed, so the quantity cannot be lower than {used}.', { used: e.detail ?? '?' });
      case 'BAD_STATUS_CHANGE': return msg('This redemption has moved on meanwhile and cannot take that step. The list was refreshed.');
      case 'CATEGORY_UNKNOWN': return msg('That category does not exist any more.');
      case 'BAD_VALUE': case 'BAD_FIELD': return detail ? msg('Not saved: {detail}', { detail }) : msg('Not saved: a value is not valid.');
      default: return detail ? msg('Something went wrong: {detail}', { detail }) : msg('Something went wrong. Try again.');
    }
  }
  return msg('Something went wrong. Try again.');
}
