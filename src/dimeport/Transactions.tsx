// DIME PORT · Investment transactions: the table to record buys, sells and dividends, and every transaction recorded (filter, edit, delete) — Ledger.tsx.
// Also the dividend table of the dividends page.
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Trash2 } from 'lucide-react';
import { toast, useLang } from '../domain/store';
import { t } from '../lib/i18n';
import { errorToastText } from '../lib/errorText';
import { dateFmt } from '../lib/util';
import { Badge, Button, DataTable, Empty, PageHead, useConfirm } from '../ui/kit';
import { dimeport, type DpDividend } from './api';
import { LedgerSection } from './Ledger';
import { cur, qty, thb, useDp } from './shared';

export default function Transactions() {
  const lang = useLang();
  return (
    <>
      <PageHead title={t(lang, 'Investment transactions')} desc={t(lang, 'Type new rows in the table and save them together. An old row can be edited or deleted from the history: the portfolio is worked out again, and what it was is kept.')} />
      <LedgerSection />
    </>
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
    const r = await ask({ title: t(lang, 'Delete this {what}?', { what: t(lang, 'dividend') }), danger: true, confirmLabel: t(lang, 'Delete'),
      body: t(lang, 'It no longer counts in the portfolio. It is kept in the archive (Show deleted) with what it was, so nothing is lost.'), reason: t(lang, 'Why (optional)'), reasonOptional: true });
    if (!r.ok) return;
    setBusy(d.id);
    try { await dimeport.voidDividend(d.id, r.reason.trim() || t(lang, 'Deleted')); toast('success', t(lang, 'Deleted')); await reload(); }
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
        { key: 'thb', header: t(lang, 'Net (THB)'), num: true, render: (d) => d.voided_at ? <Badge>{t(lang, 'Deleted')}</Badge> : <b className="num good">{thb(d.net_thb)}</b>, sort: (d) => d.net_thb },
        { key: 'no', header: t(lang, 'Notes'), hideSm: true, render: (d) => <span className="muted" style={{ fontSize: 12.5 }}>{d.voided_at ? `${t(lang, 'Deleted')}: ${d.void_reason ?? ''}` : d.note ?? ''}</span> },
        { key: 'a', header: '', right: true, render: (d) => d.voided_at ? null : <Button size="sm" variant="ghost" loading={busy === d.id} disabled={!!busy} onClick={() => void voidIt(d)} aria-label={t(lang, 'Delete')} title={t(lang, 'Delete')}><Trash2 size={14} /></Button> },
      ]} />
  );
}
