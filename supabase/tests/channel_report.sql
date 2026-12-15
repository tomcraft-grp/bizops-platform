-- Tests for 20261216100000_channel_report.sql (Reports → Sales by channel), run after the migration in ONE transaction that always rolls back
-- (scripts/run-channel-report-sql-tests.sh). The made-up people, visits and orders are dated March 2001, so no real row falls in the tested periods;
-- S = a real SUPER_ADMIN (staff), A = a made-up customer. Everything disappears with the rollback.
create temp table t_res (n serial, test text, ok boolean, detail text);
create temp table t_ctx (k text primary key, v text);
create temp sequence t_seq;
create or replace function pg_temp.chk(p_test text, p_ok boolean, p_detail text default null) returns void language sql as $$ insert into t_res (test, ok, detail) values (p_test, coalesce(p_ok, false), p_detail) $$;
create or replace function pg_temp.state(p_sql text) returns text language plpgsql as $$
declare st text; m text; begin
  begin execute p_sql; return 'no error'; exception when others then get stacked diagnostics st = returned_sqlstate, m = message_text; return st || ' ' || m; end;
end $$;
create or replace function pg_temp.as_user(uid uuid) returns void language sql as $$ select set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true) $$;
create or replace function pg_temp.c(k text) returns text language sql as $$ select v from t_ctx where t_ctx.k = $1 $$;
create or replace function pg_temp.put(k text, v text) returns void language sql as $$ insert into t_ctx values (k, v) on conflict (k) do update set v = excluded.v $$;
-- a customer as a sign-up makes them (auth.users -> handle_new_user), then made again with the creation time and access this test needs
create or replace function pg_temp.person(p_key text, p_created timestamptz, p_access text) returns uuid language plpgsql as $$
declare u uuid := gen_random_uuid(); begin
  insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at, raw_app_meta_data, raw_user_meta_data)
    values ('00000000-0000-0000-0000-000000000000', u, 'authenticated', 'authenticated', 'cr-' || p_key || '-' || left(u::text, 8) || '@test.invalid', '', now(), now(), now(), '{}', '{}');
  delete from public.profiles where id = u;
  insert into public.profiles (id, email, display_name, role, status, phone, pdpa_consent_at, shop_access, created_at)
    values (u, 'cr-' || p_key || '-' || left(u::text, 8) || '@test.invalid', 'CR ' || p_key, 'USER', 'active', '0800000000', now(), p_access, p_created);
  perform pg_temp.put(p_key, u::text);
  return u;
end $$;
-- an order straight into the tables (as supabase/tests/rewards_core.sql does); p_source null = an order from before channels were recorded (no attribution row)
create or replace function pg_temp.order_(p_profile uuid, p_total numeric, p_created timestamptz, p_status text, p_source text, p_campaign text) returns uuid language plpgsql as $$
declare fin uuid; inv uuid; oid uuid := gen_random_uuid(); n int := nextval('t_seq'); ono text := 'SO-CR-' || lpad(n::text, 6, '0');
begin
  select id into fin from public.finance_customers where profile_id = p_profile;
  if fin is null then
    insert into public.finance_customers (code, name, profile_id) values ('CR-' || substr(replace(p_profile::text, '-', ''), 1, 12), 'CR ' || substr(p_profile::text, 1, 4), p_profile) returning id into fin;
  end if;
  insert into public.finance_invoices (invoice_no, customer_id, issue_date, due_date, amount, description, source_ref)
    values ('INV-CR-' || lpad(n::text, 6, '0'), fin, (p_created at time zone 'Asia/Bangkok')::date, (p_created at time zone 'Asia/Bangkok')::date + 30, p_total, 'Test order ' || ono, ono) returning id into inv;
  insert into public.shop_orders (id, order_no, profile_id, customer_id, idempotency_key, request_hash, fulfilment, contact_name, contact_phone, subtotal, shipping_fee, total, invoice_id, created_at, status)
    values (oid, ono, p_profile, fin, 'cr-key-' || lpad(n::text, 8, '0'), 'x', 'pickup', 'Test', '0811111111', p_total, 0, p_total, inv, p_created, p_status);
  delete from public.shop_order_attribution where order_id = oid;                     -- the insert trigger wrote one from "now"; set what this test needs
  if p_source is not null then insert into public.shop_order_attribution (order_id, source, campaign) values (oid, p_source, p_campaign); end if;
  return oid;
