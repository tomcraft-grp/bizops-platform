// DIME PORT · the ledger (owner 2026-12-19): buys, sells and dividends typed in ONE table like Excel, right on the page (no form to open), saved together
// with one button (or Ctrl+S); below it, every transaction recorded, to filter, edit (the row comes back up into the table) or delete (archived).
// The arithmetic of a row is in ledgerRows.ts (exact decimals, the same rounding as the database); the save is one call (dp_ledger_save): all rows or none.
// Keys: Tab = next cell, Enter = the same cell one row down, F8 = copy the row above into this one, Ctrl+S = save. A block copied from Excel / Google Sheets
// can be pasted into any cell: it fills the rows from there, columns in the order Date, Type, Symbol, Name, Currency, Shares, Price, Amount, Fee, VAT %,
// Rate, Notes.
import { Fragment, ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { Copy, Pencil, Save, Trash2, X } from 'lucide-react';
import { toast, useLang } from '../domain/store';
import { t } from '../lib/i18n';
import { errorToastText } from '../lib/errorText';
import { cx, dateFmt, download, toCSV } from '../lib/util';
import { Badge, Banner, Button, Card, DataTable, DateInput, Empty, Input, Select, Seg, useConfirm } from '../ui/kit';
import { dimeport, newKey, type DpData, type DpDividend, type DpStock, type DpTrade } from './api';
import { activeTrades, tradeOrder, type Portfolio } from './calc';
import { num, round, str, type Dec } from './dec';
import { computeRow, isBlankRow as blankOf, parseClipboard, PASTE_COLS, pasteInto, rowOfError, rowProblem, THB_MARKETS, toPayload, type Kind, type LRow, type PasteCol } from './ledgerRows';
import { cur, Pct, PL, qty, rate, thb, useDp } from './shared';

import { EXCHANGES } from './forms';
const CURRENCIES = ['USD', 'THB'];
const KIND_LABEL: Record<Kind, string> = { BUY: 'Buy', SELL: 'Sell', DIVIDEND: 'Dividend' };

/** A stored number as plain text (no "1e-7"), for a cell. */
const numText = (n: number | null | undefined, max = 8) => (n == null ? '' : n.toFixed(max).replace(/\.?0+$/, ''));
const lastRate = (data: DpData, c: string) => { const f = data.fx.find((x) => x.currency === c); return f ? numText(f.rate_thb, 6) : ''; };
const show = (d: Dec | null, s = 2) => (d == null ? '' : str(round(d, s), s));

let seq = 0;
function blank(data: DpData, today: string, like?: Partial<LRow>): LRow {
  const currency = like?.currency ?? 'USD';
  return { k: ++seq, key: newKey(), editId: null, kind: like?.kind ?? 'BUY', date: like?.date ?? today, symbol: like?.symbol ?? '', name: like?.name ?? '', exchange: like?.exchange ?? 'NASDAQ',
    currency, qty: '', price: '', amount: '', fee: '', vatRate: '0', vatMode: 'excl', vatAmount: '', wht: '', fx: currency === 'THB' ? '1' : lastRate(data, currency), note: '' };
}
/** A saved trade or dividend as a row of the table, to edit. Only what was typed comes back typed: a worked-out price or VAT stays worked out. */
function fromTrade(t: DpTrade, s: DpStock): LRow {
  const amountTyped = Math.abs(t.amount - Math.round(t.qty * t.price * 1e6) / 1e6) > 1e-9;
  const vatCalc = t.vat_mode === 'excl' ? Math.round(t.fee * t.vat_rate / 100 * 1e6) / 1e6 : Math.round(t.fee * t.vat_rate / (100 + t.vat_rate) * 1e6) / 1e6;
  return { k: ++seq, key: newKey(), editId: t.id, kind: t.side, date: t.trade_date, symbol: s.symbol, name: s.name, exchange: s.exchange, currency: s.currency,
    qty: numText(t.qty), price: amountTyped ? '' : numText(t.price, 6), amount: amountTyped ? numText(t.amount, 6) : '', fee: t.fee ? numText(t.fee, 6) : '',
    vatRate: numText(t.vat_rate, 4) || '0', vatMode: t.vat_mode, vatAmount: Math.abs(vatCalc - t.vat_amount) > 1e-9 ? numText(t.vat_amount, 6) : '', wht: '',
    fx: numText(t.fx_rate, 6), note: [t.reason, t.note].filter(Boolean).join(' · ') };
}
function fromDividend(d: DpDividend, s: DpStock): LRow {
  const grossTyped = Math.abs(d.gross - Math.round(d.shares * d.per_share * 1e6) / 1e6) > 1e-9;
  return { k: ++seq, key: newKey(), editId: d.id, kind: 'DIVIDEND', date: d.pay_date, symbol: s.symbol, name: s.name, exchange: s.exchange, currency: s.currency,
    qty: numText(d.shares), price: grossTyped ? '' : numText(d.per_share), amount: grossTyped ? numText(d.gross, 6) : '', fee: d.other_fees ? numText(d.other_fees, 6) : '',
    vatRate: '0', vatMode: 'excl', vatAmount: '', wht: d.withholding_tax ? numText(d.withholding_tax, 6) : '', fx: numText(d.fx_rate, 6), note: d.note ?? '' };
}

/** The stock a row is about: one already in the portfolio with its symbol (and market, when two markets have it), or null (a new one). */
function stockOf(data: DpData, r: LRow): DpStock | null {
  const sym = r.symbol.trim().toUpperCase();
  if (!sym) return null;
  const all = data.stocks.filter((s) => s.symbol === sym);
  return all.find((s) => s.exchange === r.exchange.trim().toUpperCase()) ?? all[0] ?? null;
}
/** Shares of a stock held at the end of a day, leaving out the saved trades being edited in the table. */
function heldWithout(data: DpData, stockId: string, day: string, skip: Set<string>): number {
  return activeTrades(data.trades).filter((x) => x.stock_id === stockId && x.trade_date <= day && !skip.has(x.id)).reduce((a, x) => a + (x.side === 'BUY' ? x.qty : -x.qty), 0);
}

// ------------------------------------------------------------------------------------------------------------------------------ the section
/** The table to type in, then (optional) something, then the history. stockId: everything about one stock (its page). */
export function LedgerSection({ stockId, middle, historyTitle }: { stockId?: string; middle?: ReactNode; historyTitle?: string }) {
  const [incoming, setIncoming] = useState<{ row: LRow; n: number } | null>(null);
  const counter = useRef(0);
  const gridRef = useRef<HTMLDivElement>(null);
  const edit = useCallback((row: LRow) => { counter.current += 1; setIncoming({ row, n: counter.current }); gridRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }); }, []);
  return (
    <>
      <div ref={gridRef}><LedgerGrid stockId={stockId} incoming={incoming} /></div>
      {middle}
      <History stockId={stockId} onEdit={edit} title={historyTitle} />
    </>
  );
}

