-- Rolls back 20261203120000_get_reward.sql: every new function, table and sequence go and the points ledger gets its two previous check constraints back (verbatim).
-- Refuses once a redemption or a redeem / refund ledger row exists (that history would be lost). Afterwards delete version 20261203120000 from supabase_migrations.schema_migrations.
set local lock_timeout = '3s';
do $$ begin
  if exists (select 1 from public.rw_redemptions) then raise exception 'REFUSING: redemptions exist (the history would be lost)'; end if;
  if exists (select 1 from public.rw_points_ledger where kind in ('redeem', 'refund')) then raise exception 'REFUSING: the points ledger has redeem / refund rows'; end if;
end $$;

drop function public.rw_admin_save_redeem_settings(boolean);
drop function public.rw_admin_set_redemption_status(uuid, text, text, boolean);
drop function public.rw_admin_redemption(uuid);
drop function public.rw_admin_redemptions(text, text, uuid, date, date, integer, integer);
drop function public.rw_admin_save_reward_category(text, jsonb);
drop function public.rw_admin_set_reward_stock(uuid, integer, text);
drop function public.rw_admin_save_reward(uuid, jsonb);
drop function public.rw_admin_reward(uuid);
drop function public.rw_admin_rewards(text, text);
drop function public.rw_admin_reward_overview();
drop function public.rw_redemption_mark_read();
drop function public.rw_my_redemption(uuid);
drop function public.rw_my_redemptions(integer, integer);
drop function public.rw_reward_redeem(uuid, text, integer);
drop function public.rw_reward_catalog();
drop function public.rw_j_time(jsonb, text);
drop function public.rw_j_text(jsonb, text, integer, boolean);
drop function public.rw_new_claim_code();
drop function public.rw_redemption_note(uuid, uuid, text);
drop function public.rw_redemption_json(public.rw_redemptions, boolean);
drop function public.rw_reward_admin_json(public.rw_reward_items);
drop function public.rw_reward_json(public.rw_reward_items, uuid);
drop function public.rw_reward_my_count(uuid, uuid);
drop function public.rw_reward_state(public.rw_reward_items);
drop function public.rw_reward_image_url(text);
drop function public.rw_redeem_on();

drop table public.rw_redemption_notices;
drop table public.rw_redemption_events;
drop table public.rw_redemptions;
drop table public.rw_reward_stock_moves;
drop table public.rw_reward_items;
drop table public.rw_reward_categories;
drop table public.rw_redeem_settings;
drop sequence public.rw_redemption_seq;
drop sequence public.rw_reward_seq;
drop function public.rw_redemptions_guard();
drop function public.rw_reward_items_guard();
drop function public.rw_getreward_no_truncate();

alter table public.rw_points_ledger drop constraint rw_points_ledger_check;
alter table public.rw_points_ledger add constraint rw_points_ledger_check check ((((kind = 'earn'::text) AND (points > 0)) OR ((kind = 'reverse'::text) AND (points < 0)) OR (kind = 'adjust'::text)));
alter table public.rw_points_ledger drop constraint rw_points_ledger_kind_check;
alter table public.rw_points_ledger add constraint rw_points_ledger_kind_check check ((kind = ANY (ARRAY['earn'::text, 'reverse'::text, 'adjust'::text])));
