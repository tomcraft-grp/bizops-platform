-- Rolls back 20261214100000_multichannel_access.sql: shop_visible_categories() exactly as before, then the trigger, the new functions, tables and profile columns are dropped.
-- WARNING: members who were still WAITING (or refused) see every product again, because the waiting rule disappears with the column. Look first:
--   select id, display_name, shop_access from public.profiles where shop_access <> 'approved';
-- It refuses while real channel data exists (visits, order sources, acquisition rows that are not the backfill) unless you mean it:
--   set local app.multichannel_down_force = 'on';      (in the same transaction, before this file)
-- The audit rows (auth_audit_logs, action 'shop_access_change') stay. Accounts made by customer-signup stay (they are ordinary members, approved by nobody: see above).
-- Take the app back first (gh-pages before this release), then the Edge Functions customer-signup / customer-admin, then this file.
-- Afterwards delete version 20261214100000 from supabase_migrations.schema_migrations.
do $$ begin
  if coalesce(current_setting('app.multichannel_down_force', true), '') <> 'on' and (
       exists (select 1 from public.customer_attribution where not backfilled) or exists (select 1 from public.shop_order_attribution) or exists (select 1 from public.shop_visits)) then
    raise exception 'Channel data exists (visits / order sources / sign-up sources). Set app.multichannel_down_force = on in this transaction to drop it anyway.';
  end if;
end $$;

create or replace function public.shop_visible_categories() returns text[]
language sql stable security definer set search_path = public as $$
  select case when exists (select 1 from public.shop_member_categories m where m.profile_id = auth.uid()) then
    coalesce((select array_agg(distinct c.code) from public.shop_member_categories m
                join public.product_categories c on (c.id = m.category_id or c.parent_id = m.category_id) and not c.is_group
               where m.profile_id = auth.uid()), '{}'::text[]) end
$$;
revoke all on function public.shop_visible_categories() from public, anon, authenticated;

drop trigger shop_order_attribution_ins on public.shop_orders;
drop function public.shop_order_attribution_ins();
drop function public.shop_admin_order_source(uuid);
drop function public.shop_member_channels();
drop function public.shop_password_changed();
drop function public.shop_must_change_password();
drop function public.customer_signup_allowed(text, text);
drop function public.shop_note_landing(text, text, text, text, text);
drop function public.shop_note_visit(text, text, text, text, text, jsonb);
drop function public.shop_channel_landing(text);
drop function public.shop_channel_host(text);
drop function public.shop_channel_word(text, integer);
drop function public.shop_member_set_access(uuid, text, uuid[], text);
drop table public.shop_order_attribution;
drop table public.shop_visits;
drop table public.customer_attribution;
drop table public.customer_signup_attempts;
drop table public.customer_password_resets;
alter table public.profiles drop column shop_access_at;
alter table public.profiles drop column shop_access;
