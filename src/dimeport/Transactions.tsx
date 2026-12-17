// DIME PORT · Investment transactions: every buy and sell (search, filter, sort), with void for a mistake. Also the trade and dividend tables used on
// the stock page and the dividends page.
import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Ban, Download, Plus } from 'lucide-react';
import { toast, useLang } from '../domain/store';
import { t } from '../lib/i18n';
import { errorToastText } from '../lib/errorText';
import { dateFmt, download, toCSV } from '../lib/util';
import { Badge, Button, Card, DataTable, Empty, PageHead, Select, Seg, useConfirm } from '../ui/kit';
import { dimeport, type DpDividend, type DpTrade } from './api';
import { tradeOrder, type Realized } from './calc';
import { TradeModal } from './forms';
import { cur, PL, qty, rate, thb, useDp } from './shared';

type SideF = 'all' | 'BUY' | 'SELL';

export default function Transactions() {
  const lang = useLang();
  const { data, pf } = useDp();
  const [side, setSide] = useState<SideF>('all');
  const [stock, setStock] = useState('');
  const [voided, setVoided] = useState(false);
  const [modal, setModal] = useState<'' | 'BUY' | 'SELL'>('');
  const rows = data.trades.filter((x) => (side === 'all' || x.side === side) && (!stock || x.stock_id === stock) && (voided || !x.voided_at));
  const realized = pf.positions.flatMap((p) => p.realized);
  const exportCsv = () => {
    const sym = (id: string) => data.stocks.find((s) => s.id === id)?.symbol ?? '';
    download('dime-port-transactions.csv', toCSV([
      ['date', 'symbol', 'side', 'qty', 'price', 'fee', 'currency', 'fx_rate', 'total', 'total_thb', 'reason', 'note', 'voided_at', 'void_reason'],
      ...[...data.trades].sort(tradeOrder).map((x) => [x.trade_date, sym(x.stock_id), x.side, x.qty, x.price, x.fee, x.currency, x.fx_rate, x.total, x.total_thb, x.reason, x.note, x.voided_at, x.void_reason]),
    ]));
  };
  return (
    <>
      <PageHead title={t(lang, 'Investment transactions')} desc={t(lang, 'Every purchase and sale as recorded. Nothing is changed afterwards: a mistake is voided (kept, with the reason) and recorded again.')}
        actions={<>
          <Button onClick={exportCsv} disabled={!data.trades.length}><Download size={14} />{' '}{t(lang, 'Export CSV')}</Button>
          <Button onClick={() => setModal('SELL')} disabled={!pf.held.length}>{t(lang, 'Add sell transaction')}</Button>
          <Button variant="primary" onClick={() => setModal('BUY')}><Plus size={14} />{' '}{t(lang, 'Add investment')}</Button>
        </>} />
      <div className="row wrap mb16">
        <Seg value={side} onChange={setSide} label={t(lang, 'Type')} options={[{ v: 'all', label: t(lang, 'All') }, { v: 'BUY', label: t(lang, 'Buys') }, { v: 'SELL', label: t(lang, 'Sells') }]} />
        <Select value={stock} onChange={(e) => setStock(e.target.value)} style={{ width: 'auto', minWidth: 160 }} aria-label={t(lang, 'Ticker')}>
          <option value="">{t(lang, 'All stocks')}</option>
          {data.stocks.map((s) => <option key={s.id} value={s.id}>{s.symbol}</option>)}
        </Select>
        <label className="row" style={{ gap: 6 }}><input type="checkbox" checked={voided} onChange={(e) => setVoided(e.target.checked)} />{t(lang, 'Show voided')}</label>
      </div>
      <Card flush><TradeTable trades={rows} withStock realized={realized} /></Card>
      {modal && <TradeModal side={modal} onClose={() => setModal('')} />}
    </>
  );
}

