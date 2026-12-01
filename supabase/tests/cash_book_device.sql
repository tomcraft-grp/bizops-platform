-- Tests for 20261202110000_cash_book_device.sql, after the migration, in ONE transaction that always rolls back (scripts/run-cash-book-sql-tests.sh).
-- Real data: S = a real SUPER_ADMIN (finance manager), E = a real USER without a finance role. One wallet is created here. Everything written disappears.
create temp table t_res (n serial, test text, ok boolean, detail text);
create temp table t_ctx (k text primary key, v text);
grant all on t_res, t_ctx to authenticated, anon; grant usage on sequence t_res_n_seq to authenticated, anon;
create or replace function pg_temp.chk(p_test text, p_ok boolean, p_detail text default null) returns void language sql as $$ insert into t_res (test, ok, detail) values (p_test, coalesce(p_ok, false), p_detail) $$;
create or replace function pg_temp.err_like(p_test text, p_sql text, p_pat text) returns void language plpgsql as $$
declare m text; begin
  begin execute p_sql; perform pg_temp.chk(p_test, false, 'no error (expected ' || p_pat || ')');
  exception when others then m := sqlerrm; perform pg_temp.chk(p_test, m ilike p_pat, m); end;
end $$;
create or replace function pg_temp.as_user(uid text) returns void language sql as $$ select set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true) $$;
create or replace function pg_temp.c(k text) returns text language sql as $$ select v from t_ctx where t_ctx.k = $1 $$;
create or replace function pg_temp.put(k text, v text) returns void language sql as $$ insert into t_ctx values (k, v) on conflict (k) do update set v = excluded.v $$;
create or replace function pg_temp.cbal(p_w text) returns numeric language sql as $$ select balance from public.finance_cash_balances where cash_wallet_id = p_w::uuid $$;
grant execute on all functions in schema pg_temp to authenticated, anon;

select pg_temp.put('S', (select id::text from public.profiles where role = 'SUPER_ADMIN' and status = 'active' order by created_at limit 1));
select pg_temp.put('E', (select id::text from public.profiles p where role = 'USER' and status = 'active' and not exists (select 1 from public.finance_staff_roles r where r.user_id = p.id) order by created_at limit 1));
select pg_temp.chk('F0 fixtures: admin and a user without finance role', (select count(*) from t_ctx where v is not null) = 2);
select pg_temp.chk('M1 the new movement types and the device functions exist; anon cannot call them',
  pg_get_constraintdef((select oid from pg_constraint where conname = 'finance_cash_transactions_txn_type_check')) ilike '%SUPPLIER_PAYMENT_REVERSAL%'
  and has_function_privilege('authenticated', 'public.finance_cash_device_move(uuid, text, numeric, date, text, text, text)', 'execute')
  and not has_function_privilege('anon', 'public.finance_cash_device_move(uuid, text, numeric, date, text, text, text)', 'execute')
  and not has_function_privilege('anon', 'public.finance_cash_device_reverse(text, text)', 'execute'));

select pg_temp.as_user(pg_temp.c('S'));
select pg_temp.put('W', (select (public.finance_cash_wallet_save('{"code":"TCASHQ","name":"Test shop cash","gl_account_code":"1100"}'::jsonb)).id::text));
select public.finance_cash_opening(pg_temp.c('W')::uuid, 1000, (now() at time zone 'Asia/Bangkok')::date, null);
select pg_temp.put('d1', (public.finance_cash_device_move(pg_temp.c('W')::uuid, 'SUPPLIER_PAYMENT', 300, (now() at time zone 'Asia/Bangkok')::date, 'SPY-0001', 'test-cash-key-0001', 'Coffee Co')) ->> 'txn_no');
select pg_temp.chk('D1 a supplier paid from the wallet: out 300', pg_temp.cbal(pg_temp.c('W')) = 700, pg_temp.c('d1'));
select pg_temp.put('d1b', (public.finance_cash_device_move(pg_temp.c('W')::uuid, 'SUPPLIER_PAYMENT', 300, (now() at time zone 'Asia/Bangkok')::date, 'SPY-0001', 'test-cash-key-0001', 'Coffee Co')) ->> 'txn_no');
select pg_temp.chk('D1b the same key again (a retry) returns the same movement and takes nothing more', pg_temp.c('d1b') = pg_temp.c('d1') and pg_temp.cbal(pg_temp.c('W')) = 700);
select pg_temp.err_like('D1c the same key for another amount is refused', format('select public.finance_cash_device_move(%L, ''SUPPLIER_PAYMENT'', 301, current_date, ''X'', ''test-cash-key-0001'', null)', pg_temp.c('W')), 'CASH_IDEMPOTENCY_CONFLICT%');
select pg_temp.put('r1', (public.finance_cash_device_reverse('test-cash-key-0001', 'Paid twice by mistake')) ->> 'txn_no');
select pg_temp.put('r2', (public.finance_cash_device_reverse('test-cash-key-0001', 'Paid twice by mistake')) ->> 'txn_no');
select pg_temp.chk('D2 a cancelled payment comes back in, once', pg_temp.c('r1') = pg_temp.c('r2') and pg_temp.cbal(pg_temp.c('W')) = 1000
  and exists (select 1 from public.finance_cash_transactions where txn_type = 'SUPPLIER_PAYMENT_REVERSAL' and direction = 'in' and reversal_of is not null));
select pg_temp.chk('D2b undoing what never reached the book says so', (public.finance_cash_device_reverse('test-cash-never-sent', 'Never sent here')) ->> 'result' = 'not_found');
select pg_temp.err_like('D3 an unknown kind is refused', format('select public.finance_cash_device_move(%L, ''POS_RECEIPT'', 10, current_date, ''X'', ''test-cash-kind-01'', null)', pg_temp.c('W')), 'CASH_KIND%');
select pg_temp.err_like('D3b a future date is refused', format('select public.finance_cash_device_move(%L, ''SUPPLIER_PAYMENT'', 10, current_date + 2, ''X'', ''test-cash-futur-1'', null)', pg_temp.c('W')), 'CASH_DATE%');
select pg_temp.err_like('D3c an unknown wallet is refused', 'select public.finance_cash_device_move(gen_random_uuid(), ''SUPPLIER_PAYMENT'', 10, current_date, ''X'', ''test-cash-nowal-1'', null)', 'EXP_CASH_INACTIVE%');
select pg_temp.as_user(pg_temp.c('E'));
select pg_temp.err_like('D4 someone without a finance role cannot move a cash book', format('select public.finance_cash_device_move(%L, ''SUPPLIER_PAYMENT'', 10, current_date, ''X'', ''test-cash-perm-01'', null)', pg_temp.c('W')), '%not allowed%');
select pg_temp.chk('Z1 balance = sum of the cash book for every wallet', not exists (
  select 1 from public.finance_cash_balances b where b.balance <> coalesce((select sum(case direction when 'in' then amount else -amount end) from public.finance_cash_transactions t where t.cash_wallet_id = b.cash_wallet_id), 0)));

do $$ declare r text; begin
  select string_agg(case when ok then 'ok   ' else 'FAIL ' end || test || coalesce(' [' || detail || ']', ''), E'\n' order by n) into r from t_res;
  raise exception E'CASH_BOOK_TESTS % of % passed\n%', (select count(*) filter (where ok) from t_res), (select count(*) from t_res), r;
end $$;
