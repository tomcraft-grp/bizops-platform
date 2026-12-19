// DIME PORT · Portfolio overview: the seven totals, REFRESH PRICE (prominent) with the result of the last refresh, and the holdings.
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Coins, Plus, RefreshCw, TrendingUp } from 'lucide-react';
import { toast, useLang } from '../domain/store';
import { t } from '../lib/i18n';
import { dateTimeFmt } from '../lib/util';
import { Badge, Banner, Button, Card, DataTable, Empty, PageHead } from '../ui/kit';
import type { DpRefresh, RefreshStatus } from './api';
import { DividendModal, RefreshModal } from './forms';
import { providerLabel } from './prices';
import { cur, PL, qty, thb, useDp } from './shared';
import { PortfolioSummary, useView, ViewToggle } from './Summary';

const STATUS_TONE: Record<RefreshStatus, 'good' | 'warn' | 'bad'> = { success: 'good', partial: 'warn', failed: 'bad' };
const STATUS_LABEL: Record<RefreshStatus, string> = { success: 'Success', partial: 'Partial success', failed: 'Failed' };

export function RefreshStatusLine({ r }: { r: DpRefresh | undefined }) {
  const lang = useLang();
  if (!r) return <span className="muted">{t(lang, 'No refresh yet: press REFRESH PRICE to put in the current prices.')}</span>;
  return (
    <div className="row wrap" style={{ gap: 8 }} data-testid="dp-last-refresh">
      <span className="muted">{t(lang, 'Last price refresh')}:</span><b>{dateTimeFmt(r.created_at)}</b>
      <Badge tone={STATUS_TONE[r.status]} dot>{t(lang, STATUS_LABEL[r.status])}</Badge>
      <span className="muted">{t(lang, '{n} of {m} stocks updated', { n: r.updated, m: r.asked })} · {t(lang, providerLabel(r.provider))}</span>
      {r.missing.length > 0 && <span className="warn">{t(lang, 'Not updated: {s}', { s: r.missing.join(', ') })}</span>}
    </div>
  );
}

export default function Overview() {
  const lang = useLang();
  const nav = useNavigate();
  const { data, pf } = useDp();
  const [modal, setModal] = useState<'' | 'div' | 'refresh'>('');
  const [view, setView] = useView();
  const last = data.refreshes[0];
  const record = () => nav('/dime-port/stocks', { state: { focus: true } });

  return (
    <>
      <PageHead title="DIME PORT" desc={t(lang, 'Your stock portfolio: what you bought, sold and received, valued at the prices of your last refresh. Amounts in THB.')}
        actions={<>
          <ViewToggle view={view} onChange={setView} />
          <Button onClick={() => setModal('div')} disabled={!data.stocks.length}><Coins size={14} />{' '}{t(lang, 'Record dividend')}</Button>
          <Button onClick={record} data-testid="dp-add"><Plus size={14} />{' '}{t(lang, 'Add investment')}</Button>
        </>} />

      <div className="card dp-refresh-bar mb16">
        <Button variant="primary" size="lg" onClick={() => setModal('refresh')} disabled={!pf.held.length} data-testid="dp-refresh"><RefreshCw size={16} />{' '}{t(lang, 'REFRESH PRICE')}</Button>
        <RefreshStatusLine r={last} />
      </div>

      {pf.unpriced.length > 0 && <Banner tone="warn">{t(lang, 'No price yet for {s}: their cost is in invested capital but not in market value or unrealized profit. Press REFRESH PRICE.', { s: pf.unpriced.map((p) => p.stock.symbol).join(', ') })}</Banner>}

      {!data.stocks.length ? (
        <Card><Empty icon={<TrendingUp />} title={t(lang, 'No investments yet')} hint={t(lang, 'Add your first purchase: the stock, the date, how many shares, the price and the rate of that day.')}
          action={<Button variant="primary" onClick={record}><Plus size={14} />{' '}{t(lang, 'Add investment')}</Button>} /></Card>
      ) : <>
        <PortfolioSummary pf={pf} view={view} />

        <Card title={t(lang, 'Holdings')} flush actions={pf.held.length ? <Button size="sm" onClick={record}>{t(lang, 'Add sell transaction')}</Button> : undefined}>
          <DataTable rows={pf.held} rowKey={(p) => p.stock.id} onRow={(p) => nav(`/dime-port/stocks/${p.stock.id}`)} pageSize={50}
            empty={<Empty title={t(lang, 'You hold no shares now')} />}
            cols={[
              { key: 's', header: t(lang, 'Ticker'), render: (p) => <div><b>{p.stock.symbol}</b><div className="muted" style={{ fontSize: 12 }}>{p.stock.name}</div></div>, sort: (p) => p.stock.symbol },
              { key: 'q', header: t(lang, 'Shares'), num: true, render: (p) => qty(p.held), sort: (p) => p.held },
              { key: 'px', header: t(lang, 'Price'), num: true, hideSm: true, render: (p) => (p.price ? cur(p.price.price, p.stock.currency) : '–') },
              { key: 'mv', header: t(lang, 'Market value'), num: true, render: (p) => thb(p.marketValueThb), sort: (p) => p.marketValueThb ?? -1 },
              { key: 'pl', header: t(lang, 'Profit/Loss'), num: true, render: (p) => <PL v={p.unrealizedThb} pct={p.unrealizedPct} />, sort: (p) => p.unrealizedThb ?? 0 },
            ]} />
        </Card>
      </>}

      {modal === 'div' && <DividendModal onClose={() => setModal('')} />}
      {modal === 'refresh' && <RefreshModal onClose={() => setModal('')} onDone={(r) => toast(r.status === 'failed' ? 'error' : 'success',
        r.status === 'failed' ? t(lang, 'No price was updated: the last prices stay.') : t(lang, '{n} of {m} stocks updated', { n: r.updated, m: r.asked }))} />}
    </>
  );
}
