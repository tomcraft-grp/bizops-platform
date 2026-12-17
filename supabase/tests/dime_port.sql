-- Tests for 20261219100000_dime_port.sql, run after the migration in ONE transaction that always rolls back (scripts/run-dime-port-sql-tests.sh).
-- Real data: S and S2 = two real SUPER_ADMIN profiles, A = a real ADMIN (or none), U = a real USER. Everything written here disappears with the rollback.
create temp table t_res (n serial, test text, ok boolean, detail text);
create temp table t_ctx (k text primary key, v text);
grant all on t_res, t_ctx to authenticated, anon; grant usage on sequence t_res_n_seq to authenticated, anon;
create or replace function pg_temp.chk(p_test text, p_ok boolean, p_detail text default null) returns void language sql as $$ insert into t_res (test, ok, detail) values (p_test, coalesce(p_ok, false), p_detail) $$;
create or replace function pg_temp.as_user(uid text) returns void language sql as $$ select set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true) $$;
create or replace function pg_temp.c(k text) returns text language sql as $$ select v from t_ctx where t_ctx.k = $1 $$;
create or replace function pg_temp.put(k text, v text) returns void language sql as $$ insert into t_ctx values (k, v) on conflict (k) do update set v = excluded.v $$;
create or replace function pg_temp.err(p_sql text) returns text language plpgsql as $$ begin execute p_sql; return ''; exception when others then return sqlerrm; end $$;
create or replace function pg_temp.val(p_sql text) returns text language plpgsql as $$ declare r text; begin execute p_sql into r; return r; exception when others then return 'ERR ' || sqlerrm; end $$;
grant execute on all functions in schema pg_temp to authenticated, anon;

select pg_temp.put('S', (select id::text from public.profiles where role = 'SUPER_ADMIN' and status = 'active' order by created_at limit 1));
select pg_temp.put('S2', (select id::text from public.profiles where role = 'SUPER_ADMIN' and status = 'active' order by created_at offset 1 limit 1));
select pg_temp.put('A', (select id::text from public.profiles where role = 'ADMIN' and status = 'active' order by created_at limit 1));
select pg_temp.put('U', (select id::text from public.profiles where role = 'USER' and status = 'active' order by created_at limit 1));
select pg_temp.chk('F0 fixtures: two super admins and a customer', pg_temp.c('S') is not null and pg_temp.c('S2') is not null and pg_temp.c('U') is not null);

-- who may use it
set local role authenticated;
select pg_temp.as_user(pg_temp.c('U'));
select pg_temp.chk('X1 a customer is refused', pg_temp.err('select public.dp_load()') like 'DP_NOT_ALLOWED%');
select pg_temp.as_user(coalesce(pg_temp.c('A'), pg_temp.c('U')));
select pg_temp.chk('X2 an admin (not super) is refused', pg_temp.err('select public.dp_load()') like 'DP_NOT_ALLOWED%');
select pg_temp.chk('X3 the tables cannot be read directly', pg_temp.err('select count(*) from public.dp_trades') like '%permission denied%');
select set_config('request.jwt.claims', '', true);
select pg_temp.chk('X4 nobody signed in is refused', pg_temp.err('select public.dp_load()') like 'DP_NOT_ALLOWED%');
-- from here the checks read the tables directly (this grant disappears with the rollback; X3 above proved there is none for real)
reset role;
grant select on public.dp_stocks, public.dp_trades, public.dp_prices to authenticated;
create policy t_read on public.dp_stocks for select to authenticated using (true);
create policy t_read on public.dp_trades for select to authenticated using (true);
create policy t_read on public.dp_prices for select to authenticated using (true);
set local role authenticated;

-- stocks
select pg_temp.as_user(pg_temp.c('S'));
select pg_temp.chk('S0 an empty portfolio loads', (public.dp_load() -> 'stocks') = '[]'::jsonb);
select pg_temp.put('nvda', public.dp_stock_save(null, ' nvda ', 'NVIDIA Corporation', 'nasdaq', 'usd') ->> 'id');
select pg_temp.chk('S1 a stock: symbol, market and currency in capitals', (select symbol || '/' || exchange || '/' || currency from public.dp_stocks where id = pg_temp.c('nvda')::uuid) = 'NVDA/NASDAQ/USD');
select pg_temp.chk('S2 the same symbol on the same market twice: refused', pg_temp.err('select public.dp_stock_save(null, ''NVDA'', ''x'', ''NASDAQ'', ''USD'')') like 'DP_STOCK_EXISTS%');
select pg_temp.chk('S3 a bad symbol / no name / bad currency: refused', pg_temp.err('select public.dp_stock_save(null, ''NV DA'', ''x'', ''NASDAQ'', ''USD'')') like 'DP_BAD_SYMBOL%'
  and pg_temp.err('select public.dp_stock_save(null, ''AAA'', '' '', ''NASDAQ'', ''USD'')') like 'DP_BAD_NAME%'
  and pg_temp.err('select public.dp_stock_save(null, ''AAA'', ''x'', ''NASDAQ'', ''US'')') like 'DP_BAD_CURRENCY%');
