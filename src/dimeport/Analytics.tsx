// DIME PORT · Portfolio analytics: allocation (by stock, by market), profit/loss by stock, dividends by month and by stock, invested vs market value,
// and the history of the portfolio from the saved snapshots (one point per day a refresh was saved: not a continuous price history).
import { useLang } from '../domain/store';
import { t } from '../lib/i18n';
import { fmtDayMonth, fmtMonth } from '../lib/dates';
import { BarChart, Donut, HBars, LineChart, SERIES_COLORS } from '../ui/charts';
import { Banner, Card, Empty, Kpi, PageHead } from '../ui/kit';
import { allocation, byExchange, dividendSummary, last12Months, tone } from './calc';
import { Pct, PL, thb, thbSigned, useDp } from './shared';

const shortThb = (n: number) => {
  const a = Math.abs(n), s = n < 0 ? '-฿' : '฿';
  return a >= 1e6 ? `${s}${(a / 1e6).toFixed(a >= 1e7 ? 0 : 1)}M` : a >= 1e3 ? `${s}${(a / 1e3).toFixed(a >= 1e4 ? 0 : 1)}k` : `${s}${a.toFixed(0)}`;
};

export default function Analytics() {
  const lang = useLang();
  const { data, pf, today } = useDp();
  const alloc = allocation(pf);
  const ex = byExchange(pf);
  const div = dividendSummary(data, today);
  const months = last12Months(div.byMonth, today);
  const plRows = pf.positions.filter((p) => p.bought > 0).map((p) => ({ p, v: p.totalReturnThb })).sort((a, b) => b.v - a.v);
  const maxAbs = Math.max(1, ...plRows.map((r) => Math.abs(r.v)));
  const snaps = data.snapshots;
  if (!data.stocks.length) return <><PageHead title={t(lang, 'Portfolio analytics')} /><Card><Empty title={t(lang, 'No investments yet')} /></Card></>;
  return (
    <>
      <PageHead title={t(lang, 'Portfolio analytics')} desc={t(lang, 'All in THB. Market values use the prices of your last refresh.')} />
      <div className="grid g4 mb16">
        <Kpi label={t(lang, 'Invested capital')} value={thb(pf.invested)} />
        <Kpi label={t(lang, 'Market value')} value={thb(pf.marketValue)} />
        <Kpi label={t(lang, 'Total return')} value={thbSigned(pf.totalReturn)} tone={tone(pf.totalReturn) === 'flat' ? undefined : tone(pf.totalReturn) as 'good' | 'bad'} />
        <Kpi label={t(lang, 'Total return %')} value={<Pct v={pf.returnPct} />} />
      </div>
      {pf.unpriced.length > 0 && <Banner tone="warn">{t(lang, 'Without a price yet, {s} weigh their cost in the allocation.', { s: pf.unpriced.map((p) => p.stock.symbol).join(', ') })}</Banner>}

      <div className="grid g2 mb16">
        <Card title={t(lang, 'Portfolio allocation')} sub={t(lang, 'By stock, market value')}>
          {alloc.length ? <Donut items={alloc.map((a, i) => ({ label: a.pos.stock.symbol + (a.atCost ? '*' : ''), value: a.thb, color: SERIES_COLORS[i % SERIES_COLORS.length] }))} center={shortThb(alloc.reduce((s, a) => s + a.thb, 0))} sub={t(lang, 'held')} fmt={thb} />
            : <Empty title={t(lang, 'You hold no shares now')} />}
        </Card>
        <Card title={t(lang, 'Allocation by market')}>
          {ex.length ? <Donut items={ex.map((e, i) => ({ label: e.exchange, value: e.thb, color: SERIES_COLORS[(i + 3) % SERIES_COLORS.length] }))} center={String(ex.length)} sub={t(lang, 'markets')} fmt={thb} />
            : <Empty title={t(lang, 'You hold no shares now')} />}
        </Card>
      </div>

      <div className="grid g2 mb16">
        <Card title={t(lang, 'Profit/Loss by stock')} sub={t(lang, 'Realized + unrealized + dividends')}>
          <div className="dp-bars" data-testid="dp-pl-bars">
            {plRows.map(({ p, v }) => (
              <div className="dp-bar" key={p.stock.id}>
                <span className="lbl">{p.stock.symbol}</span>
                <span className="track"><i className={tone(v) === 'bad' ? 'neg' : 'pos'} style={{ width: `${(Math.abs(v) / maxAbs) * 50}%`, [tone(v) === 'bad' ? 'right' : 'left']: '50%' }} /></span>
                <PL v={v} />
              </div>
            ))}
          </div>
        </Card>
        <Card title={t(lang, 'Invested vs market value')} sub={t(lang, 'Shares held now, by stock')}>
          {pf.held.length ? <PairBars rows={pf.held.map((p) => ({ label: p.stock.symbol, a: p.investedThb, b: p.marketValueThb }))} aLabel={t(lang, 'Invested capital')} bLabel={t(lang, 'Market value')} />
            : <Empty title={t(lang, 'You hold no shares now')} />}
        </Card>
      </div>

      <div className="grid g2 mb16">
        <Card title={t(lang, 'Dividend income')} sub={t(lang, 'Last 12 months')}>
          {div.allTime > 0 ? <BarChart data={months.map((m) => ({ label: fmtMonth(m.month), values: { d: m.thb } }))} series={[{ key: 'd', label: t(lang, 'Dividends'), color: 'var(--s2)' }]} fmt={shortThb} />
            : <Empty title={t(lang, 'No dividends recorded')} />}
        </Card>
        <Card title={t(lang, 'Dividend income by stock')}>
          {div.byStock.length ? <HBars items={div.byStock.map((x) => ({ label: x.stock.symbol, value: x.thb }))} fmt={thb} color="var(--s2)" /> : <Empty title={t(lang, 'No dividends recorded')} />}
        </Card>
      </div>

      <Card title={t(lang, 'Portfolio value overview')} sub={t(lang, 'One point for each day you refreshed prices (saved snapshots), not a continuous price history.')}>
        {snaps.length >= 2 ? <LineChart data={snaps.map((s) => ({ label: fmtDayMonth(s.date), values: { mv: s.market_value, inv: s.invested, tr: s.total_return } }))}
          series={[{ key: 'mv', label: t(lang, 'Market value'), color: 'var(--s1)' }, { key: 'inv', label: t(lang, 'Invested capital'), color: 'var(--s4)' }, { key: 'tr', label: t(lang, 'Total return'), color: 'var(--s2)' }]} fmt={shortThb} />
          : <Empty title={t(lang, 'Not enough history yet')} hint={t(lang, 'A point is saved each day you press REFRESH PRICE. The chart starts with two days.')} />}
        {snaps.length > 0 && <div className="muted" style={{ fontSize: 12.5, marginTop: 8 }}>{t(lang, 'Last snapshot {d}: return {r}', { d: fmtDayMonth(snaps[snaps.length - 1].date), r: snaps[snaps.length - 1].return_pct == null ? '–' : (snaps[snaps.length - 1].return_pct! * 100).toFixed(2) + '%' })}</div>}
      </Card>
    </>
  );
}

/** Two bars per stock, side by side on one scale: what it cost and what it is worth (no price: only the cost bar). */
function PairBars({ rows, aLabel, bLabel }: { rows: { label: string; a: number; b: number | null }[]; aLabel: string; bLabel: string }) {
  const max = Math.max(1, ...rows.flatMap((r) => [r.a, r.b ?? 0]));
  return (
    <div className="dp-pairs" data-testid="dp-pair-bars">
      {rows.map((r) => (
        <div className="dp-pair" key={r.label}>
          <span className="lbl">{r.label}</span>
          <div className="bars">
            <div className="bar"><i className="a" style={{ width: `${(r.a / max) * 100}%` }} /><span className="num">{thb(r.a)}</span></div>
            <div className="bar"><i className={tone(r.b == null ? null : r.b - r.a) === 'bad' ? 'b neg' : 'b'} style={{ width: `${((r.b ?? 0) / max) * 100}%` }} /><span className="num">{thb(r.b)}</span></div>
          </div>
        </div>
      ))}
      <div className="row muted" style={{ gap: 14, fontSize: 12 }}><span><i className="dp-key a" /> {aLabel}</span><span><i className="dp-key b" /> {bLabel}</span></div>
    </div>
  );
}