// ------------------------------------------------------------------------------------------------------------------------------ the table
type Cell = 'date' | 'kind' | 'symbol' | 'name' | 'exchange' | 'currency' | 'qty' | 'price' | 'amount' | 'fee' | 'vatRate' | 'vatAmount' | 'wht' | 'fx' | 'note';

export function LedgerGrid({ stockId, incoming }: { stockId?: string; incoming?: { row: LRow; n: number } | null }) {
  const lang = useLang();
  const loc = useLocation();
  const { data, today, reload } = useDp();
  const isBlankRow = useCallback((r: LRow) => blankOf(r, !!stockId), [stockId]);
  const preset = useMemo<Partial<LRow>>(() => {
    const s = stockId ? data.stocks.find((x) => x.id === stockId) : null;
    return s ? { symbol: s.symbol, name: s.name, exchange: s.exchange, currency: s.currency } : {};
  }, [stockId, data.stocks]);
  const waitingRow = useCallback((rs: LRow[]): LRow[] => {
    const last = rs[rs.length - 1];
    return !last || !isBlankRow(last) ? [...rs, blank(data, today, { ...preset, kind: last?.editId ? 'BUY' : last?.kind ?? 'BUY', date: last?.date || today, currency: preset.currency ?? last?.currency })] : rs;
  }, [data, today, preset, isBlankRow]);
  const [rows, setRows] = useState<LRow[]>(() => [blank(data, today, preset)]);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<{ row: number | null; text: string } | null>(null);
  const [checked, setChecked] = useState(false);              // after a first try to save: every row shows what is missing
  const [vatOther, setVatOther] = useState<Record<number, boolean>>({});
  const tableRef = useRef<HTMLTableElement>(null);

  const update = (k: number, patch: Partial<LRow>) => setRows((rs) => waitingRow(rs.map((r) => (r.k === k ? fill({ ...r, ...patch }, patch) : r))));
  /** a symbol of a stock in the portfolio fills its name, market and currency (and the last rate); a new symbol leaves them to type */
  function fill(r: LRow, patch: Partial<LRow>): LRow {
    if (patch.symbol !== undefined) {
      const s = stockOf(data, r);
      if (s) return { ...r, name: s.name, exchange: s.exchange, currency: s.currency, fx: s.currency === 'THB' ? '1' : r.fx && r.fx !== '1' ? r.fx : lastRate(data, s.currency) };
    }
    if (patch.currency !== undefined) return { ...r, fx: r.currency === 'THB' ? '1' : r.fx === '1' || !r.fx ? lastRate(data, r.currency) : r.fx, exchange: r.currency === 'THB' && !THB_MARKETS.includes(r.exchange) ? 'SET' : r.currency !== 'THB' && THB_MARKETS.includes(r.exchange) ? 'NASDAQ' : r.exchange };
    return r;
  }

  // a saved row sent up from the history to edit
  useEffect(() => {
    if (!incoming) return;
    setRows((rs) => {
      if (rs.some((r) => r.editId === incoming.row.editId)) return rs;
      const filled = rs.filter((r) => !isBlankRow(r));
      return waitingRow([...filled, incoming.row]);
    });
  }, [incoming]);   // eslint-disable-line react-hooks/exhaustive-deps
  // "Add investment" elsewhere lands here with the first cell ready
  useEffect(() => {
    if ((loc.state as { focus?: boolean } | null)?.focus) tableRef.current?.querySelector<HTMLElement>('[data-r="0"][data-c="symbol"]')?.focus();
  }, [loc.state]);

  const filled = rows.filter((r) => !isBlankRow(r));
  const editing = new Set(rows.map((r) => r.editId).filter(Boolean) as string[]);
  const calcs = rows.map((r) => computeRow(r));
  const firstOfNew = new Map<string, number>();   // a new symbol: the first row that has it creates it
  rows.forEach((r, i) => { const sym = r.symbol.trim().toUpperCase(); if (sym && !stockOf(data, r) && !firstOfNew.has(sym)) firstOfNew.set(sym, i); });
  const problems = rows.map((r, i) => {
    if (isBlankRow(r)) return null;
    const s = stockOf(data, r); const sym = r.symbol.trim().toUpperCase();
    const isNew = !s && firstOfNew.get(sym) === i;
    const curOfNew = !s && firstOfNew.has(sym) && firstOfNew.get(sym) !== i ? rows[firstOfNew.get(sym)!].currency : null;
    let held: number | null = null;
    if (r.kind === 'SELL') {
      const above = rows.slice(0, i).filter((o) => !isBlankRow(o) && o.kind !== 'DIVIDEND' && o.symbol.trim().toUpperCase() === sym && o.date <= r.date)
        .reduce((a, o) => a + Number(o.qty.replace(/,/g, '') || 0) * (o.kind === 'BUY' ? 1 : -1), 0);
      held = (s ? heldWithout(data, s.id, r.date, editing) : 0) + above;
    }
    return rowProblem(r, calcs[i], { today, held, stockCurrency: s?.currency ?? curOfNew, newStock: isNew });
  });
  const sumThb = rows.reduce((a, r, i) => { const x = calcs[i].totalThb; return isBlankRow(r) || !x ? a : a + num(x) * (r.kind === 'BUY' ? 1 : -1); }, 0);
  const dirty = filled.length > 0;

  // leaving the page with rows not saved: the browser asks first
  useEffect(() => {
    if (!dirty) return;
    const h = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', h);
    return () => window.removeEventListener('beforeunload', h);
  }, [dirty]);

  const save = async () => {
    if (busy) return;
    setProblem(null); setChecked(true);
    if (!filled.length) return setProblem({ row: null, text: t(lang, 'Type at least one row.') });
    const bad = rows.findIndex((r, i) => problems[i] != null && !isBlankRow(r));
    if (bad >= 0) { const [m, v] = problems[bad]!; return setProblem({ row: bad + 1, text: t(lang, m, v) }); }
    setBusy(true);
    try {
      const payload = rows.map((r, i) => ({ r, i })).filter(({ r }) => !isBlankRow(r)).map(({ r, i }) => toPayload(r, i + 1, stockOf(data, r)?.id ?? null));
      const res = await dimeport.saveLedger(payload);
      const n = res.saved.length;
      toast('success', t(lang, n === 1 ? '1 row saved' : '{n} rows saved', { n }));
      setRows([blank(data, today, preset)]); setChecked(false); setVatOther({});
      await reload();
    } catch (e) {
      const { row, message } = rowOfError((e as Error).message);
      setProblem({ row, text: errorToastText(lang, message) });
    } finally { setBusy(false); }
  };

  // ------------------------------------------------------------------------------------------------ keyboard and paste
  const focusCell = (r: number, c: string) => requestAnimationFrame(() => {
    const h = tableRef.current?.querySelector<HTMLElement>(`[data-r="${r}"][data-c="${c}"]`);
    (h?.matches('input, select') ? h : h?.querySelector<HTMLElement>('input:not(.date-in-native), select'))?.focus();
  });
  /** the cell a key or a paste happened in (the date field sits inside a holder that carries it) */
  const hostOf = (t: EventTarget) => (t as HTMLElement).closest<HTMLElement>('[data-r]');
  const onKeyDown = (e: React.KeyboardEvent) => {
    const el = e.target as HTMLElement; const host = hostOf(el); const r = Number(host?.dataset.r); const c = host?.dataset.c;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); void save(); return; }
    if (c == null || isNaN(r)) return;
    if (e.key === 'Enter' && el.tagName !== 'BUTTON') { e.preventDefault(); focusCell(Math.min(r + 1, rows.length - 1), c); return; }
    if (e.key === 'F8') {
      e.preventDefault();
      if (r < 1) return;
      const above = rows[r - 1], me = rows[r];
      update(me.k, { kind: above.kind === 'DIVIDEND' && me.editId ? me.kind : above.kind, date: above.date, symbol: above.symbol, name: above.name, exchange: above.exchange, currency: above.currency,
        qty: above.qty, price: above.price, amount: above.amount, fee: above.fee, vatRate: above.vatRate, vatMode: above.vatMode, vatAmount: above.vatAmount, wht: above.wht, fx: above.fx, note: above.note });
    }
  };
  const onPaste = (e: React.ClipboardEvent) => {
    const host = hostOf(e.target); const r0 = Number(host?.dataset.r); const c = host?.dataset.c as PasteCol | undefined;
    const text = e.clipboardData.getData('text/plain');
    if (isNaN(r0) || !/[\t\n]/.test(text.replace(/\r?\n$/, ''))) return;   // one value: the cell takes it as usual
    e.preventDefault();
    const grid = parseClipboard(text);
    const start = Math.max(0, PASTE_COLS.indexOf(c ?? 'date'));
    setRows((rs) => {
      const next = [...rs];
      grid.forEach((cells, j) => {
        const i = r0 + j;
        if (i >= next.length) next.push(blank(data, today, { ...preset, date: next[next.length - 1]?.date }));
        let row = next[i];
        cells.forEach((v, m) => { const col = PASTE_COLS[start + m]; if (col) row = pasteInto(row, col, v); });
        const s = stockOf(data, row);
        if (s) row = { ...row, name: row.name || s.name, exchange: s.exchange, currency: s.currency, fx: s.currency === 'THB' ? '1' : row.fx || lastRate(data, s.currency) };
        else if (row.currency === 'USD' && !row.fx) row = { ...row, fx: lastRate(data, 'USD') };
        next[i] = row;
      });
      return waitingRow(next);
    });
    toast('success', t(lang, '{n} rows pasted', { n: grid.length }));
  };

  const cell = (i: number, c: Cell) => ({ 'data-r': i, 'data-c': c });
  const H = (en: string) => t(lang, en);
  const vatChoice = (r: LRow) => (vatOther[r.k] || !['0', '7'].includes(r.vatRate) ? 'other' : r.vatRate);

  return (
    <Card title={H('Record transactions')} sub={H('One row per buy, sell or dividend, like Excel. Type the shares and the price, or the shares and the amount paid: the rest is worked out. An empty row always waits at the end.')}
      className="mb16 dp-ledger-card"
      actions={<Button variant="primary" loading={busy} disabled={busy || !dirty} onClick={() => void save()} data-testid="dp-save-all"><Save size={14} />{' '}{filled.length > 1 ? t(lang, 'Save all ({n})', { n: filled.length }) : H('Save')}</Button>}>
      <div className="lgrid-wrap dp-ledger-wrap">
        <table ref={tableRef} className="lgrid dp-ledger" aria-label={H('Transactions to record')} onKeyDown={onKeyDown} onPaste={onPaste}>
          <thead><tr>
            <th className="n">#</th><th>{H('Date')}</th><th>{H('Type')}</th><th>{H('Stock symbol')}</th><th>{H('Stock name')}</th><th>{H('Market')}</th><th>{H('Currency')}</th>
            <th className="num">{H('Shares')}</th><th className="num">{H('Price per share')}</th><th className="num">{H('Subtotal')}</th><th className="num">{H('Fee / commission')}</th>
            <th>{H('VAT on fee')}</th><th className="num">{H('VAT amount')}</th><th className="num">{H('Withholding tax')}</th><th className="num">{H('Rate (THB per 1 USD)')}</th>
            <th className="num">{H('Total')}</th><th className="num">{H('Total THB')}</th><th>{H('Notes')}</th><th className="act">{H('Actions')}</th>
          </tr></thead>
          <tbody>
            {rows.map((r, i) => {
              const c = calcs[i]; const waiting = i === rows.length - 1 && isBlankRow(r);
              const s = stockOf(data, r); const sym = r.symbol.trim().toUpperCase();
              const isNew = !!sym && !s; const isDiv = r.kind === 'DIVIDEND'; const isThb = r.currency === 'THB';
              const pr = checked && !waiting ? problems[i] : null;
              const flagged = problem?.row === i + 1;
              const L = (en: string) => `${t(lang, en)}, ${t(lang, 'row {n}', { n: i + 1 })}`;
              return (<Fragment key={r.k}>
                <tr data-testid="dp-row" className={cx(waiting && 'waiting', r.editId && 'editing', (pr || flagged) && 'bad')}>
                  <td className="n" data-label="#">{i + 1}{r.editId && <span className="dp-edit-dot" title={H('Editing a saved row')} />}</td>
                  <td className="dp-c-date" data-label={H('Date')}><span className="dp-date-host" {...cell(i, 'date')}><DateInput value={r.date} onChange={(v) => update(r.k, { date: v })} max={today} aria-label={L('Date')} data-testid="dp-date" /></span></td>
                  <td data-label={H('Type')}><Select value={r.kind} onChange={(e) => update(r.k, { kind: e.target.value as Kind })} aria-label={L('Type')} data-testid="dp-kind" className="dp-c-kind" {...cell(i, 'kind')}>
                    {(['BUY', 'SELL', 'DIVIDEND'] as Kind[]).filter((k) => !r.editId || (r.kind === 'DIVIDEND') === (k === 'DIVIDEND')).map((k) => <option key={k} value={k}>{t(lang, KIND_LABEL[k])}</option>)}
                  </Select></td>
                  <td data-label={H('Stock symbol')}><Input value={r.symbol} onChange={(e) => update(r.k, { symbol: e.target.value.toUpperCase() })} list="dp-symbols" maxLength={15} placeholder="NVDA" disabled={!!stockId}
                    aria-label={L('Stock symbol')} data-testid="dp-symbol" className="dp-c-sym" {...cell(i, 'symbol')} /></td>
                  <td data-label={H('Stock name')}>{s ? <span className="ro-cell left" title={s.name}>{s.name}</span>
                    : <Input value={r.name} onChange={(e) => update(r.k, { name: e.target.value })} maxLength={120} placeholder={isNew ? H('Company name (new stock)') : ''} aria-label={L('Stock name')} data-testid="dp-name" {...cell(i, 'name')} />}</td>
                  <td data-label={H('Market')}>{s ? <span className="ro-cell left">{s.exchange}</span>
                    : <Input value={r.exchange} onChange={(e) => update(r.k, { exchange: e.target.value.toUpperCase() })} list="dp-exchanges" maxLength={12} aria-label={L('Market')} className="dp-c-ex" {...cell(i, 'exchange')} />}</td>
                  <td data-label={H('Currency')}><Select value={r.currency} onChange={(e) => update(r.k, { currency: e.target.value })} disabled={!!s} aria-label={L('Currency')} data-testid="dp-currency" className="dp-c-cur" {...cell(i, 'currency')}>
                    {CURRENCIES.map((x) => <option key={x} value={x}>{x}</option>)}{!CURRENCIES.includes(r.currency) && <option value={r.currency}>{r.currency}</option>}
                  </Select></td>
                  <td data-label={H(isDiv ? 'Eligible shares' : 'Shares')}><Input className="num" inputMode="decimal" value={r.qty} onChange={(e) => update(r.k, { qty: e.target.value })} aria-label={L(isDiv ? 'Eligible shares' : 'Shares')} data-testid="dp-qty" {...cell(i, 'qty')} /></td>
                  <td data-label={H(isDiv ? 'Dividend per share' : 'Price per share')}><Input className={cx('num', c.priceDerived && 'derived')} inputMode="decimal" value={r.price} onChange={(e) => update(r.k, { price: e.target.value })}
                    placeholder={c.priceDerived && c.price ? str(c.price) : ''} aria-label={L(isDiv ? 'Dividend per share' : 'Price per share')} data-testid="dp-price" {...cell(i, 'price')} /></td>
                  <td data-label={H(isDiv ? 'Gross dividend' : 'Subtotal')}><Input className={cx('num', c.amountDerived && 'derived')} inputMode="decimal" value={r.amount} onChange={(e) => update(r.k, { amount: e.target.value })}
                    placeholder={c.amountDerived && c.amount ? show(c.amount) : ''} aria-label={L(isDiv ? 'Gross dividend' : 'Subtotal (shares × price, or the amount paid)')} data-testid="dp-amount" {...cell(i, 'amount')} /></td>
                  <td data-label={H(isDiv ? 'Other fees' : 'Fee / commission')}><Input className="num" inputMode="decimal" value={r.fee} onChange={(e) => update(r.k, { fee: e.target.value })} placeholder="0" aria-label={L(isDiv ? 'Other fees' : 'Fee / commission')} data-testid="dp-fee" {...cell(i, 'fee')} /></td>
                  <td data-label={H('VAT on fee')} className="dp-c-vat">{isDiv ? <span className="ro-cell" title={H('No VAT on a dividend')}>–</span> : <div className="dp-vat">
                    <Select value={vatChoice(r)} onChange={(e) => { const v = e.target.value; setVatOther((o) => ({ ...o, [r.k]: v === 'other' })); update(r.k, { vatRate: v === 'other' ? (['0', '7'].includes(r.vatRate) ? '' : r.vatRate) : v }); }}
                      aria-label={L('VAT rate')} data-testid="dp-vat" {...cell(i, 'vatRate')}>
                      <option value="0">{H('No VAT')}</option><option value="7">7%</option><option value="other">{H('Other %')}</option>
                    </Select>
                    {vatChoice(r) === 'other' && <Input className="num dp-vat-rate" inputMode="decimal" value={r.vatRate} onChange={(e) => update(r.k, { vatRate: e.target.value.replace('%', '') })} placeholder="%" aria-label={L('VAT rate (%)')} data-testid="dp-vat-rate" />}
                    {r.vatRate !== '0' && r.vatRate !== '' && <Select value={r.vatMode} onChange={(e) => update(r.k, { vatMode: e.target.value as 'excl' | 'incl' })} aria-label={L('VAT added or included')} data-testid="dp-vat-mode" className="dp-vat-mode">
                      <option value="excl">{H('+ on top')}</option><option value="incl">{H('included')}</option>
                    </Select>}
                  </div>}</td>
                  <td data-label={H('VAT amount')}>{isDiv ? <span className="ro-cell">–</span> : <Input className="num" inputMode="decimal" value={r.vatAmount} onChange={(e) => update(r.k, { vatAmount: e.target.value })}
                    placeholder={c.vat && !r.vatAmount ? show(c.vat) : ''} aria-label={L('VAT amount')} data-testid="dp-vat-amount" {...cell(i, 'vatAmount')} />}</td>
                  <td data-label={H('Withholding tax')}>{isDiv ? <Input className="num" inputMode="decimal" value={r.wht} onChange={(e) => update(r.k, { wht: e.target.value })} placeholder="0" aria-label={L('Withholding tax')} data-testid="dp-wht" {...cell(i, 'wht')} />
                    : <span className="ro-cell">–</span>}</td>
                  <td data-label={H('Rate (THB per 1 USD)')}>{isThb ? <span className="ro-cell">1.00</span> : <Input className="num" inputMode="decimal" value={r.fx} onChange={(e) => update(r.k, { fx: e.target.value })} placeholder={lastRate(data, r.currency)}
                    aria-label={t(lang, 'Rate (THB per 1 {c}), row {n}', { c: r.currency, n: i + 1 })} data-testid="dp-fx" {...cell(i, 'fx')} />}</td>
                  <td className="ro num" data-label={H(isDiv ? 'Net dividend' : 'Total')} data-testid="dp-total">{waiting || !c.total ? '' : cur(num(c.total), r.currency)}</td>
                  <td className="ro num" data-label={H('Total THB')} data-testid="dp-total-thb">{waiting || !c.totalThb ? '' : thb(num(c.totalThb))}</td>
                  <td data-label={H('Notes')}><Input value={r.note} onChange={(e) => update(r.k, { note: e.target.value })} maxLength={500} aria-label={L('Notes')} data-testid="dp-note" {...cell(i, 'note')} /></td>
                  <td className="act" data-label={H('Actions')}>{!waiting && <div className="dp-row-act">
                    <Button icon variant="ghost" title={H('Duplicate row')} aria-label={L('Duplicate row')} data-testid="dp-dup" onClick={() => setRows((rs) => { const at = rs.findIndex((o) => o.k === r.k); const copy = { ...r, k: ++seq, key: newKey(), editId: null, kind: r.kind }; return waitingRow([...rs.slice(0, at + 1), copy, ...rs.slice(at + 1)]); })}><Copy size={14} /></Button>
                    <Button icon variant="ghost" title={H(r.editId ? 'Stop editing (keep the saved row)' : 'Remove row')} aria-label={L(r.editId ? 'Stop editing' : 'Remove row')} data-testid="dp-remove" onClick={() => setRows((rs) => { const next = rs.filter((o) => o.k !== r.k); return next.length ? waitingRow(next) : [blank(data, today, preset)]; })}><X size={14} /></Button>
                  </div>}</td>
                </tr>
                {pr && <tr className="dp-row-msg"><td className="n" /><td colSpan={18}><span className="bad">{t(lang, pr[0], pr[1])}</span></td></tr>}
              </Fragment>);
            })}
          </tbody>
          <tfoot><tr>
            <td className="n" />
            <td colSpan={15} className="ro">{filled.length ? <b className="warn" data-testid="dp-unsaved">{t(lang, filled.length === 1 ? '1 row not saved yet' : '{n} rows not saved yet', { n: filled.length })}</b> : <span className="muted">{H('Nothing typed yet')}</span>}</td>
            <td className="ro num" data-testid="dp-grid-sum">{filled.length ? thb(sumThb) : ''}</td><td colSpan={2} />
          </tr></tfoot>
        </table>
        <datalist id="dp-symbols">{data.stocks.map((s) => <option key={s.id} value={s.symbol}>{s.name}</option>)}</datalist>
        <datalist id="dp-exchanges">{EXCHANGES.map((x) => <option key={x} value={x} />)}</datalist>
      </div>
      <div className="dp-ledger-help muted">{H('Tab: next cell · Enter: the cell below · F8: copy the row above · Ctrl+S: save · paste a block from Excel into any cell. Fractions of a share are fine. VAT is charged on the fee only, never on the shares.')}</div>
      {problem && <div style={{ marginTop: 10 }}><Banner tone="bad">{problem.row ? `${t(lang, 'Row {n}', { n: problem.row })}: ` : ''}{problem.text}</Banner></div>}
    </Card>
  );
}

