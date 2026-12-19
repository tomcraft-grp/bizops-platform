// The ledger table of DIME PORT, without the screen: one row = one buy, sell or dividend, as typed (text). Pure, tested (tests/unit/dimePortLedger.test.ts).
// The numbers are worked out exactly like dp_ledger_save in supabase/migrations/20261219150000_dime_port_ledger.sql, so the preview is what gets stored:
//   amount (the value of the shares) = typed, or round(qty × price, 6); price = typed, or round(amount ÷ qty, 6) (8 for a dividend)
//   VAT is on the fee only: excl → round(fee × rate ÷ 100, 6) added; incl → round(fee × rate ÷ (100 + rate), 6) already inside the fee; or typed
//   BUY total = amount + fee (+ VAT when excl); SELL = amount − fee (− VAT when excl); DIVIDEND net = amount − withholding tax − fee (no VAT)
//   total in THB = round(total × rate, 4); the rate of a THB row is 1
import { add, cmp, dec, div, isNeg, mul, round, sub, ZERO, type Dec } from './dec';

export type Kind = 'BUY' | 'SELL' | 'DIVIDEND';
export type VatMode = 'excl' | 'incl';
export interface LRow {
  k: number; key: string;
  editId: string | null;          // a saved row being edited (its id), or null for a new row
  kind: Kind; date: string;       // date: YYYY-MM-DD ('' while not complete)
  symbol: string; name: string; exchange: string; currency: string;
  qty: string; price: string; amount: string; fee: string;
  vatRate: string; vatMode: VatMode; vatAmount: string; wht: string; fx: string; note: string;
}
export interface RowCalc {
  qty: Dec | null; price: Dec | null; amount: Dec | null; fee: Dec | null; vat: Dec | null; wht: Dec | null; fx: Dec | null;
  priceDerived: boolean; amountDerived: boolean;
  charges: Dec | null;           // fee + VAT actually paid (VAT inside the fee counts once)
  total: Dec | null; totalThb: Dec | null;
}

export const THB_MARKETS = ['SET', 'MAI'];
const HUNDRED = dec('100')!;
/** Nothing typed in the row. symbolFixed: the page of one stock fills the symbol of every row, so the symbol alone does not make a row typed. */
export const isBlankRow = (r: LRow, symbolFixed = false) => !r.editId && (symbolFixed || !r.symbol.trim()) && !r.qty.trim() && !r.price.trim() && !r.amount.trim() && !r.fee.trim() && !r.note.trim() && !r.wht.trim() && !r.vatAmount.trim();

export function computeRow(r: LRow): RowCalc {
  const qty = dec(r.qty), priceIn = dec(r.price), amountIn = dec(r.amount);
  const fee = r.fee.trim() ? dec(r.fee) : ZERO;
  const fx = r.currency === 'THB' ? dec('1') : dec(r.fx);
  let price = priceIn, amount = amountIn, priceDerived = false, amountDerived = false;
  if (!price && amount && qty && qty.v > 0n) { price = div(amount, qty, r.kind === 'DIVIDEND' ? 8 : 6); priceDerived = true; }
  if (!amount && price && qty) { amount = round(mul(qty, price), 6); amountDerived = true; }
  let vat: Dec | null = null, wht: Dec | null = null, charges: Dec | null = null, total: Dec | null = null;
  if (r.kind === 'DIVIDEND') {
    wht = r.wht.trim() ? dec(r.wht) : ZERO;
    if (amount && wht && fee) total = sub(sub(amount, wht), fee);
  } else if (fee) {
    const rate = dec(r.vatRate || '0');
    if (r.vatAmount.trim()) vat = dec(r.vatAmount);
    else if (rate) vat = r.vatMode === 'excl' ? div(mul(fee, rate), HUNDRED, 6) : div(mul(fee, rate), add(HUNDRED, rate), 6);
    if (vat) {
      charges = r.vatMode === 'excl' ? add(fee, vat) : fee;
      if (amount) total = r.kind === 'BUY' ? add(amount, charges) : sub(amount, charges);
    }
  }
  const totalThb = total && fx ? round(mul(total, fx), 4) : null;
  return { qty, price, amount, fee, vat, wht, fx, priceDerived, amountDerived, charges, total, totalThb };
}

