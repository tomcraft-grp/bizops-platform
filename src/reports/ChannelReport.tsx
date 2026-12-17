// Reports → Sales by channel (docs/multichannel.md, round 3): where customers came from (LINE, Facebook, Instagram, a website, a campaign link) and
// what each channel brought: visits, sign-ups, approvals, orders, revenue. The database counts (shop_channel_report, staff only); this page shows it.
import { useEffect, useState } from 'react';
import { useLang } from '../domain/store';
import { t } from '../lib/i18n';
import { dateFmt, money, money0 } from '../lib/util';
import { channelReportMissing, csvRows, fetchChannelReport, isEmptyReport, rates, rowLabel, shownRows, type ChannelReport as Report, type ChannelRow } from '../lib/channelReport';
import { Banner, Button, Card, Input, Tx } from '../ui/kit';
import { DataCsvButton } from '../ui/ReportTools';
import { DateInput } from '../ui/DateInput';

const p2 = (n: number) => String(n).padStart(2, '0');
/** today as a Bangkok day */
export function bangkokToday(now = new Date()): string { return new Date(now.getTime() + 7 * 3600e3).toISOString().slice(0, 10); }
const shift = (day: string, days: number) => new Date(Date.parse(day + 'T00:00:00Z') + days * 864e5).toISOString().slice(0, 10);
function monthOf(day: string, back: number): [string, string] {
  const [y, m] = day.split('-').map(Number);
  const first = new Date(Date.UTC(y, m - 1 - back, 1));
  const last = new Date(Date.UTC(y, m - back, 0));
  return [`${first.getUTCFullYear()}-${p2(first.getUTCMonth() + 1)}-01`, back === 0 ? day : `${last.getUTCFullYear()}-${p2(last.getUTCMonth() + 1)}-${p2(last.getUTCDate())}`];
}
const pct = (v: number | null) => (v === null ? '—' : `${Math.round(v * 1000) / 10}%`);

export default function ChannelReport() {
  const lang = useLang();
  const today = bangkokToday();
  const [from, setFrom] = useState(shift(today, -29));
  const [to, setTo] = useState(today);
  const [byCampaign, setByCampaign] = useState(false);
  const [data, setData] = useState<Report | null>(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    if (!from || !to) return;
    setBusy(true); setErr('');
    fetchChannelReport(from, to).then((r) => { if (live) setData(r); }, (e: Error) => { if (live) { setData(null); setErr(String(e?.message ?? e)); } }).finally(() => { if (live) setBusy(false); });
    return () => { live = false; };
  }, [from, to]);

  const rows = data ? shownRows(data.rows, byCampaign) : [];
  const total = rows.find((r) => r.level === 'all');
  const lines = rows.filter((r) => r.level !== 'all');
  const setPeriod = ([a, b]: [string, string]) => { setFrom(a); setTo(b); };
  const cell = (r: ChannelRow) => {
    const k = rates(r);
    return [r.landings, r.signups, r.approved, r.orders, money0(r.revenue), k.aov === null ? '—' : money(k.aov), pct(k.signupRate), pct(k.orderRate), r.customers, r.returning];
  };
  const HEAD = ['Landings', 'Sign-ups', 'Approved', 'Orders', 'Revenue', 'Average order', 'Sign-ups per landing', 'Orders per sign-up', 'Customers', 'Returning'];

  return (
    <Card flush title="Sales by channel" sub="Where customers came from and what each channel brought, for Bangkok days."
      actions={<div className="row wrap gap-6 no-print">
        <DateInput sm value={from} max={to} onChange={(v) => setFrom(v)} aria-label={t(lang, 'From')} data-testid="channel-from" />
        <DateInput sm value={to} min={from} onChange={(v) => setTo(v)} aria-label={t(lang, 'To')} data-testid="channel-to" />
        <Button size="sm" onClick={() => setPeriod(monthOf(today, 0))}><Tx>This month</Tx></Button>
        <Button size="sm" onClick={() => setPeriod(monthOf(today, 1))}><Tx>Last month</Tx></Button>
        <label className="row gap-6" style={{ fontSize: 13 }}><input type="checkbox" checked={byCampaign} onChange={(e) => setByCampaign(e.target.checked)} data-testid="channel-by-campaign" /><Tx>By campaign</Tx></label>
        {data && !isEmptyReport(data.rows) && <DataCsvButton name="sales-by-channel" rows={() => csvRows(data.rows, byCampaign, (s) => t(lang, s))} />}
      </div>}>
      <div data-testid="channel-report" data-report="" style={{ padding: '0 0 8px' }}>
        <div className="muted" style={{ padding: '8px 14px', fontSize: 13 }} data-testid="channel-period"><Tx>Period</Tx>: {dateFmt(from)} – {dateFmt(to)}</div>
        {err && <div style={{ padding: 14 }}>{channelReportMissing(err) ? <Banner tone="warn"><Tx>This report needs a database update that is not installed yet.</Tx></Banner> : <Banner tone="bad">{err}</Banner>}</div>}
        {!err && busy && !data && <div className="muted" style={{ padding: 14 }}><Tx>Loading…</Tx></div>}
        {!err && data && isEmptyReport(data.rows) && <div className="muted" style={{ padding: 14 }} data-testid="channel-empty"><Tx>No visits, sign-ups or orders in this period.</Tx></div>}
        {!err && data && !isEmptyReport(data.rows) && (
          <div className="table-wrap" role="region" aria-label={t(lang, 'Sales by channel')} tabIndex={0}>
            <table className="t">
              <thead><tr><th><Tx>Channel</Tx></th>{HEAD.map((h) => <th key={h} className="num"><Tx>{h}</Tx></th>)}</tr></thead>
              <tbody>
                {lines.map((r) => (
                  <tr key={`${r.level}:${r.source}:${r.campaign}`} data-testid="channel-row" data-level={r.level}>
                    <td style={r.level === 'campaign' ? { paddingLeft: 28 } : undefined}>{r.level === 'campaign' ? <span className="muted"><Tx>{rowLabel(r)}</Tx></span> : <b><Tx>{rowLabel(r)}</Tx></b>}</td>
                    {cell(r).map((v, i) => <td key={i} className="num">{v}</td>)}
                  </tr>
                ))}
              </tbody>
              {total && <tfoot><tr className="total" data-testid="channel-total"><td><b><Tx>{rowLabel(total)}</Tx></b></td>{cell(total).map((v, i) => <td key={i} className="num"><b>{v}</b></td>)}</tr></tfoot>}
            </table>
          </div>
        )}
        <div className="muted" style={{ fontSize: 12, padding: '8px 14px 0' }}>
          <Tx>Landings are devices that opened the shop; sign-ups are new customer accounts; revenue counts orders that are not cancelled; returning customers have 2 or more orders. Orders placed before channels were recorded (14 Dec 2026) show as "Before channel tracking".</Tx>
        </div>
      </div>
    </Card>
  );
}
