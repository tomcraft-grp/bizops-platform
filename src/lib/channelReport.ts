// Reports → Sales by channel (docs/multichannel.md, round 3). The database counts (migration 20261216100000: shop_channel_report, staff only,
// Bangkok days, at most 366 days); this file asks for the counts and works out the rates, the row names and the CSV lines.
import { rpc } from '../shop/api';
import { channelLabel } from './memberAccess';

export interface ChannelRow {
  level: 'all' | 'source' | 'campaign';
  source: string | null;
  campaign: string | null;
  landings: number; signups: number; approved: number; orders: number; revenue: number; customers: number; returning: number;
}
export interface ChannelReport { from: string; to: string; rows: ChannelRow[] }

/** the function is not on this database (the migration is not applied) */
export const channelReportMissing = (m: string) => /shop_channel_report|schema cache|PGRST202/i.test(m);

export async function fetchChannelReport(from: string, to: string): Promise<ChannelReport> {
  const r = await rpc<ChannelReport>('shop_channel_report', { p_from: from, p_to: to });
  return { from: r.from, to: r.to, rows: (r.rows ?? []).map((x) => ({ ...x, revenue: Number(x.revenue) })) };
}

const div = (a: number, b: number) => (b > 0 ? a / b : null);
export function rates(r: ChannelRow): { signupRate: number | null; orderRate: number | null; aov: number | null } {
  return { signupRate: div(r.signups, r.landings), orderRate: div(r.orders, r.signups), aov: div(r.revenue, r.orders) };
}

/** English source text (the screen and the CSV translate it) */
export function rowLabel(r: ChannelRow): string {
  if (r.level === 'all') return 'All channels';
  if (r.level === 'campaign') return r.campaign ?? '(no campaign)';
  if (r.source === 'untracked') return 'Before channel tracking';
  if (r.source === 'unknown') return 'Unknown';
  return channelLabel(r.source ?? '');
}

/** nothing happened in the period: the all-channels row is all zeros */
export function isEmptyReport(rows: ChannelRow[]): boolean {
  const all = rows.find((r) => r.level === 'all');
  return !all || [all.landings, all.signups, all.approved, all.orders, all.revenue, all.customers, all.returning].every((n) => !n);
}

/** the lines the screen shows, in its order: channels (each followed by its campaigns when asked), the all-channels total last */
export function shownRows(rows: ChannelRow[], withCampaigns: boolean): ChannelRow[] {
  const campaigns = (src: string | null) => rows.filter((r) => r.level === 'campaign' && r.source === src);
  // a channel whose only campaign line is "(no campaign)" would show the same numbers twice
  const repeats = (r: ChannelRow) => r.campaign === null && campaigns(r.source).length === 1;
  return [...rows.filter((r) => r.level === 'source' || (withCampaigns && r.level === 'campaign' && !repeats(r))), ...rows.filter((r) => r.level === 'all')];
}

export const CSV_HEADER = ['Channel', 'Campaign', 'Landings', 'Sign-ups', 'Approved', 'Orders', 'Revenue', 'Average order', 'Sign-ups per landing %', 'Orders per sign-up %', 'Customers', 'Returning'];
const pct = (v: number | null) => (v === null ? '' : Math.round(v * 1000) / 10);
const r2 = (v: number | null) => (v === null ? '' : Math.round(v * 100) / 100);

export function csvRows(rows: ChannelRow[], withCampaigns: boolean, tt: (s: string) => string = (s) => s): (string | number)[][] {
  let channel = '';
  const lines = shownRows(rows, withCampaigns).map((r) => {
    const k = rates(r);
    if (r.level === 'source') channel = tt(rowLabel(r));
    const name = r.level === 'campaign' ? channel : tt(rowLabel(r));
    const cmp = r.level === 'campaign' ? (r.campaign ?? tt('(no campaign)')) : '';
    return [name, cmp, r.landings, r.signups, r.approved, r.orders, r.revenue, r2(k.aov), pct(k.signupRate), pct(k.orderRate), r.customers, r.returning];
  });
  return [CSV_HEADER.map(tt), ...lines];
}
