-- Tests for 20261219150000_dime_port_ledger.sql, run after the migration in ONE transaction that always rolls back (scripts/run-dime-port-ledger-sql-tests.sh).
-- Real data: S and S2 = two real SUPER_ADMIN profiles, U = a real USER. Everything written here disappears with the rollback.
-- The scenarios A-G of the owner's brief (2026-12-19) are here as they reach the database; the screens are proved by tests/shop-e2e/dime-port.spec.ts.
create temp table t_res (n serial, test text, ok boolean, detail text);
create temp table t_ctx (k text primary key, v text);
grant all on t_res, t_ctx to authenticated, anon; grant usage on sequence t_res_n_seq to authenticated, anon;
create or replace function pg_temp.chk(p_test text, p_ok boolean, p_detail text default null) returns void language sql as $$ insert into t_res (test, ok, detail) values (p_test, coalesce(p_ok, false), p_detail) $$;
create or replace function pg_temp.as_user(uid text) returns void language sql as $$ select set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true) $$;
create or replace function pg_temp.c(k text) returns text language sql as $$ select v from t_ctx where t_ctx.k = $1 $$;
create or replace function pg_temp.put(k text, v text) returns void language sql as $$ insert into t_ctx values (k, v) on conflict (k) do update set v = excluded.v $$;
create or replace function pg_temp.err(p_sql text) returns text language plpgsql as $$ begin execute p_sql; return ''; exception when others then return sqlerrm; end $$;
-- one ledger call; returns the saved list
create or replace function pg_temp.save(p jsonb) returns jsonb language sql as $$ select public.dp_ledger_save(p) -> 'saved' $$;
create or replace function pg_temp.k() returns text language sql as $$ select gen_random_uuid()::text $$;
grant execute on all functions in schema pg_temp to authenticated, anon;

select pg_temp.put('S', (select id::text from public.profiles where role = 'SUPER_ADMIN' and status = 'active' order by created_at limit 1));
select pg_temp.put('S2', (select id::text from public.profiles where role = 'SUPER_ADMIN' and status = 'active' order by created_at offset 1 limit 1));
select pg_temp.put('U', (select id::text from public.profiles where role = 'USER' and status = 'active' order by created_at limit 1));
select pg_temp.chk('F0 fixtures: two super admins and a customer', pg_temp.c('S') is not null and pg_temp.c('S2') is not null and pg_temp.c('U') is not null);
reset role;
grant select on public.dp_stocks, public.dp_trades, public.dp_dividends, public.dp_revisions to authenticated;
create policy t_read on public.dp_stocks for select to authenticated using (true);
create policy t_read on public.dp_trades for select to authenticated using (true);
create policy t_read on public.dp_dividends for select to authenticated using (true);
create policy t_read on public.dp_revisions for select to authenticated using (true);
set local role authenticated;

select pg_temp.as_user(pg_temp.c('U'));
select pg_temp.chk('X1 a customer is refused', pg_temp.err('select public.dp_ledger_save(''[{"kind":"BUY"}]'')') like 'DP_NOT_ALLOWED%');
select pg_temp.as_user(pg_temp.c('S'));
select pg_temp.chk('X2 nothing to save: refused', pg_temp.err('select public.dp_ledger_save(''[]'')') like 'DP_NO_ROWS%');

-- A: a THB purchase, no VAT, a new stock typed in the row
select pg_temp.put('a', pg_temp.save(jsonb_build_array(jsonb_build_object('row', '1', 'kind', 'BUY', 'key', pg_temp.k(), 'stock', jsonb_build_object('symbol', 'ptt', 'name', 'PTT PCL', 'exchange', 'set', 'currency', 'THB'),
  'currency', 'THB', 'date', '2026-01-10', 'qty', '10', 'price', '100', 'fx', '99')))::text);
