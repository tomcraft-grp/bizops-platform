// DIME PORT · My stocks (the portfolio table) and one stock (its purchases, sales, FIFO lots, dividends and return).
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, Coins, Pencil, Plus, TrendingUp } from 'lucide-react';
import { useLang } from '../domain/store';
import { t } from '../lib/i18n';
import { dateFmt, dateTimeFmt } from '../lib/util';
import { Badge, Button, Card, DataTable, Empty, PageHead, Seg } from '../ui/kit';
import type { Position } from './calc';
import { DividendModal, StockModal, TradeModal } from './forms';
import { cur, Pct, PL, qty, rate, Stat, thb, useDp } from './shared';
import { TradeTable, DividendTable } from './Transactions';

type Show = 'held' | 'all';

export default function Stocks() {
  const lang = useLang();
  const nav = useNavigate();
  const { pf } = useDp();
  const [show, setShow] = useState<Show>('held');
  const [adding, setAdding] = useState(false);
  const rows = show === 'held' ? pf.held : pf.positions;
  return (
    <>
      <PageHead title={t(lang, 'My stocks')} desc={t(lang, 'Average cost = the cost of the shares you still hold ÷ those shares (FIFO). Click a stock for its history.')}
        actions={<Button variant="primary" onClick={() => setAdding(true)}><Plus size={14} />{' '}{t(lang, 'Add investment')}</Button>} />
      <div className="mb16"><Seg value={show} onChange={setShow} label={t(lang, 'Show')} options={[{ v: 'held', label: t(lang, 'Held now') }, { v: 'all', label: t(lang, 'All, sold too') }]} /></div>
      <Card flush>
        <DataTable rows={rows} rowKey={(p) => p.stock.id} onRow={(p) => nav(`/dime-port/stocks/${p.stock.id}`)} pageSize={50} search={(p) => `${p.stock.symbol} ${p.stock.name} ${p.stock.exchange}`}
          empty={<Empty icon={<TrendingUp />} title={t(lang, show === 'held' ? 'You hold no shares now' : 'No stocks yet')} />}
          cols={[
            { key: 's', header: t(lang, 'Ticker'), render: (p) => <div><b>{p.stock.symbol}</b> <span className="muted" style={{ fontSize: 12 }}>{p.stock.exchange}</span><div className="muted" style={{ fontSize: 12 }}>{p.stock.name}</div></div>, sort: (p) => p.stock.symbol },
            { key: 'q', header: t(lang, 'Shares held'), num: true, render: (p) => qty(p.held), sort: (p) => p.held },
            { key: 'avg', header: t(lang, 'Average cost'), num: true, hideSm: true, render: (p) => cur(p.avgCost, p.stock.currency), sort: (p) => p.avgCost ?? 0 },
            { key: 'inv', header: t(lang, 'Invested capital'), num: true, render: (p) => thb(p.investedThb), sort: (p) => p.investedThb },
            { key: 'px', header: t(lang, 'Current price'), num: true, hideSm: true, render: (p) => (p.price ? cur(p.price.price, p.stock.currency) : '–'), sort: (p) => p.price?.price ?? 0 },
            { key: 'mv', header: t(lang, 'Market value'), num: true, render: (p) => thb(p.marketValueThb), sort: (p) => p.marketValueThb ?? -1 },
            { key: 'pl', header: t(lang, 'Profit/Loss'), num: true, render: (p) => <PL v={p.held > 0 ? p.unrealizedThb : p.realizedThb} />, sort: (p) => (p.held > 0 ? p.unrealizedThb ?? 0 : p.realizedThb) },
            { key: 'r', header: t(lang, 'Return %'), num: true, hideSm: true, render: (p) => <Pct v={p.held > 0 ? p.unrealizedPct : p.totalReturnPct} />, sort: (p) => (p.held > 0 ? p.unrealizedPct : p.totalReturnPct) ?? 0 },
          ]} />
      </Card>
      {adding && <TradeModal side="BUY" onClose={() => setAdding(false)} />}
    </>
  );
}

