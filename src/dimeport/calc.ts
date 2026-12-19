// DIME PORT calculations: one place, pure, tested (tests/unit/dimePortCalc.test.ts). The method is written up in docs/dime-port.md.
//  * Order of the trades of a stock: trade date, then buys before sells on the same day, then the moment they were recorded (as the database checks).
//  * Voided (deleted) trades and dividends count for nothing (they stay in the history, archived).
//  * Cost basis: WEIGHTED AVERAGE COST (owner 2026-12-19; FIFO before). A buy adds its shares and what it cost (fee and VAT included: total), in the
//    trade currency and in baht at the rate of the buy day. A sell takes shares at the average cost of what is held at that moment:
//    cost = sold ÷ held × the cost held (everything, when the whole holding is sold); realized profit = what the sell brought in baht (after its fee and
//    VAT, at the rate of the sell day) − that cost. The average cost of the shares held does not change with a sale.
//  * Invested capital = the cost still held; so invested + the cost of what was sold = all buys (no baht counted twice).
//  * Market value = shares held × the last refreshed price × the last refreshed rate of the currency (1 for THB). No price or no rate: no value
//    (the stock is "unpriced"; its cost stays in invested capital, it is left out of market value and unrealized profit, and the screens say so).
//  * Unrealized = market value − invested capital (priced stocks only). Dividends = net in baht at the rate of the payment day.
//  * Total return = realized + unrealized + dividends. Total return % = total return ÷ the cost of every share ever bought (each share once, so money
//    that was sold and bought again is not counted twice as if it were one share bought twice: it was two shares, each counted once).
import type { DpData, DpDividend, DpPrice, DpStock, DpTrade } from './api';

const EPS = 1e-9;
export const activeTrades = (t: DpTrade[]) => t.filter((x) => !x.voided_at);
export const activeDividends = (d: DpDividend[]) => d.filter((x) => !x.voided_at);

