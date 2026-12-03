-- Tests for 20261204110000_notify_retry_every_10_min.sql, run after the migration in ONE transaction that always rolls back (scripts/run-notify-retry-10m-sql-tests.sh).
-- Real data: the live cron jobs before the change were line-dispatch (jobid 1) and tg-dispatch (jobid 35), both '* * * * *', and preorder-sweep (jobid 24) '*/5 * * * *'.
create temp table t_res (n serial, test text, ok boolean, detail text);
create or replace function pg_temp.chk(p_test text, p_ok boolean, p_detail text default null) returns void language sql as $$ insert into t_res (test, ok, detail) values (p_test, coalesce(p_ok, false), p_detail) $$;
create or replace function pg_temp.job(p_name text) returns text language sql as $$ select jobid || ' | ' || schedule || ' | ' || command || ' | ' || active from cron.job where jobname = p_name $$;

select pg_temp.chk('N1 line-dispatch runs every 10 minutes, same job, same command, active', pg_temp.job('line-dispatch') = '1 | */10 * * * * | select public.line_kick() | true', pg_temp.job('line-dispatch'));
select pg_temp.chk('N2 tg-dispatch runs every 10 minutes, same job, same command, active', pg_temp.job('tg-dispatch') = '35 | */10 * * * * | select public.tg_kick() | true', pg_temp.job('tg-dispatch'));
select pg_temp.chk('N3 no duplicate jobs were made', (select count(*) from cron.job where jobname in ('line-dispatch', 'tg-dispatch')) = 2);
select pg_temp.chk('N4 the preorder sweep is untouched', pg_temp.job('preorder-sweep') = '24 | */5 * * * * | select public.preorder_sweep() | true', pg_temp.job('preorder-sweep'));
select pg_temp.chk('N5 a new order still kicks at once: both after-insert triggers are there and enabled',
  (select count(*) from pg_trigger where tgname in ('line_outbox_kick', 'tg_outbox_kick') and tgenabled = 'O') = 2,
  (select string_agg(tgname || ':' || tgenabled::text, ', ') from pg_trigger where tgrelid in ('public.line_outbox'::regclass, 'public.tg_outbox'::regclass) and not tgisinternal));
select pg_temp.chk('N6 no other cron job exists or changed', (select count(*) from cron.job) = 3, (select string_agg(jobname, ', ') from cron.job));

-- the rollback file puts both back to every minute (same jobs)
do $$ begin
  perform cron.schedule('line-dispatch', '* * * * *', 'select public.line_kick()');
  perform cron.schedule('tg-dispatch', '* * * * *', 'select public.tg_kick()');
end $$;
select pg_temp.chk('N7 the rollback restores every minute on the same jobs', pg_temp.job('line-dispatch') = '1 | * * * * * | select public.line_kick() | true' and pg_temp.job('tg-dispatch') = '35 | * * * * * | select public.tg_kick() | true',
  pg_temp.job('line-dispatch') || ' / ' || pg_temp.job('tg-dispatch'));

-- the result
do $$ declare r text; begin
  select string_agg(case when ok then 'ok   ' else 'FAIL ' end || test || coalesce(' [' || detail || ']', ''), E'\n' order by n) into r from t_res;
  raise exception E'NOTIFY_RETRY_10M_TESTS % of % passed\n%', (select count(*) filter (where ok) from t_res), (select count(*) from t_res), r;
end $$;
