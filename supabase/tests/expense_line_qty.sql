-- Tests for 20261201100000_expense_line_qty.sql, run after the migration in ONE transaction that always rolls back (scripts/run-expense-qty-sql-tests.sh).
-- Real data: S = a real SUPER_ADMIN (expense admin), E = a real USER given the employee role for the test, a real expense category with an account.
-- Everything written disappears with the rollback.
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
-- save as the current user with the new 16-argument form (today, cash, no VAT, no wallet); p_id null = a new claim
create or replace function pg_temp.save16(p_id text, p_desc text, p_amount numeric, p_qty numeric, p_price numeric) returns public.expense_claims language sql as $$
  select public.expense_save(p_id::uuid, (now() at time zone 'Asia/Bangkok')::date, pg_temp.c('cat')::uuid, p_desc, p_amount, 'none', 'cash', 'Test shop', null, 'T-REF-1', null, null, null, null, p_qty, p_price) $$;
create or replace function pg_temp.save14(p_id text, p_desc text, p_amount numeric) returns public.expense_claims language sql as $$
  select public.expense_save(p_id::uuid, (now() at time zone 'Asia/Bangkok')::date, pg_temp.c('cat')::uuid, p_desc, p_amount, 'none', 'cash', 'Test shop', null, 'T-REF-1', null, null, null, null) $$;
grant execute on all functions in schema pg_temp to authenticated, anon;

select pg_temp.put('S', (select id::text from public.profiles where role = 'SUPER_ADMIN' and status = 'active' order by created_at limit 1));
select pg_temp.put('E', (select id::text from public.profiles p where role = 'USER' and status = 'active' and not exists (select 1 from public.expense_staff_roles r where r.user_id = p.id)
                           and not exists (select 1 from public.finance_staff_roles r where r.user_id = p.id) and not exists (select 1 from public.finance_customers c where c.profile_id = p.id) order by created_at limit 1));
select pg_temp.put('cat', (select id::text from public.expense_categories where active and treatment = 'expense' and account_code is not null order by sort limit 1));
select pg_temp.chk('F0 fixtures: admin, employee, an expense category with an account', (select count(*) from t_ctx where v is not null) = 3, (select string_agg(k || '=' || coalesce(v, 'NULL'), ',') from t_ctx));
select pg_temp.put('claims_fp', (select md5(string_agg(to_jsonb(c)::text, '|' order by id)) from public.expense_claims c));

-- ================================================================================================ M. what the migration did
select pg_temp.chk('M1 quantity and unit price columns exist; every existing claim has neither',
  (select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'expense_claims' and column_name in ('quantity', 'unit_price')) = 2
  and not exists (select 1 from public.expense_claims where quantity is not null or unit_price is not null));
select pg_temp.chk('M2 four expense_save versions (11, 13, 14 and the new 16 arguments)', (select count(*) from pg_proc where proname = 'expense_save' and pronamespace = 'public'::regnamespace) = 4
  and (select array_agg(pronargs order by pronargs) from pg_proc where proname = 'expense_save' and pronamespace = 'public'::regnamespace) = array[11, 13, 14, 16]::smallint[]);
select pg_temp.chk('M3 signed-in users may call the 14- and 16-argument versions, anon may not',
  has_function_privilege('authenticated', 'public.expense_save(uuid, date, uuid, text, numeric, text, text, text, text, text, text, text, uuid, uuid, numeric, numeric)', 'execute')
  and has_function_privilege('authenticated', 'public.expense_save(uuid, date, uuid, text, numeric, text, text, text, text, text, text, text, uuid, uuid)', 'execute')
  and not has_function_privilege('anon', 'public.expense_save(uuid, date, uuid, text, numeric, text, text, text, text, text, text, text, uuid, uuid, numeric, numeric)', 'execute')
  and not has_function_privilege('anon', 'public.expense_save(uuid, date, uuid, text, numeric, text, text, text, text, text, text, text, uuid, uuid)', 'execute'));
select pg_temp.chk('M4 no 16-argument parameter has a default (the live app''s 14-argument call stays unambiguous)',
  (select pronargdefaults from pg_proc where proname = 'expense_save' and pronamespace = 'public'::regnamespace and pronargs = 16) = 0);
select pg_temp.err_like('M5 the table refuses a quantity without a unit price', format('update public.expense_claims set quantity = 1 where id = (select id from public.expense_claims limit 1)'), '%expense_claims_qty_check%');

-- ================================================================================================ Q. quantity × unit price
select pg_temp.as_user(pg_temp.c('S'));
select public.expense_set_role(pg_temp.c('E')::uuid, 'employee');
select pg_temp.as_user(pg_temp.c('E'));
select pg_temp.put('c1', (select (pg_temp.save16(null, 'Test cups', 999, 3, 12.5)).id::text));
select pg_temp.chk('Q1 3 × 12.50: the database computes 37.50 and ignores the amount sent (999); quantity and unit price are kept',
  (select amount_paid = 37.5 and quantity = 3 and unit_price = 12.5 and status = 'draft' and vendor = 'Test shop' and reference_no = 'T-REF-1' from public.expense_claims where id = pg_temp.c('c1')::uuid));