end $$;
create or replace function pg_temp.rep(p_from date, p_to date) returns jsonb language sql as $$ select public.shop_channel_report(p_from, p_to) $$;
-- one row of a report: level + source + campaign ('-' = null)
create or replace function pg_temp.row_(p jsonb, p_level text, p_source text, p_campaign text) returns jsonb language sql as $$
  select r from jsonb_array_elements(p -> 'rows') r
   where r ->> 'level' = p_level and coalesce(r ->> 'source', '-') = p_source and coalesce(r ->> 'campaign', '-') = p_campaign $$;
create or replace function pg_temp.nums(r jsonb) returns text language sql as $$
  select concat_ws(' ', r ->> 'landings', r ->> 'signups', r ->> 'approved', r ->> 'orders', (r ->> 'revenue')::numeric::int, r ->> 'customers', r ->> 'returning') $$;

select pg_temp.put('S', (select id::text from public.profiles where role = 'SUPER_ADMIN' and status = 'active' order by created_at limit 1));
-- day D = 10 Mar 2001 (Bangkok). A: instagram/summer, approved, 2 orders on D (one at 23:30 Bangkok = 16:30 UTC), 1 cancelled on D, 1 on D+1 at 00:30 Bangkok.
-- B: no attribution row, approved, 1 order on D from before channels were recorded. C: facebook, waiting, no order. A visitor not signed in: facebook.
select pg_temp.person('A', '2001-03-10 09:00+07', 'approved');
select pg_temp.person('B', '2001-03-10 09:30+07', 'approved');
select pg_temp.person('C', '2001-03-10 13:00+07', 'pending');
insert into public.customer_attribution (profile_id, source, campaign, first_seen_at, signed_up_via) values
  (pg_temp.c('A')::uuid, 'instagram', 'summer', '2001-03-10 08:55+07', 'email'), (pg_temp.c('C')::uuid, 'facebook', null, '2001-03-10 12:55+07', 'email');
insert into public.shop_visits (profile_id, visitor_key, source, campaign, started_at) values
  (pg_temp.c('A')::uuid, 'k-a', 'instagram', 'summer', '2001-03-10 10:00+07'), (pg_temp.c('A')::uuid, 'k-a', 'instagram', 'summer', '2001-03-10 11:00+07'),
  (null, 'k-anon', 'facebook', null, '2001-03-10 08:00+07');
-- a staff device (S) that opened a facebook link, once before and once after signing in: not a landing (C14)
insert into public.shop_visits (profile_id, visitor_key, source, campaign, started_at) values
  (null, 'k-staff', 'facebook', null, '2001-03-10 07:00+07'), (pg_temp.c('S')::uuid, 'k-staff', 'facebook', null, '2001-03-10 07:05+07');
select pg_temp.order_(pg_temp.c('A')::uuid, 100, '2001-03-10 10:05+07', 'confirmed', 'instagram', 'summer');
select pg_temp.order_(pg_temp.c('A')::uuid, 200, '2001-03-10 23:30+07', 'new', 'instagram', 'summer');
select pg_temp.order_(pg_temp.c('A')::uuid, 999, '2001-03-10 12:00+07', 'cancelled', 'instagram', 'summer');
select pg_temp.order_(pg_temp.c('B')::uuid, 50, '2001-03-10 09:40+07', 'completed', null, null);
select pg_temp.order_(pg_temp.c('A')::uuid, 70, '2001-03-11 00:30+07', 'new', 'instagram', 'summer');

-- who may read it, and the period
select pg_temp.as_user(pg_temp.c('A')::uuid);
select pg_temp.chk('C1 a customer is refused before the period is looked at', pg_temp.state('select public.shop_channel_report(null, null)') like '42501 %', pg_temp.state('select public.shop_channel_report(null, null)'));
select pg_temp.as_user(pg_temp.c('S')::uuid);
select pg_temp.chk('C2 no period is refused', pg_temp.state('select public.shop_channel_report(null, ''2001-03-10'')') like '22023 CHANNEL_BAD_PERIOD%', pg_temp.state('select public.shop_channel_report(null, ''2001-03-10'')'));
select pg_temp.chk('C2b an end before the start is refused', pg_temp.state('select public.shop_channel_report(''2001-03-10'', ''2001-03-09'')') like '22023 CHANNEL_BAD_PERIOD%', null);
select pg_temp.chk('C3 more than a year is refused', pg_temp.state('select public.shop_channel_report(''2001-01-01'', ''2002-01-03'')') like '22023 CHANNEL_PERIOD_TOO_LONG%', pg_temp.state('select public.shop_channel_report(''2001-01-01'', ''2002-01-03'')'));
select pg_temp.chk('C3b exactly 366 days is allowed', pg_temp.state('select public.shop_channel_report(''2001-01-01'', ''2002-01-02'')') = 'no error', pg_temp.state('select public.shop_channel_report(''2001-01-01'', ''2002-01-02'')'));

