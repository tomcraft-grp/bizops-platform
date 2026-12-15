-- Tests for 20261208100000_activity_log.sql, run after the migration in ONE transaction that always rolls back (scripts/run-activity-log-sql-tests.sh).
-- Real data: S = a real SUPER_ADMIN, U = a real USER (customer). Every change made here (settings, a sign-out) disappears with the rollback.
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
select pg_temp.put('U', (select id::text from public.profiles where role = 'USER' and status = 'active' order by created_at limit 1));
select pg_temp.put('bank', (select id::text from public.finance_bank_accounts order by created_at limit 1));
select pg_temp.put('from', (now() - interval '1 hour')::text);
select pg_temp.put('to', (now() + interval '1 hour')::text);
select pg_temp.chk('F0 fixtures: an owner, a customer, a bank account', (select count(*) from t_ctx where v is not null) = 5);

-- settings: a change made by the owner is recorded column by column, with the old and new value and who
select pg_temp.as_user(pg_temp.c('S'));
select pg_temp.put('fee', (select shipping_fee::text from public.shop_settings limit 1));
select pg_temp.put('n0', (select count(*)::text from public.settings_changes));
update public.shop_settings set shipping_fee = coalesce(shipping_fee, 0) + 7, closed_message = coalesce(closed_message, '') || ' (test)';
select pg_temp.chk('C1 one row recorded for one save', (select count(*) from public.settings_changes) = pg_temp.c('n0')::int + 1);
select pg_temp.put('ch', (select to_jsonb(s)::text from public.settings_changes s order by id desc limit 1));
select pg_temp.chk('C2 table, no row key for a one-row settings table, UPDATE, the owner', pg_temp.c('ch')::jsonb ->> 'table_name' = 'shop_settings' and pg_temp.c('ch')::jsonb -> 'row_key' = 'null'::jsonb
  and pg_temp.c('ch')::jsonb ->> 'op' = 'UPDATE' and pg_temp.c('ch')::jsonb ->> 'actor' = pg_temp.c('S'), pg_temp.c('ch'));
select pg_temp.chk('C3 the shipping fee: old and new', (pg_temp.c('ch')::jsonb -> 'changes' -> 'shipping_fee' ->> 'new')::numeric = coalesce(pg_temp.c('fee')::numeric, 0) + 7
  and (pg_temp.c('ch')::jsonb -> 'changes' -> 'shipping_fee' -> 'old') is not distinct from to_jsonb(pg_temp.c('fee')::numeric), pg_temp.c('ch')::jsonb ->> 'changes');
select pg_temp.chk('C4 only the columns that changed (two), never updated_at / updated_by', (select count(*) from jsonb_object_keys(pg_temp.c('ch')::jsonb -> 'changes')) = 2);
update public.shop_settings set shipping_fee = shipping_fee;
select pg_temp.chk('C5 a save that changes nothing records nothing', (select count(*) from public.settings_changes) = pg_temp.c('n0')::int + 1);
update public.shop_settings set updated_at = now() + interval '1 second';
select pg_temp.chk('C6 a change of updated_at alone records nothing', (select count(*) from public.settings_changes) = pg_temp.c('n0')::int + 1);
update public.finance_bank_accounts set description = coalesce(description, '') || ' (test)' where id = pg_temp.c('bank')::uuid;
select pg_temp.chk('C7 a bank account change: its code is the row key', (select row_key from public.settings_changes order by id desc limit 1) = (select code from public.finance_bank_accounts where id = pg_temp.c('bank')::uuid)
  and (select table_name from public.settings_changes order by id desc limit 1) = 'finance_bank_accounts');
update public.finance_settings set slip_window_before_min = slip_window_before_min + 1;
update public.line_settings set reject_reasons = array_append(coalesce(reject_reasons, '{}'), 'test reason');
select pg_temp.chk('C8 finance and LINE settings are watched too', exists (select 1 from public.settings_changes where table_name = 'finance_settings' and changes ? 'slip_window_before_min' and at > now() - interval '1 minute')
  and exists (select 1 from public.settings_changes where table_name = 'line_settings' and changes ? 'reject_reasons' and at > now() - interval '1 minute'));
