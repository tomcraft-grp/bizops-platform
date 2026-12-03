-- Before 20261204100000 (sent first, same rolled-back transaction): what Telegram must leave exactly as it is.
create temp table t_pre (k text primary key, v text);
insert into t_pre select 'line_fns', md5(string_agg(pg_get_functiondef(p.oid), '' order by p.oid::regprocedure::text)) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public' and (proname like 'line\_%' or proname like 'preorder\_%' or proname like 'finance\_%' or proname like 'shop\_%') and p.prokind = 'f';
insert into t_pre select 'line_settings', (select row_to_json(s)::text from public.line_settings s);
insert into t_pre select 'line_outbox', (select count(*)::text from public.line_outbox);
grant select on t_pre to authenticated, service_role;