select pg_temp.put('a_id', pg_temp.c('a')::jsonb -> 0 ->> 'id');
select pg_temp.chk('A1 THB buy 10 × 100: 1,000 THB, rate 1 whatever was sent', (select total = 1000 and total_thb = 1000 and fx_rate = 1 and amount = 1000 and vat_amount = 0 from public.dp_trades where id = pg_temp.c('a_id')::uuid), pg_temp.c('a'));
select pg_temp.chk('A2 the new stock was created, in capitals', (select symbol || '/' || exchange || '/' || currency from public.dp_stocks where owner_id = pg_temp.c('S')::uuid and symbol = 'PTT') = 'PTT/SET/THB');

-- B: a USD purchase at its own rate
select pg_temp.put('b', pg_temp.save(jsonb_build_array(jsonb_build_object('row', '1', 'kind', 'BUY', 'key', pg_temp.k(), 'stock', jsonb_build_object('symbol', 'NVDA', 'name', 'NVIDIA Corporation', 'exchange', 'NASDAQ', 'currency', 'USD'),
  'currency', 'USD', 'date', '2026-01-12', 'qty', '10', 'price', '180', 'fx', '32.50')))::text);
select pg_temp.put('nvda', (select id::text from public.dp_stocks where owner_id = pg_temp.c('S')::uuid and symbol = 'NVDA'));
select pg_temp.put('b_id', pg_temp.c('b')::jsonb -> 0 ->> 'id');
select pg_temp.chk('B1 USD buy 10 × 180 at 32.50: 1,800 USD and 58,500 THB, both kept', (select amount = 1800 and total = 1800 and total_thb = 58500 and fx_rate = 32.5 and currency = 'USD' from public.dp_trades where id = pg_temp.c('b_id')::uuid));

-- C: VAT on the fee
select pg_temp.put('c', pg_temp.save(jsonb_build_array(
  jsonb_build_object('row', '1', 'kind', 'BUY', 'key', pg_temp.k(), 'stock_id', pg_temp.c('nvda'), 'date', '2026-01-13', 'qty', '10', 'price', '180', 'fee', '5', 'vat_rate', '7', 'vat_mode', 'excl', 'fx', '32.50'),
  jsonb_build_object('row', '2', 'kind', 'BUY', 'key', pg_temp.k(), 'stock', jsonb_build_object('symbol', 'PTT', 'exchange', 'SET'), 'date', '2026-01-13', 'qty', '1', 'price', '0', 'fee', '1000', 'vat_rate', '7', 'vat_mode', 'excl'),
  jsonb_build_object('row', '3', 'kind', 'BUY', 'key', pg_temp.k(), 'stock', jsonb_build_object('symbol', 'PTT', 'exchange', 'SET'), 'date', '2026-01-13', 'qty', '1', 'price', '0', 'fee', '1070', 'vat_rate', '7', 'vat_mode', 'incl'),
  jsonb_build_object('row', '4', 'kind', 'BUY', 'key', pg_temp.k(), 'stock', jsonb_build_object('symbol', 'PTT', 'exchange', 'SET'), 'date', '2026-01-13', 'qty', '1', 'price', '0', 'fee', '10', 'vat_rate', '7', 'vat_amount', '0.69')))::text);
select pg_temp.chk('C1 the brief''s example: 10 × 180 + fee 5 + VAT 7% = 1,805.35 USD, × 32.50 = 58,673.875 THB',
  (select vat_amount = 0.35 and total = 1805.35 and total_thb = 58673.875 from public.dp_trades where id = (pg_temp.c('c')::jsonb -> 0 ->> 'id')::uuid));
