-- Rollback of 20261204120000_notify_on_demand.sql: back to fixed schedules (LINE and Telegram every 10 minutes, the preorder sweep every 5 minutes),
-- without the arming triggers. Then delete version 20261204120000 from supabase_migrations.schema_migrations.
drop trigger if exists line_outbox_watch_arm on public.line_outbox;
drop trigger if exists tg_outbox_watch_arm on public.tg_outbox;
drop trigger if exists preorder_settings_sweep_cadence on public.preorder_settings;
do $$ begin
  perform cron.schedule('line-dispatch', '*/10 * * * *', 'select public.line_kick()');
  perform cron.schedule('tg-dispatch', '*/10 * * * *', 'select public.tg_kick()');
  perform cron.schedule('preorder-sweep', '*/5 * * * *', 'select public.preorder_sweep()');
end $$;
drop function if exists public.line_trg_watch_arm(); drop function if exists public.line_watch_arm(); drop function if exists public.line_watch();
drop function if exists public.tg_trg_watch_arm(); drop function if exists public.tg_watch_arm(); drop function if exists public.tg_watch();
drop function if exists public.preorder_trg_sweep_cadence(); drop function if exists public.preorder_sweep_cadence();
