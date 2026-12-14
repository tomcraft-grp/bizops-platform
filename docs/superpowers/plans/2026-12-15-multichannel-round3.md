# Multi-channel round 3: Sales by channel report — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A "Sales by channel" report (Reports → new tab, linked from All reports) that shows, for a date range, per source and per campaign: landings, new sign-ups, approved members, orders, revenue, conversion, average order value and returning customers.

**Architecture:** One read-only, staff-only SQL function `shop_channel_report(p_from date, p_to date)` computes the counts from the round 1 tables (`shop_visits`, `customer_attribution`, `shop_order_attribution`) plus `profiles` and `shop_orders`; no table, no trigger, no data change. The app adds a small client library (fetch + pure maths for rates and CSV rows) and a tab on the existing Reports page that uses the existing Print and CSV buttons.

**Tech Stack:** Postgres (Supabase), React + TypeScript, vitest, Playwright against the fake backend.

**Spec:** `docs/superpowers/specs/2026-12-14-multichannel-storefront-design.md` §5.6 (last bullet), §5.7, §8 step 3.

## Global Constraints

- Staff only: the function starts with `perform public.shop_require_staff('see sales by channel')` (raises 42501) before anything else, so the security suite's M1/D5 sweep keeps passing; revoked from `public, anon`, granted to `authenticated`.
- Days are Bangkok days: a row is in the period when `(ts at time zone 'Asia/Bangkok')::date between p_from and p_to`.
- Period: both dates required and `p_to >= p_from` else `CHANNEL_BAD_PERIOD: choose a start and an end date` (22023); more than 366 days else `CHANNEL_PERIOD_TOO_LONG: at most one year at a time` (22023).
- Revenue = sum of `shop_orders.total` of orders whose `status <> 'cancelled'` (spec: "orders that are not cancelled"); order count uses the same orders.
- Orders without an attribution row (placed before round 1) are reported under source `untracked`, never guessed into a channel. Sign-ups without an attribution row go under `unknown`.
- Migration rehearsed only in rollback mode on the live project; applying, deploying, publishing need the owner's OK.
- All user-facing text has Thai (`i18n.reports.ts` for `<Tx>` strings, `errorMessages.db.ts` for the two new codes; `bilingualErrors.test` enforces the latter).

## Definitions (exact)

For each group (all / source / source+campaign):

| Metric | Rows counted |
|---|---|
| `landings` | distinct `shop_visits.visitor_key` whose visit started in the period (signed-in or not) |
| `signups` | `profiles` with `role='USER'`, `merged_into is null`, created in the period; source/campaign from `customer_attribution` (none → `unknown`, null campaign) |
| `approved` | of those sign-ups, `shop_access = 'approved'` now |
| `orders` | `shop_orders` created in the period, not cancelled; source/campaign from `shop_order_attribution` (none → `untracked`) |
| `revenue` | sum of `total` of those orders |
| `customers` | distinct `profile_id` of those orders |
| `returning` | of those customers, the ones with ≥ 2 non-cancelled orders created up to the end of the period (any channel) |

Client-side (pure): `orderRate = orders / signups`, `signupRate = signups / landings`, `aov = revenue / orders`; `null` when the divisor is 0 (shown as "—").

## Review Focus

1. A period with no data at all → the report shows an empty-state line, not a table of zeros or an error.
2. A cancelled order in the period → counted nowhere (orders, revenue, customers).
3. Today's orders placed after 17:00 UTC (= next Bangkok day) → land on the Bangkok day, not the UTC day.
4. A non-staff (customer) call → refused with 42501 before the period is checked.
5. A campaign-less source → the campaign level shows "(no campaign)" and source totals equal the sum of its campaign rows.

---

### Task 1: The database function

**Files:**
- Create: `supabase/migrations/20261216100000_channel_report.sql`
- Create: `supabase/rollbacks/20261216100000_channel_report_down.sql` (drops the function only)
- Create: `supabase/tests/channel_report.sql` (marker `CHANNEL_REPORT_TESTS`)
- Create: `scripts/run-channel-report-sql-tests.sh` (migration + tests; `applied` = tests only), modelled on `scripts/run-multichannel-sql-tests.sh`
- Modify: `supabase/tests/security_access.sql` only if a check lists staff functions by name (M1/D5 sweep finds it on its own)