export function TradeTable({ trades, withStock, realized }: { trades: DpTrade[]; withStock: boolean; realized: Realized[] }) {
  const lang = useLang();
  const ask = useConfirm();
  const { data, reload } = useDp();
  const [busy, setBusy] = useState('');
  const sorted = useMemo(() => [...trades].sort(tradeOrder), [trades]);
  const sym = (id: string) => data.stocks.find((s) => s.id === id);
  const pnl = (id: string) => realized.find((r) => r.sellId === id);
  const voidIt = async (x: DpTrade) => {
    const r = await ask({ title: t(lang, 'Void this {side}?', { side: t(lang, x.side === 'BUY' ? 'purchase' : 'sale') }), danger: true, confirmLabel: t(lang, 'Void'),
      body: t(lang, 'It stays in the history, crossed out, and no longer counts. Record it again if it was only wrong.'), reason: t(lang, 'Why (required)') });
    if (!r.ok) return;
    setBusy(x.id);
    try { await dimeport.voidTrade(x.id, r.reason); toast('success', t(lang, 'Voided')); await reload(); }
    catch (e) { toast('error', errorToastText(lang, (e as Error).message)); }
    finally { setBusy(''); }
  };
  return (
    <DataTable rows={sorted} rowKey={(x) => x.id} pageSize={50} initialSort={{ key: 'd', dir: 'desc' }}
      search={withStock ? (x) => `${sym(x.stock_id)?.symbol ?? ''} ${x.reason ?? ''} ${x.note ?? ''}` : undefined}
      empty={<Empty title={t(lang, 'No transactions')} />}
      cols={[
        { key: 'd', header: t(lang, 'Date'), render: (x) => <span className={x.voided_at ? 'dp-void' : ''}>{dateFmt(x.trade_date)}</span>, sort: (x) => x.trade_date + x.created_at },
        ...(withStock ? [{ key: 's', header: t(lang, 'Ticker'), render: (x: DpTrade) => <Link to={`/dime-port/stocks/${x.stock_id}`} onClick={(e) => e.stopPropagation()}><b>{sym(x.stock_id)?.symbol}</b></Link>, sort: (x: DpTrade) => sym(x.stock_id)?.symbol ?? '' }] : []),
        { key: 't', header: t(lang, 'Type'), render: (x) => x.voided_at ? <Badge>{t(lang, 'Voided')}</Badge> : <Badge tone={x.side === 'BUY' ? 'info' : 'warn'}>{t(lang, x.side === 'BUY' ? 'Buy shares' : 'Sell shares')}</Badge> },
        { key: 'q', header: t(lang, 'Shares'), num: true, render: (x) => <span className={x.voided_at ? 'dp-void' : ''}>{qty(x.qty)}</span>, sort: (x) => x.qty },
        { key: 'p', header: t(lang, 'Price'), num: true, render: (x) => cur(x.price, x.currency), sort: (x) => x.price },
        { key: 'f', header: t(lang, 'Fee'), num: true, hideSm: true, render: (x) => cur(x.fee, x.currency) },
        { key: 'fx', header: t(lang, 'Rate'), num: true, hideSm: true, render: (x) => (x.currency === 'THB' ? '–' : rate(x.fx_rate)) },
        { key: 'tot', header: t(lang, 'Total (THB)'), num: true, render: (x) => <span className={x.voided_at ? 'dp-void' : ''} title={cur(x.total, x.currency)}>{thb(x.total_thb)}</span>, sort: (x) => x.total_thb },
        { key: 'pl', header: t(lang, 'Realized'), num: true, hideSm: true, render: (x) => { const r = x.side === 'SELL' && !x.voided_at ? pnl(x.id) : undefined; return r ? <PL v={r.pnlThb} /> : ''; } },
        { key: 'n', header: t(lang, 'Reason / note'), hideSm: true, render: (x) => <span className="muted" style={{ fontSize: 12.5 }}>{x.voided_at ? `${t(lang, 'Voided')}: ${x.void_reason ?? ''}` : [x.reason, x.note].filter(Boolean).join(' · ')}</span> },
        { key: 'a', header: '', right: true, render: (x) => x.voided_at ? null : <Button size="sm" variant="ghost" loading={busy === x.id} disabled={!!busy} onClick={(e) => { e.stopPropagation(); void voidIt(x); }} aria-label={t(lang, 'Void')} title={t(lang, 'Void')}><Ban size={14} /></Button> },
      ]} />
  );
}

