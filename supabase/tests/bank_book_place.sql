-- Tests for 20261203100000_bank_book_place.sql, after the migration, in ONE transaction that always rolls back (scripts/run-bank-place-sql-tests.sh).
-- Real data: S = a real SUPER_ADMIN (finance manager), E = a real USER without a finance role, the real PAY-000009 line that names no bank
-- account, the real SCB account. One extra queue row is made here to stand for a payment the ledger already took. Everything written disappears.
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
create or replace function pg_temp.bbal(p_b text) returns numeric language sql as $$ select balance from public.finance_bank_balances where bank_account_id = p_b::uuid $$;
grant execute on all functions in schema pg_temp to authenticated, anon;

select pg_temp.put('S', (select id::text from public.profiles where role = 'SUPER_ADMIN' and status = 'active' order by created_at limit 1));
select pg_temp.put('E', (select id::text from public.profiles p where role = 'USER' and status = 'active' and not exists (select 1 from public.finance_staff_roles r where r.user_id = p.id) order by created_at limit 1));
select pg_temp.put('SCB', (select id::text from public.finance_bank_accounts where code = 'SCB'));
select pg_temp.put('BBL', (select id::text from public.finance_bank_accounts where code = 'BBL'));
select pg_temp.put('Q', (select id::text from public.finance_gl_queue where ref_no = 'PAY-000009' and event_type = 'BANK_RECEIPT'));
select pg_temp.put('R', (select ref_id::text from public.finance_gl_queue where id = pg_temp.c('Q')::uuid));
select pg_temp.put('scb0', pg_temp.bbal(pg_temp.c('SCB'))::text);
select pg_temp.chk('F0 fixtures: admin, user without finance role, SCB, BBL, the PAY-000009 queue row', (select count(*) from t_ctx where v is not null) = 7);
select pg_temp.chk('M1 the place function exists; anon cannot call it or the check',
  has_function_privilege('authenticated', 'public.finance_bank_book_place(uuid, integer, uuid, text)', 'execute')
  and not has_function_privilege('anon', 'public.finance_bank_book_place(uuid, integer, uuid, text)', 'execute')
  and not has_function_privilege('anon', 'public.finance_bank_book_check()', 'execute'));

select pg_temp.as_user(pg_temp.c('S'));
select pg_temp.put('chk', (select x::text from jsonb_array_elements(public.finance_bank_book_check()) x where x ->> 'ref_no' = 'PAY-000009'));
select pg_temp.chk('C1 the check lists PAY-000009: no bank account, 430, its day, a receipt not yet in the ledger',
  (pg_temp.c('chk')::jsonb ->> 'problem') = 'no_bank_account' and (pg_temp.c('chk')::jsonb ->> 'amount')::numeric = 430 and (pg_temp.c('chk')::jsonb ->> 'event_date') = '2026-11-27'
  and (pg_temp.c('chk')::jsonb ->> 'ref_type') = 'receipt' and (pg_temp.c('chk')::jsonb ->> 'queue_status') = 'pending' and (pg_temp.c('chk')::jsonb ->> 'line') = '1', pg_temp.c('chk'));

-- the guard still refuses every other change
select pg_temp.err_like('G1 the queue row still cannot be changed directly (plan)', format('update public.finance_gl_queue set plan = jsonb_set(plan, ''{0,bank_account_id}'', to_jsonb(%L::text)) where id = %L', pg_temp.c('SCB'), pg_temp.c('Q')), '%cannot be changed%');
select set_config('finance.bank_place', pg_temp.c('Q'), true);
select pg_temp.err_like('G2 even inside the exception, an amount cannot change', format('update public.finance_gl_queue set plan = jsonb_set(plan, ''{0,amount}'', ''431'') where id = %L', pg_temp.c('Q')), '%cannot be changed%');
select pg_temp.err_like('G3 even inside the exception, a non-bank line cannot get a bank', format('update public.finance_gl_queue set plan = jsonb_set(plan, ''{1,bank_account_id}'', to_jsonb(%L::text)) where id = %L', pg_temp.c('SCB'), pg_temp.c('Q')), '%cannot be changed%');
select set_config('finance.bank_place', '', true);

select pg_temp.as_user(pg_temp.c('E'));
select pg_temp.err_like('P1 someone without the finance manager role cannot place it', format('select public.finance_bank_book_place(%L, 1, %L, null)', pg_temp.c('Q'), pg_temp.c('SCB')), '%not allowed%');
select pg_temp.as_user(pg_temp.c('S'));
select pg_temp.err_like('P2 no bank chosen is refused', format('select public.finance_bank_book_place(%L, 1, null, null)', pg_temp.c('Q')), 'BANK_PLACE_BANK%');
select pg_temp.err_like('P2b an unknown bank is refused', format('select public.finance_bank_book_place(%L, 1, gen_random_uuid(), null)', pg_temp.c('Q')), 'BANK_PLACE_BANK%');
select pg_temp.err_like('P2c a line that is not a bank line is refused', format('select public.finance_bank_book_place(%L, 2, %L, null)', pg_temp.c('Q'), pg_temp.c('SCB')), 'BANK_PLACE_NOT_FOUND%');
select pg_temp.err_like('P2d an unknown row is refused', format('select public.finance_bank_book_place(gen_random_uuid(), 1, %L, null)', pg_temp.c('SCB')), 'BANK_PLACE_NOT_FOUND%');

