// DIME PORT forms: a buy or a sell (a buy may add a new stock), a dividend, the REFRESH PRICE form (phase 1: prices typed by the owner), a stock's details.
// Numbers are sent as typed (text): the database checks and computes them; the totals shown here are only a preview.
import { Fragment, useMemo, useRef, useState } from 'react';
import { toast, useLang } from '../domain/store';
import { t } from '../lib/i18n';
import { errorToastText } from '../lib/errorText';
import { dateTimeFmt } from '../lib/util';
import { Banner, Button, DateInput, Field, Input, Modal, Select, Seg, Textarea } from '../ui/kit';
import { dimeport, newKey, type DpStock, type DpRefresh, type FxIn, type PriceIn, type Side } from './api';
import { heldOn, portfolio, snapshotOf } from './calc';
import { cleanNum, cur, parseNum, qty, rate, thb, useDp } from './shared';
import { MANUAL_PROVIDER } from './prices';

export const EXCHANGES = ['NASDAQ', 'NYSE', 'ARCA', 'AMEX', 'SET', 'MAI', 'HKEX', 'LSE', 'TSE'];
const THB_MARKETS = ['SET', 'MAI'];
const NEW = '__new__';

/** The baht rate typed or the last refreshed one, as a hint. */
function lastRate(fx: { currency: string; rate_thb: number }[], c: string): string {
  const f = fx.find((x) => x.currency === c);
  return f ? rate(f.rate_thb) : '';
}

// ------------------------------------------------------------------------------------------------------------------------------ buy / sell
// Entered as a grid, like an Excel sheet: one row per trade under column headers, an empty row always waiting at the end. A new stock is
// added from the Ticker cell ("+ A new stock"): its symbol, company name, market and currency are typed in a line right under that row.
// Each row is saved on its own (own idempotency key), in the order of the rows, so a sale below a purchase of the same day works.
interface TRow { k: number; key: string; side: Side; sid: string; ns: { symbol: string; name: string; exchange: string; currency: string }; date: string; q: string; price: string; fee: string; fx: string; reason: string }
let rowSeq = 0;
const blankRow = (side: Side, sid: string, date: string, fx = ''): TRow => ({ k: ++rowSeq, key: newKey(), side, sid, ns: { symbol: '', name: '', exchange: 'NASDAQ', currency: 'USD' }, date, q: '', price: '', fee: '', fx, reason: '' });
const isBlank = (r: TRow) => (!r.sid || (r.sid === NEW && !r.ns.symbol.trim() && !r.ns.name.trim())) && !r.q.trim() && !r.price.trim() && !r.fee.trim() && !r.reason.trim();
/** the grid always ends with one empty row */
const withWaiting = (rs: TRow[], side: Side, sid: string, date: string): TRow[] => { const last = rs[rs.length - 1]; return last && !isBlank(last) ? [...rs, blankRow(last.side ?? side, sid, last.date || date)] : rs; };

