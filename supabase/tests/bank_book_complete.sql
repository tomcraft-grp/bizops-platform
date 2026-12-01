-- Tests for 20261202100000_bank_book_complete.sql, after bank_book_complete_pre.sql and the migration, in ONE transaction that always rolls back
-- (scripts/run-bank-book-sql-tests.sh). Real data: S = a real SUPER_ADMIN (finance manager), E = a real USER without any finance role, the shop's
-- real SCB and BBL accounts, the real queue rows already written. Everything written disappears with the rollback.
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
create or replace function pg_temp.bal(p_b text) returns numeric language sql as $$ select coalesce((select balance from public.finance_bank_balances where bank_account_id = p_b::uuid), 0) $$;
create or replace function pg_temp.pre(p_b text) returns numeric language sql as $$ select coalesce((select balance from t_pre_bal where bank_account_id = p_b::uuid), 0) $$;
grant execute on all functions in schema pg_temp to authenticated, anon;

select pg_temp.put('S', (select id::text from public.profiles where role = 'SUPER_ADMIN' and status = 'active' order by created_at limit 1));
select pg_temp.put('E', (select id::text from public.profiles p where role = 'USER' and status = 'active' and not exists (select 1 from public.finance_staff_roles r where r.user_id = p.id) order by created_at limit 1));
select pg_temp.put('SCB', (select id::text from public.finance_bank_accounts where code = 'SCB' and active));
select pg_temp.put('BBL', (select id::text from public.finance_bank_accounts where code = 'BBL' and active));
select pg_temp.chk('F0 fixtures: admin, a user without finance role, SCB, BBL', (select count(*) from t_ctx where v is not null) = 4, (select string_agg(k || '=' || coalesce(v, 'NULL'), ',') from t_ctx));

-- ================================================================================================ M. the migration and its backfill
select pg_temp.chk('M1 every bank line of the queue rows already written is in the book, once (backfill)',
  (select count(*) from public.finance_gl_queue q cross join lateral jsonb_array_elements(q.plan) l where q.event_type not like 'EXPENSE%' and q.status <> 'void' and l ->> 'role' = 'bank' and nullif(l ->> 'bank_account_id', '') is not null)
  = (select count(*) from public.finance_bank_transactions where idempotency_key like 'GLQ:%'),
  (select count(*) || ' movements' from public.finance_bank_transactions where idempotency_key like 'GLQ:%'));
select pg_temp.chk('M1b the balances moved by exactly that money',
  pg_temp.bal(pg_temp.c('SCB')) - pg_temp.pre(pg_temp.c('SCB')) = coalesce((select sum(case direction when 'in' then amount else -amount end) from public.finance_bank_transactions where idempotency_key like 'GLQ:%' and bank_account_id = pg_temp.c('SCB')::uuid), 0)
  and pg_temp.bal(pg_temp.c('BBL')) - pg_temp.pre(pg_temp.c('BBL')) = coalesce((select sum(case direction when 'in' then amount else -amount end) from public.finance_bank_transactions where idempotency_key like 'GLQ:%' and bank_account_id = pg_temp.c('BBL')::uuid), 0),
  format('SCB %s -> %s, BBL %s -> %s', pg_temp.pre(pg_temp.c('SCB')), pg_temp.bal(pg_temp.c('SCB')), pg_temp.pre(pg_temp.c('BBL')), pg_temp.bal(pg_temp.c('BBL'))));
select pg_temp.chk('M1c each backfilled movement is dated its own day and points at its queue row',
  not exists (select 1 from public.finance_bank_transactions t join public.finance_gl_queue q on q.id = t.gl_queue_id where t.idempotency_key like 'GLQ:%' and t.value_date <> (q.event_date at time zone 'Asia/Bangkok')::date));
select pg_temp.chk('M2 the queue rows themselves are unchanged', (select md5(string_agg(to_jsonb(q)::text, '|' order by id)) from public.finance_gl_queue q) = (select fp from t_pre_q));
select pg_temp.chk('M3 balance = sum of the book for every account (finance_bank_reconcile)', not exists (
  select 1 from public.finance_bank_balances b where b.balance <> coalesce((select sum(case direction when 'in' then amount else -amount end) from public.finance_bank_transactions t where t.bank_account_id = b.bank_account_id), 0)));
select pg_temp.chk('M4 internal writers are not callable; device movements and the check need a signed-in user',
  not has_function_privilege('authenticated', 'public.finance_bank_from_queue(public.finance_gl_queue)', 'execute')
  and has_function_privilege('authenticated', 'public.finance_bank_device_move(uuid, text, numeric, date, text, text, text)', 'execute')
  and not has_function_privilege('anon', 'public.finance_bank_device_move(uuid, text, numeric, date, text, text, text)', 'execute')
  and not has_function_privilege('anon', 'public.finance_bank_device_reverse(text, text)', 'execute') and not has_function_privilege('anon', 'public.finance_bank_book_check()', 'execute'));