select pg_temp.chk('C9 the history cannot be changed, deleted or emptied', pg_temp.err('update public.settings_changes set op = ''DELETE''') like 'SETTINGS_CHANGES_APPEND_ONLY%'
  and pg_temp.err('delete from public.settings_changes') like 'SETTINGS_CHANGES_APPEND_ONLY%' and pg_temp.err('truncate public.settings_changes') like 'SETTINGS_CHANGES_APPEND_ONLY%');

-- sign-out, and no more forging in auth_audit_logs
set local role authenticated; select pg_temp.as_user(pg_temp.c('S'));
select pg_temp.chk('A1 a signed-in person records their sign-out', pg_temp.err('select public.activity_note(''logout'')') = '');
select pg_temp.chk('A2 nothing else can be recorded that way', pg_temp.err('select public.activity_note(''role_change'')') like 'ACTIVITY_BAD_ACTION%');
select pg_temp.chk('A3 writing auth_audit_logs directly is refused (a role change can no longer be forged)',
  pg_temp.err(format('insert into public.auth_audit_logs (actor_id, action, detail) values (%L, ''role_change'', ''{}'')', pg_temp.c('S'))) like '%permission denied%');
select pg_temp.chk('A4 the settings history cannot be read directly', pg_temp.err('select count(*) from public.settings_changes') like '%permission denied%');
reset role;
select pg_temp.chk('A5 the sign-out is in auth_audit_logs, by the owner', exists (select 1 from public.auth_audit_logs where actor_id = pg_temp.c('S')::uuid and action = 'logout' and created_at > now() - interval '1 minute'));
select pg_temp.chk('A6 the functions that write auth_audit_logs still run as their owner', (select bool_and(prosecdef) from pg_proc where pronamespace = 'public'::regnamespace and proname in ('ar_receive_payment', 'ar_void_receipt', 'line_member_set_access', 'activity_note')) and
  (select count(*) from pg_proc where pronamespace = 'public'::regnamespace and proname in ('ar_receive_payment', 'ar_void_receipt', 'line_member_set_access', 'activity_note')) >= 4);
select set_config('request.jwt.claims', '', true);
set local role authenticated;
select pg_temp.chk('A7 without signing in a sign-out cannot be recorded', pg_temp.err('select public.activity_note(''logout'')') like 'Please sign in%');
reset role;

-- the feed: the owner reads everything, newest first
set local role authenticated; select pg_temp.as_user(pg_temp.c('S'));
select pg_temp.put('f', public.activity_feed(pg_temp.c('from')::timestamptz, pg_temp.c('to')::timestamptz)::text);
select pg_temp.chk('R1 the owner gets the changes just made: settings and the sign-out', exists (select 1 from jsonb_array_elements(pg_temp.c('f')::jsonb -> 'items') x where x ->> 'src' = 'settings' and x ->> 'entity' = 'shop_settings')
  and exists (select 1 from jsonb_array_elements(pg_temp.c('f')::jsonb -> 'items') x where x ->> 'action' = 'access.logout'), left(pg_temp.c('f'), 300));
select pg_temp.chk('R2 each item says who, by the name people know', (select x ->> 'who' from jsonb_array_elements(pg_temp.c('f')::jsonb -> 'items') x where x ->> 'action' = 'access.logout' limit 1)
  = (select coalesce(nullif(btrim(display_name), ''), email) from public.profiles where id = pg_temp.c('S')::uuid));
