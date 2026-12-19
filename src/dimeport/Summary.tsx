// DIME PORT · the summary at the top of the pages: invested, market value, unrealized, realized, dividends, fees and VAT, total return; in THB, or in
// each stock's own currency (never added across currencies). The choice of view is kept on this device.
import { useEffect, useState } from 'react';
import { useLang } from '../domain/store';
import { t } from '../lib/i18n';
import { Kpi, Seg } from '../ui/kit';
import { byCurrency, tone, type Portfolio } from './calc';
import { cur, Pct, thb, thbSigned } from './shared';
import { Signed } from './Ledger';

export type View = 'thb' | 'orig';
const KEY = 'dp.view';
export function useView(): [View, (v: View) => void] {
  const [v, setV] = useState<View>(() => { try { return localStorage.getItem(KEY) === 'orig' ? 'orig' : 'thb'; } catch { return 'thb'; } });
  useEffect(() => { try { localStorage.setItem(KEY, v); } catch { /* private mode */ } }, [v]);
  return [v, setV];
}
export function ViewToggle({ view, onChange }: { view: View; onChange: (v: View) => void }) {
  const lang = useLang();
  return <Seg value={view} onChange={onChange} label={t(lang, 'Show amounts in')} options={[{ v: 'thb', label: t(lang, 'THB') }, { v: 'orig', label: t(lang, 'Original currency') }]} />;
}

const kTone = (n: number | null) => { const k = tone(n); return k === 'flat' ? undefined : k; };

export function PortfolioSummary({ pf, view }: { pf: Portfolio; view: View }) {
  const lang = useLang();
  if (view === 'orig') {
    const cs = byCurrency(pf);
    const lines = (f: (c: (typeof cs)[number]) => React.ReactNode) => <div className="dp-curlines">{cs.map((c) => <div key={c.currency}>{f(c)}</div>)}</div>;
    return (
      <div className="grid g4 mb16 dp-kpis" data-testid="dp-summary">
        <Kpi label={t(lang, 'Total investment')} value={lines((c) => cur(c.invested, c.currency))} sub={t(lang, 'cost of the shares you hold')} />
        <Kpi label={t(lang, 'Market value')} value={lines((c) => cur(c.marketValue, c.currency))} sub={t(lang, 'shares held × last refreshed price')} />
        <Kpi label={t(lang, 'Unrealized P/L')} value={lines((c) => <Signed v={c.unrealized} c={c.currency} />)} />
        <Kpi label={t(lang, 'Realized P/L')} value={lines((c) => <Signed v={c.realized} c={c.currency} />)} sub={t(lang, 'from shares sold (average cost)')} />
        <Kpi label={t(lang, 'Dividends received')} value={lines((c) => cur(c.dividends, c.currency))} sub={t(lang, 'net, all time')} />
        <Kpi label={t(lang, 'Fees and VAT')} value={lines((c) => cur(c.fees, c.currency))} sub={t(lang, 'paid on buys and sells')} />
        <Kpi label={t(lang, 'Total return')} value={lines((c) => <><Signed v={c.totalReturn} c={c.currency} /> <Pct v={c.costAll > 0 ? c.totalReturn / c.costAll : null} /></>)} sub={t(lang, 'in the currency of each stock, without exchange-rate effects')} />
      </div>
    );
  }
  return (
    <div className="grid g4 mb16 dp-kpis" data-testid="dp-summary">
      <Kpi label={t(lang, 'Total investment (THB)')} value={<span data-testid="dp-invested">{thb(pf.invested)}</span>} sub={t(lang, 'cost of the shares you hold')} />
      <Kpi label={t(lang, 'Market value')} value={thb(pf.marketValue)} sub={pf.unpriced.length ? t(lang, '{n} stocks without a price yet', { n: pf.unpriced.length }) : t(lang, 'shares held × last refreshed price')} />
      <Kpi label={t(lang, 'Unrealized P/L')} value={<span data-testid="dp-unrealized">{thbSigned(pf.unrealized)}</span>} tone={kTone(pf.unrealized)} sub={<Pct v={pf.unrealizedPct} />} />
      <Kpi label={t(lang, 'Realized P/L')} value={<span data-testid="dp-realized">{thbSigned(pf.realized)}</span>} tone={kTone(pf.realized)} sub={t(lang, 'from shares sold (average cost)')} />
      <Kpi label={t(lang, 'Dividends received')} value={<span data-testid="dp-dividends">{thb(pf.dividends)}</span>} tone={pf.dividends > 0 ? 'good' : undefined} sub={t(lang, 'net, all time')} />
      <Kpi label={t(lang, 'Fees and VAT')} value={<span data-testid="dp-fees">{thb(pf.fees)}</span>} sub={t(lang, 'paid on buys and sells')} />
      <Kpi label={t(lang, 'Total return')} value={<span data-testid="dp-total-return">{thbSigned(pf.totalReturn)}</span>} tone={kTone(pf.totalReturn)}
        sub={<span data-testid="dp-return-pct"><Pct v={pf.returnPct} /> {t(lang, 'of {c}', { c: thb(pf.costBasisAll) })}</span>} />
    </div>
  );
}