select pg_temp.as_user(pg_temp.c('S'));
select pg_temp.put('nobank', (select count(*)::text from public.finance_gl_queue q cross join lateral jsonb_array_elements(q.plan) l where q.event_type not like 'EXPENSE%' and q.status <> 'void' and l ->> 'role' = 'bank' and nullif(l ->> 'bank_account_id', '') is null));
select pg_temp.chk('M5 after the backfill the check lists only money that names no bank account (live: a verified transfer without one)',
  (select count(*) from jsonb_array_elements(public.finance_bank_book_check()) x where x ->> 'problem' = 'no_bank_account') = pg_temp.c('nobank')::int
  and (select count(*) from jsonb_array_elements(public.finance_bank_book_check()) x where x ->> 'problem' = 'skipped') = 0, 'no bank account: ' || pg_temp.c('nobank'));

-- ================================================================================================ Q. new queue rows move the book at once
select pg_temp.put('scb1', pg_temp.bal(pg_temp.c('SCB'))::text);
select pg_temp.put('q1', (select public.finance_gl_enqueue('BANK_RECEIPT', 'test', gen_random_uuid(), 'TEST-RCPT-1', null, 123.45,
  jsonb_build_array(jsonb_build_object('side', 'dr', 'role', 'bank', 'amount', 123.45, 'bank_account_id', pg_temp.c('SCB')), jsonb_build_object('side', 'cr', 'role', 'ar', 'amount', 123.45)), null))::text);
select pg_temp.chk('Q1 a verified transfer (Dr bank) is money in, in the same transaction', pg_temp.bal(pg_temp.c('SCB')) = pg_temp.c('scb1')::numeric + 123.45
  and exists (select 1 from public.finance_bank_transactions where gl_queue_id = pg_temp.c('q1')::uuid and txn_type = 'RECEIPT' and direction = 'in' and amount = 123.45 and ref_no = 'TEST-RCPT-1'));
select pg_temp.put('q2', (select public.finance_gl_enqueue('RECEIPT_REVERSAL', 'test', gen_random_uuid(), 'TEST-REV-1', null, 23.45,
  jsonb_build_array(jsonb_build_object('side', 'dr', 'role', 'ar', 'amount', 23.45), jsonb_build_object('side', 'cr', 'role', 'bank', 'amount', 23.45, 'bank_account_id', pg_temp.c('SCB'))), null))::text);
select pg_temp.chk('Q2 a refund / reversal (Cr bank) is money out', pg_temp.bal(pg_temp.c('SCB')) = pg_temp.c('scb1')::numeric + 100
  and exists (select 1 from public.finance_bank_transactions where gl_queue_id = pg_temp.c('q2')::uuid and txn_type = 'RECEIPT_REVERSAL' and direction = 'out'));
select pg_temp.as_user(pg_temp.c('S'));
select public.finance_gl_void(pg_temp.c('q1')::uuid, 'Test row entered twice by mistake');
select pg_temp.chk('Q3 voiding a queue row undoes its bank movement (once)', pg_temp.bal(pg_temp.c('SCB')) = pg_temp.c('scb1')::numeric - 23.45
  and (select count(*) from public.finance_bank_transactions where gl_queue_id = pg_temp.c('q1')::uuid) = 2
  and exists (select 1 from public.finance_bank_transactions where gl_queue_id = pg_temp.c('q1')::uuid and reversal_of is not null and direction = 'out'));
select pg_temp.put('n_exp', (select count(*)::text from public.finance_bank_transactions));
select public.finance_gl_enqueue('EXPENSE_PAYMENT', 'test', gen_random_uuid(), 'TEST-EXP-1', null, 50,
  jsonb_build_array(jsonb_build_object('side', 'dr', 'role', '6300', 'amount', 50), jsonb_build_object('side', 'cr', 'role', 'bank', 'amount', 50, 'bank_account_id', pg_temp.c('SCB'))), null);
select pg_temp.chk('Q4 expense rows are left alone (expense_post_one already moves the bank)', (select count(*) from public.finance_bank_transactions) = pg_temp.c('n_exp')::int);
select pg_temp.put('q5', (select public.finance_gl_enqueue('BANK_RECEIPT', 'test', gen_random_uuid(), 'TEST-RCPT-BAD', null, 10,
  jsonb_build_array(jsonb_build_object('side', 'dr', 'role', 'bank', 'amount', 10, 'bank_account_id', gen_random_uuid()), jsonb_build_object('side', 'cr', 'role', 'ar', 'amount', 10)), null))::text);
select pg_temp.chk('Q5 a line the book cannot take never blocks the payment: the row is queued, the problem is logged and listed',
  pg_temp.c('q5') is not null and exists (select 1 from public.finance_events where entity_id = pg_temp.c('q5')::uuid and action = 'bank.book_skipped')
  and (select count(*) from jsonb_array_elements(public.finance_bank_book_check()) x where x ->> 'problem' = 'skipped') = 1);