export function TradeModal({ side: side0, stockId, onClose }: { side: Side; stockId?: string; onClose: () => void }) {
  const lang = useLang();
  const { data, pf, today, reload } = useDp();
  const startSid = stockId ?? (data.stocks.length ? '' : NEW);
  const [rows, setRows] = useState<TRow[]>(() => withWaiting([blankRow(side0, startSid, today)], side0, stockId ?? '', today));
  const [busy, setBusy] = useState(false); const [problem, setProblem] = useState('');
  const [saved, setSaved] = useState(0);
  const set = (k: number, patch: Partial<TRow>) => setRows((rs) => {
    const next = rs.map((r) => (r.k === k ? { ...r, ...patch } : r));
    return withWaiting(next, side0, stockId ?? '', today);   // an empty row always waits at the end
  });
  const remove = (k: number) => setRows((rs) => { const next = rs.filter((r) => r.k !== k); return next.length ? withWaiting(next, side0, stockId ?? '', today) : [blankRow(side0, startSid, today)]; });
  const stockOf = (r: TRow) => data.stocks.find((s) => s.id === r.sid) ?? null;
  const currencyOf = (r: TRow) => (r.sid === NEW ? r.ns.currency : stockOf(r)?.currency ?? 'USD');
  const calc = (r: TRow) => {
    const c = currencyOf(r), isThb = c === 'THB';
    const nq = parseNum(r.q), np = parseNum(r.price), nf = parseNum(r.fee || '0'), nfx = isThb ? 1 : parseNum(r.fx);
    const total = nq != null && np != null && nf != null ? (r.side === 'BUY' ? nq * np + nf : nq * np - nf) : null;
    return { c, isThb, nq, np, nf, nfx, total, totalThb: total != null && nfx != null ? total * nfx : null };
  };
  const filled = rows.filter((r) => !isBlank(r));
  const sumThb = filled.reduce((s, r) => { const x = calc(r).totalThb; return s + (x == null ? 0 : (r.side === 'BUY' ? x : -x)); }, 0);

  const check = (r: TRow, n: number): string => {
    const p = (m: string, v?: Record<string, string | number>) => t(lang, 'Row {n}', { n }) + ': ' + t(lang, m, v);
    const x = calc(r);
    if (r.sid === '') return p('Choose the stock.');
    if (r.sid === NEW && (!r.ns.symbol.trim() || !r.ns.name.trim())) return p('Enter the symbol and the company name.');
    if (!r.date) return p('Enter the date.');
    if (x.nq == null || x.nq <= 0) return p('Enter the number of shares (more than 0).');
    if (x.np == null || x.np < 0) return p('Enter the price per share.');
    if (x.nf == null || x.nf < 0) return p('The fee cannot be negative.');
    if (x.nfx == null || x.nfx <= 0) return p('Enter the exchange rate to THB on that day.');
    if (r.side === 'SELL') {
      // what is held that day, with the rows above in this grid counted in
      const s = stockOf(r); if (!s) return p('Choose the stock.');
      const before = rows.slice(0, rows.indexOf(r)).filter((o) => o.sid === r.sid && !isBlank(o) && o.date <= r.date).reduce((a, o) => a + (calc(o).nq ?? 0) * (o.side === 'BUY' ? 1 : -1), 0);
      const held = heldOn(data, s.id, r.date) + before;
      if (x.nq > held + 1e-9) return p('You hold {n} shares on that day: you cannot sell more.', { n: qty(held) });
    }
    return '';
  };

  const save = async () => {
    setProblem('');
    if (!filled.length) return setProblem(t(lang, 'Enter at least one row.'));
    for (const [i, r] of filled.entries()) { const m = check(r, i + 1); if (m) return setProblem(m); }
    setBusy(true);
    let done = 0;
    const created = new Map<string, string>();   // a new stock typed on several rows is created once
    try {
      for (const r of filled) {
        const x = calc(r);
        let id = r.sid;
        if (r.sid === NEW) {
          const nk = r.ns.symbol.trim().toUpperCase() + '|' + r.ns.exchange.trim().toUpperCase();
          const had = created.get(nk);
          const s = had ? { id: had } : await dimeport.saveStock(null, r.ns.symbol, r.ns.name, r.ns.exchange, r.ns.currency); id = s.id; created.set(nk, s.id);
          setRows((rs) => rs.map((o) => (o.sid === NEW && o.ns.symbol.trim().toUpperCase() === r.ns.symbol.trim().toUpperCase() ? { ...o, sid: s.id } : o)));
        }
        await dimeport.addTrade({ stockId: id, side: r.side, date: r.date, qty: cleanNum(r.q), price: cleanNum(r.price), fee: cleanNum(r.fee || '0'), fx: x.isThb ? '1' : cleanNum(r.fx), reason: r.reason, note: '', key: r.key });
        done++; setSaved((n) => n + 1);
        setRows((rs) => rs.filter((o) => o.k !== r.k));   // a saved row leaves the grid: a retry never sends it again
      }
      toast('success', t(lang, done === 1 ? (filled[0].side === 'BUY' ? 'Purchase recorded' : 'Sale recorded') : '{n} transactions recorded', { n: done }));
      await reload(); onClose();
    } catch (e) {
      setProblem(t(lang, 'Row {n}', { n: done + 1 }) + ': ' + errorToastText(lang, (e as Error).message) + (done ? ' · ' + t(lang, '{n} rows above were saved.', { n: done }) : ''));
      setRows((rs) => (rs.length && isBlank(rs[rs.length - 1]) ? rs : [...rs, blankRow(side0, stockId ?? '', today)]));
      await reload();
    } finally { setBusy(false); }
  };

  const cols = 12;
  return (
    <Modal title={t(lang, side0 === 'BUY' ? 'Add investment' : 'Add sell transaction')} onClose={onClose} size="xl"
      desc={t(lang, 'One row per purchase or sale, like a spreadsheet. An empty row always waits at the end.')}
      footer={<><Button onClick={onClose}>{t(lang, 'Cancel')}</Button><Button variant="primary" loading={busy} disabled={busy || !filled.length} onClick={() => void save()} data-testid="dp-trade-save">{t(lang, filled.length > 1 ? 'Save {n} rows' : filled[0]?.side === 'SELL' ? 'Save sale' : 'Save purchase', { n: filled.length })}</Button></>}>
      <div className="col">
        <div className="lgrid-wrap">
          <table className="lgrid dp-grid" aria-label={t(lang, 'Transactions to record')}>
            <thead><tr>
              <th className="n">#</th><th>{t(lang, 'Date')}</th><th>{t(lang, 'Buy or sell')}</th><th>{t(lang, 'Ticker')}</th>
              <th className="num">{t(lang, 'Shares')}</th><th className="num">{t(lang, 'Price per share')}</th><th className="num">{t(lang, 'Fee')}</th>
              <th className="num">{t(lang, 'Rate (THB)')}</th><th className="num">{t(lang, 'Total')}</th><th className="num">{t(lang, 'Total (THB)')}</th>
              <th>{t(lang, 'Reason / note')}</th><th className="act" aria-label={t(lang, 'Remove')} />
            </tr></thead>
            <tbody>
              {rows.map((r, i) => {
                const x = calc(r); const waiting = i === rows.length - 1 && isBlank(r);
                const choices = r.side === 'SELL' ? pf.held.map((p) => p.stock) : data.stocks;
                const s = stockOf(r);
                const held = r.side === 'SELL' && s ? heldOn(data, s.id, r.date || today) : null;
                return (<Fragment key={r.k}>
                  <tr data-testid="dp-row" className={waiting ? 'waiting' : undefined}>
                    <td className="n">{i + 1}</td>
                    <td className="dp-gdate"><DateInput value={r.date} onChange={(v) => set(r.k, { date: v })} max={today} aria-label={t(lang, 'Date, row {n}', { n: i + 1 })} data-testid="dp-date" /></td>
                    <td><Select value={r.side} onChange={(e) => { const v = e.target.value as Side; set(r.k, { side: v, sid: v === 'SELL' && r.sid === NEW ? '' : r.sid }); }} aria-label={t(lang, 'Buy or sell, row {n}', { n: i + 1 })} data-testid="dp-side" className="dp-gside">
                      <option value="BUY">{t(lang, 'Buy')}</option><option value="SELL" disabled={!pf.held.length}>{t(lang, 'Sell shares')}</option>
                    </Select></td>
                    <td><Select value={r.sid} onChange={(e) => { const v = e.target.value; const st = data.stocks.find((o) => o.id === v); set(r.k, { sid: v, fx: r.fx || (st && st.currency !== 'THB' ? lastRate(data.fx, st.currency) : '') }); }} disabled={!!stockId} aria-label={t(lang, 'Ticker, row {n}', { n: i + 1 })} data-testid="dp-stock">
                      <option value="">{t(lang, 'Choose…')}</option>
                      {choices.map((o) => <option key={o.id} value={o.id}>{o.symbol} · {o.name} ({o.exchange})</option>)}
                      {r.side === 'BUY' && <option value={NEW}>{t(lang, '+ A new stock')}</option>}
                    </Select></td>
                    <td><Input className="num" inputMode="decimal" value={r.q} onChange={(e) => set(r.k, { q: e.target.value })} placeholder={held != null ? t(lang, 'held {n}', { n: qty(held) }) : ''} aria-label={t(lang, 'Shares, row {n}', { n: i + 1 })} data-testid="dp-qty" /></td>
                    <td><Input className="num" inputMode="decimal" value={r.price} onChange={(e) => set(r.k, { price: e.target.value })} placeholder={x.c} aria-label={t(lang, 'Price per share ({c}), row {n}', { c: x.c, n: i + 1 })} data-testid="dp-price" /></td>
                    <td><Input className="num" inputMode="decimal" value={r.fee} onChange={(e) => set(r.k, { fee: e.target.value })} placeholder="0" aria-label={t(lang, 'Transaction fee ({c}), row {n}', { c: x.c, n: i + 1 })} data-testid="dp-fee" /></td>
                    <td>{x.isThb ? <span className="ro-cell">1</span> : <Input className="num" inputMode="decimal" value={r.fx} onChange={(e) => set(r.k, { fx: e.target.value })} placeholder={lastRate(data.fx, x.c)} aria-label={t(lang, 'Exchange rate (THB for 1 {c}), row {n}', { c: x.c, n: i + 1 })} data-testid="dp-fx" />}</td>
                    <td className="ro num" data-testid="dp-total">{waiting ? '' : cur(x.total, x.c)}</td>
                    <td className="ro num" data-testid="dp-total-thb">{waiting ? '' : thb(x.totalThb)}</td>
                    <td><Input value={r.reason} onChange={(e) => set(r.k, { reason: e.target.value })} maxLength={1000} aria-label={t(lang, 'Reason / note, row {n}', { n: i + 1 })} data-testid="dp-reason" /></td>
                    <td className="act">{!waiting && <Button icon variant="ghost" aria-label={t(lang, 'Remove row {n}', { n: i + 1 })} onClick={() => remove(r.k)}>×</Button>}</td>
                  </tr>
                  {r.sid === NEW && <tr className="dp-newstock" data-testid="dp-newstock">
                    <td className="n" />
                    <td colSpan={cols - 1}>
                      <div className="dp-newstock-in">
                        <span className="muted">{t(lang, 'New stock')}:</span>
                        <Input value={r.ns.symbol} onChange={(e) => set(r.k, { ns: { ...r.ns, symbol: e.target.value.toUpperCase() } })} maxLength={15} placeholder={t(lang, 'Stock symbol')} aria-label={t(lang, 'Stock symbol, row {n}', { n: i + 1 })} data-testid="dp-new-symbol" />
                        <Input value={r.ns.name} onChange={(e) => set(r.k, { ns: { ...r.ns, name: e.target.value } })} maxLength={120} placeholder={t(lang, 'Company name')} aria-label={t(lang, 'Company name, row {n}', { n: i + 1 })} data-testid="dp-new-name" />
                        <Input list="dp-exchanges" value={r.ns.exchange} onChange={(e) => { const v = e.target.value.toUpperCase(); set(r.k, { ns: { ...r.ns, exchange: v, currency: THB_MARKETS.includes(v) ? 'THB' : r.ns.currency === 'THB' ? 'USD' : r.ns.currency } }); }} maxLength={12} placeholder={t(lang, 'Market / exchange')} aria-label={t(lang, 'Market / exchange, row {n}', { n: i + 1 })} />
                        <Input value={r.ns.currency} onChange={(e) => set(r.k, { ns: { ...r.ns, currency: e.target.value.toUpperCase() } })} maxLength={3} placeholder={t(lang, 'Currency')} aria-label={t(lang, 'Currency, row {n}', { n: i + 1 })} />
                      </div>
                    </td>
                  </tr>}
                </Fragment>);
              })}
            </tbody>
            <tfoot><tr><td className="n" /><td colSpan={8} className="ro">{t(lang, '{n} rows', { n: filled.length })}{saved ? ` · ${t(lang, '{n} saved', { n: saved })}` : ''}</td><td className="ro num" data-testid="dp-grid-sum">{filled.length ? thb(sumThb) : ''}</td><td colSpan={2} /></tr></tfoot>
          </table>
          <datalist id="dp-exchanges">{EXCHANGES.map((x) => <option key={x} value={x} />)}</datalist>
        </div>
        <div className="muted" style={{ fontSize: 12.5 }}>{t(lang, 'Fractions of a share are fine, e.g. 0.125. The rate is THB for 1 unit of the stock currency on that day; the last refreshed rate is shown in the empty cell. A sale is checked against what you hold on its day.')}</div>
        {problem && <Banner tone="bad">{problem}</Banner>}
      </div>
    </Modal>
  );
}

