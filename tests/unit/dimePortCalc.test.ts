// DIME PORT calculations (src/dimeport/calc.ts): weighted average cost, currencies, dividends, returns. The numbers are the same as the database tests
// (supabase/tests/dime_port.sql) so both sides agree on one example worked by hand.
import { describe, expect, it } from 'vitest';
import type { DpData, DpDividend, DpStock, DpTrade } from '../../src/dimeport/api';
import { allocation, bangkokToday, byCurrency, byExchange, chargesOf, dividendSummary, heldOn, last12Months, portfolio, position, snapshotOf, tone, tradeOrder } from '../../src/dimeport/calc';

const NVDA: DpStock = { id: 'n', symbol: 'NVDA', name: 'NVIDIA', exchange: 'NASDAQ', currency: 'USD', created_at: '2026-01-01T00:00:00Z' };
const PTT: DpStock = { id: 'p', symbol: 'PTT', name: 'PTT', exchange: 'SET', currency: 'THB', created_at: '2026-01-01T00:00:00Z' };
let seq = 0;
function tr(stock: DpStock, side: 'BUY' | 'SELL', date: string, qty: number, price: number, fee: number, fx: number, extra: Partial<DpTrade> = {}): DpTrade {
  const total = side === 'BUY' ? qty * price + fee : qty * price - fee;
  seq += 1;
  return { id: `t${String(seq).padStart(3, '0')}`, stock_id: stock.id, side, trade_date: date, qty, price, fee, currency: stock.currency, fx_rate: fx, total, total_thb: total * fx,
    reason: null, note: null, created_at: `2026-12-01T00:00:${String(seq).padStart(2, '0')}Z`, voided_at: null, void_reason: null,
    amount: qty * price, vat_rate: 0, vat_mode: 'excl', vat_amount: 0, updated_at: null, ...extra };
}
function dv(stock: DpStock, pay: string, shares: number, ps: number, tax: number, fx: number, extra: Partial<DpDividend> = {}): DpDividend {
  const gross = shares * ps, net = gross - tax;
  return { id: `d${pay}`, stock_id: stock.id, announce_date: null, ex_date: null, record_date: null, pay_date: pay, shares, per_share: ps, gross, withholding_tax: tax, other_fees: 0,
    net, currency: stock.currency, fx_rate: fx, net_thb: net * fx, note: null, created_at: '2026-12-01T00:00:00Z', voided_at: null, void_reason: null, updated_at: null, ...extra };
}
const base = (over: Partial<DpData> = {}): DpData => ({ stocks: [NVDA], trades: [], dividends: [], prices: [], fx: [], refreshes: [], snapshots: [], ...over });

// the worked example: buy 10 @ 100 + fee 1 at 35; buy 5 @ 120 at 36; sell 12 @ 150 − fee 2 at 34; price 141, USD 35.5; dividend 0.34 net at 35
const example = () => base({
  trades: [tr(NVDA, 'BUY', '2026-01-05', 10, 100, 1, 35), tr(NVDA, 'BUY', '2026-02-01', 5, 120, 0, 36), tr(NVDA, 'SELL', '2026-03-01', 12, 150, 2, 34)],
  dividends: [dv(NVDA, '2026-03-28', 10, 0.04, 0.06, 35)],
  prices: [{ stock_id: 'n', price: 141, currency: 'USD', market_at: null, provider: 'manual', fetched_at: '2026-12-18T00:00:00Z' }],
  fx: [{ currency: 'USD', rate_thb: 35.5, rate_at: null, provider: 'manual', fetched_at: '2026-12-18T00:00:00Z' }],
});