**Interfaces:**
- Produces: `public.shop_channel_report(p_from date, p_to date) returns jsonb` =
  `{ "from": "YYYY-MM-DD", "to": "YYYY-MM-DD", "rows": [ { "level": "all"|"source"|"campaign", "source": text|null, "campaign": text|null, "landings": int, "signups": int, "approved": int, "orders": int, "revenue": numeric, "customers": int, "returning": int } ] }`.
  Order: the `all` row first; then sources by revenue desc, orders desc, source asc; each source's `campaign` rows right after it (same sort, null campaign last). A `campaign` row's `campaign` null means "no campaign". `stable security definer`, `search_path = public`.

- [ ] **Step 1: Write the failing test** `supabase/tests/channel_report.sql` with the `pg_temp.chk` pattern of `supabase/tests/multichannel_access.sql`. Fixture (inside the rolled-back transaction, as SUPER_ADMIN-free inserts by the postgres role): a staff profile, two customers A (instagram, cmp `summer`) and B (no attribution row), visits (A: 2 visits same key; anon visitor `k-anon` from facebook), orders: A two orders on Bangkok day D (one at 23:30 Bangkok = 16:30 UTC) with attribution instagram/summer, A one cancelled order, B one order without attribution, one order the day after D. Checks:
  - C1 customer call → error 42501 (and before the period check: call with nulls).
  - C2 null period → `CHANNEL_BAD_PERIOD`; C3 367 days → `CHANNEL_PERIOD_TOO_LONG`.
  - C4 `all` row for day D: orders 3 (2 of A + B's), revenue = their total sum, cancelled excluded.
  - C5 instagram source row: orders 2, customers 1, returning 1, landings 1 (one key).
  - C6 instagram/summer campaign row equals the instagram source row's counts.
  - C7 `untracked` row holds B's order.
  - C8 facebook row: landings 1, orders 0.
  - C9 sign-ups: A counted under instagram, B under `unknown`; approved counts only approved ones.
  - C10 the order at 23:30 Bangkok on D is in D, not in D+1 (query D+1 alone: only the next-day order).
  - C11 an empty period (a day in 2001) → only the `all` row, all zeros.
  - C12 function is not executable by anon; is `security definer`.
  Close with `raise exception E'CHANNEL_REPORT_TESTS n of m passed'`.

- [ ] **Step 2: Run it to see it fail**
  Run: `bash scripts/run-channel-report-sql-tests.sh applied`
  Expected: fails with `function public.shop_channel_report(...) does not exist`.

- [ ] **Step 3: Implement the migration** (staff check first, period checks, CTEs per metric grouped with `grouping sets ((), (source), (source, campaign))`, `full join` on the group keys, `jsonb_agg` in the order above). Down file: `drop function if exists public.shop_channel_report(date, date);`.

- [ ] **Step 4: Run tests**
  Run: `bash scripts/run-channel-report-sql-tests.sh`
  Expected: `CHANNEL_REPORT_TESTS 12 of 12 passed` (or the final count). Then with the migration first: `security_access` 75/75 and `multichannel_access` 55/55 (send the migration file before each test file through `scripts/run-sql-tests.sh`).

- [ ] **Step 5: Commit** migration, rollback, test, runner.

### Task 2: Client library

**Files:**
- Create: `src/lib/channelReport.ts`
- Test: `tests/unit/channelReport.test.ts`
- Modify: `src/lib/errorMessages.db.ts` (Thai for `CHANNEL_BAD_PERIOD`, `CHANNEL_PERIOD_TOO_LONG`)

**Interfaces:**
- Consumes: Task 1's jsonb.
- Produces:
  - `type ChannelRow = { level: 'all'|'source'|'campaign'; source: string|null; campaign: string|null; landings: number; signups: number; approved: number; orders: number; revenue: number; customers: number; returning: number }`
  - `fetchChannelReport(from: string, to: string): Promise<{ from: string; to: string; rows: ChannelRow[] }>` (supabase rpc; revenue parsed with `Number`)
  - `rates(r: ChannelRow): { signupRate: number|null; orderRate: number|null; aov: number|null }`
  - `rowLabel(r: ChannelRow): string` — `all` → `'ทุกช่องทาง'`; source → `channelLabel(source)` from `memberAccess.ts` with `untracked` → `'ก่อนเริ่มเก็บช่องทาง'`, `unknown` → `'ไม่ทราบ'`; campaign → campaign or `'(ไม่มีแคมเปญ)'`.
  - `csvRows(rows: ChannelRow[], withCampaigns: boolean): (string|number|null)[][]` — header row then one row per shown line: channel, campaign, landings, signups, approved, orders, revenue, AOV, sign-up rate %, order rate %, customers, returning.

- [ ] **Step 1: Write failing tests**: `rates` returns null on zero divisors and 0.5 / 250 on a sample; `rowLabel` for all four kinds; `csvRows(..., false)` leaves out campaign rows and keeps the header; percentages rounded to 1 decimal.
- [ ] **Step 2: Run** `npx vitest run tests/unit/channelReport.test.ts` (from the upper-case `C:\` path) — Expected: FAIL (module missing).
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same plus `tests/unit/bilingualErrors.test.ts` — Expected: PASS.
- [ ] **Step 5: Commit.**

### Task 3: The report screen

**Files:**
- Create: `src/reports/ChannelReport.tsx` (data-testid `channel-report`, table rows `channel-row`)
- Modify: `src/pages/Reports.tsx` (tab `channels`, label 'Sales by channel', shown to everyone with `reports:view`; the server decides), `src/reports/ReportHub.tsx` (Sales group: `{ title: 'Sales by channel', desc: 'Where customers came from: visits, sign-ups, orders and revenue per channel and campaign.', to: '/reports?tab=channels', perm: 'reports:view' }`), `src/lib/i18n.reports.ts` (Thai for every new `<Tx>` text)
- Create: `tests/shop-e2e/fakeChannelReport.ts` (mirrors the contract; staff only, period checks) and wire it into `tests/shop-e2e/fakeBackend.ts`'s rpc chain
- Create: `tests/shop-e2e/channel-report.spec.ts`
- Modify: `tests/shop-e2e/reports-activity.spec.ts` (hub count 17 → 18)

**Interfaces:**
- Consumes: Task 2's exports; `DataCsvButton`, `PrintButton` from `src/ui/ReportTools.tsx`.

Screen: period (from/to date inputs, default the last 30 Bangkok days up to today, plus quick buttons 'This month' and 'Last month'), a "By campaign" checkbox, a note line on what counts ("Revenue counts orders that are not cancelled. Orders placed before channels were recorded (14 Dec 2026) show as 'before channel tracking'."), the table (columns as in `csvRows`), the `all` row as a bold total row at the bottom, empty state "No visits, sign-ups or orders in this period." when every number of the `all` row is 0, server error shown with `errorText`, a "not installed" banner when the function is missing (`PGRST202`/`schema cache`), CSV via `DataCsvButton name="sales-by-channel"`.

- [ ] **Step 1: Write failing e2e** `channel-report.spec.ts`: (a) hub shows the link and it opens `?tab=channels`; (b) rows show source labels, revenue, AOV and rates from the fake's numbers, total row last; (c) "By campaign" shows campaign rows under their source; (d) empty period shows the empty state; (e) CSV download has the header and one line per shown row; (f) Thai: tab and headings in Thai; (g) a database without the function shows the not-installed banner; (h) axe: no serious violations.
- [ ] **Step 2: Run** `SHOP_PORT=4183 npx playwright test -c playwright.shop.config.ts channel-report reports-activity` — Expected: channel-report fails (tab missing), reports-activity fails on the count.
- [ ] **Step 3: Implement** the screen, tab, hub entry, Thai texts, fake.
- [ ] **Step 4: Run** the same — Expected: all pass; `npx tsc -b` clean.
- [ ] **Step 5: Commit.**

### Task 4: Docs and full verification

**Files:** Modify `docs/multichannel.md` (round 3 section: what, definitions, tests, going live = apply migration then publish; rollback = previous app, then down file + version row).

- [ ] **Step 1:** Write the docs section.
- [ ] **Step 2:** Full checks: `npx tsc -b`; vitest whole suite (upper-case path); shop e2e whole suite (`SHOP_PORT=4183`); main e2e (`npx playwright test`); SQL with the migration: channel_report, security_access, multichannel_access, customer_identities (applied), member_visibility, customer_line, payment_notice; build into a scratch folder. Restore `qa/results/*.json` after test runs.
- [ ] **Step 3: Commit** docs; ledger line.
