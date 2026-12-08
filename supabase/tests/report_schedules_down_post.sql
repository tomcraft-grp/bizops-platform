-- After 20261209100000_report_schedules.sql, a schedule that ran, and then the rollback, in ONE transaction that always rolls back: all back as before.
do $$ declare r text := ''; begin
  if to_regclass('public.report_schedules') is not null or to_regclass('public.report_runs') is not null then r := r || 'FAIL a table is left' || E'\n'; end if;
  if exists (select 1 from pg_proc where pronamespace = 'public'::regnamespace and proname like 'report\_%') then r := r || 'FAIL a report_ function is left' || E'\n'; end if;
  if exists (select 1 from cron.job where jobname = 'report-schedule') then r := r || 'FAIL the job is left' || E'\n'; end if;
  if exists (select 1 from public.line_outbox where event = 'report') or exists (select 1 from public.tg_outbox where event = 'report') then r := r || 'FAIL report rows are left in a queue' || E'\n'; end if;
  if (select pg_get_constraintdef(oid) from pg_constraint where conname = 'line_outbox_event_check') like '%report%' then r := r || 'FAIL the LINE event check still takes report' || E'\n'; end if;
  if (select pg_get_constraintdef(oid) from pg_constraint where conname = 'tg_outbox_event_check') like '%report%' then r := r || 'FAIL the Telegram event check still takes report' || E'\n'; end if;
  raise exception E'REPORT_SCHEDULES_DOWN_TESTS %', case when r = '' then 'all back as before' else E'\n' || r end;
end $$;
