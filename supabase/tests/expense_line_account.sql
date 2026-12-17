-- Tests for 20261218120000_expense_line_account.sql, run after the migration in ONE transaction that always rolls back (scripts/run-expense-account-sql-tests.sh).
-- Real data: S = a real SUPER_ADMIN (expense admin = accounting), E = a real USER given the employee role for the test, a real expense category with an
-- account and a real stock category. Everything written disappears with the rollback; nothing is sent.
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
-- save as the current user with the new 17-argument form (today, cash, no VAT, no wallet); p_id null = a new claim
create or replace function pg_temp.save17(p_id text, p_cat text, p_desc text, p_amount numeric, p_qty numeric, p_price numeric, p_acct text) returns public.expense_claims language sql as $$
  select public.expense_save(p_id::uuid, (now() at time zone 'Asia/Bangkok')::date, p_cat::uuid, p_desc, p_amount, 'none', 'cash', 'Test shop', null, 'T-ACC-1', null, null, null, null, p_qty, p_price, p_acct) $$;
create or replace function pg_temp.save14(p_id text, p_desc text, p_amount numeric) returns public.expense_claims language sql as $$
  select public.expense_save(p_id::uuid, (now() at time zone 'Asia/Bangkok')::date, pg_temp.c('cat')::uuid, p_desc, p_amount, 'none', 'cash', 'Test shop', null, 'T-ACC-1', null, null, null, null) $$;
create or replace function pg_temp.acct(p_id text) returns text language sql as $$ select account_override from public.expense_claims where id = p_id::uuid $$;
grant execute on all functions in schema pg_temp to authenticated, anon;

select pg_temp.put('S', (select id::text from public.profiles where role = 'SUPER_ADMIN' and status = 'active' order by created_at limit 1));
select pg_temp.put('E', (select id::text from public.profiles p where role = 'USER' and status = 'active' and not exists (select 1 from public.expense_staff_roles r where r.user_id = p.id)
                           and not exists (select 1 from public.finance_staff_roles r where r.user_id = p.id) and not exists (select 1 from public.finance_customers c where c.profile_id = p.id) order by created_at limit 1));
select pg_temp.put('cat', (select id::text from public.expense_categories where active and treatment = 'expense' and account_code is not null order by sort limit 1));
select pg_temp.put('inv', (select id::text from public.expense_categories where active and treatment = 'inventory' order by sort limit 1));
select pg_temp.chk('F0 fixtures: admin, employee, an expense category with an account, a stock category', (select count(*) from t_ctx where v is not null) = 4, (select string_agg(k || '=' || coalesce(v, 'NULL'), ',') from t_ctx));
select pg_temp.put('claims_fp', (select md5(string_agg(to_jsonb(c)::text, '|' order by id)) from public.expense_claims c));
select pg_temp.put('queue_n', (select count(*)::text from public.finance_gl_queue));

-- ================================================================================================ M. what the migration did
select pg_temp.chk('M1 five expense_save versions (11, 13, 14, 16 and the new 17 arguments)',
  (select array_agg(pronargs order by pronargs) from pg_proc where proname = 'expense_save' and pronamespace = 'public'::regnamespace) = array[11, 13, 14, 16, 17]::smallint[]);
select pg_temp.chk('M2 no 17-argument parameter has a default (the live app''s 14- and 16-argument calls stay unambiguous)',
  (select pronargdefaults from pg_proc where proname = 'expense_save' and pronamespace = 'public'::regnamespace and pronargs = 17) = 0);
select pg_temp.chk('M3 signed-in users may call the new save and the flag, anon may not',
  has_function_privilege('authenticated', 'public.expense_save(uuid, date, uuid, text, numeric, text, text, text, text, text, text, text, uuid, uuid, numeric, numeric, text)', 'execute')
  and not has_function_privilege('anon', 'public.expense_save(uuid, date, uuid, text, numeric, text, text, text, text, text, text, text, uuid, uuid, numeric, numeric, text)', 'execute')
  and has_function_privilege('authenticated', 'public.expense_line_account_enabled()', 'execute') and not has_function_privilege('anon', 'public.expense_line_account_enabled()', 'execute'));
select pg_temp.chk('M4 the flag says yes', public.expense_line_account_enabled());