export function StockDetail() {
  const lang = useLang();
  const { id } = useParams();
  const { pf, data } = useDp();
  const [modal, setModal] = useState<'' | 'buy' | 'sell' | 'div' | 'edit'>('');
  const p = pf.positions.find((x) => x.stock.id === id);
  if (!p) return <Card><Empty title={t(lang, 'This stock is not in your portfolio')} action={<Link to="/dime-port/stocks">{t(lang, 'Back to my stocks')}</Link>} /></Card>;
  const s = p.stock;
  return (
    <>
      <Link to="/dime-port/stocks" className="dp-back"><ArrowLeft size={14} /> {t(lang, 'My stocks')}</Link>
      <PageHead title={<>{s.symbol} <span className="muted" style={{ fontWeight: 400, fontSize: '0.6em' }}>{s.exchange} · {s.currency}</span></>} desc={s.name}
        actions={<>
          <Button size="sm" variant="ghost" onClick={() => setModal('edit')} aria-label={t(lang, 'Stock details')}><Pencil size={14} /></Button>
          <Button onClick={() => setModal('div')}><Coins size={14} />{' '}{t(lang, 'Record dividend')}</Button>
          <Button onClick={() => setModal('sell')} disabled={p.held <= 0}>{t(lang, 'Sell shares')}</Button>
          <Button variant="primary" onClick={() => setModal('buy')}><Plus size={14} />{' '}{t(lang, 'Buy more')}</Button>
        </>} />
      <Summary p={p} />
      <Card title={t(lang, 'Purchases and sales')} sub={t(lang, 'Newest first. Voided records stay, crossed out.')} flush className="mb16">
        <TradeTable trades={[...p.trades, ...data.trades.filter((x) => x.stock_id === s.id && x.voided_at)]} withStock={false} realized={p.realized} />
      </Card>
      {p.lots.length > 0 && <Card title={t(lang, 'Shares still held (FIFO)')} sub={t(lang, 'The next sale takes the top line first.')} flush className="mb16">
        <table className="t">
          <thead><tr><th>{t(lang, 'Bought on')}</th><th className="r">{t(lang, 'Shares left')}</th><th className="r">{t(lang, 'Cost per share')}</th><th className="r">{t(lang, 'Cost (THB)')}</th></tr></thead>
          <tbody>{p.lots.map((l) => <tr key={l.tradeId}><td>{dateFmt(l.date)}</td><td className="r num">{qty(l.left)} <span className="muted">/ {qty(l.qty)}</span></td><td className="r num">{cur(l.cost, s.currency)}</td><td className="r num">{thb(l.left * l.costThb)}</td></tr>)}</tbody>
        </table>
      </Card>}
      <Card title={t(lang, 'Dividend history')} sub={t(lang, 'Total received: {v}', { v: thb(p.dividendsThb) })} flush>
        <DividendTable stockId={s.id} withStock={false} />
      </Card>
      {(modal === 'buy' || modal === 'sell') && <TradeModal side={modal === 'buy' ? 'BUY' : 'SELL'} stockId={s.id} onClose={() => setModal('')} />}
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
      <Stat label={t(lang, 'Shares held')}><b>{qty(p.held)}</b></Stat>
      <Stat label={t(lang, 'Average cost')} sub={p.avgCostThb != null ? thb(p.avgCostThb) : undefined}>{cur(p.avgCost, s.currency)}</Stat>
      <Stat label={t(lang, 'Invested capital')} sub={t(lang, 'all buys: {v}', { v: thb(p.costAllThb) })}>{thb(p.investedThb)}</Stat>
      <Stat label={t(lang, 'Current price')} sub={p.price ? <>{dateTimeFmt(p.price.fetched_at)}{p.rate != null && s.currency !== 'THB' ? <> · {s.currency} {rate(p.rate)}</> : null}</> : t(lang, 'not refreshed yet')}>
        {p.price ? cur(p.price.price, s.currency) : '–'}
      </Stat>
      <Stat label={t(lang, 'Market value')}>{thb(p.marketValueThb)}</Stat>
      <Stat label={t(lang, 'Unrealized P/L')}><PL v={p.unrealizedThb} pct={p.unrealizedPct} /></Stat>
      <Stat label={t(lang, 'Realized P/L')}><PL v={p.realizedThb} /></Stat>
      <Stat label={t(lang, 'Dividends received')}>{thb(p.dividendsThb)}</Stat>
      <Stat label={t(lang, 'Overall return')}><PL v={p.totalReturnThb} pct={p.totalReturnPct} bold /></Stat>
      {p.held <= 0 && p.bought > 0 && <Stat label={t(lang, 'Status')}><Badge>{t(lang, 'All sold')}</Badge></Stat>}
    </div></div>
  );
}
