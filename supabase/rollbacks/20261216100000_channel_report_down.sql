-- Undo 20261216100000_channel_report.sql (Reports → Sales by channel). It added one read-only function and changed nothing else, so this only drops it.
-- Publish the previous app first (the report tab calls this function), then run this and delete version 20261216100000 from supabase_migrations.schema_migrations.
drop function if exists public.shop_channel_report(date, date);