select pg_temp.chk('R3 newest first', (select bool_and(a >= b) from (select (x ->> 'at')::timestamptz a, lead((x ->> 'at')::timestamptz) over (order by o) b from jsonb_array_elements(pg_temp.c('f')::jsonb -> 'items') with ordinality t(x, o)) z where b is not null));
select pg_temp.chk('R4 the people list has the owner', exists (select 1 from jsonb_array_elements(pg_temp.c('f')::jsonb -> 'people') x where x ->> 'id' = pg_temp.c('S')));
select pg_temp.chk('R5 one source only', (select bool_and(x ->> 'src' = 'settings') from jsonb_array_elements((public.activity_feed(pg_temp.c('from')::timestamptz, pg_temp.c('to')::timestamptz, 'settings')) -> 'items') x)
  and jsonb_array_length(public.activity_feed(pg_temp.c('from')::timestamptz, pg_temp.c('to')::timestamptz, 'settings') -> 'items') >= 3);
select pg_temp.chk('R6 one person only', (select bool_and(x ->> 'actor' = pg_temp.c('S')) from jsonb_array_elements(public.activity_feed(pg_temp.c('from')::timestamptz, pg_temp.c('to')::timestamptz, null, pg_temp.c('S')::uuid) -> 'items') x));
select pg_temp.chk('R7 text search finds the reject reason in the details', jsonb_array_length(public.activity_feed(pg_temp.c('from')::timestamptz, pg_temp.c('to')::timestamptz, null, null, 'test reason') -> 'items') = 1);
-- pages: two of one item each, then the rest; nothing repeated, nothing lost
select pg_temp.put('p1', public.activity_feed(pg_temp.c('from')::timestamptz, pg_temp.c('to')::timestamptz, null, null, null, null, 1)::text);
select pg_temp.put('p2', public.activity_feed(pg_temp.c('from')::timestamptz, pg_temp.c('to')::timestamptz, null, null, null, pg_temp.c('p1')::jsonb -> 'next', 1)::text);
select pg_temp.chk('P1 a page of one says there is more and gives the next cursor', (pg_temp.c('p1')::jsonb ->> 'more')::boolean and pg_temp.c('p1')::jsonb -> 'next' is not null and jsonb_array_length(pg_temp.c('p1')::jsonb -> 'items') = 1);
select pg_temp.chk('P2 the second page is the second item of the full list', pg_temp.c('p2')::jsonb -> 'items' -> 0 = pg_temp.c('f')::jsonb -> 'items' -> 1
  and pg_temp.c('p1')::jsonb -> 'items' -> 0 = pg_temp.c('f')::jsonb -> 'items' -> 0 and pg_temp.c('p2')::jsonb -> 'people' = 'null'::jsonb);
select pg_temp.chk('P3 the last page says there is no more', not (public.activity_feed(pg_temp.c('from')::timestamptz, pg_temp.c('to')::timestamptz, 'settings', null, null, null, 500) ->> 'more')::boolean);
-- the histories the system already kept are all there (real data, the last 60 days)
select pg_temp.put('old', public.activity_feed(now() - interval '60 days', now(), null, null, null, null, 500)::text);
select pg_temp.chk('H1 orders, money and access appear from real history', (select count(distinct x ->> 'src') from jsonb_array_elements(pg_temp.c('old')::jsonb -> 'items') x where x ->> 'src' in ('orders', 'money', 'access', 'settings')) >= 3,
  (select string_agg(distinct x ->> 'src', ',') from jsonb_array_elements(pg_temp.c('old')::jsonb -> 'items') x));
select pg_temp.chk('H2 a price change shows its old and new price', exists (select 1 from jsonb_array_elements(public.activity_feed(now() - interval '60 days', now(), 'products', null, null, null, 500) -> 'items') x
  where x ->> 'action' = 'product.change' and x -> 'detail' -> 'changes' ? 'selling_price'));
select pg_temp.chk('H4 an order item carries its order number, an expense its expense number', exists (select 1 from jsonb_array_elements(pg_temp.c('old')::jsonb -> 'items') x where x ->> 'entity' = 'order' and x ->> 'ref' ~ '^ORD-')
  and exists (select 1 from jsonb_array_elements(public.activity_feed(now() - interval '60 days', now(), 'expenses', null, null, null, 500) -> 'items') x where x ->> 'ref' is not null));