select pg_temp.put('p1', public.finance_bank_book_place(pg_temp.c('Q')::uuid, 1, pg_temp.c('SCB')::uuid, 'Slip shows SCB')::text);
select pg_temp.chk('P3 placed in SCB: in 430, dated the payment day, SCB balance up 430',
  (pg_temp.c('p1')::jsonb ->> 'txn_type') = 'RECEIPT' and (pg_temp.c('p1')::jsonb ->> 'direction') = 'in' and (pg_temp.c('p1')::jsonb ->> 'amount')::numeric = 430
  and (pg_temp.c('p1')::jsonb ->> 'value_date') = '2026-11-27' and (pg_temp.c('p1')::jsonb ->> 'already') = 'false'
  and pg_temp.bbal(pg_temp.c('SCB')) = pg_temp.c('scb0')::numeric + 430, pg_temp.c('p1'));
select pg_temp.chk('P3b the queue line and the receipt now name SCB; the other line is untouched; still pending',
  (select plan -> 0 ->> 'bank_account_id' = pg_temp.c('SCB') and plan -> 1 = '{"role":"ar","side":"cr","amount":430}'::jsonb and status = 'pending' from public.finance_gl_queue where id = pg_temp.c('Q')::uuid)
  and (select bank_account_id::text from public.finance_receipts where id = pg_temp.c('R')::uuid) = pg_temp.c('SCB'));
select pg_temp.chk('P3c the check no longer lists it, and the placing is logged',
  not exists (select 1 from jsonb_array_elements(public.finance_bank_book_check()) x where x ->> 'ref_no' = 'PAY-000009')
  and exists (select 1 from public.finance_events where entity = 'gl' and entity_id = pg_temp.c('Q')::uuid and action = 'bank.book_placed' and detail ->> 'named_bank' = 'true'));
select pg_temp.put('p2', public.finance_bank_book_place(pg_temp.c('Q')::uuid, 1, pg_temp.c('SCB')::uuid, null)::text);
select pg_temp.chk('P4 placing again (double tap) returns the same movement and moves nothing',
  (pg_temp.c('p2')::jsonb ->> 'already') = 'true' and (pg_temp.c('p2')::jsonb ->> 'txn_no') = (pg_temp.c('p1')::jsonb ->> 'txn_no') and pg_temp.bbal(pg_temp.c('SCB')) = pg_temp.c('scb0')::numeric + 430);
select pg_temp.chk('P4b asking for another bank afterwards changes nothing either',
  (public.finance_bank_book_place(pg_temp.c('Q')::uuid, 1, pg_temp.c('BBL')::uuid, null) ->> 'already') = 'true' and pg_temp.bbal(pg_temp.c('SCB')) = pg_temp.c('scb0')::numeric + 430);
update public.finance_gl_queue set status = 'void', void_reason = 'test: undo' where id = pg_temp.c('Q')::uuid;
select pg_temp.chk('P5 if the row is later voided, the money leaves SCB again', pg_temp.bbal(pg_temp.c('SCB')) = pg_temp.c('scb0')::numeric);

-- a payment the ledger already took cannot get a bank here
select pg_temp.put('Q2', public.finance_gl_enqueue('BANK_RECEIPT', 'receipt', gen_random_uuid(), 'TEST-PLACE-1', null, 55, '[{"role":"bank","side":"dr","amount":55,"bank_account_id":null},{"role":"ar","side":"cr","amount":55}]'::jsonb)::text);
update public.finance_gl_queue set status = 'posted', journal_no = 'TEST-J-PLACE', posted_ref = 'TEST-PLACE-REF-' || gen_random_uuid(), posted_at = now() where id = pg_temp.c('Q2')::uuid;
select pg_temp.err_like('P6 a payment the ledger already took is refused (adjust the book instead)', format('select public.finance_bank_book_place(%L, 1, %L, null)', pg_temp.c('Q2'), pg_temp.c('SCB')), 'BANK_PLACE_POSTED%');
select pg_temp.chk('P6b and it is still listed by the check as posted', exists (select 1 from jsonb_array_elements(public.finance_bank_book_check()) x where x ->> 'ref_no' = 'TEST-PLACE-1' and x ->> 'queue_status' = 'posted'));

select pg_temp.chk('Z1 balance = sum of the bank book for every account', not exists (
  select 1 from public.finance_bank_balances b where b.balance <> coalesce((select sum(case direction when 'in' then amount else -amount end) from public.finance_bank_transactions t where t.bank_account_id = b.bank_account_id), 0)));

do $$ declare r text; begin
  select string_agg(case when ok then 'ok   ' else 'FAIL ' end || test || coalesce(' [' || detail || ']', ''), E'\n' order by n) into r from t_res;
  raise exception E'BANK_PLACE_TESTS % of % passed\n%', (select count(*) filter (where ok) from t_res), (select count(*) from t_res), r;
end $$;
