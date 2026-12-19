-- Rollback proof for 20261219120000_ar_debtors_credit: migration, then its down file, in ONE transaction that always rolls back (scripts/run-ar-debtors-down-proof.sh).
create temp table t_res (n serial, test text, ok boolean, detail text);
create or replace function pg_temp.chk(p_test text, p_ok boolean, p_detail text default null) returns void language sql as $$ insert into t_res (test, ok, detail) values (p_test, coalesce(p_ok, false), p_detail) $$;
select pg_temp.chk('D1 the new functions are gone', not exists (select 1 from pg_proc where proname in ('ar_debtor_rows', 'ar_debtor_overview', 'ar_debtor_history', 'ar_set_credit_terms', 'ar_link_opening_customer')));
select pg_temp.chk('D2 finance_create_invoice is back to its 6 arguments, runnable by staff, not by anon',
  (select count(*) from pg_proc where proname = 'finance_create_invoice') = 1 and exists (select 1 from pg_proc where proname = 'finance_create_invoice' and pronargs = 6)
  and has_function_privilege('authenticated', 'public.finance_create_invoice(uuid, numeric, date, date, text, text)', 'execute')
  and not has_function_privilege('anon', 'public.finance_create_invoice(uuid, numeric, date, date, text, text)', 'execute')
  and pg_get_functiondef('public.finance_create_invoice(uuid, numeric, date, date, text, text)'::regprocedure) not ilike '%credit%');
select pg_temp.chk('D3 the credit columns and the link column are gone',
  not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'finance_customers' and column_name like 'credit\_%')
  and not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'customers' and column_name = 'finance_customer_id'));
do $$ declare r text; begin
  select string_agg(case when ok then 'ok   ' else 'FAIL ' end || test || coalesce(' [' || detail || ']', ''), E'\n' order by n) into r from t_res;
  raise exception E'AR_DEBTORS_DOWN % of % passed\n%', (select count(*) filter (where ok) from t_res), (select count(*) from t_res), r;
end $$;