// ------------------------------------------------------------------------------------------------------------------------------ the history
type HRow = { id: string; kind: Kind; date: string; created: string; stock: DpStock | undefined; qty: number; price: number; amount: number; fee: number; vat: number; vatRate: number; wht: number;
  currency: string; fx: number; total: number; totalThb: number; note: string; voided: string | null; voidReason: string | null; edited: boolean; trade?: DpTrade; dividend?: DpDividend };
type KindF = 'all' | Kind;

export function History({ stockId, onEdit, title }: { stockId?: string; onEdit: (r: LRow) => void; title?: string }) {
  const lang = useLang();
  const ask = useConfirm();
  const { data, pf, reload } = useDp();
  const [kind, setKind] = useState<KindF>('all');
  const [sym, setSym] = useState(stockId ?? '');
  const [curF, setCurF] = useState('');
  const [from, setFrom] = useState(''); const [to, setTo] = useState('');
  const [deleted, setDeleted] = useState(false);
  const [busy, setBusy] = useState('');
  const realized = useMemo(() => new Map(pf.positions.flatMap((p) => p.realized).map((r) => [r.sellId, r])), [pf]);
  const all = useMemo<HRow[]>(() => {
    const st = (id: string) => data.stocks.find((s) => s.id === id);
    return [
      ...[...data.trades].sort(tradeOrder).map((x): HRow => ({ id: x.id, kind: x.side, date: x.trade_date, created: x.created_at, stock: st(x.stock_id), qty: x.qty, price: x.price, amount: x.amount ?? x.qty * x.price, fee: x.fee,
        vat: x.vat_amount ?? 0, vatRate: x.vat_rate ?? 0, wht: 0, currency: x.currency, fx: x.fx_rate, total: x.total, totalThb: x.total_thb, note: [x.reason, x.note].filter(Boolean).join(' · '),
        voided: x.voided_at, voidReason: x.void_reason, edited: !!x.updated_at, trade: x })),
      ...data.dividends.map((d): HRow => ({ id: d.id, kind: 'DIVIDEND', date: d.pay_date, created: d.created_at, stock: st(d.stock_id), qty: d.shares, price: d.per_share, amount: d.gross, fee: d.other_fees, vat: 0, vatRate: 0,
        wht: d.withholding_tax, currency: d.currency, fx: d.fx_rate, total: d.net, totalThb: d.net_thb, note: d.note ?? '', voided: d.voided_at, voidReason: d.void_reason, edited: !!d.updated_at, dividend: d })),
    ];
  }, [data]);
  const rows = all.filter((x) => (kind === 'all' || x.kind === kind) && (!sym || x.stock?.id === sym) && (!curF || x.currency === curF) && (!from || x.date >= from) && (!to || x.date <= to) && (deleted || !x.voided));

  const del = async (x: HRow) => {
    const r = await ask({ title: t(lang, 'Delete this {what}?', { what: t(lang, x.kind === 'BUY' ? 'purchase' : x.kind === 'SELL' ? 'sale' : 'dividend') }), danger: true, confirmLabel: t(lang, 'Delete'),
      body: t(lang, 'It no longer counts in the portfolio. It is kept in the archive (Show deleted) with what it was, so nothing is lost.'), reason: t(lang, 'Why (optional)'), reasonOptional: true });
    if (!r.ok) return;
    setBusy(x.id);
    try {
      const why = r.reason.trim() || t(lang, 'Deleted');
      if (x.dividend) await dimeport.voidDividend(x.id, why); else await dimeport.voidTrade(x.id, why);
      toast('success', t(lang, 'Deleted')); await reload();
    } catch (e) { toast('error', errorToastText(lang, (e as Error).message)); }
    finally { setBusy(''); }
  };
  const exportCsv = () => download('dime-port-transactions.csv', toCSV([
    ['date', 'type', 'symbol', 'name', 'currency', 'shares', 'price', 'subtotal', 'fee', 'vat_rate', 'vat', 'withholding_tax', 'fx_rate', 'total', 'total_thb', 'notes', 'deleted_at', 'deleted_why'],
    ...all.map((x) => [x.date, x.kind, x.stock?.symbol ?? '', x.stock?.name ?? '', x.currency, x.qty, x.price, x.amount, x.fee, x.vatRate, x.vat, x.wht, x.fx, x.total, x.totalThb, x.note, x.voided, x.voidReason]),
  ]));

  return (
    <Card title={title ?? t(lang, 'Transaction history')} sub={t(lang, 'Newest first. Edit brings the row up into the table above; it changes when you save. Deleted rows are archived.')} flush className="mb16"
      actions={<Button size="sm" onClick={exportCsv} disabled={!all.length}>{t(lang, 'Export CSV')}</Button>}>
      <div className="dp-hist-filters">
        <Seg value={kind} onChange={setKind} label={t(lang, 'Type')} options={[{ v: 'all', label: t(lang, 'All') }, { v: 'BUY', label: t(lang, 'Buy') }, { v: 'SELL', label: t(lang, 'Sell') }, { v: 'DIVIDEND', label: t(lang, 'Dividend') }]} />
        {!stockId && <Select value={sym} onChange={(e) => setSym(e.target.value)} aria-label={t(lang, 'Stock symbol')} data-testid="dp-hist-stock" style={{ width: 'auto', minWidth: 130 }}>
          <option value="">{t(lang, 'All stocks')}</option>{data.stocks.map((s) => <option key={s.id} value={s.id}>{s.symbol}</option>)}
        </Select>}
        <Select value={curF} onChange={(e) => setCurF(e.target.value)} aria-label={t(lang, 'Currency')} style={{ width: 'auto', minWidth: 110 }}>
          <option value="">{t(lang, 'All currencies')}</option>{[...new Set(all.map((x) => x.currency))].map((c) => <option key={c} value={c}>{c}</option>)}
        </Select>
        <span className="row" style={{ gap: 6 }}><span className="muted">{t(lang, 'From')}</span><DateInput sm value={from} onChange={setFrom} aria-label={t(lang, 'From date')} /></span>
        <span className="row" style={{ gap: 6 }}><span className="muted">{t(lang, 'To')}</span><DateInput sm value={to} onChange={setTo} aria-label={t(lang, 'To date')} /></span>
        <label className="row" style={{ gap: 6 }}><input type="checkbox" checked={deleted} onChange={(e) => setDeleted(e.target.checked)} />{t(lang, 'Show deleted')}</label>
      </div>
      <DataTable rows={rows} rowKey={(x) => x.id} pageSize={50} initialSort={{ key: 'd', dir: 'desc' }}
        search={(x) => `${x.stock?.symbol ?? ''} ${x.stock?.name ?? ''} ${x.note}`}
        empty={<Empty title={t(lang, 'No transactions')} />}
        cols={[
          { key: 'd', header: t(lang, 'Date'), render: (x) => <span className={x.voided ? 'dp-void' : ''}>{dateFmt(x.date)}</span>, sort: (x) => x.date + (x.kind === 'SELL' ? '1' : '0') + x.created },
          { key: 't', header: t(lang, 'Type'), render: (x) => x.voided ? <Badge>{t(lang, 'Deleted')}</Badge> : <Badge tone={x.kind === 'BUY' ? 'info' : x.kind === 'SELL' ? 'warn' : 'good'}>{t(lang, KIND_LABEL[x.kind])}</Badge> },
          ...(stockId ? [] : [{ key: 's', header: t(lang, 'Stock'), render: (x: HRow) => x.stock ? <Link to={`/dime-port/stocks/${x.stock.id}`}><b>{x.stock.symbol}</b></Link> : '', sort: (x: HRow) => x.stock?.symbol ?? '' }]),
          { key: 'q', header: t(lang, 'Shares'), num: true, render: (x) => <span className={x.voided ? 'dp-void' : ''}>{qty(x.qty)}</span>, sort: (x) => x.qty },
          { key: 'p', header: t(lang, 'Price'), num: true, render: (x) => cur(x.price, x.currency), sort: (x) => x.price },
          { key: 'a', header: t(lang, 'Subtotal'), num: true, hideSm: true, render: (x) => cur(x.amount, x.currency) },
          { key: 'f', header: t(lang, 'Fee + VAT'), num: true, hideSm: true, render: (x) => x.kind === 'DIVIDEND' ? cur(x.fee, x.currency) : <span title={x.vat ? `VAT ${numText(x.vatRate, 4)}%: ${cur(x.vat, x.currency)}` : undefined}>{cur(x.fee + (x.trade?.vat_mode === 'incl' ? 0 : x.vat), x.currency)}{x.vat ? <span className="muted" style={{ fontSize: 11 }}> {t(lang, 'incl. VAT')}</span> : null}</span> },
          { key: 'w', header: t(lang, 'Withholding tax'), num: true, hideSm: true, render: (x) => (x.kind === 'DIVIDEND' ? cur(x.wht, x.currency) : '') },
          { key: 'fx', header: t(lang, 'Rate'), num: true, hideSm: true, render: (x) => (x.currency === 'THB' ? '–' : rate(x.fx)) },
          { key: 'tot', header: t(lang, 'Total'), num: true, hideSm: true, render: (x) => cur(x.total, x.currency), sort: (x) => x.total },
          { key: 'th', header: t(lang, 'Total THB'), num: true, render: (x) => <span className={x.voided ? 'dp-void' : ''}>{thb(x.totalThb)}</span>, sort: (x) => x.totalThb },
          { key: 'pl', header: t(lang, 'Realized'), num: true, hideSm: true, render: (x) => { const r = x.kind === 'SELL' && !x.voided ? realized.get(x.id) : undefined; return r ? <PL v={r.pnlThb} /> : ''; } },
          { key: 'n', header: t(lang, 'Notes'), hideSm: true, render: (x) => <span className="muted" style={{ fontSize: 12.5 }}>{x.voided ? `${t(lang, 'Deleted')}: ${x.voidReason ?? ''}` : x.note}{x.edited && !x.voided ? <Badge>{t(lang, 'edited')}</Badge> : null}</span> },
          { key: 'x', header: '', right: true, render: (x) => x.voided || !x.stock ? null : <div className="row" style={{ gap: 2, justifyContent: 'flex-end' }}>
            <Button size="sm" variant="ghost" onClick={() => onEdit(x.dividend ? fromDividend(x.dividend, x.stock!) : fromTrade(x.trade!, x.stock!))} aria-label={t(lang, 'Edit')} title={t(lang, 'Edit')} data-testid="dp-edit"><Pencil size={14} /></Button>
            <Button size="sm" variant="ghost" loading={busy === x.id} disabled={!!busy} onClick={() => void del(x)} aria-label={t(lang, 'Delete')} title={t(lang, 'Delete')} data-testid="dp-delete"><Trash2 size={14} /></Button>
          </div> },
        ]} />
    </Card>
  );
}