export function DividendTable({ stockId, withStock }: { stockId?: string; withStock: boolean }) {
  const lang = useLang();
  const ask = useConfirm();
  const { data, reload } = useDp();
  const [busy, setBusy] = useState('');
  const rows = data.dividends.filter((d) => !stockId || d.stock_id === stockId);
  const sym = (id: string) => data.stocks.find((s) => s.id === id)?.symbol ?? '';
  const voidIt = async (d: DpDividend) => {
    const r = await ask({ title: t(lang, 'Void this dividend?'), danger: true, confirmLabel: t(lang, 'Void'),
      body: t(lang, 'It stays in the history, crossed out, and no longer counts. Record it again if it was only wrong.'), reason: t(lang, 'Why (required)') });
    if (!r.ok) return;
    setBusy(d.id);
    try { await dimeport.voidDividend(d.id, r.reason); toast('success', t(lang, 'Voided')); await reload(); }
    catch (e) { toast('error', errorToastText(lang, (e as Error).message)); }
    finally { setBusy(''); }
  };
  return (
    <DataTable rows={rows} rowKey={(d) => d.id} pageSize={50} initialSort={{ key: 'd', dir: 'desc' }}
      search={withStock ? (d) => `${sym(d.stock_id)} ${d.note ?? ''}` : undefined}
      empty={<Empty title={t(lang, 'No dividends recorded')} />}
      cols={[
        { key: 'd', header: t(lang, 'Payment date'), render: (d) => <span className={d.voided_at ? 'dp-void' : ''}>{dateFmt(d.pay_date)}</span>, sort: (d) => d.pay_date + d.created_at },
        ...(withStock ? [{ key: 's', header: t(lang, 'Ticker'), render: (d: DpDividend) => <Link to={`/dime-port/stocks/${d.stock_id}`}><b>{sym(d.stock_id)}</b></Link>, sort: (d: DpDividend) => sym(d.stock_id) }] : []),
        { key: 'ex', header: t(lang, 'Ex-date'), hideSm: true, render: (d) => (d.ex_date ? dateFmt(d.ex_date) : '–') },
        { key: 'sh', header: t(lang, 'Shares'), num: true, render: (d) => qty(d.shares) },
        { key: 'ps', header: t(lang, 'Per share'), num: true, render: (d) => cur(d.per_share, d.currency) },
        { key: 'g', header: t(lang, 'Gross dividend'), num: true, hideSm: true, render: (d) => cur(d.gross, d.currency) },
        { key: 'tx', header: t(lang, 'Tax + fees'), num: true, hideSm: true, render: (d) => cur(d.withholding_tax + d.other_fees, d.currency) },
        { key: 'n', header: t(lang, 'Net'), num: true, render: (d) => cur(d.net, d.currency) },
        { key: 'thb', header: t(lang, 'Net (THB)'), num: true, render: (d) => d.voided_at ? <Badge>{t(lang, 'Voided')}</Badge> : <b className="num good">{thb(d.net_thb)}</b>, sort: (d) => d.net_thb },
        { key: 'no', header: t(lang, 'Notes'), hideSm: true, render: (d) => <span className="muted" style={{ fontSize: 12.5 }}>{d.voided_at ? `${t(lang, 'Voided')}: ${d.void_reason ?? ''}` : d.note ?? ''}</span> },
        { key: 'a', header: '', right: true, render: (d) => d.voided_at ? null : <Button size="sm" variant="ghost" loading={busy === d.id} disabled={!!busy} onClick={() => void voidIt(d)} aria-label={t(lang, 'Void')} title={t(lang, 'Void')}><Ban size={14} /></Button> },
      ]} />
  );
}