-- ================================================================================================ D. money moved on a device
select pg_temp.put('scb2', pg_temp.bal(pg_temp.c('SCB'))::text);
select pg_temp.put('d1', (public.finance_bank_device_move(pg_temp.c('SCB')::uuid, 'SUPPLIER_PAYMENT', 500, (now() at time zone 'Asia/Bangkok')::date, 'PAY-0001', 'test-key-sp-0001', 'Test supplier')) ->> 'txn_no');
select pg_temp.chk('D1 a supplier paid from SCB on a device: money out 500', pg_temp.bal(pg_temp.c('SCB')) = pg_temp.c('scb2')::numeric - 500, pg_temp.c('d1'));
select pg_temp.chk('D1b the same key again (a retry) returns the same movement and moves nothing',
  (public.finance_bank_device_move(pg_temp.c('SCB')::uuid, 'SUPPLIER_PAYMENT', 500, (now() at time zone 'Asia/Bangkok')::date, 'PAY-0001', 'test-key-sp-0001', 'Test supplier')) ->> 'txn_no' = pg_temp.c('d1')
  and pg_temp.bal(pg_temp.c('SCB')) = pg_temp.c('scb2')::numeric - 500);
select pg_temp.err_like('D1c the same key for another amount is refused', format('select public.finance_bank_device_move(%L, ''SUPPLIER_PAYMENT'', 501, current_date, ''PAY-0001'', ''test-key-sp-0001'', null)', pg_temp.c('SCB')), 'BANK_IDEMPOTENCY_CONFLICT%');
select pg_temp.put('bbl2', pg_temp.bal(pg_temp.c('BBL'))::text);
select public.finance_bank_device_move(pg_temp.c('BBL')::uuid, 'POS_RECEIPT', 250.5, (now() at time zone 'Asia/Bangkok')::date, 'RCP-000009', 'test-key-pos-0001', 'POS transfer');
select pg_temp.chk('D2 a transfer taken at the POS into BBL: money in 250.50', pg_temp.bal(pg_temp.c('BBL')) = pg_temp.c('bbl2')::numeric + 250.5);
-- (each call and its check are separate statements: a statement does not see what a function it calls has just written)
select pg_temp.put('r1', (public.finance_bank_device_reverse('test-key-sp-0001', 'Paid twice by mistake')) ->> 'txn_no');
select pg_temp.put('r2', (public.finance_bank_device_reverse('test-key-sp-0001', 'Paid twice by mistake')) ->> 'txn_no');
select pg_temp.chk('D3 a cancelled supplier payment comes back in, once', pg_temp.c('r1') is not null and pg_temp.c('r1') = pg_temp.c('r2') and pg_temp.bal(pg_temp.c('SCB')) = pg_temp.c('scb2')::numeric
  and exists (select 1 from public.finance_bank_transactions where txn_type = 'SUPPLIER_PAYMENT_REVERSAL' and direction = 'in' and reversal_of is not null));
select pg_temp.chk('D3b undoing a movement that never reached the book says so and moves nothing', (public.finance_bank_device_reverse('test-key-never-sent', 'Never sent here')) ->> 'result' = 'not_found');
select pg_temp.err_like('D4 a future date is refused', format('select public.finance_bank_device_move(%L, ''POS_RECEIPT'', 10, current_date + 3, ''X'', ''test-key-future-1'', null)', pg_temp.c('SCB')), 'BANK_DATE%');
select pg_temp.err_like('D4b an unknown kind is refused', format('select public.finance_bank_device_move(%L, ''GIFT'', 10, current_date, ''X'', ''test-key-kind-001'', null)', pg_temp.c('SCB')), 'BANK_KIND%');
select pg_temp.err_like('D4c a short reason is refused', 'select public.finance_bank_device_reverse(''test-key-pos-0001'', ''no'')', '%reason%');
select pg_temp.as_user(pg_temp.c('E'));
select pg_temp.err_like('D5 someone without a finance role cannot move a bank book', format('select public.finance_bank_device_move(%L, ''POS_RECEIPT'', 10, current_date, ''X'', ''test-key-perm-001'', null)', pg_temp.c('SCB')), '%not allowed%');
select pg_temp.err_like('D5b nor read the check', 'select public.finance_bank_book_check()', '%not allowed%');

-- ================================================================================================ Z. the book still adds up
select pg_temp.chk('Z1 balance = sum of the book for every account after all of it', not exists (
  select 1 from public.finance_bank_balances b where b.balance <> coalesce((select sum(case direction when 'in' then amount else -amount end) from public.finance_bank_transactions t where t.bank_account_id = b.bank_account_id), 0)));
select pg_temp.chk('Z2 every movement continues the one before it (balance before = previous balance after)', not exists (
  select 1 from (select bank_account_id, balance_before, lag(balance_after) over (partition by bank_account_id order by seq) prev from public.finance_bank_transactions) x where prev is not null and balance_before <> prev));

do $$ declare r text; begin
  select string_agg(case when ok then 'ok   ' else 'FAIL ' end || test || coalesce(' [' || detail || ']', ''), E'\n' order by n) into r from t_res;
  raise exception E'BANK_BOOK_TESTS % of % passed\n%', (select count(*) filter (where ok) from t_res), (select count(*) from t_res), r;
end $$;
