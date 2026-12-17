# DIME PORT — personal stock portfolio

The owner's own stock investments, inside the back office, kept apart from the business books. The owner records every buy, sell and dividend by hand; the app works out holdings, cost, profit and returns. Prices change only when the owner presses **REFRESH PRICE**.

## Who can use it

- Only an active **SUPER_ADMIN** (with the two-step sign-in, as for every Super Admin call). The menu group "DIME PORT" is hidden from everyone else, and the `/dime-port` addresses lead them away.
- Every record belongs to the Super Admin who wrote it. A second Super Admin sees an empty portfolio of their own, not the owner's.
- Nothing is written to the shared activity log, and no accounting, finance or report screen reads these tables.

## Pages

| Menu | Address | What it shows |
|---|---|---|
| Portfolio overview | `/dime-port` | REFRESH PRICE and the last refresh (time, Success / Partial success / Failed, how many updated, which not), the seven totals, the holdings |
| My stocks | `/dime-port/stocks` | Shares held, average cost, invested capital, current price, market value, P/L, return % (search, sort, held / all). Click a stock for its page: purchases and sales, FIFO lots still held, dividends, all its numbers |
| Investment transactions | `/dime-port/transactions` | Every buy and sell (filter by type and stock, search, show voided), void, CSV export |
| Dividend records | `/dime-port/dividends` | This year, all time, monthly chart (12 months), by stock, by year, every dividend, CSV export |
| Portfolio analytics | `/dime-port/analytics` | Allocation by stock and by market (donuts), P/L by stock, invested vs market value, dividend income by month and by stock, portfolio value over time from the snapshots |
| DIME PORT settings | `/dime-port/settings` | Price source, how the numbers are worked out, stock names / markets, last refreshes and rates, export of everything (JSON) |

## How the numbers are worked out (`src/dimeport/calc.ts`)

- **Order of trades** of a stock: trade date; on the same day buys before sells; then the moment recorded. The database checks overselling in the same order.
- **Cost of a buy** = shares × price + fee, in the trade currency, and in THB at the rate typed for the buy date (kept for ever).
- **Realized P/L (FIFO)**: a sale takes the oldest shares still held first. Realized = what the sale brought in THB (shares × price − fee, at the rate of the sale date) − the THB cost of the shares it took.
- **Invested capital** = the cost of the shares FIFO left (shares still held). **Average cost** = that cost ÷ those shares, a weighted average of the lots still held. So invested capital + the cost of everything sold = every buy, and no baht is counted twice.
- **Market value** = shares held × last refreshed price × last refreshed THB rate of the currency (1 for THB). A holding without a price or rate is "unpriced": its cost stays in invested capital, it is left out of market value and unrealized P/L, and the overview says which stocks.
- **Unrealized P/L** = market value − invested capital (priced holdings). Its % is against the invested capital of the priced holdings.
- **Dividends** = net (gross − withholding tax − other fees) × the rate of the payment date. Gross = eligible shares × dividend per share.
- **Total return** = realized + unrealized + dividends. **Total return %** = total return ÷ the cost of every share ever bought (each share counted once: money that was sold and bought again bought new shares, which are counted as new shares).
- Currency effects are inside the THB figures: costs use the rate of the trade day, values use today's refreshed rate.

## Records are never rewritten

- Trades and dividends are never edited. A mistake is **voided** with a reason: it stays in the history (crossed out) and no longer counts. Then record it again.
- Voiding a buy that a later sale needs is refused ("void the later sell first").
- The same dividend (stock + payment date + amount per share) can be recorded once; a voided one can be recorded again.
- A dividend can only be recorded once paid (payment date not after today): announced dividends are not assumed received.
- A double tap or a retry never makes two records (each form sends one key).
- Prices are added, never replaced: a refresh that brings nothing leaves the last good prices in place. Prices never touch the trade or dividend records.

## REFRESH PRICE

- **Phase 1 (now): typed by the owner.** The form lists the stocks held with their last price; the owner types the new prices (e.g. from the Dime! app) and today's THB rate of each foreign currency held. A stock left empty keeps its last price and is listed as "not updated" (partial). No market-data service is called; nothing runs in the background.
- Each refresh is logged (`dp_refreshes`): provider, success / partial / failed, how many asked and updated, which symbols got no price.
- After a refresh that brought at least one price, the totals of the day are saved as the **snapshot** of today (one per day, the last refresh of the day wins). The "Portfolio value overview" chart draws only these snapshots: it is not a continuous price history.
- **Phase 2 (planned): Finnhub** for US stocks, real-time quotes on the free plan (about 60 requests a minute). An Edge Function will fetch each held symbol once per press (no polling), plus a daily THB rate, and save through the same `dp_prices_save` with provider `finnhub`. The owner will need a free Finnhub API key. `src/dimeport/prices.ts` is where the source is chosen.

## Database (`supabase/migrations/20261219100000_dime_port.sql`)

Tables `dp_stocks`, `dp_trades`, `dp_dividends`, `dp_refreshes`, `dp_prices`, `dp_fx_rates`, `dp_snapshots` — RLS on, no table grants; every read and write goes through:

| Function | Does |
|---|---|
| `dp_load()` | the caller's whole portfolio (stocks, trades incl. voided, dividends incl. voided, latest price per stock, latest rate per currency, last 20 refreshes, snapshots) |
| `dp_stock_save(id, symbol, name, exchange, currency)` | add a stock, or change its name / market (symbol and currency only while nothing is recorded on it) |
| `dp_trade_add(stock, side, date, qty, price, fee, fx, reason, note, key)` | a BUY or SELL; refuses overselling on any day (`DP_OVERSELL`) |
| `dp_trade_void(id, reason)` | void; refused when a later sale needs the buy (`DP_VOID_BREAKS_SELLS`) |
| `dp_dividend_add(...)`, `dp_dividend_void(id, reason)` | a dividend received; duplicates refused (`DP_DUPLICATE_DIVIDEND`) |
| `dp_prices_save(provider, asked, prices, fx, message)` | one refresh |
| `dp_snapshot_save(totals)` | today's snapshot |

Tests: `bash scripts/run-dime-port-sql-tests.sh` (47 checks on the live project, in one transaction that always rolls back), `bash scripts/run-dime-port-down-proof.sh` (the rollback leaves nothing). Rollback: `supabase/rollbacks/20261219100000_dime_port_down.sql` — it deletes every DIME PORT record, so export first (Settings → Export everything).

App tests: `tests/unit/dimePortCalc.test.ts` (the arithmetic, one worked example shared with the SQL tests), `tests/unit/dimePortThai.test.ts` (every text in Thai), `tests/shop-e2e/dime-port.spec.ts` (the screens, against `tests/shop-e2e/fakeDimePort.ts`).

## Later: an assistant

The owner plans to let AI help analyse or trade later. For that, each buy and sell keeps an optional **reason**, and the prices, rates and snapshots keep their history. Nothing here places orders: no known public API lets another app trade on a Dime! account.
