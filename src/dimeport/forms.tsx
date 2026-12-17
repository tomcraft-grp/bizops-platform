// DIME PORT forms: a buy or a sell (a buy may add a new stock), a dividend, the REFRESH PRICE form (phase 1: prices typed by the owner), a stock's details.
// Numbers are sent as typed (text): the database checks and computes them; the totals shown here are only a preview.
import { useMemo, useRef, useState } from 'react';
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
export function TradeModal({ side: side0, stockId, onClose }: { side: Side; stockId?: string; onClose: () => void }) {
  const lang = useLang();
  const { data, pf, today, reload } = useDp();
  const key = useRef(newKey());
  const [side, setSide] = useState<Side>(side0);
  const [sid, setSid] = useState(stockId ?? (data.stocks.length ? '' : NEW));
  const [ns, setNs] = useState({ symbol: '', name: '', exchange: 'NASDAQ', currency: 'USD' });
  const [date, setDate] = useState(today);
  const [q, setQ] = useState(''); const [price, setPrice] = useState(''); const [fee, setFee] = useState(''); const [fx, setFx] = useState('');
  const [reason, setReason] = useState(''); const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false); const [problem, setProblem] = useState('');
  const stock = data.stocks.find((s) => s.id === sid) ?? null;
  const currency = sid === NEW ? ns.currency : stock?.currency ?? 'USD';
  const isThb = currency === 'THB';
  const pos = stock ? pf.positions.find((p) => p.stock.id === stock.id) : undefined;
  const choices = side === 'SELL' ? pf.held.map((p) => p.stock) : data.stocks;
  const nq = parseNum(q), np = parseNum(price), nf = parseNum(fee || '0'), nfx = isThb ? 1 : parseNum(fx);
  const total = nq != null && np != null && nf != null ? (side === 'BUY' ? nq * np + nf : nq * np - nf) : null;
  const heldThen = stock ? heldOn(data, stock.id, date || today) : 0;

  const save = async () => {
    setProblem('');
    if (sid === '' ) return setProblem(t(lang, 'Choose the stock.'));
    if (sid === NEW && (!ns.symbol.trim() || !ns.name.trim())) return setProblem(t(lang, 'Enter the symbol and the company name.'));
    if (!date) return setProblem(t(lang, 'Enter the date.'));
    if (nq == null || nq <= 0) return setProblem(t(lang, 'Enter the number of shares (more than 0).'));
    if (np == null || np < 0) return setProblem(t(lang, 'Enter the price per share.'));
    if (nf == null || nf < 0) return setProblem(t(lang, 'The fee cannot be negative.'));
    if (nfx == null || nfx <= 0) return setProblem(t(lang, 'Enter the exchange rate to THB on that day.'));
    if (side === 'SELL' && nq > heldThen + 1e-9) return setProblem(t(lang, 'You hold {n} shares on that day: you cannot sell more.', { n: qty(heldThen) }));
    setBusy(true);
    try {
      let id = sid;
      if (sid === NEW) { const s = await dimeport.saveStock(null, ns.symbol, ns.name, ns.exchange, ns.currency); id = s.id; setSid(s.id); }
      await dimeport.addTrade({ stockId: id, side, date, qty: cleanNum(q), price: cleanNum(price), fee: cleanNum(fee || '0'), fx: isThb ? '1' : cleanNum(fx), reason, note, key: key.current });
      toast('success', t(lang, side === 'BUY' ? 'Purchase recorded' : 'Sale recorded'));
      await reload(); onClose();
    } catch (e) { setProblem(errorToastText(lang, (e as Error).message)); await reload(); }
    finally { setBusy(false); }
  };

  return (
    <Modal title={t(lang, side === 'BUY' ? 'Add investment' : 'Add sell transaction')} onClose={onClose} size="lg"
      footer={<><Button onClick={onClose}>{t(lang, 'Cancel')}</Button><Button variant="primary" loading={busy} disabled={busy} onClick={() => void save()} data-testid="dp-trade-save">{t(lang, side === 'BUY' ? 'Save purchase' : 'Save sale')}</Button></>}>
      <div className="col">
        {!stockId && <Seg value={side} onChange={(v) => { setSide(v); if (v === 'SELL' && sid === NEW) setSid(''); }} label={t(lang, 'Buy or sell')}
          options={[{ v: 'BUY', label: t(lang, 'Buy') }, { v: 'SELL', label: t(lang, 'Sell shares'), disabled: !pf.held.length }]} />}
        <div className="form-grid">
          <Field label={t(lang, 'Ticker')} full>
            <Select value={sid} onChange={(e) => setSid(e.target.value)} disabled={!!stockId} data-testid="dp-stock">
              <option value="">{t(lang, 'Choose…')}</option>
              {choices.map((s) => <option key={s.id} value={s.id}>{s.symbol} · {s.name} ({s.exchange})</option>)}
              {side === 'BUY' && <option value={NEW}>{t(lang, '+ A new stock')}</option>}
            </Select>
          </Field>
          {sid === NEW && <>
            <Field label={t(lang, 'Stock symbol')} hint={t(lang, 'e.g. NVDA, GOOGL, RKLB, TSLA')}>
              <Input value={ns.symbol} onChange={(e) => setNs({ ...ns, symbol: e.target.value.toUpperCase() })} maxLength={15} data-testid="dp-new-symbol" />
            </Field>
            <Field label={t(lang, 'Company name')}><Input value={ns.name} onChange={(e) => setNs({ ...ns, name: e.target.value })} maxLength={120} data-testid="dp-new-name" /></Field>
            <Field label={t(lang, 'Market / exchange')}>
              <Input list="dp-exchanges" value={ns.exchange} onChange={(e) => { const x = e.target.value.toUpperCase(); setNs({ ...ns, exchange: x, currency: THB_MARKETS.includes(x) ? 'THB' : ns.currency === 'THB' ? 'USD' : ns.currency }); }} maxLength={12} />
              <datalist id="dp-exchanges">{EXCHANGES.map((x) => <option key={x} value={x} />)}</datalist>
            </Field>
            <Field label={t(lang, 'Currency')}><Input value={ns.currency} onChange={(e) => setNs({ ...ns, currency: e.target.value.toUpperCase() })} maxLength={3} /></Field>
          </>}
          <Field label={t(lang, side === 'BUY' ? 'Purchase date' : 'Sale date')}><DateInput value={date} onChange={setDate} max={today} data-testid="dp-date" /></Field>
          <Field label={t(lang, side === 'BUY' ? 'Quantity (shares)' : 'Quantity sold')}
            hint={side === 'SELL' && stock ? <span>{t(lang, 'Held on that day: {n}', { n: qty(heldThen) })} <button type="button" className="link" onClick={() => setQ(String(heldThen))}>{t(lang, 'Sell all')}</button></span> : t(lang, 'Fractions are fine, e.g. 0.125')}>
            <Input inputMode="decimal" value={q} onChange={(e) => setQ(e.target.value)} data-testid="dp-qty" />
          </Field>
          <Field label={t(lang, side === 'BUY' ? 'Purchase price per share ({c})' : 'Selling price per share ({c})', { c: currency })}><Input inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} data-testid="dp-price" /></Field>
          <Field label={t(lang, 'Transaction fee ({c})', { c: currency })} hint={t(lang, 'Brokerage and other fees; 0 if none')}><Input inputMode="decimal" value={fee} onChange={(e) => setFee(e.target.value)} placeholder="0" /></Field>
          {!isThb && <Field label={t(lang, 'Exchange rate (THB for 1 {c})', { c: currency })} hint={t(lang, 'The rate of that day, kept with the record. Last refreshed: {r}', { r: lastRate(data.fx, currency) || '–' })}>
            <Input inputMode="decimal" value={fx} onChange={(e) => setFx(e.target.value)} data-testid="dp-fx" />
          </Field>}
          <Field label={t(lang, side === 'BUY' ? 'Why I buy (optional)' : 'Why I sell (optional)')} full hint={t(lang, 'Your own reasons: useful to look back on, and for an assistant later.')}>
            <Textarea value={reason} onChange={(e) => setReason(e.target.value)} maxLength={1000} rows={2} />
          </Field>
          <Field label={t(lang, 'Notes (optional)')} full><Input value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} /></Field>
        </div>
        <div className="dp-preview" data-testid="dp-total">
          <span>{t(lang, side === 'BUY' ? 'Total investment' : 'Total sale proceeds')}</span>
          <b className="num">{cur(total, currency)}</b>
          {!isThb && <b className="num">{total != null && nfx != null ? thb(total * nfx) : '–'}</b>}
        </div>
        {side === 'SELL' && pos && pos.avgCost != null && <div className="muted" style={{ fontSize: 13 }}>{t(lang, 'Average cost now: {c} per share. The profit of this sale is worked out FIFO (oldest shares first).', { c: cur(pos.avgCost, currency) })}</div>}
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