// ------------------------------------------------------------------------------------------------------------------------------ the portfolio table
export function PortfolioTable({ pf, view, onRow }: { pf: Portfolio; view: 'thb' | 'orig'; onRow: (id: string) => void }) {
  const lang = useLang();
  const [show, setShow] = useState<'held' | 'all'>('held');
  const rows = show === 'held' ? pf.held : pf.positions;
  const o = view === 'orig';
  return (
    <Card title={t(lang, 'Portfolio')} sub={t(lang, o ? 'In the currency of each stock.' : 'In THB: costs at the rate of each trade, values at the last refreshed rate.')} flush className="mb16"
      actions={<Seg value={show} onChange={setShow} label={t(lang, 'Show')} options={[{ v: 'held', label: t(lang, 'Held now') }, { v: 'all', label: t(lang, 'All, sold too') }]} />}>
      <DataTable rows={rows} rowKey={(p) => p.stock.id} onRow={(p) => onRow(p.stock.id)} pageSize={50} search={(p) => `${p.stock.symbol} ${p.stock.name} ${p.stock.exchange}`}
        empty={<Empty title={t(lang, show === 'held' ? 'You hold no shares now' : 'No stocks yet')} />}
        cols={[
          { key: 's', header: t(lang, 'Stock'), render: (p) => <div><b>{p.stock.symbol}</b> <span className="muted" style={{ fontSize: 12 }}>{p.stock.exchange}</span><div className="muted" style={{ fontSize: 12 }}>{p.stock.name}</div></div>, sort: (p) => p.stock.symbol },
          { key: 'q', header: t(lang, 'Total shares'), num: true, render: (p) => qty(p.held), sort: (p) => p.held },
          { key: 'inv', header: t(lang, o ? 'Total invested' : 'Total invested (THB)'), num: true, render: (p) => (o ? cur(p.invested, p.stock.currency) : thb(p.investedThb)), sort: (p) => p.investedThb },
          { key: 'avg', header: t(lang, o ? 'Average cost' : 'Average cost (THB)'), num: true, hideSm: true, render: (p) => (o ? cur(p.avgCost, p.stock.currency) : thb(p.avgCostThb)), sort: (p) => p.avgCostThb ?? 0 },
          { key: 'px', header: t(lang, 'Current price'), num: true, hideSm: true, render: (p) => (p.price ? cur(p.price.price, p.stock.currency) : '–'), sort: (p) => p.price?.price ?? 0 },
          { key: 'mv', header: t(lang, 'Market value'), num: true, render: (p) => (o ? cur(p.marketValue, p.stock.currency) : thb(p.marketValueThb)), sort: (p) => p.marketValueThb ?? -1 },
          { key: 'u', header: t(lang, 'Unrealized P/L'), num: true, render: (p) => (o ? <Signed v={p.unrealized} c={p.stock.currency} /> : <PL v={p.unrealizedThb} />), sort: (p) => p.unrealizedThb ?? 0 },
          { key: 'r', header: t(lang, 'Realized P/L'), num: true, hideSm: true, render: (p) => (o ? <Signed v={p.realizedOrig} c={p.stock.currency} /> : <PL v={p.realizedThb} />), sort: (p) => p.realizedThb },
          { key: 'd', header: t(lang, 'Dividends'), num: true, hideSm: true, render: (p) => (o ? cur(p.dividendsNet, p.stock.currency) : thb(p.dividendsThb)), sort: (p) => p.dividendsThb },
          { key: 'roi', header: t(lang, 'ROI %'), num: true, render: (p) => <Pct v={p.totalReturnPct} />, sort: (p) => p.totalReturnPct ?? 0 },
        ]} />
    </Card>
  );
}
/** A signed amount in a currency, green / red. */
export function Signed({ v, c }: { v: number | null | undefined; c: string }) {
  const k = v == null || Math.abs(v) < 0.005 ? '' : v > 0 ? 'good' : 'bad';
  return <span className={cx('num', k)}>{v == null ? '–' : (v > 0.004 ? '+' : '') + cur(v, c)}</span>;
}