-- ================================================================================================ E. an employee (no accounting rights)
select pg_temp.as_user(pg_temp.c('S'));
select public.expense_set_role(pg_temp.c('E')::uuid, 'employee');
select pg_temp.as_user(pg_temp.c('E'));
select pg_temp.put('e1', (select (pg_temp.save17(null, pg_temp.c('cat'), 'Test employee line', 120, null, null, null)).id::text));
select pg_temp.chk('E1 an employee saves a line without an account: it follows its category', pg_temp.c('e1') is not null and pg_temp.acct(pg_temp.c('e1')) is null);
select pg_temp.err_like('E2 an employee cannot choose an account', format('select pg_temp.save17(null, %L, ''Test employee acct'', 50, null, null, ''6130'')', pg_temp.c('cat')), 'EXP_ACCOUNT_RIGHTS%');
-- accounting sets an account on the employee's line through the review, then the employee edits the line
select pg_temp.as_user(pg_temp.c('S'));
select public.expense_review(pg_temp.c('e1')::uuid, 'none', 0, 0, 'expense', '6200', null, 'test');
select pg_temp.as_user(pg_temp.c('E'));
select pg_temp.put('e3', (select (pg_temp.save17(pg_temp.c('e1'), pg_temp.c('cat'), 'Test employee line fixed', 130, null, null, '6200')).amount_paid::text));
select pg_temp.chk('E3 the employee edits that line and sends its account back: the account stays, the edit is saved',
  pg_temp.c('e3')::numeric = 130 and pg_temp.acct(pg_temp.c('e1')) = '6200');
select pg_temp.err_like('E4 the employee cannot change that account', format('select pg_temp.save17(%L, %L, ''Test employee line fixed'', 130, null, null, ''6300'')', pg_temp.c('e1'), pg_temp.c('cat')), 'EXP_ACCOUNT_RIGHTS%');
select pg_temp.err_like('E5 nor clear it', format('select pg_temp.save17(%L, %L, ''Test employee line fixed'', 130, null, null, null)', pg_temp.c('e1'), pg_temp.c('cat')), 'EXP_ACCOUNT_RIGHTS%');
select pg_temp.put('e6', (select (pg_temp.save14(pg_temp.c('e1'), 'Test employee line fixed', 140)).amount_paid::text));
select pg_temp.chk('E6 an older app (14-argument save) still clears it, as before this migration', pg_temp.c('e6')::numeric = 140 and pg_temp.acct(pg_temp.c('e1')) is null);

-- ================================================================================================ A. accounting (admin)
select pg_temp.as_user(pg_temp.c('S'));
select pg_temp.put('h1', (select (pg_temp.save17(null, pg_temp.c('cat'), 'Test header 1', 100, null, null, '6300')).id::text));
select pg_temp.put('h2', (select (pg_temp.save17(null, pg_temp.c('cat'), 'Test header 2', 200, null, null, '6300')).id::text));
select pg_temp.put('h3', (select (pg_temp.save17(null, pg_temp.c('cat'), 'Test header 3', 300, null, null, '6300')).id::text));
select pg_temp.chk('A1 header mode: three lines of one bill, one account (6300) on every line',
  pg_temp.acct(pg_temp.c('h1')) = '6300' and pg_temp.acct(pg_temp.c('h2')) = '6300' and pg_temp.acct(pg_temp.c('h3')) = '6300');
select pg_temp.put('l1', (select (pg_temp.save17(null, pg_temp.c('cat'), 'Test line office', 1500, null, null, '6300')).id::text));
select pg_temp.put('l2', (select (pg_temp.save17(null, pg_temp.c('cat'), 'Test line fuel', 2000, null, null, '6200')).id::text));
select pg_temp.put('l3', (select (pg_temp.save17(null, pg_temp.c('cat'), 'Test line internet', 890, null, null, '6130')).id::text));
select pg_temp.put('l4', (select (pg_temp.save17(null, pg_temp.c('cat'), 'Test line repair', 3500, null, null, '6400')).id::text));
select pg_temp.chk('A2 by-line mode: each line keeps its own account and amount',
  (select string_agg(account_override || '=' || amount_paid::text, ',' order by amount_paid) from public.expense_claims where id in (pg_temp.c('l1')::uuid, pg_temp.c('l2')::uuid, pg_temp.c('l3')::uuid, pg_temp.c('l4')::uuid))
    = '6130=890.00,6300=1500.00,6200=2000.00,6400=3500.00',
  (select string_agg(account_override || '=' || amount_paid::text, ',' order by amount_paid) from public.expense_claims where id in (pg_temp.c('l1')::uuid, pg_temp.c('l2')::uuid, pg_temp.c('l3')::uuid, pg_temp.c('l4')::uuid)));
select pg_temp.chk('A3 the document total is the sum of its lines, whatever the accounts (7,890)',
  (select sum(amount_paid) from public.expense_claims where id in (pg_temp.c('l1')::uuid, pg_temp.c('l2')::uuid, pg_temp.c('l3')::uuid, pg_temp.c('l4')::uuid)) = 7890);
