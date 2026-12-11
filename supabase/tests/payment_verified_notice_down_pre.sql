-- Down proof, part 1: a fingerprint of everything 20261212100000 touches, before it. One transaction, always rolled back.
create or replace function pg_temp.fp() returns jsonb language sql as $$ select jsonb_build_object(
  'functions', (select md5(string_agg(p.oid::regprocedure::text || md5(replace(pg_get_functiondef(p.oid), E'\r', '')) || coalesce((select string_agg(x::text, ',' order by x::text) from unnest(p.proacl) x), ''), '|' order by p.oid::regprocedure::text)) from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prokind = 'f'),
  'my_evidence', (select md5(prosrc) from pg_proc where oid = 'public.finance_my_evidence(uuid)'::regprocedure),
  'tables', (select md5(string_agg(c.relname || coalesce(c.relacl::text, '') || c.relrowsecurity, '|' order by c.relname)) from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'v')),
  'constraints', (select md5(string_agg(conrelid::regclass || conname || pg_get_constraintdef(oid), '|' order by conrelid::regclass::text, conname)) from pg_constraint where connamespace = 'public'::regnamespace),
  'indexes', (select md5(string_agg(indexdef, '|' order by indexname)) from pg_indexes where schemaname = 'public'),
  'triggers', (select md5(string_agg(tgrelid::regclass || tgname || pg_get_triggerdef(oid), '|' order by tgrelid::regclass::text, tgname)) from pg_trigger where not tgisinternal),
  'line_events', (select events from public.line_settings where id),
  'outbox', (select count(*) from public.line_outbox), 'evidence', (select md5(string_agg(md5(e::text), '' order by id)) from public.finance_payment_evidence e),
  'receipts', (select md5(string_agg(md5(r::text), '' order by id)) from public.finance_receipts r)) $$;
create temp table t_fp as select pg_temp.fp() as f;
