// The DIME PORT part of the fake backend. It mirrors the CONTRACT of supabase/migrations/20261219100000_dime_port.sql, which is tested for real (on the
// live project, in a transaction that always rolls back) by supabase/tests/dime_port.sql. This file proves the SCREENS only.
// Kept the way the database does it: only a SUPER_ADMIN; totals computed on the server; selling more than held on any day is refused; a void keeps the row;
// the same dividend twice is refused; a refresh adds prices (never replaces them) and is success / partial / failed; one snapshot a day.
// (no parameter properties: Playwright loads this file with Node's strip-only TypeScript)
import type { FakeShop } from './fakeBackend';
import { NOT_HANDLED } from './fakeWallet';

const fail = (message: string): never => { throw new Error(message); };
type Row = Record<string, unknown>;

export class FakeDimePort {
  shop: FakeShop;
  stocks: Row[] = []; trades: Row[] = []; dividends: Row[] = []; prices: Row[] = []; fx: Row[] = []; refreshes: Row[] = []; snapshots: Row[] = [];
  private seq = 0;
  private clock = 0;
  constructor(shop: FakeShop) { this.shop = shop; }
  private id(p: string) { this.seq += 1; return `${p}-${this.seq}`; }
  private now() { this.clock += 1; return new Date(Date.now() + this.clock).toISOString(); }
  private today() { return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Bangkok', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date()); }
  private num(v: unknown, field: string): number | null {
    if (v == null || String(v).trim() === '') return null;
    const n = Number(String(v).trim()); if (!isFinite(n)) fail(`DP_BAD_NUMBER: ${field} is not a number`); return n;
  }
  private mine(stockId: unknown) { const s = this.stocks.find((x) => x.id === stockId); if (!s) fail('DP_STOCK_NOT_FOUND: this stock is not in your portfolio'); return s!; }
  private shortOf(stockId: unknown): { trade_date: string; held: number } | null {
    const ts = this.trades.filter((t) => t.stock_id === stockId && !t.voided_at)
      .sort((a, b) => String(a.trade_date).localeCompare(String(b.trade_date)) || (a.side === 'SELL' ? 1 : 0) - (b.side === 'SELL' ? 1 : 0) || String(a.created_at).localeCompare(String(b.created_at)));
    let held = 0;
    for (const t of ts) { held += t.side === 'BUY' ? Number(t.qty) : -Number(t.qty); if (held < -1e-9) return { trade_date: String(t.trade_date), held: Math.round(held * 1e8) / 1e8 }; }
    return null;
  }

  rpc(fn: string, a: Record<string, unknown>): unknown {
    if (!fn.startsWith('dp_')) return NOT_HANDLED;
    if (this.shop.profile.role !== 'SUPER_ADMIN') fail('DP_NOT_ALLOWED: DIME PORT is for a Super Admin only');
    switch (fn) {
      case 'dp_load': return {
        stocks: [...this.stocks].sort((x, y) => String(x.symbol).localeCompare(String(y.symbol))), trades: this.trades, dividends: this.dividends,
        prices: [...new Map([...this.prices].sort((x, y) => String(x.fetched_at).localeCompare(String(y.fetched_at))).map((p) => [p.stock_id, p])).values()],
        fx: [...new Map([...this.fx].sort((x, y) => String(x.fetched_at).localeCompare(String(y.fetched_at))).map((p) => [p.currency, p])).values()],
        refreshes: [...this.refreshes].reverse().slice(0, 20), snapshots: [...this.snapshots].sort((x, y) => String(x.date).localeCompare(String(y.date))),
      };
      case 'dp_stock_save': {
        const sym = String(a.p_symbol ?? '').trim().toUpperCase(), ex = String(a.p_exchange ?? '').trim().toUpperCase(), cur = String(a.p_currency ?? '').trim().toUpperCase(), name = String(a.p_name ?? '').trim();
        if (!/^[A-Z0-9][A-Z0-9.-]{0,14}$/.test(sym)) fail('DP_BAD_SYMBOL: the symbol is letters and numbers, up to 15 (e.g. NVDA)');
        if (!name) fail('DP_BAD_NAME: enter the company name');
        if (!/^[A-Z]{3}$/.test(cur)) fail('DP_BAD_CURRENCY: the currency is a 3-letter code (e.g. USD)');
        if (this.stocks.some((s) => s.symbol === sym && s.exchange === ex && s.id !== a.p_id)) fail(`DP_STOCK_EXISTS: ${sym} on ${ex} is already in the portfolio`);
        if (a.p_id) { const s = this.mine(a.p_id); Object.assign(s, { symbol: sym, name, exchange: ex, currency: cur }); return s; }
        const s = { id: this.id('st'), symbol: sym, name, exchange: ex, currency: cur, created_at: this.now() };
        this.stocks.push(s); return s;
      }
      case 'dp_trade_add': {
        const dup = this.trades.find((t) => t.client_key === a.p_key); if (dup) return dup;
        const s = this.mine(a.p_stock);
        if (String(a.p_date) > this.today()) fail('DP_FUTURE_DATE: the date cannot be after today');
        const qty = this.num(a.p_qty, 'the quantity'), price = this.num(a.p_price, 'the price'), fee = this.num(a.p_fee, 'the fee') ?? 0;
        let fx = this.num(a.p_fx, 'the exchange rate'); if (s.currency === 'THB') fx = 1;
        if (qty == null || qty <= 0) fail('DP_BAD_QTY: the quantity must be more than 0 (up to 8 decimals)');
        if (price == null || price < 0) fail('DP_BAD_PRICE: enter the price per share');
        if (fx == null || fx <= 0) fail('DP_BAD_FX: enter the exchange rate to THB');
        const total = a.p_side === 'BUY' ? qty! * price! + fee : qty! * price! - fee;
        if (total < 0) fail('DP_FEE_TOO_HIGH: the fee is more than the sale');
        const t = { id: this.id('tr'), stock_id: s.id, side: a.p_side, trade_date: a.p_date, qty, price, fee, currency: s.currency, fx_rate: fx, total, total_thb: Math.round(total * fx! * 1e4) / 1e4,
          reason: a.p_reason ?? null, note: a.p_note ?? null, created_at: this.now(), voided_at: null, void_reason: null, client_key: a.p_key };
        this.trades.push(t);
        const short = this.shortOf(s.id);
        if (short) { this.trades.pop(); fail(`DP_OVERSELL: on ${short.trade_date} you would hold ${short.held} shares of ${s.symbol}; you cannot sell more than you hold`); }
        return t;
      }
      case 'dp_trade_void': {
        const t = this.trades.find((x) => x.id === a.p_id); if (!t) fail('DP_TRADE_NOT_FOUND: this trade is not in your portfolio');
        if (!String(a.p_reason ?? '').trim()) fail('DP_NEED_REASON: say why it is voided');
        if (t!.voided_at) fail('DP_ALREADY_VOIDED: this trade is already voided');
        t!.voided_at = this.now(); t!.void_reason = String(a.p_reason).trim();
        const short = this.shortOf(t!.stock_id);
        if (short) { t!.voided_at = null; t!.void_reason = null; fail(`DP_VOID_BREAKS_SELLS: without this buy, on ${short.trade_date} you would hold ${short.held} shares of ${this.mine(t!.stock_id).symbol}; void the later sell first`); }
        return t;
      }
      case 'dp_dividend_add': {
        const dup = this.dividends.find((d) => d.client_key === a.p_key); if (dup) return dup;
        const s = this.mine(a.p_stock);
        if (String(a.p_pay_date) > this.today()) fail('DP_NOT_PAID_YET: record a dividend once it is paid (the payment date cannot be after today)');
        const sh = this.num(a.p_shares, 'the shares')!, ps = this.num(a.p_per_share, 'the dividend per share')!, tax = this.num(a.p_tax, 'the withholding tax') ?? 0, fees = this.num(a.p_fees, 'the other fees') ?? 0;
        const cur = String(a.p_currency || s.currency); const fx = cur === 'THB' ? 1 : this.num(a.p_fx, 'the exchange rate');
        if (fx == null || fx <= 0) fail('DP_BAD_FX: enter the exchange rate to THB');
        if (this.dividends.some((d) => d.stock_id === s.id && d.pay_date === a.p_pay_date && Number(d.per_share) === ps && !d.voided_at)) fail(`DP_DUPLICATE_DIVIDEND: a dividend of ${ps} per share paid on ${a.p_pay_date} is already recorded for ${s.symbol}`);
        const gross = Math.round(sh * ps * 1e6) / 1e6, net = gross - tax - fees;
        if (net < 0) fail('DP_FEE_TOO_HIGH: the tax and fees are more than the dividend');
        const d = { id: this.id('dv'), stock_id: s.id, announce_date: a.p_announce ?? null, ex_date: a.p_ex ?? null, record_date: a.p_record ?? null, pay_date: a.p_pay_date, shares: sh, per_share: ps, gross,
          withholding_tax: tax, other_fees: fees, net, currency: cur, fx_rate: fx, net_thb: Math.round(net * fx! * 1e4) / 1e4, note: a.p_note ?? null, created_at: this.now(), voided_at: null, void_reason: null, client_key: a.p_key };
        this.dividends.push(d); return d;
      }
      case 'dp_dividend_void': {
        const d = this.dividends.find((x) => x.id === a.p_id); if (!d) fail('DP_DIVIDEND_NOT_FOUND: this dividend is not in your portfolio');
        if (!String(a.p_reason ?? '').trim()) fail('DP_NEED_REASON: say why it is voided');
        d!.voided_at = this.now(); d!.void_reason = String(a.p_reason).trim(); return d;
      }
      case 'dp_prices_save': {
        const asked = (a.p_asked as string[]) ?? []; const ps = (a.p_prices as { stock_id: string; price: number }[]) ?? []; const fx = (a.p_fx as { currency: string; rate_thb: number }[]) ?? [];
        const r = { id: this.id('rf'), provider: a.p_provider, status: 'failed', asked: asked.length, updated: 0, missing: [] as string[], message: null, created_at: this.now() };
        for (const p of ps) { const s = this.mine(p.stock_id); if (!(p.price > 0)) fail(`DP_BAD_PRICE: the price of ${s.symbol} must be more than 0`); this.prices.push({ stock_id: s.id, price: p.price, currency: s.currency, market_at: null, provider: a.p_provider, fetched_at: this.now() }); }
        for (const f of fx) this.fx.push({ currency: f.currency, rate_thb: f.rate_thb, rate_at: null, provider: a.p_provider, fetched_at: this.now() });
        r.updated = ps.length;
        r.missing = this.stocks.filter((s) => asked.includes(String(s.id)) && !ps.some((p) => p.stock_id === s.id)).map((s) => String(s.symbol)).sort();
        r.status = r.updated === 0 ? 'failed' : r.missing.length ? 'partial' : 'success';
        this.refreshes.push(r); return r;
      }
      case 'dp_snapshot_save': {
        const p = a.p as Row; const date = this.today();
        this.snapshots = this.snapshots.filter((s) => s.date !== date);
        this.snapshots.push({ ...p, date, saved_at: this.now() }); return { date };
      }
      default: return NOT_HANDLED;
    }
  }
}