select pg_temp.put('ptt', public.dp_stock_save(null, 'PTT', 'PTT PCL', 'SET', 'THB') ->> 'id');

-- buys
select pg_temp.put('k1', gen_random_uuid()::text);
select pg_temp.put('b1', public.dp_trade_add(pg_temp.c('nvda')::uuid, 'BUY', '2026-01-05', '10', '100', '1', '35', 'AI chips', null, pg_temp.c('k1')::uuid)::text);
select pg_temp.chk('B1 a buy: total = qty × price + fee, in baht at its rate', (pg_temp.c('b1')::jsonb ->> 'total')::numeric = 1001 and (pg_temp.c('b1')::jsonb ->> 'total_thb')::numeric = 35035
  and pg_temp.c('b1')::jsonb ->> 'currency' = 'USD' and pg_temp.c('b1')::jsonb ->> 'reason' = 'AI chips', pg_temp.c('b1'));
select pg_temp.chk('B2 the same key again: the same trade, not a second one', public.dp_trade_add(pg_temp.c('nvda')::uuid, 'BUY', '2026-01-05', '10', '100', '1', '35', null, null, pg_temp.c('k1')::uuid) ->> 'id' = pg_temp.c('b1')::jsonb ->> 'id'
  and (select count(*) from public.dp_trades where stock_id = pg_temp.c('nvda')::uuid) = 1);
