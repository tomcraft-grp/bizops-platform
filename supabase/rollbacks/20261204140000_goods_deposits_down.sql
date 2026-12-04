-- Rollback of 20261204140000_goods_deposits.sql. DELETES every goods deposit recorded since (export them first if they matter), then the numbering format.
-- Then delete version 20261204140000 from supabase_migrations.schema_migrations.
drop function if exists public.gd_close(uuid, text);
drop function if exists public.gd_my();
drop function if exists public.gd_choices();
drop function if exists public.gd_list(text, text, integer);
drop function if exists public.gd_create(uuid, jsonb, text);
drop function if exists public.gd_view(uuid);
drop table if exists public.goods_deposit_lines;
drop table if exists public.goods_deposits;
delete from public.doc_counters where doc_type = 'GOODS_DEPOSIT';
delete from public.doc_number_formats where doc_type = 'GOODS_DEPOSIT';
