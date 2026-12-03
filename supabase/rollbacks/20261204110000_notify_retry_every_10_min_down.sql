-- Rollback of 20261204110000_notify_retry_every_10_min.sql: the LINE and Telegram retry jobs run every minute again. Then delete version 20261204110000
-- from supabase_migrations.schema_migrations.
do $$ begin
  perform cron.schedule('line-dispatch', '* * * * *', 'select public.line_kick()');
  perform cron.schedule('tg-dispatch', '* * * * *', 'select public.tg_kick()');
end $$;
