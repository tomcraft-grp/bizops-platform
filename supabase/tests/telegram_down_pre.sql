-- Before 20261204100000: what the rollback must restore exactly (a token is saved before the rollback, so the Vault cleanup is proven too).
create temp table t_pre2 (k text primary key, v text);
insert into t_pre2 select 'fns', md5(string_agg(p.oid::regprocedure::text, ',' order by p.oid::regprocedure::text)) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public';
insert into t_pre2 select 'bodies', md5(string_agg(pg_get_functiondef(p.oid), '' order by p.oid::regprocedure::text)) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.prokind = 'f';
insert into t_pre2 select 'tables', string_agg(relname, ',' order by relname) from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind in ('r', 'S');
insert into t_pre2 select 'triggers', string_agg(tgrelid::regclass::text || '.' || tgname, ',' order by 1) from pg_trigger where not tgisinternal;
insert into t_pre2 select 'jobs', string_agg(jobname, ',' order by jobname) from cron.job;