/** The order in which trades count (the same as dp_first_short in the database). */
export function tradeOrder(a: DpTrade, b: DpTrade): number {
  if (a.trade_date !== b.trade_date) return a.trade_date < b.trade_date ? -1 : 1;
  if (a.side !== b.side) return a.side === 'BUY' ? -1 : 1;
  if (a.created_at !== b.created_at) return a.created_at < b.created_at ? -1 : 1;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

export interface Realized { sellId: string; date: string; qty: number; proceeds: number; proceedsThb: number; cost: number; costThb: number; pnl: number; pnlThb: number }

export interface Position {
  stock: DpStock;
  trades: DpTrade[];            // active, in counting order
  dividends: DpDividend[];      // active, by payment date
  bought: number; sold: number; held: number;
  invested: number; investedThb: number; avgCost: number | null; avgCostThb: number | null;
  costAll: number; costAllThb: number;   // every buy, in the stock's currency and in baht
  realized: Realized[]; realizedThb: number; realizedOrig: number;
  fees: number; feesThb: number;         // fees and VAT paid on buys and sells (what was charged, VAT inside a fee counted once)
  dividendsThb: number; dividendsNet: number;
  price: DpPrice | null; rate: number | null;
  marketValue: number | null; marketValueThb: number | null; unrealized: number | null; unrealizedThb: number | null; unrealizedPct: number | null;
  totalReturnThb: number; totalReturnPct: number | null;
}

/** The baht rate of a currency now: 1 for THB, else the last refreshed rate (null when none). */
export function rateOf(data: Pick<DpData, 'fx'>, currency: string): number | null {
  if (currency === 'THB') return 1;
  const f = data.fx.find((x) => x.currency === currency);
  return f && f.rate_thb > 0 ? f.rate_thb : null;
}

/** Fee and VAT of a trade as charged: VAT added on top of the fee (excl) or already inside it (incl). */
export const chargesOf = (t: Pick<DpTrade, 'fee' | 'vat_amount' | 'vat_mode'>) => t.fee + ((t.vat_mode ?? 'excl') === 'excl' ? t.vat_amount ?? 0 : 0);

export function position(stock: DpStock, data: DpData): Position {
  const trades = activeTrades(data.trades).filter((t) => t.stock_id === stock.id).sort(tradeOrder);
  const dividends = activeDividends(data.dividends).filter((d) => d.stock_id === stock.id).sort((a, b) => (a.pay_date < b.pay_date ? -1 : a.pay_date > b.pay_date ? 1 : 0));
  const realized: Realized[] = [];
  let bought = 0, sold = 0, costAll = 0, costAllThb = 0, fees = 0, feesThb = 0;
  let q = 0, c = 0, ct = 0;     // held now: shares, their cost (currency), their cost (baht)
  for (const t of trades) {
    const charges = chargesOf(t);
    fees += charges; feesThb += charges * t.fx_rate;
    if (t.side === 'BUY') {
      bought += t.qty; costAll += t.total; costAllThb += t.total_thb;
      q += t.qty; c += t.total; ct += t.total_thb;
      continue;
    }
    sold += t.qty;
    // whole holding sold: its whole cost (no crumbs left by rounding); else the same share of it
    const all = t.qty >= q - EPS, share = q > EPS ? Math.min(1, t.qty / q) : 0;
    const cost = all ? c : c * share, costThb = all ? ct : ct * share;
    q = all ? 0 : q - t.qty; c -= cost; ct -= costThb;
    realized.push({ sellId: t.id, date: t.trade_date, qty: t.qty, proceeds: t.total, proceedsThb: t.total_thb, cost, costThb, pnl: t.total - cost, pnlThb: t.total_thb - costThb });
  }
  const held = q > EPS ? q : 0;
  const invested = held ? c : 0, investedThb = held ? ct : 0;
  const realizedThb = realized.reduce((s, r) => s + r.pnlThb, 0), realizedOrig = realized.reduce((s, r) => s + r.pnl, 0);
  const dividendsThb = dividends.reduce((s, d) => s + d.net_thb, 0);
  const dividendsNet = dividends.reduce((s, d) => s + d.net, 0);
  const price = data.prices.find((p) => p.stock_id === stock.id) ?? null;
  const rate = rateOf(data, stock.currency);
  const priced = held > EPS && price != null && rate != null;
  const marketValue = held <= EPS ? 0 : price ? held * price.price : null;
  const marketValueThb = held <= EPS ? 0 : priced ? held * price!.price * rate! : null;
  const unrealizedThb = held <= EPS ? 0 : marketValueThb != null ? marketValueThb - investedThb : null;
  const unrealized = held <= EPS ? 0 : marketValue != null ? marketValue - invested : null;
  const totalReturnThb = realizedThb + (unrealizedThb ?? 0) + dividendsThb;
  return {
    stock, trades, dividends, bought, sold, held,
    invested, investedThb, avgCost: held > EPS ? invested / held : null, avgCostThb: held > EPS ? investedThb / held : null,
    costAll, costAllThb, realized, realizedThb, realizedOrig, fees, feesThb, dividendsThb, dividendsNet, price, rate,
    marketValue, marketValueThb, unrealized, unrealizedThb, unrealizedPct: unrealizedThb != null && investedThb > EPS ? unrealizedThb / investedThb : null,
    totalReturnThb, totalReturnPct: costAllThb > EPS ? totalReturnThb / costAllThb : null,
  };
}

export interface Portfolio {
  positions: Position[];        // every stock, held ones first
  held: Position[];             // shares held now
  invested: number; marketValue: number; unrealized: number; realized: number; dividends: number; totalReturn: number; fees: number;
  costBasisAll: number; returnPct: number | null; unrealizedPct: number | null;
  unpriced: Position[];         // held without a price or a rate: not in market value / unrealized
  investedPriced: number;       // invested capital of the priced holdings (the base of unrealizedPct)
}

export function portfolio(data: DpData): Portfolio {
  const positions = data.stocks.map((s) => position(s, data))
    .sort((a, b) => (b.held > 0 ? 1 : 0) - (a.held > 0 ? 1 : 0) || a.stock.symbol.localeCompare(b.stock.symbol));
  const held = positions.filter((p) => p.held > 0);
  const unpriced = held.filter((p) => p.marketValueThb == null);
  const priced = held.filter((p) => p.marketValueThb != null);
  const sum = (xs: Position[], f: (p: Position) => number) => xs.reduce((s, p) => s + f(p), 0);
  const invested = sum(held, (p) => p.investedThb);
  const investedPriced = sum(priced, (p) => p.investedThb);
  const marketValue = sum(priced, (p) => p.marketValueThb!);
  const unrealized = sum(priced, (p) => p.unrealizedThb!);
  const realized = sum(positions, (p) => p.realizedThb);
  const dividends = sum(positions, (p) => p.dividendsThb);
  const costBasisAll = sum(positions, (p) => p.costAllThb);
  const totalReturn = realized + unrealized + dividends;
  const fees = sum(positions, (p) => p.feesThb);
  return {
    positions, held, invested, marketValue, unrealized, realized, dividends, totalReturn, fees, costBasisAll,
    returnPct: costBasisAll > EPS ? totalReturn / costBasisAll : null, unrealizedPct: investedPriced > EPS ? unrealized / investedPriced : null,
    unpriced, investedPriced,
  };
}

/** The same totals in each currency the stocks trade in (the "original currency" view): no conversion, so they are never added across currencies. */
export interface CurTotals { currency: string; invested: number; marketValue: number; unrealized: number; realized: number; dividends: number; fees: number; totalReturn: number; costAll: number; unpriced: number }
export function byCurrency(p: Portfolio): CurTotals[] {
  const m = new Map<string, CurTotals>();
  for (const x of p.positions) {
    const k = x.stock.currency;
    const o = m.get(k) ?? { currency: k, invested: 0, marketValue: 0, unrealized: 0, realized: 0, dividends: 0, fees: 0, totalReturn: 0, costAll: 0, unpriced: 0 };
    o.invested += x.invested; o.realized += x.realizedOrig; o.dividends += x.dividendsNet; o.fees += x.fees; o.costAll += x.costAll;
    if (x.held > 0 && x.marketValue != null) { o.marketValue += x.marketValue; o.unrealized += x.unrealized ?? 0; } else if (x.held > 0) o.unpriced += 1;
    o.totalReturn = o.realized + o.unrealized + o.dividends;
    m.set(k, o);
  }
  return [...m.values()].sort((a, b) => (a.currency === 'THB' ? -1 : b.currency === 'THB' ? 1 : a.currency.localeCompare(b.currency)));
}

/** The totals saved as the snapshot of the day after a refresh. */
export const snapshotOf = (p: Portfolio) => ({
  invested: round4(p.invested), market_value: round4(p.marketValue), unrealized: round4(p.unrealized), realized: round4(p.realized),
  dividends: round4(p.dividends), total_return: round4(p.totalReturn), cost_basis_all: round4(p.costBasisAll),
  return_pct: p.returnPct == null ? null : Math.round(p.returnPct * 1e6) / 1e6, unpriced: p.unpriced.length,
});
const round4 = (n: number) => Math.round(n * 1e4) / 1e4;

// ------------------------------------------------------------------------------------------------------------------------------ dividends
export interface DividendSummary { thisYear: number; allTime: number; byStock: { stock: DpStock; thb: number }[]; byMonth: { month: string; thb: number }[]; byYear: { year: string; thb: number }[] }
export function dividendSummary(data: DpData, today: string): DividendSummary {
  const ds = activeDividends(data.dividends);
  const year = today.slice(0, 4);
  const add = (m: Map<string, number>, k: string, v: number) => m.set(k, (m.get(k) ?? 0) + v);
  const st = new Map<string, number>(), mo = new Map<string, number>(), yr = new Map<string, number>();
  for (const d of ds) { add(st, d.stock_id, d.net_thb); add(mo, d.pay_date.slice(0, 7), d.net_thb); add(yr, d.pay_date.slice(0, 4), d.net_thb); }
  return {
    thisYear: yr.get(year) ?? 0,
    allTime: ds.reduce((s, d) => s + d.net_thb, 0),
    byStock: data.stocks.filter((s) => st.has(s.id)).map((s) => ({ stock: s, thb: st.get(s.id)! })).sort((a, b) => b.thb - a.thb),
    byMonth: [...mo].map(([month, thb]) => ({ month, thb })).sort((a, b) => a.month.localeCompare(b.month)),
    byYear: [...yr].map(([y, thb]) => ({ year: y, thb })).sort((a, b) => a.year.localeCompare(b.year)),
  };
}

/** The last 12 months (YYYY-MM) up to the month of `today`, each with its dividends (0 when none): the monthly chart. */
export function last12Months(byMonth: { month: string; thb: number }[], today: string): { month: string; thb: number }[] {
  const [y, m] = today.slice(0, 7).split('-').map(Number);
  const out: { month: string; thb: number }[] = [];
  for (let i = 11; i >= 0; i--) {
    const d = new Date(Date.UTC(y, m - 1 - i, 1));
    const k = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
    out.push({ month: k, thb: byMonth.find((x) => x.month === k)?.thb ?? 0 });
  }
  return out;
}

// ------------------------------------------------------------------------------------------------------------------------------ allocation
/** What each holding weighs: its market value when priced, else its cost (flagged), in baht. */
export function allocation(p: Portfolio): { pos: Position; thb: number; atCost: boolean }[] {
  return p.held.map((pos) => ({ pos, thb: pos.marketValueThb ?? pos.investedThb, atCost: pos.marketValueThb == null })).sort((a, b) => b.thb - a.thb);
}
export function byExchange(p: Portfolio): { exchange: string; thb: number }[] {
  const m = new Map<string, number>();
  for (const a of allocation(p)) m.set(a.pos.stock.exchange, (m.get(a.pos.stock.exchange) ?? 0) + a.thb);
  return [...m].map(([exchange, thb]) => ({ exchange, thb })).sort((a, b) => b.thb - a.thb);
}

/** How many shares of a stock were held at the end of a day (for the eligible shares of a dividend). */
export function heldOn(data: DpData, stockId: string, day: string): number {
  const q = activeTrades(data.trades).filter((t) => t.stock_id === stockId && t.trade_date <= day).reduce((s, t) => s + (t.side === 'BUY' ? t.qty : -t.qty), 0);
  return q > EPS ? q : 0;
}

/** The sign of a number for the colours: profit, loss or nothing. */
export const tone = (n: number | null | undefined): 'good' | 'bad' | 'flat' => (n == null || Math.abs(n) < 0.005 ? 'flat' : n > 0 ? 'good' : 'bad');

/** Today in Bangkok as YYYY-MM-DD (dates of trades and dividends are Bangkok days, like the database's dp_today). */
export function bangkokToday(now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Bangkok', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}