select pg_temp.chk('C2 fee 1,000, VAT 7% on top: VAT 70, the fee costs 1,070', (select vat_amount = 70 and total = 1070 from public.dp_trades where id = (pg_temp.c('c')::jsonb -> 1 ->> 'id')::uuid));
select pg_temp.chk('C3 fee 1,070 with VAT inside: VAT 70, the fee costs 1,070', (select vat_amount = 70 and total = 1070 and vat_mode = 'incl' from public.dp_trades where id = (pg_temp.c('c')::jsonb -> 2 ->> 'id')::uuid));
select pg_temp.chk('C4 a VAT amount typed from the broker''s note wins over the computed one', (select vat_amount = 0.69 and total = 10.69 from public.dp_trades where id = (pg_temp.c('c')::jsonb -> 3 ->> 'id')::uuid));
select pg_temp.chk('C5 a stock found by symbol and market, not created twice', (select count(*) from public.dp_stocks where owner_id = pg_temp.c('S')::uuid and symbol = 'PTT') = 1);
select pg_temp.chk('C6 a VAT rate above 100 / VAT inside bigger than the fee: refused',
  pg_temp.err(format('select public.dp_ledger_save(%L)', jsonb_build_array(jsonb_build_object('kind', 'BUY', 'key', pg_temp.k(), 'stock_id', pg_temp.c('nvda'), 'date', '2026-01-13', 'qty', '1', 'price', '1', 'fee', '1', 'vat_rate', '101', 'fx', '33')))) like 'DP_BAD_VAT%'
  and pg_temp.err(format('select public.dp_ledger_save(%L)', jsonb_build_array(jsonb_build_object('kind', 'BUY', 'key', pg_temp.k(), 'stock_id', pg_temp.c('nvda'), 'date', '2026-01-13', 'qty', '1', 'price', '1', 'fee', '1', 'vat_rate', '7', 'vat_mode', 'incl', 'vat_amount', '2', 'fx', '33')))) like 'DP_BAD_VAT%');

-- the money typed instead of the price (Dime! sells fractions: "200 USD of NVDA")
select pg_temp.put('m', pg_temp.save(jsonb_build_array(jsonb_build_object('row', '1', 'kind', 'BUY', 'key', pg_temp.k(), 'stock_id', pg_temp.c('nvda'), 'date', '2026-01-14', 'qty', '1.0685807', 'amount', '200', 'fee', '8.92', 'fx', '34.07')))::text);
select pg_temp.chk('M1 qty 1.0685807 for 200 USD: the amount counts exactly, the price is worked out', (select amount = 200 and total = 208.92 and total_thb = round(208.92 * 34.07, 4) and price = round(200 / 1.0685807, 6)
  from public.dp_trades where id = (pg_temp.c('m')::jsonb -> 0 ->> 'id')::uuid));
select pg_temp.chk('M2 neither price nor amount: refused', pg_temp.err(format('select public.dp_ledger_save(%L)', jsonb_build_array(jsonb_build_object('kind', 'BUY', 'key', pg_temp.k(), 'stock_id', pg_temp.c('nvda'), 'date', '2026-01-14', 'qty', '1', 'fx', '33')))) like 'DP_BAD_PRICE%');

-- D: five rows at once; all or nothing
select pg_temp.put('d_before', (select count(*)::text from public.dp_trades where owner_id = pg_temp.c('S')::uuid));
select pg_temp.put('d', pg_temp.save(jsonb_build_array(
  jsonb_build_object('row', '1', 'kind', 'BUY', 'key', pg_temp.k(), 'stock', jsonb_build_object('symbol', 'GOOGL', 'name', 'Alphabet', 'exchange', 'NASDAQ', 'currency', 'USD'), 'date', '2026-02-01', 'qty', '5', 'price', '170', 'fx', '33'),
  jsonb_build_object('row', '2', 'kind', 'BUY', 'key', pg_temp.k(), 'stock', jsonb_build_object('symbol', 'RKLB', 'name', 'Rocket Lab', 'exchange', 'NASDAQ', 'currency', 'USD'), 'date', '2026-02-01', 'qty', '20', 'price', '20', 'fx', '33'),
  jsonb_build_object('row', '3', 'kind', 'BUY', 'key', pg_temp.k(), 'stock', jsonb_build_object('symbol', 'TSLA', 'name', 'Tesla', 'exchange', 'NASDAQ', 'currency', 'USD'), 'date', '2026-02-01', 'qty', '3', 'price', '400', 'fx', '33'),
  jsonb_build_object('row', '4', 'kind', 'BUY', 'key', pg_temp.k(), 'stock', jsonb_build_object('symbol', 'RKLB', 'name', 'Rocket Lab', 'exchange', 'NASDAQ', 'currency', 'USD'), 'date', '2026-02-02', 'qty', '5', 'price', '21', 'fx', '33'),
  jsonb_build_object('row', '5', 'kind', 'SELL', 'key', pg_temp.k(), 'stock', jsonb_build_object('symbol', 'RKLB', 'exchange', 'NASDAQ'), 'date', '2026-02-02', 'qty', '25', 'price', '22', 'fee', '1', 'fx', '33')))::text);