-- day D (landings signups approved orders revenue customers returning)
select pg_temp.put('D', pg_temp.rep('2001-03-10', '2001-03-10')::text);
select pg_temp.chk('C4 all channels: 2 devices, 3 sign-ups (2 approved), 3 orders 350 (the cancelled one left out), 2 customers, 1 returning',
  pg_temp.nums(pg_temp.row_(pg_temp.c('D')::jsonb, 'all', '-', '-')) = '2 3 2 3 350 2 1', pg_temp.nums(pg_temp.row_(pg_temp.c('D')::jsonb, 'all', '-', '-')));
select pg_temp.chk('C5 instagram: 1 device, 1 sign-up approved, 2 orders 300, 1 customer who came back',
  pg_temp.nums(pg_temp.row_(pg_temp.c('D')::jsonb, 'source', 'instagram', '-')) = '1 1 1 2 300 1 1', pg_temp.nums(pg_temp.row_(pg_temp.c('D')::jsonb, 'source', 'instagram', '-')));
select pg_temp.chk('C6 the instagram campaign row "summer" holds the same numbers',
  pg_temp.nums(pg_temp.row_(pg_temp.c('D')::jsonb, 'campaign', 'instagram', 'summer')) = '1 1 1 2 300 1 1', pg_temp.nums(pg_temp.row_(pg_temp.c('D')::jsonb, 'campaign', 'instagram', 'summer')));
select pg_temp.chk('C7 an order from before channels were recorded is "untracked"',
  pg_temp.nums(pg_temp.row_(pg_temp.c('D')::jsonb, 'source', 'untracked', '-')) = '0 0 0 1 50 1 0', pg_temp.nums(pg_temp.row_(pg_temp.c('D')::jsonb, 'source', 'untracked', '-')));
select pg_temp.chk('C8 facebook: the visitor not signed in and the waiting sign-up, no order',
  pg_temp.nums(pg_temp.row_(pg_temp.c('D')::jsonb, 'source', 'facebook', '-')) = '1 1 0 0 0 0 0', pg_temp.nums(pg_temp.row_(pg_temp.c('D')::jsonb, 'source', 'facebook', '-')));
select pg_temp.chk('C8b facebook has a "no campaign" row with the same numbers',
  pg_temp.nums(pg_temp.row_(pg_temp.c('D')::jsonb, 'campaign', 'facebook', '-')) = '1 1 0 0 0 0 0', pg_temp.nums(pg_temp.row_(pg_temp.c('D')::jsonb, 'campaign', 'facebook', '-')));
select pg_temp.chk('C9 a sign-up without a recorded channel is "unknown"',
  pg_temp.nums(pg_temp.row_(pg_temp.c('D')::jsonb, 'source', 'unknown', '-')) = '0 1 1 0 0 0 0', pg_temp.nums(pg_temp.row_(pg_temp.c('D')::jsonb, 'source', 'unknown', '-')));
select pg_temp.chk('C9b the order of the rows: all, then by revenue (campaigns under their channel), equal revenue by name',
  (select string_agg(concat_ws(':', r ->> 'level', r ->> 'source', r ->> 'campaign'), ' ') from jsonb_array_elements(pg_temp.c('D')::jsonb -> 'rows') r)
    = 'all source:instagram campaign:instagram:summer source:untracked campaign:untracked source:facebook campaign:facebook source:unknown campaign:unknown',
  (select string_agg(concat_ws(':', r ->> 'level', r ->> 'source', r ->> 'campaign'), ' ') from jsonb_array_elements(pg_temp.c('D')::jsonb -> 'rows') r));
select pg_temp.chk('C9c the period is echoed', pg_temp.c('D')::jsonb ->> 'from' = '2001-03-10' and pg_temp.c('D')::jsonb ->> 'to' = '2001-03-10', null);

