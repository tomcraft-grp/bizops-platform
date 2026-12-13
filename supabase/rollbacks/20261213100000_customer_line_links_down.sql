-- Rolls back 20261213100000_customer_line_links.sql: the functions and the table are dropped. Nothing else was changed by the migration.
-- WARNING: every customer / LINE relationship and its history is lost. Look (and keep a copy) first:  select * from public.customer_line_links order by linked_at;
-- Orders, invoices, payments, points, customers and LINE members are not touched (the migration never wrote to them). The audit rows (auth_audit_logs, actions
-- customer_line_link / customer_line_unlink / customer_line_pending) stay. The app falls back by itself: cards that carry a LINE id on a device still show "LINE".
-- Afterwards delete version 20261213100000 from supabase_migrations.schema_migrations.
drop function if exists public.customer_line_end(uuid, text);
drop function if exists public.customer_line_set_pending(text, text, text, text, text, boolean);
drop function if exists public.customer_line_link(text, text, text, text, text, uuid, boolean, text);
drop function if exists public.customer_line_sync(text, jsonb);
drop function if exists public.customer_line_history(uuid, text, text);
drop function if exists public.customer_line_overview();
drop function if exists public.customer_line_state(text);
drop function if exists public.customer_line_audit(text, uuid, jsonb);
drop function if exists public.customer_line_check_card(text, text);
drop function if exists public.customer_line_json(public.customer_line_links);
drop table if exists public.customer_line_links;
drop function if exists public.customer_line_links_guard();