export interface RowCtx { today: string; held: number | null; stockCurrency: string | null; newStock: boolean }
export type Problem = [string, Record<string, string | number>?];

/** What stops a row from being saved, as an English text (and its values) for t(); null when it can be saved. ctx.held: shares held of its stock on its date. */
export function rowProblem(r: LRow, c: RowCalc, ctx: RowCtx): Problem | null {
  const sym = r.symbol.trim().toUpperCase();
  if (!sym) return ['Enter the stock symbol.'];
  if (!/^[A-Z0-9][A-Z0-9.-]{0,14}$/.test(sym)) return ['The symbol is letters and numbers, up to 15 (e.g. NVDA).'];
  if (ctx.newStock && !r.name.trim()) return ['{s} is a new stock: enter the company name.', { s: sym }];
  if (ctx.newStock && r.kind !== 'BUY') return ['{s} is not in your portfolio yet: its first row is a purchase.', { s: sym }];
  if (ctx.newStock && !/^[A-Z0-9]{2,12}$/.test(r.exchange.trim().toUpperCase())) return ['Choose the market of {s} (e.g. NASDAQ).', { s: sym }];
  if (ctx.stockCurrency && r.currency !== ctx.stockCurrency) return ['{s} is recorded in {c}: choose {c}.', { s: sym, c: ctx.stockCurrency }];
  if (!r.date) return ['Enter the date.'];
  if (r.date > ctx.today) return [r.kind === 'DIVIDEND' ? 'A dividend is recorded once it is paid: the date cannot be after today.' : 'The date cannot be after today.'];
  if (!c.qty || c.qty.v <= 0n) return [r.kind === 'DIVIDEND' ? 'Enter the eligible shares (more than 0).' : 'Enter the number of shares (more than 0).'];
  if (c.qty.s > 8) return ['Shares have up to 8 decimals.'];
  if (r.price.trim() && !dec(r.price)) return ['The price is not a number.'];
  if (r.amount.trim() && !dec(r.amount)) return ['The amount is not a number.'];
  if (!c.price && !c.amount) return [r.kind === 'DIVIDEND' ? 'Enter the dividend per share or the gross dividend.' : 'Enter the price per share or the amount paid.'];
  if ((c.price && isNeg(c.price)) || (c.amount && isNeg(c.amount))) return ['Prices and amounts cannot be negative.'];
  if (r.kind === 'DIVIDEND' && c.price && c.price.v === 0n) return ['Enter the dividend per share or the gross dividend.'];
  if (!c.priceDerived && c.price && c.price.s > (r.kind === 'DIVIDEND' ? 8 : 6)) return ['The price per share has up to {n} decimals: type the amount instead.', { n: r.kind === 'DIVIDEND' ? 8 : 6 }];
  if (!c.amountDerived && c.amount && c.amount.s > 6) return ['The amount has up to 6 decimals.'];
  if (!c.fee || isNeg(c.fee)) return ['The fee cannot be negative.'];
  if (r.kind === 'DIVIDEND') {
    if (!c.wht || isNeg(c.wht)) return ['The withholding tax cannot be negative.'];
  } else {
    const rate = dec(r.vatRate || '0');
    if (!rate || isNeg(rate) || cmp(rate, HUNDRED) > 0) return ['The VAT rate is 0 to 100%.'];
    if (!c.vat || isNeg(c.vat)) return ['The VAT amount cannot be negative.'];
    if (r.vatMode === 'incl' && cmp(c.vat, c.fee) > 0) return ['The VAT inside the fee cannot be more than the fee.'];
  }
  if (!c.fx || c.fx.v <= 0n) return ['Enter the exchange rate (THB for 1 {c}) of that day.', { c: r.currency || 'USD' }];
  if (!c.total) return ['Enter the price per share or the amount paid.'];
  if (isNeg(c.total)) return [r.kind === 'DIVIDEND' ? 'The tax and fees are more than the dividend.' : 'The fee is more than the sale.'];
  if (r.kind === 'SELL' && ctx.held != null && Number(r.qty.replace(/,/g, '')) > ctx.held + 1e-9) return ['You hold {n} shares on that day: you cannot sell more.', { n: String(ctx.held) }];
  return null;
}