select pg_temp.chk('D1 five rows saved together; a sale the same day as a buy typed above it counts that buy',
  jsonb_array_length(pg_temp.c('d')::jsonb) = 5 and (select count(*) from public.dp_trades where owner_id = pg_temp.c('S')::uuid) = pg_temp.c('d_before')::int + 5);
select pg_temp.chk('D2 a new stock typed on two rows is created once', (select count(*) from public.dp_stocks where owner_id = pg_temp.c('S')::uuid and symbol = 'RKLB') = 1);
select pg_temp.put('d_err', pg_temp.err(format('select public.dp_ledger_save(%L)', jsonb_build_array(
  jsonb_build_object('row', '1', 'kind', 'BUY', 'key', pg_temp.k(), 'stock', jsonb_build_object('symbol', 'AMD', 'name', 'AMD', 'exchange', 'NASDAQ', 'currency', 'USD'), 'date', '2026-02-03', 'qty', '1', 'price', '100', 'fx', '33'),
  jsonb_build_object('row', '2', 'kind', 'BUY', 'key', pg_temp.k(), 'stock_id', pg_temp.c('nvda'), 'date', '2026-02-03', 'qty', '1', 'price', '100', 'fx', '33'),
  jsonb_build_object('row', '3', 'kind', 'BUY', 'key', pg_temp.k(), 'stock_id', pg_temp.c('nvda'), 'date', '2026-02-03', 'qty', '0', 'price', '100', 'fx', '33')))));
select pg_temp.chk('D3 one bad row: nothing of the batch is kept, the error names the row', pg_temp.c('d_err') like 'DP_BAD_QTY%[row 3]'
  and not exists (select 1 from public.dp_stocks where owner_id = pg_temp.c('S')::uuid and symbol = 'AMD') and (select count(*) from public.dp_trades where trade_date = '2026-02-03') = 0, pg_temp.c('d_err'));
select pg_temp.put('ok_key', pg_temp.k());
select pg_temp.put('i1', pg_temp.save(jsonb_build_array(jsonb_build_object('kind', 'BUY', 'key', pg_temp.c('ok_key'), 'stock_id', pg_temp.c('nvda'), 'date', '2026-02-04', 'qty', '1', 'price', '100', 'fx', '33'))) -> 0 ->> 'id');
select pg_temp.chk('D4 the same row sent twice (a second tap): one trade', pg_temp.save(jsonb_build_array(jsonb_build_object('kind', 'BUY', 'key', pg_temp.c('ok_key'), 'stock_id', pg_temp.c('nvda'), 'date', '2026-02-04', 'qty', '1', 'price', '100', 'fx', '33'))) -> 0 ->> 'id' = pg_temp.c('i1')
  and (select count(*) from public.dp_trades where client_key = pg_temp.c('ok_key')::uuid) = 1);
select pg_temp.chk('D5 a row in THB for a USD stock: refused', pg_temp.err(format('select public.dp_ledger_save(%L)', jsonb_build_array(jsonb_build_object('kind', 'BUY', 'key', pg_temp.k(), 'stock_id', pg_temp.c('nvda'), 'currency', 'THB', 'date', '2026-02-04', 'qty', '1', 'price', '100')))) like 'DP_CURRENCY_MISMATCH%');
select pg_temp.chk('D6 a future date: refused', pg_temp.err(format('select public.dp_ledger_save(%L)', jsonb_build_array(jsonb_build_object('kind', 'BUY', 'key', pg_temp.k(), 'stock_id', pg_temp.c('nvda'), 'date', ((now() at time zone 'Asia/Bangkok')::date + 1)::text, 'qty', '1', 'price', '1', 'fx', '33')))) like 'DP_FUTURE_DATE%');

