-- LINE and Telegram retry jobs: every 10 minutes instead of every minute (owner's choice 2026-12-04, to cut the Supabase log volume).
-- Each pg_cron run writes two Postgres log lines ("starting", "completed") even when nothing is due; the two minute jobs were ~2,880 lines a day each,
-- about half of all the project's logs. A NEW order is not affected: the after-insert trigger on line_outbox / tg_outbox kicks the dispatcher at once,
-- and every kick also sends the failed rows that are due. Only the rare case where that immediate kick itself fails now waits up to 10 minutes (was 1),
-- and retries of failed sends run on the next 10-minute tick (the back-off 1, 2, 5, 15, 60 minutes stays; a row is simply picked up on the next tick).
-- Only the schedule changes: same job names, same commands; cron.schedule with an existing name updates that job in place (same jobid).
-- Rollback: supabase/rollbacks/20261204110000_notify_retry_every_10_min_down.sql (back to every minute).
do $$ begin
  if not exists (select 1 from cron.job where jobname = 'line-dispatch') then raise exception 'the line-dispatch job is missing'; end if;
  if not exists (select 1 from cron.job where jobname = 'tg-dispatch') then raise exception 'the tg-dispatch job is missing'; end if;
  perform cron.schedule('line-dispatch', '*/10 * * * *', 'select public.line_kick()');
  perform cron.schedule('tg-dispatch', '*/10 * * * *', 'select public.tg_kick()');
end $$;