// ------------------------------------------------------------------------------------------------------------------------------ dividends
export function DividendModal({ stockId, onClose }: { stockId?: string; onClose: () => void }) {
  const lang = useLang();
  const { data, today, reload } = useDp();
  const key = useRef(newKey());
  const [sid, setSid] = useState(stockId ?? '');
  const stock = data.stocks.find((s) => s.id === sid) ?? null;
  const [pay, setPay] = useState(today); const [ex, setEx] = useState(''); const [rec, setRec] = useState(''); const [ann, setAnn] = useState('');
  const [shares, setShares] = useState(''); const [ps, setPs] = useState(''); const [tax, setTax] = useState(''); const [fees, setFees] = useState('');
  const [currency, setCurrency] = useState(stock?.currency ?? ''); const [fx, setFx] = useState(''); const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false); const [problem, setProblem] = useState('');
  const c = currency || stock?.currency || 'USD';
  const isThb = c === 'THB';
  const nsh = parseNum(shares), nps = parseNum(ps), ntax = parseNum(tax || '0'), nfee = parseNum(fees || '0'), nfx = isThb ? 1 : parseNum(fx);
  const gross = nsh != null && nps != null ? nsh * nps : null;
  const net = gross != null && ntax != null && nfee != null ? gross - ntax - nfee : null;
  const eligible = stock ? heldOn(data, stock.id, ex || pay || today) : 0;
  const pick = (id: string) => { setSid(id); const s = data.stocks.find((x) => x.id === id); setCurrency(s?.currency ?? ''); };

  const save = async () => {
    setProblem('');
    if (!stock) return setProblem(t(lang, 'Choose the stock.'));
    if (!pay) return setProblem(t(lang, 'Enter the payment date.'));
    if (nsh == null || nsh <= 0) return setProblem(t(lang, 'Enter the eligible shares (more than 0).'));
    if (nps == null || nps <= 0) return setProblem(t(lang, 'Enter the dividend per share.'));
    if (ntax == null || ntax < 0 || nfee == null || nfee < 0) return setProblem(t(lang, 'The tax and fees cannot be negative.'));
    if (net != null && net < 0) return setProblem(t(lang, 'The tax and fees are more than the dividend.'));
    if (nfx == null || nfx <= 0) return setProblem(t(lang, 'Enter the exchange rate to THB on that day.'));
    setBusy(true);
    try {
      await dimeport.addDividend({ stockId: stock.id, payDate: pay, shares: cleanNum(shares), perShare: cleanNum(ps), tax: cleanNum(tax || '0'), fees: cleanNum(fees || '0'),
        currency: c, fx: isThb ? '1' : cleanNum(fx), announce: ann || null, ex: ex || null, record: rec || null, note, key: key.current });
      toast('success', t(lang, 'Dividend recorded'));
      await reload(); onClose();
    } catch (e) { setProblem(errorToastText(lang, (e as Error).message)); }
    finally { setBusy(false); }
  };

  return (
    <Modal title={t(lang, 'Record a dividend')} desc={t(lang, 'Only a dividend already paid to you: an announced one is recorded once it arrives.')} onClose={onClose} size="lg"
      footer={<><Button onClick={onClose}>{t(lang, 'Cancel')}</Button><Button variant="primary" loading={busy} disabled={busy} onClick={() => void save()} data-testid="dp-div-save">{t(lang, 'Save dividend')}</Button></>}>
      <div className="col">
        <div className="form-grid">
          <Field label={t(lang, 'Ticker')} full>
            <Select value={sid} onChange={(e) => pick(e.target.value)} disabled={!!stockId} data-testid="dp-div-stock">
              <option value="">{t(lang, 'Choose…')}</option>
              {data.stocks.map((s) => <option key={s.id} value={s.id}>{s.symbol} · {s.name}</option>)}
            </Select>
          </Field>
          <Field label={t(lang, 'Payment date')}><DateInput value={pay} onChange={setPay} max={today} data-testid="dp-div-pay" /></Field>
          <Field label={t(lang, 'Ex-dividend date (optional)')}><DateInput value={ex} onChange={setEx} /></Field>
          <Field label={t(lang, 'Record date (optional)')}><DateInput value={rec} onChange={setRec} /></Field>
          <Field label={t(lang, 'Announcement date (optional)')}><DateInput value={ann} onChange={setAnn} /></Field>
          <Field label={t(lang, 'Shares eligible')} hint={stock ? <span>{t(lang, 'You held {n} on {d}', { n: qty(eligible), d: t(lang, ex ? 'the ex-dividend date' : 'the payment date') })} <button type="button" className="link" onClick={() => setShares(String(eligible))}>{t(lang, 'Use')}</button></span> : undefined}>
            <Input inputMode="decimal" value={shares} onChange={(e) => setShares(e.target.value)} data-testid="dp-div-shares" />
          </Field>
          <Field label={t(lang, 'Dividend per share ({c})', { c })}><Input inputMode="decimal" value={ps} onChange={(e) => setPs(e.target.value)} data-testid="dp-div-ps" /></Field>
          <Field label={t(lang, 'Withholding tax ({c})', { c })} hint={gross != null ? <span><button type="button" className="link" onClick={() => setTax((Math.round(gross * 0.15 * 1e6) / 1e6).toString())}>{t(lang, '15% (US, with a W-8BEN)')}</button> · <button type="button" className="link" onClick={() => setTax((Math.round(gross * 0.1 * 1e6) / 1e6).toString())}>10%</button></span> : undefined}>
            <Input inputMode="decimal" value={tax} onChange={(e) => setTax(e.target.value)} placeholder="0" data-testid="dp-div-tax" />
          </Field>
          <Field label={t(lang, 'Other fees ({c})', { c })}><Input inputMode="decimal" value={fees} onChange={(e) => setFees(e.target.value)} placeholder="0" /></Field>
          <Field label={t(lang, 'Currency')}><Input value={c} onChange={(e) => setCurrency(e.target.value.toUpperCase())} maxLength={3} /></Field>
          {!isThb && <Field label={t(lang, 'Exchange rate (THB for 1 {c})', { c })} hint={t(lang, 'The rate of the payment date. Last refreshed: {r}', { r: lastRate(data.fx, c) || '–' })}>
            <Input inputMode="decimal" value={fx} onChange={(e) => setFx(e.target.value)} data-testid="dp-div-fx" />
          </Field>}
          <Field label={t(lang, 'Notes (optional)')} full><Input value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} /></Field>
        </div>
        <div className="dp-preview" data-testid="dp-div-total">
          <span>{t(lang, 'Gross dividend')} <b className="num">{cur(gross, c)}</b></span>
          <span>{t(lang, 'Net')} <b className="num">{cur(net, c)}</b></span>
          <span>{t(lang, 'Net (THB)')} <b className="num">{net != null && nfx != null ? thb(net * nfx) : '–'}</b></span>
        </div>
        {problem && <Banner tone="bad">{problem}</Banner>}
      </div>
    </Modal>
  );
}