-- E: an old purchase edited
select pg_temp.save(jsonb_build_array(jsonb_build_object('op', 'edit', 'id', pg_temp.c('b_id'), 'kind', 'BUY', 'stock_id', pg_temp.c('nvda'), 'date', '2026-01-12', 'qty', '10', 'price', '175', 'fee', '1', 'fx', '32.50', 'note', 'price fixed')));
select pg_temp.chk('E1 the edit changes the same row: amount, total and baht at its own rate', (select price = 175 and amount = 1750 and total = 1751 and total_thb = 56907.5 and fx_rate = 32.5 and reason = 'price fixed' and updated_at is not null
  from public.dp_trades where id = pg_temp.c('b_id')::uuid) and (select count(*) from public.dp_trades where id = pg_temp.c('b_id')::uuid) = 1);
select pg_temp.chk('E2 the row as it was is kept (before and after)', (select (before ->> 'price')::numeric = 180 and (after ->> 'price')::numeric = 175 and action = 'edit' from public.dp_revisions where row_id = pg_temp.c('b_id')::uuid));
select pg_temp.chk('E3 an edit that would leave a later sale without shares: refused, nothing changed',
  pg_temp.err(format('select public.dp_ledger_save(%L)', jsonb_build_array(jsonb_build_object('op', 'edit', 'id', pg_temp.c('d')::jsonb -> 1 ->> 'id', 'kind', 'BUY', 'stock', jsonb_build_object('symbol', 'RKLB', 'exchange', 'NASDAQ'), 'date', '2026-02-01', 'qty', '2', 'price', '20', 'fx', '33')))) like 'DP_OVERSELL%'
  and (select qty from public.dp_trades where id = (pg_temp.c('d')::jsonb -> 1 ->> 'id')::uuid) = 20);
select pg_temp.chk('E4 a trade cannot become a dividend', pg_temp.err(format('select public.dp_ledger_save(%L)', jsonb_build_array(jsonb_build_object('op', 'edit', 'id', pg_temp.c('b_id'), 'kind', 'DIVIDEND', 'stock_id', pg_temp.c('nvda'), 'date', '2026-01-12', 'qty', '10', 'price', '1', 'fx', '33')))) like 'DP_KIND_CHANGE%');

-- F: a dividend row in USD with withholding tax
select pg_temp.put('f', pg_temp.save(jsonb_build_array(jsonb_build_object('row', '1', 'kind', 'DIVIDEND', 'key', pg_temp.k(), 'stock_id', pg_temp.c('nvda'), 'currency', 'USD', 'date', '2026-03-01', 'qty', '10', 'price', '0.5', 'wht', '0.75', 'fx', '33')))::text);
select pg_temp.chk('F1 10 × 0.50 = 5 gross, − 0.75 tax = 4.25 net, × 33 = 140.25 THB', (select gross = 5 and withholding_tax = 0.75 and net = 4.25 and net_thb = 140.25 from public.dp_dividends where id = (pg_temp.c('f')::jsonb -> 0 ->> 'id')::uuid));
select pg_temp.chk('F2 the same dividend again: refused', pg_temp.err(format('select public.dp_ledger_save(%L)', jsonb_build_array(jsonb_build_object('kind', 'DIVIDEND', 'key', pg_temp.k(), 'stock_id', pg_temp.c('nvda'), 'date', '2026-03-01', 'qty', '10', 'price', '0.5', 'fx', '33')))) like 'DP_DUPLICATE_DIVIDEND%');
select pg_temp.save(jsonb_build_array(jsonb_build_object('op', 'edit', 'id', pg_temp.c('f')::jsonb -> 0 ->> 'id', 'kind', 'DIVIDEND', 'stock_id', pg_temp.c('nvda'), 'date', '2026-03-01', 'qty', '10', 'price', '0.5', 'wht', '0.5', 'fx', '34')));
select pg_temp.chk('F3 a dividend edited: net 4.50 × 34 = 153 THB; no VAT on a dividend', (select net = 4.5 and net_thb = 153 from public.dp_dividends where id = (pg_temp.c('f')::jsonb -> 0 ->> 'id')::uuid));