select pg_temp.put('b2', public.dp_trade_add(pg_temp.c('nvda')::uuid, 'BUY', '2026-02-01', '5', '120', '0', '36', null, null, gen_random_uuid())::text);
select pg_temp.chk('B3 a second buy of the same stock is kept beside the first', (select count(*) from public.dp_trades where stock_id = pg_temp.c('nvda')::uuid and voided_at is null) = 2);
select pg_temp.chk('B4 a fractional quantity is fine', (public.dp_trade_add(pg_temp.c('nvda')::uuid, 'BUY', '2026-02-02', '0.12345678', '130', '0', '36', null, null, gen_random_uuid()) ->> 'qty')::numeric = 0.12345678);
select pg_temp.chk('B5 a future date / zero quantity / no rate: refused',
  pg_temp.err(format('select public.dp_trade_add(%L, ''BUY'', (now() at time zone ''Asia/Bangkok'')::date + 1, ''1'', ''1'', ''0'', ''35'', null, null, gen_random_uuid())', pg_temp.c('nvda'))) like 'DP_FUTURE_DATE%'
  and pg_temp.err(format('select public.dp_trade_add(%L, ''BUY'', ''2026-01-01'', ''0'', ''1'', ''0'', ''35'', null, null, gen_random_uuid())', pg_temp.c('nvda'))) like 'DP_BAD_QTY%'
  and pg_temp.err(format('select public.dp_trade_add(%L, ''BUY'', ''2026-01-01'', ''1'', ''1'', ''0'', '''', null, null, gen_random_uuid())', pg_temp.c('nvda'))) like 'DP_BAD_FX%'
  and pg_temp.err(format('select public.dp_trade_add(%L, ''BUY'', ''2026-01-01'', ''abc'', ''1'', ''0'', ''35'', null, null, gen_random_uuid())', pg_temp.c('nvda'))) like 'DP_BAD_NUMBER%');
select pg_temp.chk('B6 a THB stock always has rate 1', (public.dp_trade_add(pg_temp.c('ptt')::uuid, 'BUY', '2026-01-10', '100', '34.25', '10', '99', null, null, gen_random_uuid()) ->> 'fx_rate')::numeric = 1);

-- sells
select pg_temp.put('s1', public.dp_trade_add(pg_temp.c('nvda')::uuid, 'SELL', '2026-03-01', '12', '150', '2', '34', null, null, gen_random_uuid())::text);
select pg_temp.chk('L1 a sell: total = qty × price − fee', (pg_temp.c('s1')::jsonb ->> 'total')::numeric = 1798 and (pg_temp.c('s1')::jsonb ->> 'total_thb')::numeric = 61132, pg_temp.c('s1'));
select pg_temp.chk('L2 selling more than held: refused, nothing recorded',
  pg_temp.err(format('select public.dp_trade_add(%L, ''SELL'', ''2026-03-02'', ''4'', ''150'', ''0'', ''34'', null, null, gen_random_uuid())', pg_temp.c('nvda'))) like 'DP_OVERSELL%'
  and (select count(*) from public.dp_trades where stock_id = pg_temp.c('nvda')::uuid and side = 'SELL') = 1);
select pg_temp.chk('L3 a sell dated before the shares were bought: refused',
  pg_temp.err(format('select public.dp_trade_add(%L, ''SELL'', ''2026-01-04'', ''1'', ''150'', ''0'', ''34'', null, null, gen_random_uuid())', pg_temp.c('nvda'))) like 'DP_OVERSELL%');
select pg_temp.chk('L4 a buy and a sell on the same day: the buy counts first', (public.dp_trade_add(pg_temp.c('ptt')::uuid, 'SELL', '2026-01-10', '100', '35', '0', '1', null, null, gen_random_uuid()) ->> 'side') = 'SELL');
select pg_temp.chk('L5 a fee bigger than the sale: refused',
  pg_temp.err(format('select public.dp_trade_add(%L, ''SELL'', ''2026-03-02'', ''1'', ''1'', ''5'', ''34'', null, null, gen_random_uuid())', pg_temp.c('nvda'))) like 'DP_FEE_TOO_HIGH%');

-- voids
select pg_temp.chk('V1 voiding a buy the sell needs: refused, the buy stays', pg_temp.err(format('select public.dp_trade_void(%L, ''typo'')', pg_temp.c('b2')::jsonb ->> 'id')) like 'DP_VOID_BREAKS_SELLS%'
  and (select voided_at is null from public.dp_trades where id = (pg_temp.c('b2')::jsonb ->> 'id')::uuid));
select pg_temp.chk('V2 a void needs a reason', pg_temp.err(format('select public.dp_trade_void(%L, '' '')', pg_temp.c('s1')::jsonb ->> 'id')) like 'DP_NEED_REASON%');
select pg_temp.chk('V3 void the sell, then the buy: both kept in the history, marked', public.dp_trade_void((pg_temp.c('s1')::jsonb ->> 'id')::uuid, 'wrong price') ->> 'void_reason' = 'wrong price'
  and public.dp_trade_void((pg_temp.c('b2')::jsonb ->> 'id')::uuid, 'typo') ->> 'voided_at' is not null
  and (select count(*) from public.dp_trades where stock_id = pg_temp.c('nvda')::uuid) = 4);
select pg_temp.chk('V4 voiding twice: refused', pg_temp.err(format('select public.dp_trade_void(%L, ''again'')', pg_temp.c('s1')::jsonb ->> 'id')) like 'DP_ALREADY_VOIDED%');
select pg_temp.chk('V5 the voided buy no longer counts: selling 10.2 of 10.12345678 held is refused',
  pg_temp.err(format('select public.dp_trade_add(%L, ''SELL'', ''2026-03-05'', ''10.2'', ''150'', ''0'', ''34'', null, null, gen_random_uuid())', pg_temp.c('nvda'))) like 'DP_OVERSELL%');

-- stock edits once used
select pg_temp.chk('E1 the symbol cannot change once a trade exists', pg_temp.err(format('select public.dp_stock_save(%L, ''NVDX'', ''NVIDIA'', ''NASDAQ'', ''USD'')', pg_temp.c('nvda'))) like 'DP_STOCK_IN_USE%');
select pg_temp.chk('E2 the name can change', public.dp_stock_save(pg_temp.c('nvda')::uuid, 'NVDA', 'NVIDIA Corp.', 'NASDAQ', 'USD') ->> 'name' = 'NVIDIA Corp.');

-- dividends
select pg_temp.put('d1', public.dp_dividend_add(pg_temp.c('nvda')::uuid, '2026-03-28', '10', '0.04', '0.06', '0', 'USD', '35', null, '2026-03-10', '2026-03-11', 'Q1', gen_random_uuid())::text);
select pg_temp.chk('D1 gross = shares × per share, net = gross − tax − fees, in baht at its rate', (pg_temp.c('d1')::jsonb ->> 'gross')::numeric = 0.4 and (pg_temp.c('d1')::jsonb ->> 'net')::numeric = 0.34
  and (pg_temp.c('d1')::jsonb ->> 'net_thb')::numeric = 11.9, pg_temp.c('d1'));
select pg_temp.chk('D2 the same dividend again: refused as a duplicate',
  pg_temp.err(format('select public.dp_dividend_add(%L, ''2026-03-28'', ''10'', ''0.04'', ''0'', ''0'', ''USD'', ''35'', null, null, null, null, gen_random_uuid())', pg_temp.c('nvda'))) like 'DP_DUPLICATE_DIVIDEND%');
select pg_temp.chk('D3 a payment date after today: refused (not paid yet)',
  pg_temp.err(format('select public.dp_dividend_add(%L, (now() at time zone ''Asia/Bangkok'')::date + 1, ''10'', ''0.04'', ''0'', ''0'', ''USD'', ''35'', null, null, null, null, gen_random_uuid())', pg_temp.c('nvda'))) like 'DP_NOT_PAID_YET%');
select pg_temp.chk('D4 tax bigger than the dividend: refused',
  pg_temp.err(format('select public.dp_dividend_add(%L, ''2026-04-28'', ''10'', ''0.04'', ''1'', ''0'', ''USD'', ''35'', null, null, null, null, gen_random_uuid())', pg_temp.c('nvda'))) like 'DP_FEE_TOO_HIGH%');
select pg_temp.chk('D5 an ex-date after the payment date: refused',
  pg_temp.err(format('select public.dp_dividend_add(%L, ''2026-04-28'', ''10'', ''0.04'', ''0'', ''0'', ''USD'', ''35'', null, ''2026-05-01'', null, null, gen_random_uuid())', pg_temp.c('nvda'))) like 'DP_BAD_DATE%');
select pg_temp.chk('D6 void it, then it can be recorded again', public.dp_dividend_void((pg_temp.c('d1')::jsonb ->> 'id')::uuid, 'wrong shares') ->> 'voided_at' is not null
  and (public.dp_dividend_add(pg_temp.c('nvda')::uuid, '2026-03-28', '10.12345678', '0.04', '0.06', '0', 'USD', '35', null, null, null, null, gen_random_uuid()) ->> 'shares')::numeric = 10.12345678);
select pg_temp.chk('D7 a THB dividend has rate 1', (public.dp_dividend_add(pg_temp.c('ptt')::uuid, '2026-02-20', '100', '1.2', '12', '0', '', '50', null, null, null, null, gen_random_uuid()) ->> 'fx_rate')::numeric = 1);

-- prices
select pg_temp.put('r1', public.dp_prices_save('manual', jsonb_build_array(pg_temp.c('nvda'), pg_temp.c('ptt')), jsonb_build_array(jsonb_build_object('stock_id', pg_temp.c('nvda'), 'price', '140.5')),
                                               '[{"currency":"USD","rate_thb":"35.5"}]'::jsonb)::text);
select pg_temp.chk('P1 one of two stocks priced: partial, the other one listed as missing', pg_temp.c('r1')::jsonb ->> 'status' = 'partial' and (pg_temp.c('r1')::jsonb ->> 'updated')::int = 1
  and pg_temp.c('r1')::jsonb -> 'missing' = '["PTT"]'::jsonb, pg_temp.c('r1'));
select pg_temp.chk('P2 a refresh that got nothing: failed, the last good price stays', public.dp_prices_save('manual', jsonb_build_array(pg_temp.c('nvda')), '[]'::jsonb) ->> 'status' = 'failed'
  and (select (x ->> 'price')::numeric from jsonb_array_elements(public.dp_load() -> 'prices') x where x ->> 'stock_id' = pg_temp.c('nvda')) = 140.5);
select pg_temp.put('r3', public.dp_prices_save('manual', jsonb_build_array(pg_temp.c('nvda'), pg_temp.c('ptt')),
    jsonb_build_array(jsonb_build_object('stock_id', pg_temp.c('nvda'), 'price', 141), jsonb_build_object('stock_id', pg_temp.c('ptt'), 'price', 36, 'market_at', now() - interval '1 hour')))::text);
select pg_temp.chk('P3 every stock priced: success; the newest price is the current one', pg_temp.c('r3')::jsonb ->> 'status' = 'success'
  and (select (x ->> 'price')::numeric from jsonb_array_elements(public.dp_load() -> 'prices') x where x ->> 'stock_id' = pg_temp.c('nvda')) = 141
  and (select count(*) from public.dp_prices where stock_id = pg_temp.c('nvda')::uuid) = 2);
select pg_temp.chk('P4 the USD rate is kept and loaded', (select (x ->> 'rate_thb')::numeric from jsonb_array_elements(public.dp_load() -> 'fx') x where x ->> 'currency' = 'USD') = 35.5);
select pg_temp.chk('P5 a price for a stock not asked / twice / zero: refused',
  pg_temp.err(format('select public.dp_prices_save(''manual'', jsonb_build_array(%L), jsonb_build_array(jsonb_build_object(''stock_id'', %L, ''price'', 1)))', pg_temp.c('nvda'), pg_temp.c('ptt'))) like 'DP_BAD_REFRESH%'
  and pg_temp.err(format('select public.dp_prices_save(''manual'', jsonb_build_array(%L), jsonb_build_array(jsonb_build_object(''stock_id'', %L, ''price'', 1), jsonb_build_object(''stock_id'', %L, ''price'', 2)))', pg_temp.c('nvda'), pg_temp.c('nvda'), pg_temp.c('nvda'))) like 'DP_BAD_REFRESH%'
  and pg_temp.err(format('select public.dp_prices_save(''manual'', jsonb_build_array(%L), jsonb_build_array(jsonb_build_object(''stock_id'', %L, ''price'', 0)))', pg_temp.c('nvda'), pg_temp.c('nvda'))) like 'DP_BAD_PRICE%');
select pg_temp.chk('P6 the refreshes are listed newest first', (public.dp_load() -> 'refreshes' -> 0 ->> 'status') = 'success' and jsonb_array_length(public.dp_load() -> 'refreshes') = 3);
select pg_temp.chk('P7 prices never touch the trades: the buy price is still 100', (select price from public.dp_trades where id = (pg_temp.c('b1')::jsonb ->> 'id')::uuid) = 100);

-- snapshots
select public.dp_snapshot_save('{"invested":1000,"market_value":1100,"unrealized":100,"realized":0,"dividends":5,"total_return":105,"cost_basis_all":1000,"return_pct":0.105,"unpriced":0}'::jsonb);
select public.dp_snapshot_save('{"invested":1000,"market_value":1200,"unrealized":200,"realized":0,"dividends":5,"total_return":205,"cost_basis_all":1000,"return_pct":0.205,"unpriced":1}'::jsonb);
select pg_temp.chk('N1 one snapshot a day, the last save wins', jsonb_array_length(public.dp_load() -> 'snapshots') = 1 and (public.dp_load() -> 'snapshots' -> 0 ->> 'market_value')::numeric = 1200
  and (public.dp_load() -> 'snapshots' -> 0 ->> 'unpriced')::int = 1);
select pg_temp.chk('N2 a snapshot without its totals: refused', pg_temp.err('select public.dp_snapshot_save(''{"invested":1}''::jsonb)') like 'DP_BAD_SNAPSHOT%');

-- each owner sees only their own
select pg_temp.as_user(pg_temp.c('S2'));
select pg_temp.chk('O1 the other super admin sees an empty portfolio', (public.dp_load() -> 'stocks') = '[]'::jsonb and (public.dp_load() -> 'trades') = '[]'::jsonb and (public.dp_load() -> 'snapshots') = '[]'::jsonb);
select pg_temp.chk('O2 and cannot trade on, void or price the first one''s stock',
  pg_temp.err(format('select public.dp_trade_add(%L, ''BUY'', ''2026-01-05'', ''1'', ''1'', ''0'', ''35'', null, null, gen_random_uuid())', pg_temp.c('nvda'))) like 'DP_STOCK_NOT_FOUND%'
  and pg_temp.err(format('select public.dp_trade_void(%L, ''x'')', pg_temp.c('b1')::jsonb ->> 'id')) like 'DP_TRADE_NOT_FOUND%'
  and pg_temp.err(format('select public.dp_prices_save(''manual'', jsonb_build_array(%L), ''[]''::jsonb)', pg_temp.c('nvda'))) like 'DP_STOCK_NOT_FOUND%'
  and pg_temp.err(format('select public.dp_stock_save(%L, ''NVDA'', ''x'', ''NASDAQ'', ''USD'')', pg_temp.c('nvda'))) like 'DP_STOCK_NOT_FOUND%');
select pg_temp.chk('O3 the same symbol in another person''s portfolio is fine', public.dp_stock_save(null, 'NVDA', 'NVIDIA', 'NASDAQ', 'USD') ->> 'symbol' = 'NVDA');
reset role;

-- nothing outside DIME PORT changed hands: no activity log rows were written by these calls
select pg_temp.chk('Z1 nothing written to the shared activity log', (select count(*) from public.shop_events where entity like 'dp%' or action like 'dp%') = 0);

-- the result
do $$ declare r text; begin
  select string_agg(case when ok then 'ok   ' else 'FAIL ' end || test || coalesce(' [' || detail || ']', ''), E'\n' order by n) into r from t_res;
  raise exception E'DIME_PORT_TESTS % of % passed\n%', (select count(*) filter (where ok) from t_res), (select count(*) from t_res), r;
end $$;