// ------------------------------------------------------------------------------------------------------------------------------ REFRESH PRICE
/**
 * Phase 1: the latest prices are typed (from the Dime! app or any quote), with the baht rate of each foreign currency held. A stock left empty keeps
 * its last price and is listed as "not updated" (partial). Nothing is asked of any market-data service. After a refresh that brought at least one price,
 * the totals of the day are saved as the snapshot of today.
 */
export function RefreshModal({ onClose, onDone }: { onClose: () => void; onDone: (r: DpRefresh) => void }) {
  const lang = useLang();
  const { data, pf, reload } = useDp();
  const held = pf.held;
  const currencies = useMemo(() => [...new Set(held.map((p) => p.stock.currency).filter((c) => c !== 'THB'))].sort(), [held]);
  const [prices, setPrices] = useState<Record<string, string>>({});
  const [rates, setRates] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false); const [problem, setProblem] = useState('');

  const save = async () => {
    setProblem('');
    const ps: PriceIn[] = [];
    for (const p of held) {
      const v = (prices[p.stock.id] ?? '').trim();
      if (!v) continue;
      const n = parseNum(v);
      if (n == null || n <= 0) return setProblem(t(lang, 'The price of {s} must be a number above 0.', { s: p.stock.symbol }));
      ps.push({ stock_id: p.stock.id, price: n });
    }
    const fx: FxIn[] = [];
    for (const c of currencies) {
      const v = (rates[c] ?? '').trim();
      if (!v) continue;
      const n = parseNum(v);
      if (n == null || n <= 0) return setProblem(t(lang, 'The THB rate of {c} must be a number above 0.', { c }));
      fx.push({ currency: c, rate_thb: n });
    }
    const needRate = currencies.filter((c) => !rates[c]?.trim() && !data.fx.some((f) => f.currency === c) && ps.some((p) => held.find((h) => h.stock.id === p.stock_id)?.stock.currency === c));
    if (needRate.length) return setProblem(t(lang, 'Enter the THB rate of {c}: there is no earlier one to use.', { c: needRate.join(', ') }));
    setBusy(true);
    try {
      const r = await dimeport.savePrices(MANUAL_PROVIDER.id, held.map((p) => p.stock.id), ps, fx);
      const fresh = await reload();
      if (fresh && r.status !== 'failed') { await dimeport.saveSnapshot(snapshotOf(portfolio(fresh))); await reload(); }
      onDone(r); onClose();
    } catch (e) { setProblem(errorToastText(lang, (e as Error).message)); }
    finally { setBusy(false); }
  };

  return (
    <Modal title={t(lang, 'Refresh price')} size="lg" onClose={onClose}
      desc={t(lang, 'Type the latest price of each stock you hold (e.g. from the Dime! app). A stock left empty keeps its last price. Nothing is fetched automatically.')}
      footer={<><Button onClick={onClose}>{t(lang, 'Cancel')}</Button><Button variant="primary" loading={busy} disabled={busy || !held.length} onClick={() => void save()} data-testid="dp-refresh-save">{t(lang, 'Update prices')}</Button></>}>
      {!held.length ? <Banner>{t(lang, 'You hold no shares now: there is nothing to price.')}</Banner> : (
        <div className="col">
          <table className="t dp-refresh">
            <thead><tr><th>{t(lang, 'Ticker')}</th><th className="r">{t(lang, 'Shares held')}</th><th className="r">{t(lang, 'Last price')}</th><th>{t(lang, 'New price')}</th></tr></thead>
            <tbody>
              {held.map((p) => (
                <tr key={p.stock.id}>
                  <td><b>{p.stock.symbol}</b> <span className="muted">{p.stock.exchange}</span></td>
                  <td className="r num">{qty(p.held)}</td>
                  <td className="r num">{p.price ? <>{cur(p.price.price, p.stock.currency)}<div className="muted" style={{ fontSize: 11.5 }}>{dateTimeFmt(p.price.fetched_at)}</div></> : <span className="muted">{t(lang, 'none yet')}</span>}</td>
                  <td><Input sm inputMode="decimal" aria-label={t(lang, 'New price of {s}', { s: p.stock.symbol })} value={prices[p.stock.id] ?? ''} onChange={(e) => setPrices({ ...prices, [p.stock.id]: e.target.value })} placeholder={p.stock.currency} data-testid={`dp-px-${p.stock.symbol}`} /></td>
                </tr>
              ))}
            </tbody>
          </table>
          {currencies.length > 0 && <div className="form-grid">
            {currencies.map((c) => (
              <Field key={c} label={t(lang, 'THB for 1 {c} today', { c })} hint={t(lang, 'Last: {r}', { r: lastRate(data.fx, c) || '–' })}>
                <Input inputMode="decimal" value={rates[c] ?? ''} onChange={(e) => setRates({ ...rates, [c]: e.target.value })} data-testid={`dp-rate-${c}`} />
              </Field>
            ))}
          </div>}
          {problem && <Banner tone="bad">{problem}</Banner>}
        </div>
      )}
    </Modal>
  );
}