select pg_temp.put('a4', (select (pg_temp.save17(pg_temp.c('l2'), pg_temp.c('cat'), 'Test line fuel', 2100, null, null, '6220')).account_override));
select pg_temp.chk('A4 changing one line''s account changes only that line', pg_temp.c('a4') = '6220' and pg_temp.acct(pg_temp.c('l1')) = '6300' and pg_temp.acct(pg_temp.c('l3')) = '6130');
select pg_temp.put('a5', (select coalesce((pg_temp.save17(pg_temp.c('l4'), pg_temp.c('cat'), 'Test line repair', 3500, null, null, null)).account_override, 'NULL')));
select pg_temp.chk('A5 no account = back to the category''s account', pg_temp.c('a5') = 'NULL' and pg_temp.acct(pg_temp.c('l4')) is null);
select pg_temp.err_like('A6 an account must be a code of digits', format('select pg_temp.save17(null, %L, ''Test bad code'', 10, null, null, ''abc'')', pg_temp.c('cat')), 'EXP_ACCOUNT_CODE%');
select pg_temp.put('a7', (select coalesce((pg_temp.save17(null, pg_temp.c('inv'), 'Test stock line', 75, null, null, '6300')).account_override, 'NULL')));
select pg_temp.chk('A7 a stock line ignores the account: it posts to its product category', pg_temp.c('a7') = 'NULL');
select pg_temp.put('a8', (select (pg_temp.save17(null, pg_temp.c('cat'), 'Test qty line', 1, 2, 50, '6130')).id::text));
select pg_temp.chk('A8 with a quantity: 2 × 50 = 100 and the account is kept',
  (select amount_paid = 100 and quantity = 2 and unit_price = 50 and account_override = '6130' from public.expense_claims where id = pg_temp.c('a8')::uuid));
select pg_temp.put('a9', (select (pg_temp.save17(null, pg_temp.c('cat'), 'Test no account', 40, null, null, '')).id::text));
select pg_temp.chk('A9 an empty account is the same as none', pg_temp.acct(pg_temp.c('a9')) is null);
select pg_temp.chk('A10 the audit log records the account changes',
  (select count(*) from public.expense_events where expense_id = pg_temp.c('l2')::uuid and action = 'account') = 2
  and (select detail ->> 'account_override' from public.expense_events where expense_id = pg_temp.c('l2')::uuid and action = 'account' order by id desc limit 1) = '6220');

-- ================================================================================================ P. posting uses the line's account
select pg_temp.put('post', (public.expense_post_bulk(array[pg_temp.c('l3'), pg_temp.c('l4')]::uuid[], 'test-account-batch')::text));
select pg_temp.chk('P1 a line with an account debits that account in the journal queued for the accounting device',
  (select q.plan -> 0 ->> 'role' = '6130' and q.plan -> 0 ->> 'side' = 'dr' and (q.plan -> 0 ->> 'amount')::numeric = 890
     from public.expense_claims c join public.finance_gl_queue q on q.id = c.gl_queue_id where c.id = pg_temp.c('l3')::uuid), pg_temp.c('post'));
select pg_temp.chk('P2 a line without one debits its category''s account (unchanged behaviour)',
  (select q.plan -> 0 ->> 'role' = (select coalesce(posting_role, account_code) from public.expense_categories where id = pg_temp.c('cat')::uuid)
     from public.expense_claims c join public.finance_gl_queue q on q.id = c.gl_queue_id where c.id = pg_temp.c('l4')::uuid));
select pg_temp.err_like('P3 a posted line cannot be changed through the new save', format('select pg_temp.save17(%L, %L, ''Test line internet'', 890, null, null, ''6300'')', pg_temp.c('l3'), pg_temp.c('cat')), '%Only drafts and rejected%');
select pg_temp.chk('P4 and it keeps its account', pg_temp.acct(pg_temp.c('l3')) = '6130');

-- ================================================================================================ Z. nothing else moved
select pg_temp.chk('Z1 the real expense claims are unchanged', (select md5(string_agg(to_jsonb(c)::text, '|' order by id)) from public.expense_claims c where description not like 'Test %')
  is not distinct from pg_temp.c('claims_fp'));
select pg_temp.chk('Z2 only the two test postings were queued', (select count(*) from public.finance_gl_queue) = pg_temp.c('queue_n')::int + 2);

do $$ declare r text; begin
  select string_agg(case when ok then 'ok   ' else 'FAIL ' end || test || coalesce(' [' || detail || ']', ''), E'\n' order by n) into r from t_res;
  raise exception E'EXPENSE_ACCOUNT_TESTS % of % passed\n%', (select count(*) filter (where ok) from t_res), (select count(*) from t_res), r;
end $$;