describe('one stock (weighted average cost)', () => {
  const p = position(NVDA, example());
  it('counts what was bought, sold and is left', () => { expect(p.bought).toBe(15); expect(p.sold).toBe(12); expect(p.held).toBeCloseTo(3, 9); });
  it('a sell takes shares at the average cost of what is held: 12 of 15 = 12/15 of the cost held', () => {
    expect(p.realized).toHaveLength(1);
    expect(p.realized[0].costThb).toBeCloseTo(56635 * 12 / 15, 6);              // 45,308
    expect(p.realized[0].proceedsThb).toBeCloseTo(1798 * 34, 6);                // 61,132
    expect(p.realizedThb).toBeCloseTo(61132 - 45308, 6);                        // 15,824
    expect(p.realized[0].pnl).toBeCloseTo(1798 - 1601 * 12 / 15, 6);            // in dollars: 517.2
  });
  it('what is left: 3 shares at the same average cost; invested capital is their cost', () => {
    expect(p.investedThb).toBeCloseTo(56635 * 3 / 15, 6);                        // 11,327
    expect(p.avgCost).toBeCloseTo(1601 / 15, 9); expect(p.avgCostThb).toBeCloseTo(56635 / 15, 6);
  });
  it('invested + cost of what was sold = every buy (no money counted twice)', () => {
    expect(p.investedThb + p.realized[0].costThb).toBeCloseTo(p.costAllThb, 6); expect(p.costAllThb).toBeCloseTo(35035 + 21600, 6);
  });
  it('market value and unrealized use the refreshed price and today\'s rate', () => {
    expect(p.marketValueThb).toBeCloseTo(3 * 141 * 35.5, 6);                    // 15,016.5
    expect(p.unrealizedThb).toBeCloseTo(15016.5 - 11327, 6);                    // 3,689.5
    expect(p.unrealizedPct).toBeCloseTo((15016.5 - 11327) / 11327, 9);
  });
  it('dividends are the net in baht; total return adds the three (the same total as any cost method)', () => {
    expect(p.dividendsThb).toBeCloseTo(0.34 * 35, 9);
    expect(p.totalReturnThb).toBeCloseTo(15824 + 3689.5 + 11.9, 6);             // 19,525.40
    expect(p.totalReturnPct).toBeCloseTo(19525.4 / 56635, 9);
  });
  it('Test E: a buy edited to another price changes the average cost and the totals', () => {
    const d = example(); d.trades[1] = tr(NVDA, 'BUY', '2026-02-01', 5, 110, 0, 36, { id: d.trades[1].id, created_at: d.trades[1].created_at });
    const q = position(NVDA, d);
    expect(q.avgCost).toBeCloseTo((1001 + 550) / 15, 9); expect(q.costAllThb).toBeCloseTo(35035 + 19800, 6);
  });
  it('Test G: part of a holding sold, the shares left keep their average cost', () => {
    const d = base({ trades: [tr(NVDA, 'BUY', '2026-01-01', 10, 100, 0, 30), tr(NVDA, 'BUY', '2026-01-02', 10, 200, 0, 30), tr(NVDA, 'SELL', '2026-01-03', 5, 180, 0, 30)] });
    const q = position(NVDA, d);
    expect(q.held).toBe(15); expect(q.avgCost).toBeCloseTo(150, 9); expect(q.realizedThb).toBeCloseTo((900 - 750) * 30, 6);
  });
});

describe('fees and VAT', () => {
  it('VAT on top of the fee is charged; VAT inside the fee is not counted twice', () => {
    expect(chargesOf({ fee: 5, vat_amount: 0.35, vat_mode: 'excl' })).toBeCloseTo(5.35, 9);
    expect(chargesOf({ fee: 1070, vat_amount: 70, vat_mode: 'incl' })).toBe(1070);
  });
  it('the portfolio adds the fees and VAT of buys and sells, in baht at each trade\'s rate', () => {
    const d = base({ trades: [tr(NVDA, 'BUY', '2026-01-01', 10, 180, 5.35, 32.5, { fee: 5, vat_amount: 0.35, vat_rate: 7 }), tr(NVDA, 'SELL', '2026-01-02', 1, 200, 2, 34)] });
    expect(portfolio(d).fees).toBeCloseTo(5.35 * 32.5 + 2 * 34, 6);
  });
  it('the original-currency view keeps each currency apart', () => {
    const d = example(); d.stocks = [NVDA, PTT]; d.trades.push(tr(PTT, 'BUY', '2026-01-10', 100, 34, 10, 1));
    const c = byCurrency(portfolio(d));
    expect(c.map((x) => x.currency)).toEqual(['THB', 'USD']);
    expect(c[1].invested).toBeCloseTo(1601 * 3 / 15, 6); expect(c[1].realized).toBeCloseTo(1798 - 1601 * 12 / 15, 6); expect(c[0].invested).toBe(3410);
  });
});

