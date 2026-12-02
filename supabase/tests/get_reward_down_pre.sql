-- Before 20261203120000: what the rollback must restore exactly.
create temp table t_pre (k text primary key, v text);
insert into t_pre select 'rw_fns', string_agg(proname || '(' || pg_get_function_identity_arguments(p.oid) || ')', ',' order by proname, pg_get_function_identity_arguments(p.oid)) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and proname like 'rw\_%';
insert into t_pre select 'rw_fn_bodies', md5(string_agg(pg_get_functiondef(p.oid), '' order by p.oid::regprocedure::text)) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and proname like 'rw\_%' and p.prokind = 'f';
insert into t_pre select 'rw_tables', string_agg(relname, ',' order by relname) from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind in ('r', 'S') and relname like 'rw\_%';
insert into t_pre select 'ledger_checks', string_agg(conname || '=' || pg_get_constraintdef(oid), ' | ' order by conname) from pg_constraint where conrelid = 'public.rw_points_ledger'::regclass;
insert into t_pre select 'ledger_triggers', string_agg(tgname, ',' order by tgname) from pg_trigger where tgrelid = 'public.rw_points_ledger'::regclass and not tgisinternal;
insert into t_pre select 'ledger_cols', string_agg(column_name || ':' || data_type, ',' order by ordinal_position) from information_schema.columns where table_schema = 'public' and table_name = 'rw_points_ledger';
insert into t_pre select 'ledger_rows', count(*)::text || '/' || coalesce(sum(points), 0)::text from public.rw_points_ledger;
