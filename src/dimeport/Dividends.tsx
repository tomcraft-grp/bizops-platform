// DIME PORT · Dividend records: the summary (this year, all time, by stock, by month, by year) and every dividend received, newest first.
import { useState } from 'react';
import { Coins, Download } from 'lucide-react';
import { useLang } from '../domain/store';
import { t } from '../lib/i18n';
import { fmtMonth } from '../lib/dates';
import { download, toCSV } from '../lib/util';
import { BarChart, HBars } from '../ui/charts';
import { Button, Card, Empty, Kpi, PageHead } from '../ui/kit';
import { dividendSummary, last12Months } from './calc';
import { DividendModal } from './forms';
import { thb, useDp } from './shared';
import { DividendTable } from './Transactions';

export default function Dividends() {
  const lang = useLang();
  const { data, today } = useDp();
  const [adding, setAdding] = useState(false);
  const s = dividendSummary(data, today);
  const months = last12Months(s.byMonth, today);
  const exportCsv = () => {
    const sym = (id: string) => data.stocks.find((x) => x.id === id)?.symbol ?? '';
    download('dime-port-dividends.csv', toCSV([
      ['pay_date', 'symbol', 'ex_date', 'record_date', 'announce_date', 'shares', 'per_share', 'gross', 'withholding_tax', 'other_fees', 'net', 'currency', 'fx_rate', 'net_thb', 'note', 'voided_at', 'void_reason'],
      ...data.dividends.map((d) => [d.pay_date, sym(d.stock_id), d.ex_date, d.record_date, d.announce_date, d.shares, d.per_share, d.gross, d.withholding_tax, d.other_fees, d.net, d.currency, d.fx_rate, d.net_thb, d.note, d.voided_at, d.void_reason]),
    ]));
  };
  return (
    <>
      <PageHead title={t(lang, 'Dividend records')} desc={t(lang, 'Dividends you have received (net of withholding tax and fees), in baht at the rate of the payment date. They count in the total return.')}
        actions={<>
          <Button onClick={exportCsv} disabled={!data.dividends.length}><Download size={14} />{' '}{t(lang, 'Export CSV')}</Button>
          <Button variant="primary" onClick={() => setAdding(true)} disabled={!data.stocks.length} data-testid="dp-div-add"><Coins size={14} />{' '}{t(lang, 'Record dividend')}</Button>
        </>} />
      <div className="grid g3 mb16">
        <Kpi label={t(lang, 'This year ({y})', { y: today.slice(0, 4) })} value={<span data-testid="dp-div-year">{thb(s.thisYear)}</span>} tone={s.thisYear > 0 ? 'good' : undefined} />
        <Kpi label={t(lang, 'All time')} value={thb(s.allTime)} tone={s.allTime > 0 ? 'good' : undefined} />
        <Kpi label={t(lang, 'Stocks that paid')} value={String(s.byStock.length)} />
      </div>
      {s.allTime > 0 && <div className="grid g-main mb16">
        <Card title={t(lang, 'Monthly dividend income')} sub={t(lang, 'Last 12 months, THB')}>
          <BarChart data={months.map((m) => ({ label: fmtMonth(m.month), values: { d: m.thb } }))} series={[{ key: 'd', label: t(lang, 'Dividends'), color: 'var(--s2)' }]} fmt={(n) => thb(n)} />
        </Card>
        <Card title={t(lang, 'Dividend income by stock')}>
          <HBars items={s.byStock.map((x) => ({ label: x.stock.symbol, value: x.thb }))} fmt={(n) => thb(n)} color="var(--s2)" />
        </Card>
      </div>}
      {s.byYear.length > 0 && <Card title={t(lang, 'Annual dividend income')} flush className="mb16">
        <table className="t"><tbody>{[...s.byYear].reverse().map((y) => <tr key={y.year}><td>{y.year}</td><td className="num r"><b>{thb(y.thb)}</b></td></tr>)}</tbody></table>
      </Card>}
      <Card title={t(lang, 'Dividend history')} flush>
        {data.dividends.length ? <DividendTable withStock /> : <Empty icon={<Coins />} title={t(lang, 'No dividends recorded')} hint={t(lang, 'Record a dividend when it has been paid to you.')} />}
      </Card>
      {adding && <DividendModal onClose={() => setAdding(false)} />}
    </>
  );
}
