// DIME PORT · Settings: where prices come from, the stocks (name / market), the last refreshes, an export of everything, and how the numbers are worked out.
import { useState } from 'react';
import { Download, Pencil } from 'lucide-react';
import { useLang } from '../domain/store';
import { t } from '../lib/i18n';
import { dateTimeFmt, download } from '../lib/util';
import { Badge, Button, Card, DataTable, Empty, PageHead } from '../ui/kit';
import type { DpStock } from './api';
import { StockModal } from './forms';
import { RefreshStatusLine } from './Overview';
import { MANUAL_PROVIDER, PLANNED_PROVIDERS, providerLabel } from './prices';
import { useDp } from './shared';

export default function Settings() {
  const lang = useLang();
  const { data } = useDp();
  const [edit, setEdit] = useState<DpStock | null>(null);
  const exportAll = () => download(`dime-port-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(data, null, 2), 'application/json');
  return (
    <>
      <PageHead title={t(lang, 'DIME PORT settings')} actions={<Button onClick={exportAll}><Download size={14} />{' '}{t(lang, 'Export everything (JSON)')}</Button>} />
      <div className="grid g2 mb16">
        <Card title={t(lang, 'Price source')}>
          <div className="col">
            <div className="row"><Badge tone="good" dot>{t(lang, 'In use')}</Badge><b>{t(lang, MANUAL_PROVIDER.label)}</b></div>
            <div className="muted">{t(lang, MANUAL_PROVIDER.note)}</div>
            {PLANNED_PROVIDERS.map((p) => <div key={p.id} className="col" style={{ gap: 4 }}><div className="row"><Badge>{t(lang, 'Next phase')}</Badge><b>{t(lang, p.label)}</b></div><div className="muted">{t(lang, p.note)}</div></div>)}
            <div className="muted" style={{ fontSize: 12.5 }}>{t(lang, 'Prices are never fetched in the background: only when you press REFRESH PRICE.')}</div>
          </div>
        </Card>
        <Card title={t(lang, 'How the numbers are worked out')}>
          <ul className="dp-method">
            <li>{t(lang, 'Total investment of a buy = shares × price (or the amount paid) + fee + VAT on the fee; in THB at the rate of the buy date, kept for ever.')}</li>
            <li>{t(lang, 'VAT is charged on the fee or commission only, never on the shares; withholding tax on dividends is a separate tax.')}</li>
            <li>{t(lang, 'A sale takes shares at the weighted average cost of what is held: realized P/L = what the sale brought (after its fee and VAT, at the rate of the sale date) − that THB cost.')}</li>
            <li>{t(lang, 'Invested capital = the cost of the shares still held. Average cost = that cost ÷ those shares.')}</li>
            <li>{t(lang, 'Market value = shares held × last refreshed price × last refreshed THB rate. Unrealized P/L = market value − invested capital.')}</li>
            <li>{t(lang, 'Dividends = net (after withholding tax and fees) × the rate of the payment date.')}</li>
            <li>{t(lang, 'Total return = realized + unrealized + dividends. Total return % = total return ÷ the cost of every share ever bought (each share counted once).')}</li>
          </ul>
        </Card>
      </div>
      <Card title={t(lang, 'Stocks')} flush className="mb16">
        <DataTable rows={data.stocks} rowKey={(s) => s.id} pageSize={50} empty={<Empty title={t(lang, 'No stocks yet')} />}
          cols={[
            { key: 's', header: t(lang, 'Stock symbol'), render: (s) => <b>{s.symbol}</b>, sort: (s) => s.symbol },
            { key: 'n', header: t(lang, 'Company name'), render: (s) => s.name },
            { key: 'e', header: t(lang, 'Market / exchange'), render: (s) => s.exchange },
            { key: 'c', header: t(lang, 'Currency'), render: (s) => s.currency },
            { key: 'a', header: '', right: true, render: (s) => <Button size="sm" variant="ghost" onClick={() => setEdit(s)} aria-label={t(lang, 'Stock details')}><Pencil size={14} /></Button> },
          ]} />
      </Card>
      <Card title={t(lang, 'Last price refreshes')}>
        {data.refreshes.length ? <div className="col">{data.refreshes.map((r) => <RefreshStatusLine key={r.id} r={r} />)}</div>
          : <Empty title={t(lang, 'No refresh yet')} />}
        {data.fx.length > 0 && <div className="muted" style={{ marginTop: 10, fontSize: 12.5 }}>
          {data.fx.map((f) => `${f.currency} ${f.rate_thb} THB (${dateTimeFmt(f.fetched_at)}, ${t(lang, providerLabel(f.provider))})`).join(' · ')}
        </div>}
      </Card>
      {edit && <StockModal stock={edit} onClose={() => setEdit(null)} />}
    </>
  );
}