// ------------------------------------------------------------------------------------------------------------------------------ a stock's details
export function StockModal({ stock, onClose }: { stock: DpStock; onClose: () => void }) {
  const lang = useLang();
  const { data, reload } = useDp();
  const used = data.trades.some((x) => x.stock_id === stock.id) || data.dividends.some((x) => x.stock_id === stock.id);
  const [f, setF] = useState({ symbol: stock.symbol, name: stock.name, exchange: stock.exchange, currency: stock.currency });
  const [busy, setBusy] = useState(false); const [problem, setProblem] = useState('');
  const save = async () => {
    setBusy(true); setProblem('');
    try { await dimeport.saveStock(stock.id, f.symbol, f.name, f.exchange, f.currency); toast('success', t(lang, 'Saved')); await reload(); onClose(); }
    catch (e) { setProblem(errorToastText(lang, (e as Error).message)); }
    finally { setBusy(false); }
  };
  return (
    <Modal title={t(lang, 'Stock details')} onClose={onClose}
      footer={<><Button onClick={onClose}>{t(lang, 'Cancel')}</Button><Button variant="primary" loading={busy} disabled={busy} onClick={() => void save()}>{t(lang, 'Save')}</Button></>}>
      <div className="form-grid">
        <Field label={t(lang, 'Stock symbol')} hint={used ? t(lang, 'Fixed once something is recorded on the stock') : undefined}><Input value={f.symbol} disabled={used} onChange={(e) => setF({ ...f, symbol: e.target.value.toUpperCase() })} /></Field>
        <Field label={t(lang, 'Company name')}><Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
        <Field label={t(lang, 'Market / exchange')}><Input list="dp-exchanges2" value={f.exchange} onChange={(e) => setF({ ...f, exchange: e.target.value.toUpperCase() })} /><datalist id="dp-exchanges2">{EXCHANGES.map((x) => <option key={x} value={x} />)}</datalist></Field>
        <Field label={t(lang, 'Currency')}><Input value={f.currency} disabled={used} onChange={(e) => setF({ ...f, currency: e.target.value.toUpperCase() })} maxLength={3} /></Field>
      </div>
      {problem && <div style={{ marginTop: 10 }}><Banner tone="bad">{problem}</Banner></div>}
    </Modal>
  );
}
