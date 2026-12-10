-- Tests for 20261204130000_slip_time_required.sql, run after the migration in ONE transaction that always rolls back (scripts/run-slip-time-required-sql-tests.sh).
-- Real data: A = a real USER profile (a customer), S = a real SUPER_ADMIN, the first sellable SKU, the real SCB account, the real open invoices, the real shop settings
-- (the slip is made required here only for the test). Every order, slip, deposit and setting changed here disappears with the rollback.
create temp table t_res (n serial, test text, ok boolean, detail text);
create temp table t_ctx (k text primary key, v text);
grant all on t_res, t_ctx to authenticated, anon; grant usage on sequence t_res_n_seq to authenticated, anon;
create or replace function pg_temp.chk(p_test text, p_ok boolean, p_detail text default null) returns void language sql as $$ insert into t_res (test, ok, detail) values (p_test, coalesce(p_ok, false), p_detail) $$;
create or replace function pg_temp.as_user(uid text) returns void language sql as $$ select set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true) $$;
create or replace function pg_temp.c(k text) returns text language sql as $$ select v from t_ctx where t_ctx.k = $1 $$;
create or replace function pg_temp.put(k text, v text) returns void language sql as $$ insert into t_ctx values (k, v) on conflict (k) do update set v = excluded.v $$;
-- runs a statement; returns '' when it worked, else the error message
create or replace function pg_temp.err(p_sql text) returns text language plpgsql as $$ begin execute p_sql; return ''; exception when others then return sqlerrm; end $$;
create or replace function pg_temp.order_sql(p_key text, p_when text) returns text language sql as $$
  select format('select public.shop_place_order(p_key => %L, p_items => %L::jsonb, p_fulfilment => %L, p_name => %L, p_phone => %L, p_address => null, p_note => null, '
    || 'p_payment_method => null, p_slip_path => %L, p_slip_sha256 => %L, p_slip_type => %L, p_slip_transfer_at => %s)',
    p_key, jsonb_build_array(jsonb_build_object('sku_code', pg_temp.c('sku'), 'qty', 1))::text, 'pickup', 'Test Customer', '0812345678',
    pg_temp.c('A') || '/slip-time-' || p_key || '.jpg', md5(p_key) || md5(p_key || 'x'), 'image/jpeg', p_when) $$;
grant execute on all functions in schema pg_temp to authenticated, anon;

select pg_temp.put('A', (select id::text from public.profiles where role = 'USER' and status = 'active' order by created_at limit 1));
select pg_temp.put('S', (select id::text from public.profiles where role = 'SUPER_ADMIN' and status = 'active' order by created_at limit 1));
select pg_temp.put('sku', (select sku_code from public.shop_sellable where available and coalesce(max_qty, 99) >= 1 order by sku_seq limit 1));
select pg_temp.put('scb', (select id::text from public.finance_bank_accounts where code = 'SCB'));
select pg_temp.chk('F0 fixtures: a customer, an admin, a sellable product, SCB', (select count(*) from t_ctx where v is not null) = 4);
update public.shop_settings set shop_open = true, pickup_enabled = true, require_payment_slip = true where id;

-- 1. an order with a slip (the customer pays their own invoice inside shop_place_order)
set local role authenticated; select pg_temp.as_user(pg_temp.c('A'));
select pg_temp.put('o1', pg_temp.err(pg_temp.order_sql('slip-time-0001', 'null')));
select pg_temp.chk('O1 an order whose slip has no transfer time is refused', pg_temp.c('o1') like 'TRANSFER_TIME_REQUIRED%', pg_temp.c('o1'));
select pg_temp.put('o2', pg_temp.err(pg_temp.order_sql('slip-time-0002', quote_literal((now() - interval '3 minutes')::text) || '::timestamptz')));
select pg_temp.chk('O2 the same order with the slip''s time goes through', pg_temp.c('o2') = '', pg_temp.c('o2'));
reset role;
select pg_temp.chk('O3 the time is kept with the slip', exists (select 1 from public.finance_payment_evidence where file_path like '%/slip-time-slip-time-0002.jpg' and claimed_transfer_at is not null));