select pg_temp.chk('H5 searching an order number finds that order''s history', (select bool_and(x ->> 'ref' = (select order_no from public.shop_orders order by created_at desc limit 1)) from jsonb_array_elements(public.activity_feed(now() - interval '300 days', now(), 'orders', null, (select order_no from public.shop_orders order by created_at desc limit 1)) -> 'items') x where x ->> 'entity' = 'order'));
select pg_temp.chk('H3 an expense item carries its from / to status', exists (select 1 from jsonb_array_elements(public.activity_feed(now() - interval '60 days', now(), 'expenses', null, null, null, 500) -> 'items') x
  where x -> 'detail' ? 'to'));
-- refusals
select pg_temp.chk('V1 no period, or an end before the start', pg_temp.err('select public.activity_feed(null, now())') like 'ACTIVITY_BAD_PERIOD%' and pg_temp.err('select public.activity_feed(now(), now() - interval ''1 day'')') like 'ACTIVITY_BAD_PERIOD%');
select pg_temp.chk('V2 more than a year', pg_temp.err('select public.activity_feed(now() - interval ''400 days'', now())') like 'ACTIVITY_PERIOD_TOO_LONG%');
select pg_temp.chk('V3 an unknown source, a bad page size, a bad cursor', pg_temp.err('select public.activity_feed(now() - interval ''1 day'', now(), ''nope'')') like 'ACTIVITY_BAD_SOURCE%'
  and pg_temp.err('select public.activity_feed(now() - interval ''1 day'', now(), null, null, null, null, 0)') like 'ACTIVITY_BAD_LIMIT%'
  and pg_temp.err('select public.activity_feed(now() - interval ''1 day'', now(), null, null, null, ''{"at":"2026-01-01"}'')') like 'ACTIVITY_BAD_CURSOR%');
reset role;

-- a customer cannot read it; anon cannot call anything
set local role authenticated; select pg_temp.as_user(pg_temp.c('U'));
select pg_temp.chk('X1 a customer is refused', pg_temp.err('select public.activity_feed(now() - interval ''1 day'', now())') like 'ACTIVITY_NOT_ALLOWED%');
reset role;
select pg_temp.chk('X2 anon can call neither function', not has_function_privilege('anon', 'public.activity_feed(timestamptz, timestamptz, text, uuid, text, jsonb, integer)', 'execute')
  and not has_function_privilege('anon', 'public.activity_note(text)', 'execute'));
select pg_temp.chk('X3 RLS is on the new table, the inner trigger function is not callable', (select relrowsecurity from pg_class where oid = 'public.settings_changes'::regclass)
  and not has_function_privilege('authenticated', 'public.settings_change_log()', 'execute'));
-- later migrations may watch more tables (report_schedules, 2026-12-09), so this checks the 13 tables of this migration by name
select pg_temp.chk('X4 the 13 watched tables carry the trigger', (select count(distinct c.relname) from pg_trigger g join pg_class c on c.oid = g.tgrelid where g.tgname = 'settings_change_log' and not g.tgisinternal
  and c.relname in ('shop_settings', 'finance_settings', 'expense_settings', 'line_settings', 'tg_settings', 'preorder_settings', 'rw_settings', 'rw_redeem_settings',
                    'rw_transfer_settings', 'doc_number_settings', 'finance_bank_accounts', 'finance_cash_wallets', 'finance_payment_accounts')) = 13);

-- the result
do $$ declare r text; begin
  select string_agg(case when ok then 'ok   ' else 'FAIL ' end || test || coalesce(' [' || detail || ']', ''), E'\n' order by n) into r from t_res;
  raise exception E'ACTIVITY_LOG_TESTS % of % passed\n%', (select count(*) filter (where ok) from t_res), (select count(*) from t_res), r;
end $$;
