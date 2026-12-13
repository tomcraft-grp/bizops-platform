// The server activity log (supabase/migrations/20261208100000_activity_log.sql): one read over every history the server keeps, the same on every computer.
// Read-only. The server decides who may read it (ADMIN / SUPER_ADMIN) and checks the period; this file only asks and puts names on what comes back.
import { supabase } from './supabase';

export type ActivitySource = 'orders' | 'money' | 'expenses' | 'products' | 'rewards' | 'feedback' | 'settings' | 'access';
export type ActivityItem = { src: ActivitySource; id: number; at: string; actor: string | null; who: string; entity: string; entity_id: string | null; ref?: string | null; action: string; detail: Record<string, unknown> };
export type ActivityCursor = { at: string; src: string; id: number };
export type ActivityPage = { items: ActivityItem[]; more: boolean; next: ActivityCursor | null; people: { id: string; name: string }[] | null };
export type ActivityQuery = { from: string; to: string; source: ActivitySource | ''; actor: string; q: string };

export const SOURCES: { v: ActivitySource; label: string }[] = [
  { v: 'orders', label: 'Orders & shop' }, { v: 'money', label: 'Payments & invoices' }, { v: 'expenses', label: 'Expenses' },
  { v: 'products', label: 'Products & prices' }, { v: 'settings', label: 'Settings' }, { v: 'access', label: 'Sign-in & access' },
  { v: 'rewards', label: 'Rewards' }, { v: 'feedback', label: 'Feedback' },
];
export const sourceLabel = (s: string) => SOURCES.find((x) => x.v === s)?.label ?? s;

/** A day (YYYY-MM-DD, Bangkok) as the instant it starts. */
export const dayStart = (d: string) => `${d}T00:00:00+07:00`;
/** The instant the day after `d` starts: the end of a period is the whole of its last day. */
export const dayAfter = (d: string) => new Date(Date.parse(dayStart(d)) + 864e5).toISOString();
/** Today in Bangkok, and `n` days before it. */
export const bkkDay = (offsetDays = 0, now = Date.now()) => new Date(now + 7 * 3600e3 + offsetDays * 864e5).toISOString().slice(0, 10);
/** The period problem of two chosen days, or null when the server will accept them. */
export function periodProblem(from: string, to: string): string | null {
  if (!from || !to) return 'Choose a start and an end date.';
  if (to < from) return 'The end date is before the start date.';
  if (Date.parse(dayAfter(to)) - Date.parse(dayStart(from)) > 366 * 864e5) return 'At most one year at a time.';
  return null;
}

export const isActivityMissing = (message: string) => /schema cache|does not exist|Could not find the function/i.test(message);

export async function activityFeed(qy: ActivityQuery, cursor: ActivityCursor | null, limit = 100): Promise<ActivityPage> {
  const { data, error } = await supabase.rpc('activity_feed', {
    p_from: dayStart(qy.from), p_to: dayAfter(qy.to), p_source: qy.source || null, p_actor: qy.actor || null, p_q: qy.q.trim() || null, p_cursor: cursor, p_limit: limit,
  });
  if (error) throw new Error(error.message);
  return data as ActivityPage;
}

/** Records the person's own sign-out. Never in the way of signing out: no answer within 1.5 s, or no such function yet, and it is skipped. */
export async function noteLogout(): Promise<void> {
  const call = Promise.resolve(supabase.rpc('activity_note', { p_action: 'logout' })).then(() => undefined, () => undefined);
  await Promise.race([call, new Promise<void>((r) => setTimeout(r, 1500))]);
}

