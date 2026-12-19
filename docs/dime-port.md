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
| My stocks | `/dime-port/stocks` | The totals (THB or each stock's own currency), **the ledger table** to type buys, sells and dividends, the portfolio (shares, invested, average cost, price, market value, unrealized, realized, dividends, ROI %), the history. Click a stock for its page: the same table and history for that stock only |
| Investment transactions | `/dime-port/transactions` | The ledger table and every transaction (filter by type, stock, currency, dates; search; sort; edit; delete; show deleted; CSV export) |
| Dividend records | `/dime-port/dividends` | This year, all time, monthly chart (12 months), by stock, by year, every dividend, CSV export |
| Portfolio analytics | `/dime-port/analytics` | Allocation by stock and by market (donuts), P/L by stock, invested vs market value, dividend income by month and by stock, portfolio value over time from the snapshots |
| DIME PORT settings | `/dime-port/settings` | Price source, how the numbers are worked out, stock names / markets, last refreshes and rates, export of everything (JSON) |

## The ledger table (owner brief 2026-12-19, `src/dimeport/Ledger.tsx`, `ledgerRows.ts`)

One row per buy, sell or dividend, typed on the page like Excel, saved together with **Save all** or Ctrl+S.

- Columns: Date, Type (Buy / Sell / Dividend), Symbol, Name, Market, Currency (USD / THB), Shares, Price per share, Subtotal, Fee, VAT on fee (none / 7% / other %, added on top or included), VAT amount, Withholding tax (dividends), Rate (THB per 1 USD; 1.00 for THB), Total, Total THB, Notes, Duplicate / Remove.
- Type the shares and **either** the price per share **or** the subtotal (the amount paid, as the Dime! app shows it): the other is worked out (grey, italic). A symbol not yet in the portfolio is created by its first row (name, market and currency typed in that row).
- Keys: Tab next cell, Enter the same cell one row down, F8 copies the row above, Ctrl+S saves. A block copied from Excel / Google Sheets pastes into many rows (Date, Type, Symbol, Name, Currency, Shares, Price, Amount, Fee, VAT %, Rate, Notes; D/M/YYYY, Buddhist years too).
- Unsaved rows are counted under the table, and leaving the page asks first. A row with a problem is marked with what to fix before anything is sent; a row the server refuses is named ("Row 3: …"). **All rows or none** are saved (one database call, `dp_ledger_save`), and a double press never saves twice (each row has a key).
- Edit (history) brings the saved row back up into the table; Save changes it, and the old values are kept in `dp_revisions`. Delete asks first (reason optional) and archives the row (Show deleted).
- **VAT** is only on the fee or commission, never on the shares. On top: VAT = fee × rate ÷ 100, cost = subtotal + fee + VAT. Included: VAT = fee × rate ÷ (100 + rate), already inside the fee. The VAT amount can also be typed (a broker's rounding). Withholding tax on a dividend is a separate field and never VAT.
- Arithmetic of a row is exact decimal (no JavaScript floating-point), rounded like the database: totals to 6 decimals, THB to 4, a worked-out price to 6 (8 for a dividend per share).

**Why nothing had been saved before (root cause, 2026-12-19):** the Supabase logs showed only `dp_load`, never a save: the old form stopped every purchase before sending it because it required a price per share, while a Dime! buy is known as shares + amount paid (e.g. 1.0685807 shares for $200). The empty price cell also looked filled (a grey currency hint). The table now takes the amount instead.

## How the numbers are worked out (`src/dimeport/calc.ts`)

- **Order of trades** of a stock: trade date; on the same day buys before sells; then the moment recorded. The database checks overselling in the same order.
- **Cost of a buy** = subtotal + fee (+ VAT when added on top), in the trade currency, and in THB at the rate typed for the buy date (kept for ever).
- **Weighted average cost** (owner brief 2026-12-19; FIFO before): each buy adds its shares and its cost to the pool of the stock; **average cost** = pool cost ÷ shares in the pool. A sale takes its shares out at the average cost of that moment (a sale of everything takes the whole pool), so a sale does not change the average cost. **Realized P/L** = what the sale brought in THB (subtotal − fee − VAT on top, at the rate of the sale date) − the THB average cost of the shares sold.
- **Invested capital** = the pool cost of the shares still held. Invested capital + the cost of everything sold = every buy: no baht is counted twice.
- **Fees and VAT** = every fee and VAT on top paid on buys and sells, in THB at the rate of each trade (already inside cost or proceeds; shown apart for information).
- **Market value** = shares held × last refreshed price × last refreshed THB rate of the currency (1 for THB). A holding without a price or rate is "unpriced": its cost stays in invested capital, it is left out of market value and unrealized P/L, and the overview says which stocks.
- **Unrealized P/L** = market value − invested capital (priced holdings). Its % is against the invested capital of the priced holdings.
- **Dividends** = net (gross − withholding tax − other fees) × the rate of the payment date. Gross = eligible shares × dividend per share.
- **Total return** = realized + unrealized + dividends. **Total return %** = total return ÷ the cost of every share ever bought (each share counted once: money that was sold and bought again bought new shares, which are counted as new shares).
- Currency effects are inside the THB figures: costs use the rate of the trade day, values use today's refreshed rate.

## Records are never rewritten

- A trade or dividend can be **edited** from the history (the old values are kept in `dp_revisions`, the row is marked "edited") or **deleted**, which archives it (`voided_at`, the reason, a revision): it stays in the history under Show deleted and no longer counts.
- Deleting a buy that a later sale needs is refused ("void the later sell first"); an edit that would leave a sale selling more than held is refused too.
- A purchase or sale cannot be edited into a dividend (and back): delete it and add the other.
- The same dividend (stock + payment date + amount per share) can be recorded once; a voided one can be recorded again.
- A dividend can only be recorded once paid (payment date not after today): announced dividends are not assumed received.
- A double tap or a retry never makes two records (each row sends one key).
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
| `dp_ledger_save(rows)` | the ledger table (`20261219150000_dime_port_ledger.sql`): up to 200 rows added or edited in one transaction, new stocks created, price or amount, VAT, withholding tax; a refused row raises its error with ` [row n]`; overselling checked on every stock touched |
| `dp_trade_add(stock, side, date, qty, price, fee, fx, reason, note, key)` | a BUY or SELL (older form; kept); refuses overselling on any day (`DP_OVERSELL`) |
| `dp_trade_void(id, reason)` | void; refused when a later sale needs the buy (`DP_VOID_BREAKS_SELLS`) |
| `dp_dividend_add(...)`, `dp_dividend_void(id, reason)` | a dividend received; duplicates refused (`DP_DUPLICATE_DIVIDEND`) |
| `dp_prices_save(provider, asked, prices, fx, message)` | one refresh |
| `dp_snapshot_save(totals)` | today's snapshot |

The ledger migration `20261219150000_dime_port_ledger.sql` adds to `dp_trades` `amount` (the subtotal), `vat_rate`, `vat_mode` (excl / incl), `vat_amount`, `updated_at`; to `dp_dividends` `updated_at`; and the table `dp_revisions` (every edit and delete: before / after). Tests: `bash scripts/run-dime-port-ledger-sql-tests.sh` (36 checks, rolled back), `bash scripts/run-dime-port-ledger-down-proof.sh`. Rollback: `supabase/rollbacks/20261219150000_dime_port_ledger_down.sql` keeps every trade and dividend (VAT and edit history are lost).

Tests: `bash scripts/run-dime-port-sql-tests.sh` (47 checks on the live project, in one transaction that always rolls back), `bash scripts/run-dime-port-down-proof.sh` (the rollback leaves nothing). Rollback: `supabase/rollbacks/20261219100000_dime_port_down.sql` — it deletes every DIME PORT record, so export first (Settings → Export everything).

App tests: `tests/unit/dimePortCalc.test.ts` (the portfolio arithmetic, weighted average cost), `tests/unit/dimePortLedger.test.ts` (a row: exact decimals, VAT, paste, the brief's tests A–C and F), `tests/unit/dimePortThai.test.ts` (every text in Thai), `tests/shop-e2e/dime-port.spec.ts` (the screens, tests A–G of the brief, against `tests/shop-e2e/fakeDimePort.ts`).

## Later: an assistant

The owner plans to let AI help analyse or trade later. For that, each buy and sell keeps an optional **reason**, and the prices, rates and snapshots keep their history. Nothing here places orders: no known public API lets another app trade on a Dime! account.