// ------------------------------------------------------------------------------------------------------------------------------ to the database
const clean = (s: string) => s.replace(/,/g, '').trim();
/** One row as dp_ledger_save takes it. stockId: the stock already in the portfolio, or null (a new one, sent by its symbol, name, market, currency). */
export function toPayload(r: LRow, rowNo: number, stockId: string | null): Record<string, unknown> {
  const base: Record<string, unknown> = {
    row: String(rowNo), op: r.editId ? 'edit' : 'add', kind: r.kind, currency: r.currency, date: r.date,
    qty: clean(r.qty), price: clean(r.price), amount: clean(r.amount), fee: clean(r.fee) || '0', fx: r.currency === 'THB' ? '1' : clean(r.fx), note: r.note.trim(),
  };
  if (r.editId) base.id = r.editId; else base.key = r.key;
  if (stockId) base.stock_id = stockId;
  else base.stock = { symbol: r.symbol.trim().toUpperCase(), name: r.name.trim(), exchange: r.exchange.trim().toUpperCase(), currency: r.currency };
  if (r.kind === 'DIVIDEND') base.wht = clean(r.wht) || '0';
  else { base.vat_rate = clean(r.vatRate) || '0'; base.vat_mode = r.vatMode; if (r.vatAmount.trim()) base.vat_amount = clean(r.vatAmount); }
  return base;
}

/** "… [row 3]" at the end of a database error: the row it is about, and the message without it. */
export function rowOfError(message: string): { row: number | null; message: string } {
  const m = /\s*\[row (\d+)\]\s*$/.exec(message);
  return m ? { row: Number(m[1]), message: message.slice(0, m.index) } : { row: null, message };
}

// ------------------------------------------------------------------------------------------------------------------------------ pasting from Excel
/** Text copied from Excel / Google Sheets: rows by line, cells by tab (a trailing empty line dropped). */
export function parseClipboard(text: string): string[][] {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  if (lines.length && lines[lines.length - 1] === '') lines.pop();
  return lines.map((l) => l.split('\t').map((c) => c.trim()));
}
/** A date as typed or pasted: YYYY-MM-DD, D/M/YYYY or D-M-YYYY (a Buddhist year, above 2400, is turned into the Christian one) → YYYY-MM-DD, or ''. */
export function normDate(s: string): string {
  const v = s.trim();
  let y: number, m: number, d: number;
  let x = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(v);
  if (x) { y = +x[1]; m = +x[2]; d = +x[3]; }
  else if ((x = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(v))) { d = +x[1]; m = +x[2]; y = +x[3]; }
  else return '';
  if (y > 2400) y -= 543;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return '';
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}
/** BUY / SELL / DIVIDEND from what a sheet may say (English or Thai); null when unknown. */
export function normKind(s: string): Kind | null {
  const v = s.trim().toLowerCase();
  if (/^(buy|b|ซื้อ)$/.test(v)) return 'BUY';
  if (/^(sell|s|ขาย)$/.test(v)) return 'SELL';
  if (/^(div|dividend|d|ปันผล|เงินปันผล)$/.test(v)) return 'DIVIDEND';
  return null;
}
/** The columns a paste fills, left to right, from the column it starts in. */
export const PASTE_COLS = ['date', 'kind', 'symbol', 'name', 'currency', 'qty', 'price', 'amount', 'fee', 'vatRate', 'fx', 'note'] as const;
export type PasteCol = (typeof PASTE_COLS)[number];
/** One pasted cell into a row (numbers keep their text; the date and the kind are understood). */
export function pasteInto(r: LRow, col: PasteCol, value: string): LRow {
  const v = value.trim();
  switch (col) {
    case 'date': return { ...r, date: normDate(v) || r.date };
    case 'kind': return { ...r, kind: normKind(v) ?? r.kind };
    case 'symbol': return { ...r, symbol: v.toUpperCase() };
    case 'currency': { const c = v.toUpperCase(); return c === 'THB' || c === 'USD' ? { ...r, currency: c, fx: c === 'THB' ? '1' : r.fx === '1' ? '' : r.fx } : r; }
    case 'vatRate': return { ...r, vatRate: v.replace('%', '').trim() || '0' };
    case 'qty': case 'price': case 'amount': case 'fee': case 'fx': return { ...r, [col]: v.replace(/[฿$\s]/g, '') };
    default: return { ...r, [col]: v };
  }
}