describe('order, voids, prices', () => {
  it('a buy and a sell on the same day: the buy counts first, whatever was recorded first', () => {
    const s = tr(PTT, 'SELL', '2026-01-10', 100, 35, 0, 1), b = tr(PTT, 'BUY', '2026-01-10', 100, 34, 10, 1);
    expect([s, b].sort(tradeOrder)[0].side).toBe('BUY');
    const p = position(PTT, base({ stocks: [PTT], trades: [s, b] }));
    expect(p.held).toBe(0); expect(p.realizedThb).toBeCloseTo(3500 - 3410, 9);
  });
  it('a voided trade counts for nothing', () => {
    const d = example(); d.trades[2] = { ...d.trades[2], voided_at: '2026-12-01T00:00:00Z' };
    const p = position(NVDA, d);
    expect(p.held).toBe(15); expect(p.realizedThb).toBe(0); expect(p.investedThb).toBeCloseTo(56635, 6);
  });
  it('a voided dividend counts for nothing', () => {
    const d = example(); d.dividends[0] = { ...d.dividends[0], voided_at: '2026-12-01T00:00:00Z' };
    expect(position(NVDA, d).dividendsThb).toBe(0);
  });
  it('no price: market value and unrealized unknown, not zero; the portfolio lists it as unpriced', () => {
    const d = example(); d.prices = [];
    const p = position(NVDA, d); expect(p.marketValueThb).toBeNull(); expect(p.unrealizedThb).toBeNull();
    const pf = portfolio(d); expect(pf.unpriced.map((x) => x.stock.symbol)).toEqual(['NVDA']); expect(pf.marketValue).toBe(0); expect(pf.invested).toBeCloseTo(11327, 6);
  });
  it('a price but no rate for its currency: unpriced too', () => {
    const d = example(); d.fx = [];
    expect(position(NVDA, d).marketValueThb).toBeNull();
  });
  it('a THB stock needs no rate', () => {
    const d = base({ stocks: [PTT], trades: [tr(PTT, 'BUY', '2026-01-10', 100, 34, 10, 1)], prices: [{ stock_id: 'p', price: 36, currency: 'THB', market_at: null, provider: 'manual', fetched_at: '' }] });
    expect(position(PTT, d).marketValueThb).toBe(3600); expect(position(PTT, d).unrealizedThb).toBeCloseTo(3600 - 3410, 9);
  });
  it('fractional shares (Dime!) add up exactly enough', () => {
    const d = base({ trades: [tr(NVDA, 'BUY', '2026-01-01', 0.1, 100, 0, 35), tr(NVDA, 'BUY', '2026-01-02', 0.2, 100, 0, 35), tr(NVDA, 'SELL', '2026-01-03', 0.3, 110, 0, 35)] });
    const p = position(NVDA, d); expect(p.held).toBe(0); expect(p.investedThb).toBe(0); expect(p.realizedThb).toBeCloseTo(0.3 * 10 * 35, 6);
  });
  it('everything sold: nothing held, market value 0, the return stays', () => {
    const d = base({ trades: [tr(NVDA, 'BUY', '2026-01-01', 2, 100, 0, 30), tr(NVDA, 'SELL', '2026-01-02', 2, 150, 0, 30)] });
    const pf = portfolio(d);
    expect(pf.held).toHaveLength(0); expect(pf.invested).toBe(0); expect(pf.realized).toBeCloseTo(3000, 9); expect(pf.returnPct).toBeCloseTo(0.5, 9);
  });
});

