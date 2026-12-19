// DIME PORT · My stocks: the summary, the table to record buys / sells / dividends (Ledger.tsx), the portfolio and the history. And one stock: its
// numbers, its rows (the table starts on that stock) and its history.
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, Coins, Pencil } from 'lucide-react';
import { useLang } from '../domain/store';
import { t } from '../lib/i18n';
import { dateTimeFmt } from '../lib/util';
import { Badge, Button, Card, Empty, PageHead } from '../ui/kit';
import type { Position } from './calc';
import { DividendModal, StockModal } from './forms';
import { LedgerSection, PortfolioTable, Signed } from './Ledger';
import { cur, PL, qty, rate, Stat, thb, useDp } from './shared';
import { PortfolioSummary, useView, ViewToggle } from './Summary';

export default function Stocks() {
  const lang = useLang();
  const nav = useNavigate();
  const { pf } = useDp();
  const [view, setView] = useView();
  return (
    <>
      <PageHead title={t(lang, 'My stocks')} desc={t(lang, 'Type your buys, sells and dividends in the table and save: the portfolio updates at once. Average cost = weighted average of what you hold.')}
        actions={<ViewToggle view={view} onChange={setView} />} />
      <PortfolioSummary pf={pf} view={view} />
      <LedgerSection middle={<PortfolioTable pf={pf} view={view} onRow={(id) => nav(`/dime-port/stocks/${id}`)} />} />
    </>
  );
}

export function StockDetail() {
  const lang = useLang();
  const { id } = useParams();
  const { pf } = useDp();
  const [modal, setModal] = useState<'' | 'div' | 'edit'>('');
  const p = pf.positions.find((x) => x.stock.id === id);
  if (!p) return <Card><Empty title={t(lang, 'This stock is not in your portfolio')} action={<Link to="/dime-port/stocks">{t(lang, 'Back to my stocks')}</Link>} /></Card>;
  const s = p.stock;
  return (
    <>
      <Link to="/dime-port/stocks" className="dp-back"><ArrowLeft size={14} /> {t(lang, 'My stocks')}</Link>
      <PageHead title={<>{s.symbol} <span className="muted" style={{ fontWeight: 400, fontSize: '0.6em' }}>{s.exchange} · {s.currency}</span></>} desc={s.name}
        actions={<>
          <Button size="sm" variant="ghost" onClick={() => setModal('edit')} aria-label={t(lang, 'Stock details')}><Pencil size={14} /></Button>
          <Button onClick={() => setModal('div')}><Coins size={14} />{' '}{t(lang, 'Dividend with its dates')}</Button>
        </>} />
      <Summary p={p} />
      <LedgerSection key={s.id} stockId={s.id} historyTitle={t(lang, 'Every transaction of {s}', { s: s.symbol })} />
      {modal === 'div' && <DividendModal stockId={s.id} onClose={() => setModal('')} />}
      {modal === 'edit' && <StockModal stock={s} onClose={() => setModal('')} />}
    </>
  );
}

/** The numbers of one stock. */
function Summary({ p }: { p: Position }) {
  const lang = useLang();
  const s = p.stock;
  return (
    <div className="card mb16"><div className="card-b dp-stats">
      <Stat label={t(lang, 'Shares bought')}>{qty(p.bought)}</Stat>
      <Stat label={t(lang, 'Shares sold')}>{qty(p.sold)}</Stat>
      <Stat label={t(lang, 'Shares held')}><b data-testid="dp-held">{qty(p.held)}</b></Stat>
      <Stat label={t(lang, 'Average cost')} sub={p.avgCostThb != null ? thb(p.avgCostThb) : undefined}><span data-testid="dp-avg">{cur(p.avgCost, s.currency)}</span></Stat>
      <Stat label={t(lang, 'Invested capital')} sub={t(lang, 'all buys: {v}', { v: thb(p.costAllThb) })}>{thb(p.investedThb)}</Stat>
      <Stat label={t(lang, 'Current price')} sub={p.price ? <>{dateTimeFmt(p.price.fetched_at)}{p.rate != null && s.currency !== 'THB' ? <> · {s.currency} {rate(p.rate)}</> : null}</> : t(lang, 'not refreshed yet')}>
        {p.price ? cur(p.price.price, s.currency) : '–'}
      </Stat>
      <Stat label={t(lang, 'Market value')}>{thb(p.marketValueThb)}</Stat>
      <Stat label={t(lang, 'Unrealized P/L')}><PL v={p.unrealizedThb} pct={p.unrealizedPct} /></Stat>
      <Stat label={t(lang, 'Realized P/L')} sub={<Signed v={p.realizedOrig} c={s.currency} />}><span data-testid="dp-stock-realized"><PL v={p.realizedThb} /></span></Stat>
      <Stat label={t(lang, 'Dividends received')}>{thb(p.dividendsThb)}</Stat>
      <Stat label={t(lang, 'Fees and VAT')}>{thb(p.feesThb)}</Stat>
      <Stat label={t(lang, 'Overall return')}><PL v={p.totalReturnThb} pct={p.totalReturnPct} bold /></Stat>
      {p.held <= 0 && p.bought > 0 && <Stat label={t(lang, 'Status')}><Badge>{t(lang, 'All sold')}</Badge></Stat>}
    </div></div>
  );
}