-- Bangkok days, an empty period
select pg_temp.put('D1', pg_temp.rep('2001-03-11', '2001-03-11')::text);
select pg_temp.chk('C10 the next Bangkok day holds only its own order (23:30 Bangkok stays on the 10th); A has come back by then',
  pg_temp.nums(pg_temp.row_(pg_temp.c('D1')::jsonb, 'all', '-', '-')) = '0 0 0 1 70 1 1', pg_temp.nums(pg_temp.row_(pg_temp.c('D1')::jsonb, 'all', '-', '-')));
select pg_temp.put('E', pg_temp.rep('2001-01-01', '2001-01-01')::text);
select pg_temp.chk('C11 an empty period: only the all-channels row, every number 0',
  jsonb_array_length(pg_temp.c('E')::jsonb -> 'rows') = 1 and pg_temp.nums(pg_temp.row_(pg_temp.c('E')::jsonb, 'all', '-', '-')) = '0 0 0 0 0 0 0', pg_temp.c('E'));
select pg_temp.chk('C11b two days: 4 orders 420', (pg_temp.row_(pg_temp.rep('2001-03-10', '2001-03-11'), 'all', '-', '-') ->> 'orders') = '4'
  and (pg_temp.row_(pg_temp.rep('2001-03-10', '2001-03-11'), 'all', '-', '-') ->> 'revenue')::numeric = 420, null);

-- the real data: the last year's report agrees with the orders table counted straight
select pg_temp.put('Y', pg_temp.rep(((now() at time zone 'Asia/Bangkok')::date - 365), (now() at time zone 'Asia/Bangkok')::date)::text);
select pg_temp.chk('C13 real data: orders and revenue of the last year equal the orders table (not cancelled), and the channel rows add up to it',
  (pg_temp.row_(pg_temp.c('Y')::jsonb, 'all', '-', '-') ->> 'orders')::int
    = (select count(*) from public.shop_orders where status <> 'cancelled' and created_at >= ((now() at time zone 'Asia/Bangkok')::date - 365)::timestamp at time zone 'Asia/Bangkok')
  and (pg_temp.row_(pg_temp.c('Y')::jsonb, 'all', '-', '-') ->> 'revenue')::numeric
    = (select coalesce(sum(total), 0) from public.shop_orders where status <> 'cancelled' and created_at >= ((now() at time zone 'Asia/Bangkok')::date - 365)::timestamp at time zone 'Asia/Bangkok')
  and (select sum((r ->> 'orders')::int) from jsonb_array_elements(pg_temp.c('Y')::jsonb -> 'rows') r where r ->> 'level' = 'source')
    = (pg_temp.row_(pg_temp.c('Y')::jsonb, 'all', '-', '-') ->> 'orders')::int,
  (select string_agg(concat_ws(':', r ->> 'level', r ->> 'source', r ->> 'campaign', r ->> 'orders', r ->> 'revenue', r ->> 'signups', r ->> 'landings'), ' ') from jsonb_array_elements(pg_temp.c('Y')::jsonb -> 'rows') r where r ->> 'level' <> 'campaign'));

select pg_temp.chk('C14 a device a staff member signed in on is not counted as a landing, before or after the sign-in',
  pg_temp.row_(pg_temp.c('D')::jsonb, 'source', 'facebook', '-') ->> 'landings' = '1' and pg_temp.row_(pg_temp.c('D')::jsonb, 'all', '-', '-') ->> 'landings' = '2',
  pg_temp.row_(pg_temp.c('D')::jsonb, 'source', 'facebook', '-')::text);

-- grants
select pg_temp.chk('C12 a guest cannot call it; it runs as its owner and reads nothing for a customer',
  not has_function_privilege('anon', 'public.shop_channel_report(date, date)', 'execute') and has_function_privilege('authenticated', 'public.shop_channel_report(date, date)', 'execute')
  and (select prosecdef from pg_proc where oid = 'public.shop_channel_report(date, date)'::regprocedure), null);

do $$ declare r text; begin
  select string_agg(case when ok then 'ok   ' else 'FAIL ' end || test || coalesce(' [' || detail || ']', ''), E'\n' order by n) into r from t_res;
  raise exception E'CHANNEL_REPORT_TESTS % of % passed\n%', (select count(*) filter (where ok) from t_res), (select count(*) from t_res), r;
end $$;