// -------------------------------------------------------------------------------------------------------------------------- words for what happened
/** What the action means, in words (English source text; Thai in lib/i18n.activity.ts). Unknown actions are shown as they are, made readable. */
export const ACTION_LABEL: Record<string, string> = {
  'order.place': 'Placed an order', 'order.status': 'Changed an order status', 'order.cancel': 'Cancelled an order', 'order.line': 'Answered an order in LINE',
  'order.telegram': 'Answered an order in Telegram', 'order.delivery_pin': 'Pinned the delivery place', 'product.save': 'Saved shop product details',
  'customer.create': 'Added a customer', 'line.link': 'Linked a LINE account', 'telegram.link': 'Linked a Telegram account', 'line.settings': 'Changed LINE notifications',
  'telegram.settings': 'Changed Telegram notifications', 'line.credentials': 'Changed the LINE keys', 'telegram.token': 'Changed the Telegram bot token',
  'line.group_bind': 'Bound the LINE admin group', 'telegram.group_bind': 'Bound the Telegram admin group',
  'goods_deposit.create': 'Recorded goods kept for a customer', 'goods_deposit.close': 'Handed over kept goods',
  'evidence.submit': 'Sent a payment slip', 'evidence.verify': 'Checked a payment', 'evidence.confirm': 'Confirmed a payment', 'evidence.reject': 'Rejected a payment slip',
  'evidence.request_more': 'Asked for more payment proof', 'evidence.post': 'Posted a payment', 'evidence.analysis': 'Slip read automatically', 'evidence.record': 'Recorded a payment',
  'evidence.superseded': 'Slip replaced by a newer one', 'evidence.notice_resend': 'Sent the payment confirmation to the customer again', 'invoice.issue': 'Issued an invoice', 'invoice.cancel': 'Cancelled an invoice', 'receipt.post': 'Posted a receipt',
  'request.create': 'Asked a customer to pay', 'deposit.create': 'Started a deposit', 'deposit.submit': 'Sent a deposit', 'deposit.verify': 'Checked a deposit',
  'deposit.review': 'Reviewed a deposit', 'deposit.cancel': 'Cancelled a deposit', 'wallet.deposit': 'Wallet top-up', 'wallet.invoice_payment': 'Paid an invoice from the wallet',
  'role.set': 'Changed someone\'s role', 'account.create': 'Added a payment account', 'account.name': 'Renamed a payment account', 'gl.posted': 'Posted to the ledger',
  'recipient.variant_add': 'Added a name the bank may print', 'settings.own_reader': 'Switched the own slip reader',
  'expense.created': 'Created an expense', 'expense.edited': 'Edited an expense', 'expense.submitted': 'Sent an expense for approval', 'expense.approved': 'Approved an expense',
  'expense.reviewed': 'Checked an expense', 'expense.posted': 'Posted an expense', 'expense.rejected': 'Rejected an expense', 'expense.cancelled': 'Cancelled an expense',
  'expense.post.batch': 'Posted expenses together', 'expense.role.set': 'Changed someone\'s expense role',
  'product.change': 'Changed product data', 'sku.issued': 'Issued a product code', 'sku.migrated': 'Brought a product code over', 'sku.deactivated': 'Switched a product off',
  'sku.reactivated': 'Switched a product on again', 'sku.void': 'Voided a product code',
  'settings.update': 'Changed settings', 'settings.insert': 'Added', 'settings.delete': 'Removed',
  'access.role_change': 'Changed someone\'s access', 'access.status_change': 'Switched an account on or off', 'access.staff_roles_removed': 'Removed the staff roles of someone who left the back office', 'access.visibility_change': 'Chose which products a member sees', 'access.customer_line_link': 'Linked a customer to a LINE member', 'access.customer_line_unlink': 'Unlinked a customer from a LINE member', 'access.customer_line_pending': 'Marked a customer as waiting for LINE (or cleared it)', 'access.logout': 'Signed out', 'access.login': 'Signed in', 'access.login_failed': 'Sign-in failed',
  'feedback.created': 'Reported an issue', 'feedback.status': 'Changed an issue status', 'feedback.priority': 'Changed an issue priority', 'feedback.category': 'Changed an issue category',
  'feedback.assigned': 'Assigned an issue', 'feedback.root_cause': 'Wrote the cause of an issue', 'feedback.resolution': 'Wrote how an issue was solved',
  'feedback.comment': 'Commented on an issue', 'feedback.attachment': 'Attached a file to an issue', 'feedback.dev_link': 'Linked an issue to development', 'feedback.archived': 'Archived an issue',
  'reward.rule.save': 'Saved a reward rule', 'reward.settings.save': 'Changed reward settings', 'reward.transfer.settings': 'Changed points transfer settings',
  'reward.transfer.create': 'Sent points', 'reward.transfer.accept': 'Accepted points', 'reward.transfer.lookup': 'Looked up a member to send points', 'reward.settle': 'Points worked out for a member',
  'reward.create_event': 'Created a reward event', 'reward.set_event_status': 'Changed a reward event status', 'reward.claim': 'Picked a number on a board',
};
export const actionLabel = (a: string) => ACTION_LABEL[a] ?? (a.startsWith('redemption.') ? 'Reward redemption' : a.replace(/[._]/g, ' '));