-- G: a part of a holding sold
select pg_temp.put('g', pg_temp.save(jsonb_build_array(jsonb_build_object('kind', 'SELL', 'key', pg_temp.k(), 'stock_id', pg_temp.c('nvda'), 'date', '2026-03-05', 'qty', '4', 'price', '200', 'fee', '2', 'vat_rate', '7', 'fx', '34')))::text);
select pg_temp.chk('G1 sell 4 × 200 − fee 2 − VAT 0.14 = 797.86 received', (select total = 797.86 and total_thb = round(797.86 * 34, 4) from public.dp_trades where id = (pg_temp.c('g')::jsonb -> 0 ->> 'id')::uuid));
select pg_temp.chk('G2 more than held: refused', pg_temp.err(format('select public.dp_ledger_save(%L)', jsonb_build_array(jsonb_build_object('kind', 'SELL', 'key', pg_temp.k(), 'stock_id', pg_temp.c('nvda'), 'date', '2026-03-06', 'qty', '1000', 'price', '200', 'fx', '34')))) like 'DP_OVERSELL%');

-- delete = archive, with the row kept
select public.dp_trade_void((pg_temp.c('g')::jsonb -> 0 ->> 'id')::uuid, 'Deleted');
select pg_temp.chk('R1 a deleted row stays (archived) and its state before is kept', (select voided_at is not null from public.dp_trades where id = (pg_temp.c('g')::jsonb -> 0 ->> 'id')::uuid)
  and exists (select 1 from public.dp_revisions where row_id = (pg_temp.c('g')::jsonb -> 0 ->> 'id')::uuid and action = 'delete'));
select pg_temp.chk('R2 a deleted row cannot be edited', pg_temp.err(format('select public.dp_ledger_save(%L)', jsonb_build_array(jsonb_build_object('op', 'edit', 'id', pg_temp.c('g')::jsonb -> 0 ->> 'id', 'kind', 'SELL', 'stock_id', pg_temp.c('nvda'), 'date', '2026-03-05', 'qty', '1', 'price', '200', 'fx', '34')))) like 'DP_ALREADY_VOIDED%');

-- the old one-trade call still works (an app open on the old version)
select pg_temp.chk('O1 dp_trade_add fills the amount', (public.dp_trade_add(pg_temp.c('nvda')::uuid, 'BUY', '2026-03-07', '2', '150', '1', '34', null, null, gen_random_uuid()) ->> 'amount')::numeric = 300);
select pg_temp.chk('O2 dp_load returns the VAT and amount of each trade', (select bool_and(t ? 'vat_amount' and t ? 'amount' and t ? 'updated_at') from jsonb_array_elements(public.dp_load() -> 'trades') t));

-- another owner
select pg_temp.as_user(pg_temp.c('S2'));
select pg_temp.chk('P1 the other super admin cannot edit the first one''s trade', pg_temp.err(format('select public.dp_ledger_save(%L)', jsonb_build_array(jsonb_build_object('op', 'edit', 'id', pg_temp.c('b_id'), 'kind', 'BUY', 'stock_id', pg_temp.c('nvda'), 'date', '2026-01-12', 'qty', '1', 'price', '1', 'fx', '33')))) like 'DP_STOCK_NOT_FOUND%');
select pg_temp.chk('P2 nor read it', (public.dp_load() -> 'trades') = '[]'::jsonb);

-- nothing outside DIME PORT
select pg_temp.chk('Z1 nothing written to the shared activity log', (select count(*) from public.shop_events where entity like 'dp%' or action like 'dp%') = 0);

do $$ declare r text; begin
  select string_agg(case when ok then 'ok   ' else 'FAIL ' end || test || coalesce(' [' || detail || ']', ''), E'\n' order by n) into r from t_res;
  raise exception E'DIME_PORT_LEDGER_TESTS % of % passed\n%', (select count(*) filter (where ok) from t_res), (select count(*) from t_res), r;
end $$;