select pg_temp.chk('Q2 rounding to satang: 3 × 0.3333 = 1.00', (select (pg_temp.save16(null, 'Test rounding', 1, 3, 0.3333)).amount_paid) = 1.00);
select pg_temp.chk('Q2b a decimal quantity: 1.5 × 80 = 120', (select (pg_temp.save16(null, 'Test kg', 1, 1.5, 80)).amount_paid) = 120);
select pg_temp.err_like('Q3 a quantity without a unit price is refused', 'select pg_temp.save16(null, ''Test half'', 10, 2, null)', 'EXP_QTY_PAIR%');
select pg_temp.err_like('Q3b a unit price without a quantity is refused', 'select pg_temp.save16(null, ''Test half'', 10, null, 5)', 'EXP_QTY_PAIR%');
select pg_temp.err_like('Q4 a zero quantity is refused', 'select pg_temp.save16(null, ''Test zero'', 10, 0, 5)', 'EXP_QTY:%');
select pg_temp.err_like('Q4b a negative unit price is refused', 'select pg_temp.save16(null, ''Test neg'', 10, 1, -5)', 'EXP_UNIT_PRICE%');
select pg_temp.err_like('Q4c four decimals in the quantity are refused', 'select pg_temp.save16(null, ''Test dec'', 10, 1.2345, 5)', 'EXP_QTY:%3 decimals%');
select pg_temp.err_like('Q4d a price of 0 makes an amount of 0: refused like any zero amount', 'select pg_temp.save16(null, ''Test free'', 10, 2, 0)', '%greater than zero%');
-- (a save and its check are separate statements: a statement does not see what a function it calls has just written)
select pg_temp.put('q5', (select (pg_temp.save16(pg_temp.c('c1'), 'Test cups', 0, 4, 12.5)).amount_paid::text));
select pg_temp.chk('Q5 saving the same claim again with another quantity updates it (no second claim)', pg_temp.c('q5')::numeric = 50
  and (select count(*) from public.expense_claims where description = 'Test cups') = 1 and (select quantity from public.expense_claims where id = pg_temp.c('c1')::uuid) = 4);
select pg_temp.put('q6', (select (pg_temp.save14(pg_temp.c('c1'), 'Test cups', 45)).amount_paid::text));
select pg_temp.chk('Q6 the 14-argument save (live app) clears the quantity and keeps the amount typed', pg_temp.c('q6')::numeric = 45
  and (select quantity is null and unit_price is null from public.expense_claims where id = pg_temp.c('c1')::uuid));
select pg_temp.put('q7', (select (pg_temp.save16(null, 'Test plain', 60, null, null)).id::text));
select pg_temp.chk('Q7 the 16-argument save without quantity behaves like the 14-argument one', pg_temp.c('q7') is not null
  and (select amount_paid = 60 and quantity is null from public.expense_claims where description = 'Test plain'));
select pg_temp.chk('Q8 the audit log has the saves', (select count(*) from public.expense_events where expense_id = pg_temp.c('c1')::uuid) >= 3);

-- a posted claim cannot be changed through the new version either
select pg_temp.put('c2', (select (pg_temp.save16(null, 'Test posted', 0, 2, 50)).id::text));
select pg_temp.as_user(pg_temp.c('S'));
select pg_temp.put('post', (public.expense_post_bulk(array[pg_temp.c('c2')]::uuid[], 'test-qty-batch')::text));
select pg_temp.chk('Q10 a claim with a quantity is approved & posted like any other (its amount 100 is posted)',
  (select status = 'posted' and amount_paid = 100 and quantity = 2 from public.expense_claims where id = pg_temp.c('c2')::uuid), pg_temp.c('post'));
select pg_temp.as_user(pg_temp.c('E'));
select pg_temp.err_like('Q10b a posted claim cannot be changed with the 16-argument save', format('select pg_temp.save16(%L, ''Test posted'', 0, 3, 50)', pg_temp.c('c2')), '%Only drafts and rejected%');
select pg_temp.chk('Q10c and it still has its quantity 2 and amount 100', (select amount_paid = 100 and quantity = 2 from public.expense_claims where id = pg_temp.c('c2')::uuid));

-- ================================================================================================ Z. nothing else moved
select pg_temp.chk('Z1 the real expense claims are unchanged', (select md5(string_agg(to_jsonb(c)::text, '|' order by id)) from public.expense_claims c where description not like 'Test %')
  is not distinct from pg_temp.c('claims_fp'));

do $$ declare r text; begin
  select string_agg(case when ok then 'ok   ' else 'FAIL ' end || test || coalesce(' [' || detail || ']', ''), E'\n' order by n) into r from t_res;
  raise exception E'EXPENSE_QTY_TESTS % of % passed\n%', (select count(*) filter (where ok) from t_res), (select count(*) from t_res), r;
end $$;