/** Settings tables, by the name people know. */
export const TABLE_LABEL: Record<string, string> = {
  shop_settings: 'Online shop', finance_settings: 'Payment checking', expense_settings: 'Expenses', line_settings: 'LINE notifications', tg_settings: 'Telegram notifications',
  preorder_settings: 'Preorders', rw_settings: 'Rewards', rw_redeem_settings: 'Get Reward', rw_transfer_settings: 'Points transfer', doc_number_settings: 'Document numbers',
  finance_bank_accounts: 'Bank account', finance_cash_wallets: 'Cash wallet', finance_payment_accounts: 'QR payment account', report_schedules: 'Scheduled reports',
};

/** The fields people change most, by name; any other column is shown made readable (underscores become spaces). */
export const FIELD_LABEL: Record<string, string> = {
  shipping_fee: 'Shipping fee', free_shipping_min: 'Free shipping from', shop_open: 'Shop open', closed_message: 'Closed message', delivery_enabled: 'Delivery',
  pickup_enabled: 'Pick-up', require_payment_slip: 'Payment slip required', enabled: 'Switched on', events: 'Events sent', reject_reasons: 'Reject reasons',
  quick_approve_enabled: 'Quick approve', quick_approve_max_amount: 'Quick approve limit', cost_price: 'Cost price', retail_price: 'Retail price', selling_price: 'Selling price',
  friend_price: 'Friend price', wholesale_price: 'Wholesale price', ecommerce_price: 'Online price', name_full: 'Name', status: 'Status', active: 'Active', vat_rate: 'VAT rate',
  vat_registered: 'VAT registered', display_name: 'Name shown', account_no: 'Account number', account_name: 'Account name', show_to_customers: 'Shown to customers',
  amount: 'Amount', note: 'Note', reason: 'Reason', role: 'Role', via: 'Via', by_label: 'By', no: 'Number', holder: 'Account holder', variant: 'Name',
  is_default: 'Default', transfers_enabled: 'Transfers on', min_points: 'Minimum points', max_points: 'Maximum points', daily_max_points: 'Daily maximum points',
  products_seen: 'Products seen', name: 'Name', frequency: 'How often', covers: 'Covers', hour: 'Time (Bangkok)', weekday: 'Day', month_day: 'Day of the month', sections: 'What it contains',
  send_line: 'Send to LINE', send_telegram: 'Send to Telegram',
};
export const fieldLabel = (k: string) => FIELD_LABEL[k] ?? k.replace(/_/g, ' ');

/** A value as a short text: nothing is "—", true / false are On / Off (translated by the caller), lists are joined, the rest cut to 80 characters. */
export function valueText(v: unknown): string {
  if (v === null || v === undefined || v === '') return '—';
  if (v === true) return 'On';
  if (v === false) return 'Off';
  const s = Array.isArray(v) ? v.map((x) => (typeof x === 'object' ? JSON.stringify(x) : String(x))).join(', ') : typeof v === 'object' ? JSON.stringify(v) : String(v);
  return s.length > 80 ? s.slice(0, 79) + '…' : s;
}

/** The details of one item as short lines: "field: old → new" for changes, "from → to" for a status, else up to four "key: value". */
export function detailLines(it: ActivityItem): { k: string; v: string; old?: string }[] {
  const d = it.detail ?? {};
  const changes = d.changes as Record<string, { old: unknown; new: unknown }> | undefined;
  if (changes && typeof changes === 'object') return Object.entries(changes).map(([k, c]) => ({ k: fieldLabel(k), old: valueText(c?.old), v: valueText(c?.new) }));
  const out: { k: string; v: string; old?: string }[] = [];
  if ('from' in d || 'to' in d) out.push({ k: 'Status', old: valueText(d.from), v: valueText(d.to) });
  for (const [k, v] of Object.entries(d)) {
    if (['from', 'to', 'target'].includes(k) || v === null || v === undefined || v === '' || (typeof v === 'object' && !Array.isArray(v))) continue;
    if (out.length >= 4) break;
    out.push({ k: fieldLabel(k), v: valueText(v) });
  }
  return out;
}

/** What the item is about: for settings the table's name (and the account), else the record's number or code. */
export function itemText(it: ActivityItem, tr: (s: string) => string = (s) => s): string {
  if (it.src === 'settings') return [tr(TABLE_LABEL[it.entity] ?? it.entity), it.entity_id].filter(Boolean).join(' · ');
  if (it.ref) return it.ref;
  if (it.src === 'access' && typeof it.detail?.target_name === 'string') return it.detail.target_name;
  const no = it.detail?.order_no ?? it.detail?.no ?? it.detail?.invoice_no ?? it.detail?.expense_no;
  return typeof no === 'string' ? no : it.entity_id ?? '';
}
