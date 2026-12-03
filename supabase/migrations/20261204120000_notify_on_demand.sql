-- Scheduled jobs only when there is work (owner's choice 2026-12-04: keep the Supabase log volume under the free-plan limit; every pg_cron run writes two
-- Postgres log lines, "starting" and "completed", even when it finds nothing to do).
--
-- 1. LINE and Telegram retry jobs ("line-dispatch", "tg-dispatch") exist ONLY while a message is unfinished (queued, sending or failed).
--    A new message still goes out at once: the after-insert trigger kicks the dispatcher exactly as before (unchanged). The same insert, a resend, or a
--    send that failed now also ARMS the job (every 10 minutes); each run sends what is due, and when nothing is unfinished any more the job removes itself.
--    With no orders there is no job and no log line; one order costs about one or two runs.
-- 2. The preorder sweep ("preorder-sweep") follows the preorder switch: every 3 hours while preorders are off (it only checks the switch and stops),
--    every 30 minutes while they are on (its reminders have windows of 90 to 120 minutes by default, so 30 minutes never skips one).
--    Switching preorders on or off in Settings changes the schedule at once (trigger on preorder_settings.enabled).
-- Nothing about orders, payments or stock changes. Rollback: supabase/rollbacks/20261204120000_notify_on_demand_down.sql.

-- ------------------------------------------------------------------------------------------------------------------------------------------- LINE
create or replace function public.line_watch() returns void
language plpgsql security definer set search_path = public as $$
begin
  perform public.line_kick();                                                    -- sends what is due (no request when nothing is due)
  if not exists (select 1 from public.line_outbox where status in ('queued', 'sending', 'failed'))
     and exists (select 1 from cron.job where jobname = 'line-dispatch') then
    perform cron.unschedule('line-dispatch');                                    -- nothing unfinished: no more runs, no more log lines
  end if;
end $$;

create or replace function public.line_watch_arm() returns void
language plpgsql security definer set search_path = public as $$
begin
  if exists (select 1 from public.line_outbox where status in ('queued', 'sending', 'failed'))
     and not exists (select 1 from cron.job where jobname = 'line-dispatch') then
    perform cron.schedule('line-dispatch', '*/10 * * * *', 'select public.line_watch()');
  end if;
end $$;

create or replace function public.line_trg_watch_arm() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  begin perform public.line_watch_arm();
  exception when others then raise warning 'LINE retry job not armed: %', sqlerrm; end;   -- never blocks an order or a send
  return null;
end $$;
drop trigger if exists line_outbox_watch_arm on public.line_outbox;
create trigger line_outbox_watch_arm after insert or update of status on public.line_outbox for each statement execute function public.line_trg_watch_arm();

-- ------------------------------------------------------------------------------------------------------------------------------------------- Telegram
create or replace function public.tg_watch() returns void
language plpgsql security definer set search_path = public as $$
begin
  perform public.tg_kick();
  if not exists (select 1 from public.tg_outbox where status in ('queued', 'sending', 'failed'))
     and exists (select 1 from cron.job where jobname = 'tg-dispatch') then
    perform cron.unschedule('tg-dispatch');
  end if;
end $$;

create or replace function public.tg_watch_arm() returns void
language plpgsql security definer set search_path = public as $$
begin
  if exists (select 1 from public.tg_outbox where status in ('queued', 'sending', 'failed'))
     and not exists (select 1 from cron.job where jobname = 'tg-dispatch') then
    perform cron.schedule('tg-dispatch', '*/10 * * * *', 'select public.tg_watch()');
  end if;
end $$;

create or replace function public.tg_trg_watch_arm() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  begin perform public.tg_watch_arm();
  exception when others then raise warning 'Telegram retry job not armed: %', sqlerrm; end;
  return null;
end $$;
drop trigger if exists tg_outbox_watch_arm on public.tg_outbox;
create trigger tg_outbox_watch_arm after insert or update of status on public.tg_outbox for each statement execute function public.tg_trg_watch_arm();

-- ------------------------------------------------------------------------------------------------------------------------------------------- preorder sweep
create or replace function public.preorder_sweep_cadence() returns void
language plpgsql security definer set search_path = public as $$
begin
  perform cron.schedule('preorder-sweep',
    case when coalesce((select enabled from public.preorder_settings where id), false) then '*/30 * * * *' else '0 */3 * * *' end,
    'select public.preorder_sweep()');
end $$;

create or replace function public.preorder_trg_sweep_cadence() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  begin perform public.preorder_sweep_cadence();
  exception when others then raise warning 'preorder sweep schedule not changed: %', sqlerrm; end;   -- never blocks saving the settings
  return null;
end $$;
drop trigger if exists preorder_settings_sweep_cadence on public.preorder_settings;
create trigger preorder_settings_sweep_cadence after insert or update of enabled on public.preorder_settings for each statement execute function public.preorder_trg_sweep_cadence();

-- only the database itself calls these
revoke all on function public.line_watch(), public.line_watch_arm(), public.line_trg_watch_arm(), public.tg_watch(), public.tg_watch_arm(), public.tg_trg_watch_arm(),
  public.preorder_sweep_cadence(), public.preorder_trg_sweep_cadence() from public, anon, authenticated;

-- ------------------------------------------------------------------------------------------------------------------------------------------- the jobs now
do $$ begin
  -- the existing every-10-minute jobs become watch jobs while something is unfinished, and go away when nothing is
  if exists (select 1 from cron.job where jobname = 'line-dispatch') then perform cron.unschedule('line-dispatch'); end if;
  if exists (select 1 from cron.job where jobname = 'tg-dispatch') then perform cron.unschedule('tg-dispatch'); end if;
  perform public.line_watch_arm();
  perform public.tg_watch_arm();
  perform public.preorder_sweep_cadence();
end $$;