describe('the portfolio', () => {
  const d = example(); d.stocks = [NVDA, PTT];
  d.trades.push(tr(PTT, 'BUY', '2026-01-10', 100, 34, 10, 1));
  d.prices.push({ stock_id: 'p', price: 36, currency: 'THB', market_at: null, provider: 'manual', fetched_at: '' });
  d.dividends.push(dv(PTT, '2026-02-20', 100, 1.2, 12, 1));
  const pf = portfolio(d);
  it('adds the stocks up', () => {
    expect(pf.invested).toBeCloseTo(11327 + 3410, 6);
    expect(pf.marketValue).toBeCloseTo(15016.5 + 3600, 6);
    expect(pf.unrealized).toBeCloseTo(3689.5 + 190, 6);
    expect(pf.dividends).toBeCloseTo(11.9 + 108, 6);
    expect(pf.totalReturn).toBeCloseTo(pf.realized + pf.unrealized + pf.dividends, 9);
    expect(pf.returnPct).toBeCloseTo(pf.totalReturn / (56635 + 3410), 9);
  });
  it('the snapshot carries the same totals', () => {
    const s = snapshotOf(pf);
    expect(s.market_value).toBeCloseTo(18616.5, 4); expect(s.unpriced).toBe(0); expect(s.cost_basis_all).toBeCloseTo(60045, 4);
  });
  it('allocation: by market value, biggest first; by market', () => {
    expect(allocation(pf).map((a) => a.pos.stock.symbol)).toEqual(['NVDA', 'PTT']);
    expect(byExchange(pf).map((x) => x.exchange)).toEqual(['NASDAQ', 'SET']);
  });
});

describe('dividends', () => {
  const d = example(); d.stocks = [NVDA, PTT];
  d.dividends.push(dv(PTT, '2025-06-20', 100, 1, 10, 1), dv(PTT, '2026-03-05', 100, 1, 10, 1));
  const s = dividendSummary(d, '2026-12-18');
  it('this year, all time, by stock, by month, by year', () => {
    expect(s.thisYear).toBeCloseTo(11.9 + 90, 9); expect(s.allTime).toBeCloseTo(11.9 + 180, 9);
    expect(s.byStock.map((x) => x.stock.symbol)).toEqual(['PTT', 'NVDA']);
    expect(s.byMonth.map((x) => x.month)).toEqual(['2025-06', '2026-03']);
    expect(s.byYear).toEqual([{ year: '2025', thb: 90 }, { year: '2026', thb: expect.closeTo(101.9, 9) }]);
  });
  it('the monthly chart: the last 12 months, empty months as 0', () => {
    const m = last12Months(s.byMonth, '2026-12-18');
    expect(m).toHaveLength(12); expect(m[0].month).toBe('2026-01'); expect(m[11].month).toBe('2026-12');
    expect(m.find((x) => x.month === '2026-03')!.thb).toBeCloseTo(101.9, 9);
  });
  it('the shares held on a day (eligible shares)', () => {
    expect(heldOn(d, 'n', '2026-01-31')).toBe(10); expect(heldOn(d, 'n', '2026-02-01')).toBe(15); expect(heldOn(d, 'n', '2026-03-01')).toBe(3); expect(heldOn(d, 'n', '2025-12-31')).toBe(0);
  });
});

describe('small helpers', () => {
  it('tone', () => { expect(tone(5)).toBe('good'); expect(tone(-0.5)).toBe('bad'); expect(tone(0.001)).toBe('flat'); expect(tone(null)).toBe('flat'); });
  it('today in Bangkok', () => { expect(bangkokToday(new Date('2026-12-17T19:30:00Z'))).toBe('2026-12-18'); });
});
