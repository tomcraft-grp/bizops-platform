-- Rollback proof for 20261204100000: telegram_down_pre -> migration -> rollback -> this file, ONE transaction that always rolls back.
create temp table t_res (n serial, test text, ok boolean, detail text);
insert into t_res (test, ok) select 'D1 the same public functions (names and arguments) as before', (select md5(string_agg(p.oid::regprocedure::text, ',' order by p.oid::regprocedure::text)) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public') = (select v from t_pre2 where k = 'fns');
insert into t_res (test, ok) select 'D1 every function body identical', (select md5(string_agg(pg_get_functiondef(p.oid), '' order by p.oid::regprocedure::text)) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.prokind = 'f') = (select v from t_pre2 where k = 'bodies');
insert into t_res (test, ok) select 'D2 the same tables and sequences', (select string_agg(relname, ',' order by relname) from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind in ('r', 'S')) = (select v from t_pre2 where k = 'tables');
insert into t_res (test, ok) select 'D3 the same triggers', (select string_agg(tgrelid::regclass::text || '.' || tgname, ',' order by 1) from pg_trigger where not tgisinternal) = (select v from t_pre2 where k = 'triggers');
insert into t_res (test, ok) select 'D4 the same cron jobs', (select string_agg(jobname, ',' order by jobname) from cron.job) = (select v from t_pre2 where k = 'jobs');
insert into t_res (test, ok) select 'D5 no Telegram secret left in Vault', not exists (select 1 from vault.secrets where name like 'tg\_%');
do $$ declare r text; bad int; tot int;
begin
  select count(*) filter (where ok is not true), count(*) into bad, tot from t_res;
  select string_agg(format('%s [%s] %s', case when ok is true then 'PASS' else 'FAIL' end, n, test), E'\n' order by n) into r from t_res;
  raise exception E'TELEGRAM_DOWN % of % passed\n%', tot - bad, tot, r;
end $$;
