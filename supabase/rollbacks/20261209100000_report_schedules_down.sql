-- Rollback of 20261209100000_report_schedules.sql. DELETES every scheduled report and the history of what was sent (export first if it matters:
-- select * from public.report_schedules; select * from public.report_runs). Queue rows of event 'report' are removed (the old event check refuses them).
-- Then delete version 20261209100000 from supabase_migrations.schema_migrations.
do $$ begin if exists (select 1 from cron.job where jobname = 'report-schedule') then perform cron.unschedule('report-schedule'); end if; end $$;
drop function if exists public.report_send_now(uuid);
drop function if exists public.report_preview(jsonb);
drop function if exists public.report_admin_set_active(uuid, boolean);
drop function if exists public.report_admin_save(jsonb);
drop function if exists public.report_admin_list();
drop function if exists public.report_schedule_json(public.report_schedules);
drop function if exists public.report_require(boolean);
drop trigger if exists report_schedules_cron_arm on public.report_schedules;
drop function if exists public.report_trg_cron_arm();
drop function if exists public.report_cron_arm();
drop function if exists public.report_run_due(timestamptz);
drop function if exists public.report_due_at(public.report_schedules, timestamptz);
drop function if exists public.report_send(uuid, text, timestamptz);
drop function if exists public.report_text(text, text[], jsonb);
drop function if exists public.report_period(text, text, timestamptz);
drop function if exists public.report_when_text(public.report_schedules);
drop function if exists public.report_baht(numeric);
drop function if exists public.report_th_date(date, boolean);
drop table if exists public.report_runs;
drop function if exists public.report_runs_append_only();
drop table if exists public.report_schedules;
delete from public.line_outbox where event = 'report';
delete from public.tg_outbox where event = 'report';
alter table public.line_outbox drop constraint line_outbox_event_check;
alter table public.line_outbox add constraint line_outbox_event_check
  check (event = any (array['order_new', 'slip_new', 'order_status', 'payment_issue', 'customer_notify', 'preorder']));
alter table public.tg_outbox drop constraint tg_outbox_event_check;
alter table public.tg_outbox add constraint tg_outbox_event_check
  check (event = any (array['order_new', 'slip_new', 'order_status', 'payment_issue', 'preorder']));