-- 2. a wallet top-up slip
select pg_temp.put('dep', (public.finance_deposit_create(pg_temp.c('scb')::uuid, 100, 'slip-time-dep-0001')) ->> 'id');
select pg_temp.put('d1', pg_temp.err(format('select public.finance_deposit_submit_slip(%L::uuid, %L, %L, %L, null)', pg_temp.c('dep'), pg_temp.c('A') || '/slip-time-dep.png', md5('dep') || md5('dep2'), 'image/png')));
select pg_temp.chk('D1 a top-up slip without its transfer time is refused', pg_temp.c('d1') like 'TRANSFER_TIME_REQUIRED%', pg_temp.c('d1'));
select pg_temp.put('d2', pg_temp.err(format('select public.finance_deposit_submit_slip(%L::uuid, %L, %L, %L, now() - interval ''2 minutes'')', pg_temp.c('dep'), pg_temp.c('A') || '/slip-time-dep.png', md5('dep') || md5('dep2'), 'image/png')));
select pg_temp.chk('D2 with the time it is accepted', pg_temp.c('d2') = '', pg_temp.c('d2'));
select pg_temp.put('dep2', (public.finance_deposit_create(pg_temp.c('scb')::uuid, 100, 'slip-time-dep-0002')) ->> 'id');
select pg_temp.put('d3', pg_temp.err(format('select public.finance_deposit_submit_slip(%L::uuid, %L, %L, %L, now() + interval ''1 hour'')', pg_temp.c('dep2'), pg_temp.c('A') || '/slip-time-dep3.png', md5('dep3') || md5('dep4'), 'image/png')));
select pg_temp.chk('D3 the existing "in the future" check still runs after the new one', pg_temp.c('d3') like 'The transfer time is in the future%', pg_temp.c('d3'));
reset role;

-- 3. staff entering a slip for a customer are not bound (they may not know the time)
set local role authenticated; select pg_temp.as_user(pg_temp.c('S'));
select pg_temp.put('s1', pg_temp.err(format('select public.finance_submit_evidence(%L::uuid, %L, %L, %L, 10, null, %L, null, %L::uuid)',
  (select i.id from public.finance_invoices i where i.status = 'open' and i.customer_id is distinct from public.finance_my_customer()
    order by (select count(*) from public.finance_payment_evidence e where e.invoice_id = i.id and e.status = 'submitted'), i.created_at desc limit 1),
  pg_temp.c('S') || '/slip-time-staff.jpg', md5('staff') || md5('staff2'), 'image/jpeg', 'SCB', pg_temp.c('scb'))));
select pg_temp.chk('S1 staff may still send a slip without the time', pg_temp.c('s1') = '', pg_temp.c('s1'));
reset role;

-- 4. the functions: one added line each, the rest as before; who may call them is unchanged
select pg_temp.chk('M1 both functions carry the check exactly once',
  (select count(*) from regexp_matches(pg_get_functiondef('public.finance_submit_evidence(uuid, text, text, text, numeric, timestamptz, text, text, uuid)'::regprocedure), 'TRANSFER_TIME_REQUIRED', 'g')) = 1
  and (select count(*) from regexp_matches(pg_get_functiondef('public.finance_deposit_submit_slip(uuid, text, text, text, timestamptz, text)'::regprocedure), 'TRANSFER_TIME_REQUIRED', 'g')) = 1);
select pg_temp.chk('M2 still callable by signed-in people only',
  has_function_privilege('authenticated', 'public.finance_submit_evidence(uuid, text, text, text, numeric, timestamptz, text, text, uuid)', 'execute')
  and not has_function_privilege('anon', 'public.finance_submit_evidence(uuid, text, text, text, numeric, timestamptz, text, text, uuid)', 'execute')
  and has_function_privilege('authenticated', 'public.finance_deposit_submit_slip(uuid, text, text, text, timestamptz, text)', 'execute')
  and not has_function_privilege('anon', 'public.finance_deposit_submit_slip(uuid, text, text, text, timestamptz, text)', 'execute'));
select pg_temp.chk('M3 still SECURITY DEFINER', (select bool_and(prosecdef) from pg_proc where proname in ('finance_submit_evidence', 'finance_deposit_submit_slip') and pronamespace = 'public'::regnamespace));

-- the result
do $$ declare r text; begin
  select string_agg(case when ok then 'ok   ' else 'FAIL ' end || test || coalesce(' [' || detail || ']', ''), E'\n' order by n) into r from t_res;
  raise exception E'SLIP_TIME_REQUIRED_TESTS % of % passed\n%', (select count(*) filter (where ok) from t_res), (select count(*) from t_res), r;
end $$;
