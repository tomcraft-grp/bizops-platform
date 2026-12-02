-- Rollback proof for 20261203120000: pre -> migration -> rollback -> this file, ONE transaction that always rolls back.
create temp table t_res (n serial, test text, ok boolean, detail text);
insert into t_res (test, ok, detail) select 'D1 the same rw_ functions (names and arguments) as before', (select string_agg(proname || '(' || pg_get_function_identity_arguments(p.oid) || ')', ',' order by proname, pg_get_function_identity_arguments(p.oid)) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and proname like 'rw\_%') = (select v from t_pre where k = 'rw_fns'), null;
insert into t_res (test, ok, detail) select 'D1 every remaining rw_ function body identical', (select md5(string_agg(pg_get_functiondef(p.oid), '' order by p.oid::regprocedure::text)) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and proname like 'rw\_%' and p.prokind = 'f') = (select v from t_pre where k = 'rw_fn_bodies'), null;
insert into t_res (test, ok, detail) select 'D2 the same rw_ tables and sequences as before', (select string_agg(relname, ',' order by relname) from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind in ('r', 'S') and relname like 'rw\_%') = (select v from t_pre where k = 'rw_tables'), null;
insert into t_res (test, ok, detail) select 'D3 the ledger constraints are back exactly', (select string_agg(conname || '=' || pg_get_constraintdef(oid), ' | ' order by conname) from pg_constraint where conrelid = 'public.rw_points_ledger'::regclass) = (select v from t_pre where k = 'ledger_checks'),
  (select string_agg(conname || '=' || pg_get_constraintdef(oid), ' | ' order by conname) from pg_constraint where conrelid = 'public.rw_points_ledger'::regclass);
insert into t_res (test, ok, detail) select 'D4 the ledger triggers, columns and rows are untouched', (select string_agg(tgname, ',' order by tgname) from pg_trigger where tgrelid = 'public.rw_points_ledger'::regclass and not tgisinternal) = (select v from t_pre where k = 'ledger_triggers')
  and (select string_agg(column_name || ':' || data_type, ',' order by ordinal_position) from information_schema.columns where table_schema = 'public' and table_name = 'rw_points_ledger') = (select v from t_pre where k = 'ledger_cols')
  and (select count(*)::text || '/' || coalesce(sum(points), 0)::text from public.rw_points_ledger) = (select v from t_pre where k = 'ledger_rows'), null;
do $$ declare r text; bad int; tot int;
begin
  select count(*) filter (where ok is not true), count(*) into bad, tot from t_res;
  select string_agg(format('%s [%s] %s%s', case when ok is true then 'PASS' else 'FAIL' end, n, test, case when ok is true then '' else ' => ' || coalesce(detail, '') end), E'\n' order by n) into r from t_res;
  raise exception E'GET_REWARD_DOWN % of % passed\n%', tot - bad, tot, r;
end $$;
