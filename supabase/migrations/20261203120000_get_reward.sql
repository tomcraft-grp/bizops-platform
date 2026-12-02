-- Get Reward: a reward catalogue staff manage and customers buy with the loyalty points they already have. Design: docs/superpowers/specs/2026-12-03-get-reward-design.md.
--
-- What exists (checked on the live project, 2026-12-03): rw_points_ledger (append-only, balance = SUM per profile) is THE balance; rw_settle_profile rewrites every source that is not exactly
-- 'adjust' to what the paid bills say, so redemption rows use source_key 'adjust' (settle never touches them) with two NEW kinds: 'redeem' (points < 0) and 'refund' (points > 0), which the
-- customer's points history shows with their note. rw_points_available (balance minus points held by pending transfers) is the number a redemption may spend. Every points mover takes the
-- per-customer advisory lock hashtextextended('rw:' || profile, 0); so does everything here. Nothing here changes an earning rule, settle, a transfer, a bill or a payment.
--
-- Design
--   * ONE transaction per redemption: customer lock -> replay check by key -> reward row FOR UPDATE -> checks (switch, active, dates, stock, per-customer limit, the price the customer saw,
--     available points) -> ledger row -> stock_used + 1 (with a stock move) -> redemption -> timeline row -> notice -> audit. Any error rolls all of it back.
--   * Lock order everywhere: (redemption row) -> customer lock -> reward row. Two customers on the last item: the second waits for the reward row and then sees none left.
--   * stock_used <= stock_total is a TABLE check: stock can never go negative even through a faulty function. stock_total null = unlimited.
--   * Reject (from pending) and cancel (from any open status) refund the points with one 'refund' ledger row and give the stock back (staff may keep it out) in the same transaction.
--     A finished redemption never changes (guard trigger), so a second refund is impossible; asking for the status it already has is a replay.
--   * Notices (rw_redemption_notices) are written in an exception-safe block: a notice that fails or repeats never changes a point.
--   * Ships DARK: rw_redeem_settings.enabled defaults to false (and the rewards master switch must be on too). History stays readable when it is off; staff can still finish redemptions.
--   * Every table has RLS and no grant: clients only reach them through the SECURITY DEFINER functions below, which check the caller again.
-- Rollback: supabase/rollbacks/20261203120000_get_reward_down.sql (refuses once a redemption exists).

set local lock_timeout = '3s';                                                     -- the ledger is touched by payment triggers: never wait long for it, retry at a quiet moment instead

-- 1 ledger kinds ------------------------------------------------------------------------------------------------------------------------------------------
alter table public.rw_points_ledger drop constraint rw_points_ledger_kind_check;
alter table public.rw_points_ledger add constraint rw_points_ledger_kind_check check (kind in ('earn', 'reverse', 'adjust', 'redeem', 'refund'));
alter table public.rw_points_ledger drop constraint rw_points_ledger_check;
alter table public.rw_points_ledger add constraint rw_points_ledger_check check ((kind = 'earn' and points > 0) or (kind = 'reverse' and points < 0) or kind = 'adjust'
  or (kind = 'redeem' and points < 0 and source_key = 'adjust') or (kind = 'refund' and points > 0 and source_key = 'adjust'));

-- 2 settings ------------------------------------------------------------------------------------------------------------------------------------------------
create table public.rw_redeem_settings (
  id boolean primary key default true check (id),
  enabled boolean not null default false,
  updated_by uuid, updated_at timestamptz not null default now()
);
insert into public.rw_redeem_settings (id) values (true);

-- 3 categories (the seven of the brief are starting configuration; staff add, rename, hide) --------------------------------------------------------------------
create table public.rw_reward_categories (
  code text primary key check (code ~ '^[a-z0-9_]{2,30}$'),
  name_th text not null check (length(btrim(name_th)) between 1 and 60),
  name_en text not null check (length(btrim(name_en)) between 1 and 60),
  sort_order integer not null default 100,
  active boolean not null default true,
  created_at timestamptz not null default now(), updated_by uuid, updated_at timestamptz not null default now()
);
insert into public.rw_reward_categories (code, name_th, name_en, sort_order) values
  ('product', 'สินค้า', 'Product', 10), ('merchandise', 'ของที่ระลึก', 'Merchandise', 20), ('coupon', 'คูปอง', 'Coupon', 30), ('gift', 'ของขวัญ', 'Gift', 40),
  ('discount', 'ส่วนลด', 'Discount', 50), ('special', 'รางวัลพิเศษ', 'Special reward', 60), ('other', 'อื่น ๆ', 'Other', 90);

-- 4 rewards ---------------------------------------------------------------------------------------------------------------------------------------------------
create sequence public.rw_reward_seq;
create table public.rw_reward_items (
  id uuid primary key default gen_random_uuid(),
  reward_code text not null unique,
  name text not null check (length(btrim(name)) between 1 and 120),
  description text check (description is null or length(description) <= 2000),
  image_path text check (image_path is null or image_path ~ '^rewards/[A-Za-z0-9._-]+\.(webp|png|jpg)$'),
  category_code text not null references public.rw_reward_categories (code) on update cascade on delete restrict,
  reward_type text not null check (reward_type in ('physical_product', 'free_product', 'merchandise_gift', 'discount_coupon', 'special_promotion', 'custom')),
  points_required integer not null check (points_required between 1 and 1000000),
  stock_total integer check (stock_total is null or stock_total between 0 and 1000000),
  stock_used integer not null default 0 check (stock_used >= 0),
  max_per_customer integer check (max_per_customer is null or max_per_customer between 1 and 1000),
  starts_at timestamptz, ends_at timestamptz,
  status text not null default 'draft' check (status in ('draft', 'active', 'inactive')),
  instructions text check (instructions is null or length(instructions) <= 2000),
  sku_code text,                                                                    -- informational link to a product; product stock lives per device and is never moved from here
  sort_order integer not null default 100,
  created_by uuid, created_at timestamptz not null default now(), updated_by uuid, updated_at timestamptz not null default now(),
  check (stock_total is null or stock_used <= stock_total),
  check (ends_at is null or starts_at is null or ends_at > starts_at)
);
create index rw_reward_items_status_idx on public.rw_reward_items (status, sort_order);

create table public.rw_reward_stock_moves (
  id bigint generated always as identity primary key,
  reward_id uuid not null references public.rw_reward_items (id) on delete restrict,
  kind text not null check (kind in ('create', 'set_total', 'redeem', 'restore')),
  total_before integer, total_after integer,                                       -- null = unlimited
  used_before integer not null, used_after integer not null,
  redemption_id uuid,
  reason text,
  actor uuid default auth.uid(), at timestamptz not null default now()
);
create index rw_reward_stock_moves_reward_idx on public.rw_reward_stock_moves (reward_id, id desc);

-- 5 redemptions -------------------------------------------------------------------------------------------------------------------------------------------------
create sequence public.rw_redemption_seq;
create table public.rw_redemptions (
  id uuid primary key default gen_random_uuid(),
  redemption_no text not null unique,
  profile_id uuid not null references public.profiles (id) on delete restrict,
  reward_id uuid not null references public.rw_reward_items (id) on delete restrict,
  points integer not null check (points > 0),
  reward_name text not null, reward_type text not null, image_path text, instructions text,   -- what the customer redeemed, as it was at that moment
  claim_code text not null unique check (claim_code ~ '^[A-HJ-NP-Z2-9]{8}$'),
  status text not null default 'pending' check (status in ('pending', 'approved', 'preparing', 'ready', 'completed', 'rejected', 'cancelled')),
  idempotency_key text not null check (length(idempotency_key) between 8 and 80),
  redeem_ledger_id bigint not null references public.rw_points_ledger (id) on delete restrict,
  refund_ledger_id bigint references public.rw_points_ledger (id) on delete restrict,
  balance_before integer not null,
  stock_restored boolean not null default false,
  decision_reason text,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(), updated_by uuid, completed_at timestamptz,
  unique (profile_id, idempotency_key),
  check ((status in ('rejected', 'cancelled')) = (refund_ledger_id is not null))
);
create index rw_redemptions_profile_idx on public.rw_redemptions (profile_id, created_at desc);
create index rw_redemptions_reward_idx on public.rw_redemptions (reward_id, profile_id) where status not in ('rejected', 'cancelled');
create index rw_redemptions_status_idx on public.rw_redemptions (status, created_at desc);

create table public.rw_redemption_events (
  id bigint generated always as identity primary key,
  redemption_id uuid not null references public.rw_redemptions (id) on delete restrict,
  from_status text, to_status text not null,
  note text,
  actor uuid default auth.uid(), at timestamptz not null default now()
);
create index rw_redemption_events_idx on public.rw_redemption_events (redemption_id, id);

create table public.rw_redemption_notices (
  id bigint generated always as identity primary key,
  profile_id uuid not null references public.profiles (id) on delete restrict,
  redemption_id uuid not null references public.rw_redemptions (id) on delete restrict,
  kind text not null check (kind in ('redeemed', 'approved', 'ready', 'completed', 'rejected', 'cancelled')),
  created_at timestamptz not null default now(), read_at timestamptz,
  unique (redemption_id, kind)
);
create index rw_redemption_notices_profile_idx on public.rw_redemption_notices (profile_id, created_at desc);

-- guards: what happened is never rewritten
create or replace function public.rw_redemptions_guard() returns trigger language plpgsql set search_path = public as $$
begin
  if tg_op = 'DELETE' then raise exception 'A redemption is never deleted'; end if;
  if new.id is distinct from old.id or new.redemption_no is distinct from old.redemption_no or new.profile_id is distinct from old.profile_id or new.reward_id is distinct from old.reward_id
     or new.points is distinct from old.points or new.idempotency_key is distinct from old.idempotency_key or new.claim_code is distinct from old.claim_code
     or new.redeem_ledger_id is distinct from old.redeem_ledger_id or new.created_at is distinct from old.created_at or new.balance_before is distinct from old.balance_before
     or new.reward_name is distinct from old.reward_name or new.reward_type is distinct from old.reward_type or new.image_path is distinct from old.image_path or new.instructions is distinct from old.instructions then
    raise exception 'The customer, the reward, the points and the codes of a redemption cannot be changed'; end if;
  if old.status in ('completed', 'rejected', 'cancelled') then raise exception 'This redemption is already %', old.status; end if;
  if old.refund_ledger_id is not null and new.refund_ledger_id is distinct from old.refund_ledger_id then raise exception 'A redemption is refunded once'; end if;
  return new;
end $$;
create trigger rw_redemptions_guard before update or delete on public.rw_redemptions for each row execute function public.rw_redemptions_guard();
create or replace function public.rw_getreward_no_truncate() returns trigger language plpgsql as $$ begin raise exception 'Reward history is never truncated'; end $$;
create trigger rw_redemptions_no_truncate before truncate on public.rw_redemptions for each statement execute function public.rw_getreward_no_truncate();
create trigger rw_redemption_events_guard before update or delete on public.rw_redemption_events for each row execute function public.rw_no_change();
create trigger rw_redemption_events_no_truncate before truncate on public.rw_redemption_events for each statement execute function public.rw_getreward_no_truncate();
create trigger rw_reward_stock_moves_guard before update or delete on public.rw_reward_stock_moves for each row execute function public.rw_no_change();
create trigger rw_reward_stock_moves_no_truncate before truncate on public.rw_reward_stock_moves for each statement execute function public.rw_getreward_no_truncate();
create or replace function public.rw_reward_items_guard() returns trigger language plpgsql set search_path = public as $$
begin
  if tg_op = 'DELETE' then raise exception 'A reward is never deleted: switch it off instead'; end if;
  if new.reward_code is distinct from old.reward_code or new.created_at is distinct from old.created_at then raise exception 'The code of a reward cannot be changed'; end if;
  return new;
end $$;
create trigger rw_reward_items_guard before update or delete on public.rw_reward_items for each row execute function public.rw_reward_items_guard();

alter table public.rw_redeem_settings enable row level security;
alter table public.rw_reward_categories enable row level security;
alter table public.rw_reward_items enable row level security;
alter table public.rw_reward_stock_moves enable row level security;
alter table public.rw_redemptions enable row level security;
alter table public.rw_redemption_events enable row level security;
alter table public.rw_redemption_notices enable row level security;
revoke all on public.rw_redeem_settings, public.rw_reward_categories, public.rw_reward_items, public.rw_reward_stock_moves, public.rw_redemptions, public.rw_redemption_events,
  public.rw_redemption_notices from public, anon, authenticated;
revoke all on sequence public.rw_reward_seq, public.rw_redemption_seq from public, anon, authenticated;

-- 6 helpers (internal) ------------------------------------------------------------------------------------------------------------------------------------------
create or replace function public.rw_redeem_on() returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select enabled from public.rw_settings where id), false) and coalesce((select enabled from public.rw_redeem_settings where id), false) $$;

create or replace function public.rw_reward_image_url(p_path text) returns text language sql stable security definer set search_path = public as $$
  select case when p_path is null then null else (select image_base_url from public.shop_settings where id) || p_path end $$;

-- 'available' | 'sold_out' | 'not_started' | 'expired' | 'off' (as the customer sees it; points are the customer's own business)
create or replace function public.rw_reward_state(r public.rw_reward_items) returns text language sql stable set search_path = public as $$
  select case when r.status <> 'active' then 'off' when r.starts_at is not null and r.starts_at > now() then 'not_started' when r.ends_at is not null and r.ends_at <= now() then 'expired'
              when r.stock_total is not null and r.stock_used >= r.stock_total then 'sold_out' else 'available' end $$;

create or replace function public.rw_reward_my_count(p_reward uuid, p_profile uuid) returns integer language sql stable security definer set search_path = public as $$
  select count(*)::integer from public.rw_redemptions where reward_id = p_reward and profile_id = p_profile and status not in ('rejected', 'cancelled') $$;

create or replace function public.rw_reward_json(r public.rw_reward_items, p_profile uuid) returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_mine integer := case when p_profile is null then 0 else public.rw_reward_my_count(r.id, p_profile) end;
begin
  return jsonb_build_object('id', r.id, 'code', r.reward_code, 'name', r.name, 'description', r.description, 'image_url', public.rw_reward_image_url(r.image_path),
    'category', r.category_code, 'type', r.reward_type, 'points', r.points_required, 'unlimited', r.stock_total is null,
    'stock_left', case when r.stock_total is null then null else greatest(r.stock_total - r.stock_used, 0) end,
    'max_per_customer', r.max_per_customer, 'my_count', v_mine, 'starts_at', r.starts_at, 'ends_at', r.ends_at, 'instructions', r.instructions,
    'state', case when public.rw_reward_state(r) = 'available' and r.max_per_customer is not null and v_mine >= r.max_per_customer then 'limit_reached' else public.rw_reward_state(r) end);
end $$;

create or replace function public.rw_reward_admin_json(r public.rw_reward_items) returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  return jsonb_build_object('id', r.id, 'code', r.reward_code, 'name', r.name, 'description', r.description, 'image_path', r.image_path, 'image_url', public.rw_reward_image_url(r.image_path),
    'category', r.category_code, 'type', r.reward_type, 'points', r.points_required, 'stock_total', r.stock_total, 'stock_used', r.stock_used,
    'stock_left', case when r.stock_total is null then null else greatest(r.stock_total - r.stock_used, 0) end, 'max_per_customer', r.max_per_customer,
    'starts_at', r.starts_at, 'ends_at', r.ends_at, 'status', r.status, 'state', public.rw_reward_state(r), 'instructions', r.instructions, 'sku_code', r.sku_code, 'sort_order', r.sort_order,
    'created_at', r.created_at, 'updated_at', r.updated_at,
    'redeemed', (select count(*) from public.rw_redemptions d where d.reward_id = r.id and d.status not in ('rejected', 'cancelled')),
    'open', (select count(*) from public.rw_redemptions d where d.reward_id = r.id and d.status in ('pending', 'approved', 'preparing', 'ready')));
end $$;

create or replace function public.rw_redemption_json(d public.rw_redemptions, p_staff boolean) returns jsonb language plpgsql stable security definer set search_path = public as $$
declare j jsonb;
begin
  j := jsonb_build_object('id', d.id, 'redemption_no', d.redemption_no, 'status', d.status, 'points', d.points, 'claim_code', d.claim_code, 'created_at', d.created_at, 'updated_at', d.updated_at,
    'completed_at', d.completed_at, 'reason', d.decision_reason, 'refunded', d.refund_ledger_id is not null,
    'reward', jsonb_build_object('id', d.reward_id, 'name', d.reward_name, 'type', d.reward_type, 'image_url', public.rw_reward_image_url(d.image_path), 'instructions', d.instructions));
  if p_staff then
    j := j || jsonb_build_object('customer', (select jsonb_build_object('id', p.id, 'name', public.rw_person_name(p.id), 'phone', p.phone,
                                                  'member_code', public.rw_fmt_member_code((select code from public.rw_members m where m.profile_id = p.id))) from public.profiles p where p.id = d.profile_id),
      'redeem_ledger_id', d.redeem_ledger_id, 'refund_ledger_id', d.refund_ledger_id, 'balance_before', d.balance_before, 'stock_restored', d.stock_restored,
      'reward_code', (select reward_code from public.rw_reward_items where id = d.reward_id));
  end if;
  return j;
end $$;

-- a notice is a convenience: any failure here is swallowed, and a repeat is ignored by the unique key
create or replace function public.rw_redemption_note(p_redemption uuid, p_profile uuid, p_kind text) returns void language plpgsql security definer set search_path = public as $$
begin
  begin
    insert into public.rw_redemption_notices (profile_id, redemption_id, kind) values (p_profile, p_redemption, p_kind) on conflict (redemption_id, kind) do nothing;
  exception when others then
    begin perform public.rw_log('redeem.notice_error', 'redemption', p_redemption::text, p_profile, null, jsonb_build_object('kind', p_kind, 'sqlstate', sqlstate)); exception when others then null; end;
  end;
end $$;

create or replace function public.rw_new_claim_code() returns text language plpgsql volatile security definer set search_path = public as $$
declare c text; n integer := 0;
begin
  loop
    c := public.rw_new_member_code(); n := n + 1;                                  -- 8 characters, no I/O/0/1 (32^8)
    if not exists (select 1 from public.rw_redemptions where claim_code = c) then return c; end if;
    if n >= 20 then raise exception 'Could not make a claim code, try again'; end if;
  end loop;
end $$;

-- strict readers for the staff patch
create or replace function public.rw_j_text(p jsonb, p_field text, p_max integer, p_required boolean) returns text language plpgsql immutable set search_path = public as $$
declare v text;
begin
  if p is null or jsonb_typeof(p) = 'null' then
    if p_required then raise exception 'BAD_VALUE: % is required', p_field; end if; return null; end if;
  if jsonb_typeof(p) <> 'string' then raise exception 'BAD_VALUE: % must be text', p_field; end if;
  v := nullif(btrim(p #>> '{}'), '');
  if v is null and p_required then raise exception 'BAD_VALUE: % is required', p_field; end if;
  if v is not null and length(v) > p_max then raise exception 'BAD_VALUE: % is longer than % characters', p_field, p_max; end if;
  return v;
end $$;
create or replace function public.rw_j_time(p jsonb, p_field text) returns timestamptz language plpgsql stable set search_path = public as $$
begin
  if p is null or jsonb_typeof(p) = 'null' then return null; end if;
  if jsonb_typeof(p) <> 'string' then raise exception 'BAD_VALUE: % must be a date and time', p_field; end if;
  begin return (p #>> '{}')::timestamptz; exception when others then raise exception 'BAD_VALUE: % must be a date and time', p_field; end;
end $$;

revoke all on function public.rw_redeem_on(), public.rw_reward_image_url(text), public.rw_reward_state(public.rw_reward_items), public.rw_reward_my_count(uuid, uuid),
  public.rw_reward_json(public.rw_reward_items, uuid), public.rw_reward_admin_json(public.rw_reward_items), public.rw_redemption_json(public.rw_redemptions, boolean),
  public.rw_redemption_note(uuid, uuid, text), public.rw_new_claim_code(), public.rw_j_text(jsonb, text, integer, boolean), public.rw_j_time(jsonb, text),
  public.rw_redemptions_guard(), public.rw_reward_items_guard(), public.rw_getreward_no_truncate() from public, anon, authenticated;

-- 7 customer functions -------------------------------------------------------------------------------------------------------------------------------------------
-- everything the Get Reward screen needs in one call
create or replace function public.rw_reward_catalog() returns jsonb language plpgsql security definer set search_path = public as $$
declare uid uuid; v_bal integer; v_res integer;
begin
  uid := public.shop_require_user();
  if not public.rw_redeem_on() then return jsonb_build_object('enabled', false); end if;
  v_bal := public.rw_points_balance(uid); v_res := public.rw_points_reserved(uid);
  return jsonb_build_object('enabled', true, 'balance', v_bal, 'reserved', v_res, 'available', v_bal - v_res,
    'categories', coalesce((select jsonb_agg(jsonb_build_object('code', c.code, 'name_th', c.name_th, 'name_en', c.name_en) order by c.sort_order, c.code)
                              from public.rw_reward_categories c where c.active and exists (select 1 from public.rw_reward_items r where r.category_code = c.code and public.rw_reward_state(r) in ('available', 'sold_out'))), '[]'::jsonb),
    'rewards', coalesce((select jsonb_agg(public.rw_reward_json(r, uid) order by r.sort_order, r.points_required, r.created_at)
                           from public.rw_reward_items r where public.rw_reward_state(r) in ('available', 'sold_out')), '[]'::jsonb),
    'open', (select count(*) from public.rw_redemptions where profile_id = uid and status in ('pending', 'approved', 'preparing', 'ready')),
    'unread', (select count(*) from public.rw_redemption_notices where profile_id = uid and read_at is null));
end $$;

-- the customer confirmed. Everything or nothing; the same key again returns the same redemption.
create or replace function public.rw_reward_redeem(p_reward uuid, p_key text, p_expected_points integer) returns jsonb language plpgsql security definer set search_path = public as $$
declare uid uuid; r public.rw_reward_items; d public.rw_redemptions; v_bal integer; v_res integer; v_led bigint; v_mine integer;
begin
  uid := public.shop_require_user();
  if not public.rw_redeem_on() then raise exception 'REDEEM_OFF: rewards cannot be redeemed right now'; end if;
  if p_key is null or p_key !~ '^[A-Za-z0-9_-]{8,80}$' then raise exception 'INVALID_KEY' using errcode = '22023'; end if;
  perform pg_advisory_xact_lock(hashtextextended('rw:' || uid::text, 0));
  select * into d from public.rw_redemptions where profile_id = uid and idempotency_key = p_key;
  if found then
    if d.reward_id is distinct from p_reward then raise exception 'KEY_REUSED' using errcode = '23505'; end if;
    return public.rw_redemption_json(d, false) || jsonb_build_object('replay', true, 'available', public.rw_points_available(uid));
  end if;
  select * into r from public.rw_reward_items where id = p_reward for update;
  if not found or r.status <> 'active' then raise exception 'REWARD_UNAVAILABLE: this reward is not available'; end if;
  if r.starts_at is not null and r.starts_at > now() then raise exception 'REWARD_NOT_STARTED: this reward opens on %', to_char(r.starts_at at time zone 'Asia/Bangkok', 'DD/MM/YYYY HH24:MI'); end if;
  if r.ends_at is not null and r.ends_at <= now() then raise exception 'REWARD_EXPIRED: this reward has ended'; end if;
  if r.stock_total is not null and r.stock_used >= r.stock_total then raise exception 'OUT_OF_STOCK: this reward is sold out'; end if;
  v_mine := public.rw_reward_my_count(r.id, uid);
  if r.max_per_customer is not null and v_mine >= r.max_per_customer then raise exception 'LIMIT_REACHED: % per customer', r.max_per_customer using detail = r.max_per_customer::text; end if;
  if p_expected_points is distinct from r.points_required then raise exception 'POINTS_CHANGED: this reward now needs % points', r.points_required using detail = r.points_required::text; end if;
  v_bal := public.rw_points_balance(uid); v_res := public.rw_points_reserved(uid);
  if v_bal - v_res < r.points_required then
    raise exception 'INSUFFICIENT_POINTS: % more points needed (available %)', r.points_required - (v_bal - v_res), greatest(v_bal - v_res, 0) using detail = (r.points_required - (v_bal - v_res))::text; end if;
  insert into public.rw_points_ledger (profile_id, points, kind, source_key, note, created_by)
    values (uid, -r.points_required, 'redeem', 'adjust', left(r.name, 200), uid) returning id into v_led;
  update public.rw_reward_items set stock_used = stock_used + 1 where id = r.id;
  insert into public.rw_redemptions (redemption_no, profile_id, reward_id, points, reward_name, reward_type, image_path, instructions, claim_code, idempotency_key, redeem_ledger_id, balance_before, updated_by)
    values ('RD-' || lpad(nextval('public.rw_redemption_seq')::text, 6, '0'), uid, r.id, r.points_required, r.name, r.reward_type, r.image_path, r.instructions, public.rw_new_claim_code(), p_key, v_led, v_bal, uid)
    returning * into d;
  insert into public.rw_reward_stock_moves (reward_id, kind, total_before, total_after, used_before, used_after, redemption_id)
    values (r.id, 'redeem', r.stock_total, r.stock_total, r.stock_used, r.stock_used + 1, d.id);
  insert into public.rw_redemption_events (redemption_id, from_status, to_status) values (d.id, null, 'pending');
  perform public.rw_log('redeem.create', 'redemption', d.id::text, uid, null, jsonb_build_object('redemption_no', d.redemption_no, 'reward', r.reward_code, 'points', r.points_required,
    'balance_before', v_bal, 'reserved', v_res, 'ledger_id', v_led));
  perform public.rw_redemption_note(d.id, uid, 'redeemed');
  return public.rw_redemption_json(d, false) || jsonb_build_object('replay', false, 'available', v_bal - v_res - r.points_required);
end $$;

create or replace function public.rw_my_redemptions(p_limit integer default 30, p_offset integer default 0) returns jsonb language plpgsql stable security definer set search_path = public as $$
declare uid uuid := public.shop_require_user();
begin
  return jsonb_build_object('total', (select count(*) from public.rw_redemptions where profile_id = uid),
    'items', coalesce((select jsonb_agg(public.rw_redemption_json(x, false) order by x.created_at desc, x.redemption_no desc) from
       (select * from public.rw_redemptions where profile_id = uid order by created_at desc, redemption_no desc limit least(greatest(coalesce(p_limit, 30), 1), 100) offset greatest(coalesce(p_offset, 0), 0)) x), '[]'::jsonb));
end $$;

-- one of the customer's own redemptions with its timeline (staff notes stay with staff; a reason for a rejection or cancellation is shown)
create or replace function public.rw_my_redemption(p_id uuid) returns jsonb language plpgsql stable security definer set search_path = public as $$
declare uid uuid := public.shop_require_user(); d public.rw_redemptions;
begin
  select * into d from public.rw_redemptions where id = p_id and profile_id = uid;
  if not found then raise exception 'NOT_FOUND: redemption' using errcode = '42501'; end if;
  return public.rw_redemption_json(d, false) || jsonb_build_object('timeline', coalesce((select jsonb_agg(jsonb_build_object('status', e.to_status, 'at', e.at) order by e.id)
                                                                                         from public.rw_redemption_events e where e.redemption_id = d.id), '[]'::jsonb));
end $$;

create or replace function public.rw_redemption_mark_read() returns integer language plpgsql security definer set search_path = public as $$
declare uid uuid := public.shop_require_user(); n integer;
begin
  update public.rw_redemption_notices set read_at = now() where profile_id = uid and read_at is null;
  get diagnostics n = row_count;
  return n;
end $$;

-- 8 staff -------------------------------------------------------------------------------------------------------------------------------------------------------
create or replace function public.rw_admin_reward_overview() returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  perform public.rw_require_staff('see the reward catalogue');
  return jsonb_build_object(
    'settings', jsonb_build_object('enabled', (select enabled from public.rw_redeem_settings where id), 'rewards_enabled', coalesce((select enabled from public.rw_settings where id), false)),
    'counts', (select jsonb_build_object('total', count(*), 'active', count(*) filter (where status = 'active'), 'inactive', count(*) filter (where status = 'inactive'),
                 'draft', count(*) filter (where status = 'draft'), 'out_of_stock', count(*) filter (where stock_total is not null and stock_used >= stock_total),
                 'expired', count(*) filter (where ends_at is not null and ends_at <= now())) from public.rw_reward_items)
             || (select jsonb_build_object('redemptions', count(*), 'pending', count(*) filter (where status = 'pending'),
                 'open', count(*) filter (where status in ('pending', 'approved', 'preparing', 'ready')), 'completed', count(*) filter (where status = 'completed'),
                 'points_used', coalesce(sum(points) filter (where status not in ('rejected', 'cancelled')), 0)) from public.rw_redemptions),
    'categories', coalesce((select jsonb_agg(jsonb_build_object('code', c.code, 'name_th', c.name_th, 'name_en', c.name_en, 'sort_order', c.sort_order, 'active', c.active,
                              'rewards', (select count(*) from public.rw_reward_items r where r.category_code = c.code)) order by c.sort_order, c.code) from public.rw_reward_categories c), '[]'::jsonb));
end $$;

-- p_filter: all | active | inactive | draft | out_of_stock | expired
create or replace function public.rw_admin_rewards(p_filter text default 'all', p_search text default null) returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_q text := nullif(btrim(coalesce(p_search, '')), '');
begin
  perform public.rw_require_staff('see the reward catalogue');
  return coalesce((select jsonb_agg(public.rw_reward_admin_json(r) order by r.sort_order, r.created_at desc) from public.rw_reward_items r
    where (coalesce(p_filter, 'all') = 'all' or (p_filter in ('active', 'inactive', 'draft') and r.status = p_filter)
           or (p_filter = 'out_of_stock' and r.stock_total is not null and r.stock_used >= r.stock_total) or (p_filter = 'expired' and r.ends_at is not null and r.ends_at <= now()))
      and (v_q is null or r.name ilike '%' || v_q || '%' or r.reward_code ilike '%' || v_q || '%')), '[]'::jsonb);
end $$;

create or replace function public.rw_admin_reward(p_id uuid) returns jsonb language plpgsql stable security definer set search_path = public as $$
declare r public.rw_reward_items;
begin
  perform public.rw_require_staff('see a reward');
  select * into r from public.rw_reward_items where id = p_id;
  if not found then raise exception 'NOT_FOUND: reward'; end if;
  return public.rw_reward_admin_json(r) || jsonb_build_object('moves', coalesce((select jsonb_agg(jsonb_build_object('id', m.id, 'kind', m.kind, 'total_before', m.total_before, 'total_after', m.total_after,
      'used_before', m.used_before, 'used_after', m.used_after, 'reason', m.reason, 'at', m.at, 'by', public.rw_person_name(m.actor),
      'redemption_no', (select redemption_no from public.rw_redemptions d where d.id = m.redemption_id)) order by m.id desc)
    from (select * from public.rw_reward_stock_moves where reward_id = p_id order by id desc limit 100) m), '[]'::jsonb));
end $$;

-- create (p_id null) or change a reward. The stock of an existing reward changes only through rw_admin_set_reward_stock (with a reason).
create or replace function public.rw_admin_save_reward(p_id uuid, p_patch jsonb) returns jsonb language plpgsql security definer set search_path = public as $$
declare r public.rw_reward_items; k text; v_new boolean := p_id is null;
        allowed text[] := array['name', 'description', 'image_path', 'category', 'type', 'points', 'stock_total', 'max_per_customer', 'starts_at', 'ends_at', 'status', 'instructions', 'sku_code', 'sort_order'];
begin
  perform public.rw_require_staff('change rewards');
  if p_patch is null or jsonb_typeof(p_patch) <> 'object' then raise exception 'BAD_VALUE: nothing to save'; end if;
  for k in select jsonb_object_keys(p_patch) loop if not k = any (allowed) then raise exception 'BAD_FIELD: % cannot be changed here', k; end if; end loop;
  if v_new then
    r.id := gen_random_uuid(); r.status := 'draft'; r.stock_used := 0; r.sort_order := 100; r.category_code := 'other'; r.reward_type := 'custom';
    if not (p_patch ? 'name') or not (p_patch ? 'points') then raise exception 'BAD_VALUE: a reward needs a name and the points it costs'; end if;
  else
    select * into r from public.rw_reward_items where id = p_id for update;
    if not found then raise exception 'NOT_FOUND: reward'; end if;
    if p_patch ? 'stock_total' then raise exception 'BAD_FIELD: change the stock with its own button (it needs a reason)'; end if;
  end if;
  if p_patch ? 'name' then r.name := public.rw_j_text(p_patch -> 'name', 'the name', 120, true); end if;
  if p_patch ? 'description' then r.description := public.rw_j_text(p_patch -> 'description', 'the description', 2000, false); end if;
  if p_patch ? 'instructions' then r.instructions := public.rw_j_text(p_patch -> 'instructions', 'the instructions', 2000, false); end if;
  if p_patch ? 'image_path' then
    r.image_path := public.rw_j_text(p_patch -> 'image_path', 'the picture', 200, false);
    if r.image_path is not null and r.image_path !~ '^rewards/[A-Za-z0-9._-]+\.(webp|png|jpg)$' then raise exception 'BAD_VALUE: the picture must be uploaded from this page'; end if; end if;
  if p_patch ? 'category' then
    r.category_code := public.rw_j_text(p_patch -> 'category', 'the category', 30, true);
    if not exists (select 1 from public.rw_reward_categories where code = r.category_code) then raise exception 'CATEGORY_UNKNOWN: %', r.category_code; end if; end if;
  if p_patch ? 'type' then
    r.reward_type := public.rw_j_text(p_patch -> 'type', 'the type', 30, true);
    if r.reward_type not in ('physical_product', 'free_product', 'merchandise_gift', 'discount_coupon', 'special_promotion', 'custom') then raise exception 'BAD_VALUE: unknown reward type %', r.reward_type; end if; end if;
  if p_patch ? 'points' then r.points_required := public.rw_j_whole(p_patch -> 'points', 'the points', 1, 'BAD_VALUE'); end if;
  if p_patch ? 'stock_total' then
    r.stock_total := case when jsonb_typeof(p_patch -> 'stock_total') = 'null' then null else public.rw_j_whole(p_patch -> 'stock_total', 'the quantity', 0, 'BAD_VALUE') end; end if;
  if p_patch ? 'max_per_customer' then
    r.max_per_customer := case when jsonb_typeof(p_patch -> 'max_per_customer') = 'null' then null else public.rw_j_whole(p_patch -> 'max_per_customer', 'the limit per customer', 1, 'BAD_VALUE') end;
    if r.max_per_customer > 1000 then raise exception 'BAD_VALUE: at most 1000 per customer'; end if; end if;
  if p_patch ? 'starts_at' then r.starts_at := public.rw_j_time(p_patch -> 'starts_at', 'the start'); end if;
  if p_patch ? 'ends_at' then r.ends_at := public.rw_j_time(p_patch -> 'ends_at', 'the end'); end if;
  if r.starts_at is not null and r.ends_at is not null and r.ends_at <= r.starts_at then raise exception 'BAD_VALUE: the end must be after the start'; end if;
  if p_patch ? 'status' then
    r.status := public.rw_j_text(p_patch -> 'status', 'the status', 10, true);
    if r.status not in ('draft', 'active', 'inactive') then raise exception 'BAD_VALUE: unknown status %', r.status; end if; end if;
  if p_patch ? 'sku_code' then
    r.sku_code := public.rw_j_text(p_patch -> 'sku_code', 'the SKU', 40, false);
    if r.sku_code is not null and not exists (select 1 from public.sku_registry where sku_code = r.sku_code) then raise exception 'BAD_VALUE: SKU % does not exist', r.sku_code; end if; end if;
  if p_patch ? 'sort_order' then r.sort_order := public.rw_j_whole(p_patch -> 'sort_order', 'the order', 0, 'BAD_VALUE'); end if;
  if v_new then
    insert into public.rw_reward_items (id, reward_code, name, description, image_path, category_code, reward_type, points_required, stock_total, stock_used, max_per_customer, starts_at, ends_at,
                                        status, instructions, sku_code, sort_order, created_by, updated_by)
      values (r.id, 'RW-' || lpad(nextval('public.rw_reward_seq')::text, 4, '0'), r.name, r.description, r.image_path, r.category_code, r.reward_type, r.points_required, r.stock_total, 0,
              r.max_per_customer, r.starts_at, r.ends_at, r.status, r.instructions, r.sku_code, r.sort_order, auth.uid(), auth.uid()) returning * into r;
    insert into public.rw_reward_stock_moves (reward_id, kind, total_before, total_after, used_before, used_after, reason) values (r.id, 'create', null, r.stock_total, 0, 0, null);
    perform public.rw_log('reward.create', 'reward', r.id::text, null, null, p_patch || jsonb_build_object('code', r.reward_code));
  else
    update public.rw_reward_items set name = r.name, description = r.description, image_path = r.image_path, category_code = r.category_code, reward_type = r.reward_type,
      points_required = r.points_required, max_per_customer = r.max_per_customer, starts_at = r.starts_at, ends_at = r.ends_at, status = r.status, instructions = r.instructions,
      sku_code = r.sku_code, sort_order = r.sort_order, updated_by = auth.uid(), updated_at = now() where id = r.id returning * into r;
    perform public.rw_log('reward.save', 'reward', r.id::text, null, null, p_patch || jsonb_build_object('code', r.reward_code));
  end if;
  return public.rw_reward_admin_json(r);
end $$;

-- the quantity of a reward (null = unlimited). Never below what customers already hold.
create or replace function public.rw_admin_set_reward_stock(p_id uuid, p_total integer, p_reason text) returns jsonb language plpgsql security definer set search_path = public as $$
declare r public.rw_reward_items; v_r text := btrim(coalesce(p_reason, ''));
begin
  perform public.rw_require_staff('change the stock of a reward');
  if length(v_r) < 3 then raise exception 'REASON_REQUIRED'; end if;
  if p_total is not null and (p_total < 0 or p_total > 1000000) then raise exception 'BAD_VALUE: the quantity is between 0 and 1000000'; end if;
  select * into r from public.rw_reward_items where id = p_id for update;
  if not found then raise exception 'NOT_FOUND: reward'; end if;
  if p_total is not null and p_total < r.stock_used then
    raise exception 'STOCK_BELOW_COMMITTED: % already redeemed, the quantity cannot be lower', r.stock_used using detail = r.stock_used::text; end if;
  if p_total is not distinct from r.stock_total then return public.rw_reward_admin_json(r); end if;
  insert into public.rw_reward_stock_moves (reward_id, kind, total_before, total_after, used_before, used_after, reason) values (r.id, 'set_total', r.stock_total, p_total, r.stock_used, r.stock_used, left(v_r, 300));
  update public.rw_reward_items set stock_total = p_total, updated_by = auth.uid(), updated_at = now() where id = r.id returning * into r;
  perform public.rw_log('reward.stock', 'reward', r.id::text, null, v_r, jsonb_build_object('code', r.reward_code, 'total', p_total));
  return public.rw_reward_admin_json(r);
end $$;

create or replace function public.rw_admin_save_reward_category(p_code text, p_patch jsonb) returns jsonb language plpgsql security definer set search_path = public as $$
declare c public.rw_reward_categories; k text; v_new boolean;
begin
  perform public.rw_require_staff('change reward categories');
  if p_code is null or p_code !~ '^[a-z0-9_]{2,30}$' then raise exception 'BAD_VALUE: a category code is 2 to 30 small letters, digits or _'; end if;
  if p_patch is null or jsonb_typeof(p_patch) <> 'object' then raise exception 'BAD_VALUE: nothing to save'; end if;
  for k in select jsonb_object_keys(p_patch) loop if not k = any (array['name_th', 'name_en', 'sort_order', 'active']) then raise exception 'BAD_FIELD: % cannot be changed here', k; end if; end loop;
  select * into c from public.rw_reward_categories where code = p_code for update;
  v_new := not found;
  if v_new then c.code := p_code; c.sort_order := 100; c.active := true; end if;
  if p_patch ? 'name_th' then c.name_th := public.rw_j_text(p_patch -> 'name_th', 'the Thai name', 60, true); end if;
  if p_patch ? 'name_en' then c.name_en := public.rw_j_text(p_patch -> 'name_en', 'the English name', 60, true); end if;
  if p_patch ? 'sort_order' then c.sort_order := public.rw_j_whole(p_patch -> 'sort_order', 'the order', 0, 'BAD_VALUE'); end if;
  if p_patch ? 'active' then
    if jsonb_typeof(p_patch -> 'active') <> 'boolean' then raise exception 'BAD_VALUE: active is on or off'; end if;
    c.active := (p_patch ->> 'active')::boolean; end if;
  if c.name_th is null or c.name_en is null then raise exception 'BAD_VALUE: a category needs a Thai and an English name'; end if;
  insert into public.rw_reward_categories (code, name_th, name_en, sort_order, active, updated_by) values (c.code, c.name_th, c.name_en, c.sort_order, c.active, auth.uid())
    on conflict (code) do update set name_th = excluded.name_th, name_en = excluded.name_en, sort_order = excluded.sort_order, active = excluded.active, updated_by = auth.uid(), updated_at = now();
  perform public.rw_log(case when v_new then 'reward.category_create' else 'reward.category_save' end, 'reward_category', c.code, null, null, p_patch);
  return jsonb_build_object('code', c.code, 'name_th', c.name_th, 'name_en', c.name_en, 'sort_order', c.sort_order, 'active', c.active);
end $$;

create or replace function public.rw_admin_redemptions(p_status text default null, p_search text default null, p_reward uuid default null, p_from date default null, p_to date default null,
  p_limit integer default 50, p_offset integer default 0) returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_q text := nullif(btrim(coalesce(p_search, '')), ''); v_code text; v_lim integer := least(greatest(coalesce(p_limit, 50), 1), 200); v_off integer := greatest(coalesce(p_offset, 0), 0);
begin
  perform public.rw_require_staff('see redemptions');
  v_code := upper(regexp_replace(coalesce(v_q, ''), '[^A-Za-z0-9]', '', 'g'));
  return (with f as (
      select d.* from public.rw_redemptions d left join public.profiles p on p.id = d.profile_id
       where (p_status is null or (p_status = 'open' and d.status in ('pending', 'approved', 'preparing', 'ready')) or d.status = p_status)
         and (p_reward is null or d.reward_id = p_reward)
         and (p_from is null or d.created_at >= (p_from::timestamp at time zone 'Asia/Bangkok'))
         and (p_to is null or d.created_at < ((p_to + 1)::timestamp at time zone 'Asia/Bangkok'))
         and (v_q is null or d.redemption_no ilike '%' || v_q || '%' or (length(v_code) >= 4 and d.claim_code like '%' || v_code || '%') or d.reward_name ilike '%' || v_q || '%'
              or p.display_name ilike '%' || v_q || '%' or p.phone ilike '%' || v_q || '%' or p.email ilike '%' || v_q || '%'))
    select jsonb_build_object('total', (select count(*) from f), 'items', coalesce((select jsonb_agg(public.rw_redemption_json(x, true) order by x.created_at desc, x.redemption_no desc)
             from (select * from f order by created_at desc, redemption_no desc limit v_lim offset v_off) x), '[]'::jsonb)));
end $$;

create or replace function public.rw_admin_redemption(p_id uuid) returns jsonb language plpgsql stable security definer set search_path = public as $$
declare d public.rw_redemptions;
begin
  perform public.rw_require_staff('see a redemption');
  select * into d from public.rw_redemptions where id = p_id;
  if not found then raise exception 'NOT_FOUND: redemption'; end if;
  return public.rw_redemption_json(d, true) || jsonb_build_object('timeline', coalesce((select jsonb_agg(jsonb_build_object('from', e.from_status, 'status', e.to_status, 'note', e.note, 'at', e.at,
      'by', public.rw_person_name(e.actor)) order by e.id) from public.rw_redemption_events e where e.redemption_id = d.id), '[]'::jsonb),
    'balance_now', public.rw_points_balance(d.profile_id));
end $$;

-- staff move a redemption on. Reject / cancel refund the points (and put the stock back unless p_restore_stock is false) in the same transaction, exactly once.
create or replace function public.rw_admin_set_redemption_status(p_id uuid, p_status text, p_note text default null, p_restore_stock boolean default true) returns jsonb
language plpgsql security definer set search_path = public as $$
declare d public.rw_redemptions; r public.rw_reward_items; v_note text := nullif(left(btrim(coalesce(p_note, '')), 300), ''); v_ok boolean; v_led bigint; v_restore boolean := coalesce(p_restore_stock, true); v_from text;
begin
  perform public.rw_require_staff('update redemptions');
  if p_status is null or p_status not in ('approved', 'preparing', 'ready', 'completed', 'rejected', 'cancelled') then raise exception 'BAD_VALUE: unknown status %', p_status; end if;
  select * into d from public.rw_redemptions where id = p_id for update;
  if not found then raise exception 'NOT_FOUND: redemption'; end if;
  if d.status = p_status then return public.rw_redemption_json(d, true) || jsonb_build_object('replay', true); end if;
  v_from := d.status;
  v_ok := case d.status
            when 'pending' then p_status in ('approved', 'preparing', 'ready', 'completed', 'rejected', 'cancelled')
            when 'approved' then p_status in ('preparing', 'ready', 'completed', 'cancelled')
            when 'preparing' then p_status in ('ready', 'completed', 'cancelled')
            when 'ready' then p_status in ('completed', 'cancelled')
            else false end;
  if not v_ok then raise exception 'BAD_STATUS_CHANGE: a % redemption cannot become %', d.status, p_status; end if;
  if p_status in ('rejected', 'cancelled') then
    if v_note is null or length(v_note) < 3 then raise exception 'REASON_REQUIRED'; end if;
    perform pg_advisory_xact_lock(hashtextextended('rw:' || d.profile_id::text, 0));
    insert into public.rw_points_ledger (profile_id, points, kind, source_key, note, created_by)
      values (d.profile_id, d.points, 'refund', 'adjust', left(d.redemption_no || ' · ' || d.reward_name, 200), auth.uid()) returning id into v_led;
    if v_restore then
      select * into r from public.rw_reward_items where id = d.reward_id for update;
      update public.rw_reward_items set stock_used = stock_used - 1 where id = r.id and stock_used > 0;
      insert into public.rw_reward_stock_moves (reward_id, kind, total_before, total_after, used_before, used_after, redemption_id, reason)
        values (r.id, 'restore', r.stock_total, r.stock_total, r.stock_used, greatest(r.stock_used - 1, 0), d.id, v_note);
    end if;
    update public.rw_redemptions set status = p_status, refund_ledger_id = v_led, stock_restored = v_restore, decision_reason = v_note, updated_at = now(), updated_by = auth.uid()
     where id = d.id returning * into d;
  else
    update public.rw_redemptions set status = p_status, updated_at = now(), updated_by = auth.uid(), completed_at = case when p_status = 'completed' then now() else completed_at end
     where id = d.id returning * into d;
  end if;
  insert into public.rw_redemption_events (redemption_id, from_status, to_status, note) values (d.id, v_from, p_status, v_note);
  perform public.rw_log('redeem.' || p_status, 'redemption', d.id::text, d.profile_id, v_note, jsonb_build_object('redemption_no', d.redemption_no, 'refund_ledger_id', v_led, 'stock_restored', v_restore));
  if p_status <> 'preparing' then perform public.rw_redemption_note(d.id, d.profile_id, p_status); end if;
  return public.rw_redemption_json(d, true) || jsonb_build_object('replay', false);
end $$;

create or replace function public.rw_admin_save_redeem_settings(p_enabled boolean) returns jsonb language plpgsql security definer set search_path = public as $$
begin
  perform public.rw_require_super('switch reward redemption on or off');
  if p_enabled is null then raise exception 'BAD_VALUE: on or off'; end if;
  update public.rw_redeem_settings set enabled = p_enabled, updated_by = auth.uid(), updated_at = now() where id;
  perform public.rw_log('redeem.settings', 'settings', null, null, null, jsonb_build_object('enabled', p_enabled));
  return jsonb_build_object('enabled', p_enabled, 'rewards_enabled', coalesce((select enabled from public.rw_settings where id), false));
end $$;

-- 9 grants -------------------------------------------------------------------------------------------------------------------------------------------------------
revoke all on function public.rw_reward_catalog(), public.rw_reward_redeem(uuid, text, integer), public.rw_my_redemptions(integer, integer), public.rw_my_redemption(uuid),
  public.rw_redemption_mark_read(), public.rw_admin_reward_overview(), public.rw_admin_rewards(text, text), public.rw_admin_reward(uuid), public.rw_admin_save_reward(uuid, jsonb),
  public.rw_admin_set_reward_stock(uuid, integer, text), public.rw_admin_save_reward_category(text, jsonb), public.rw_admin_redemptions(text, text, uuid, date, date, integer, integer),
  public.rw_admin_redemption(uuid), public.rw_admin_set_redemption_status(uuid, text, text, boolean), public.rw_admin_save_redeem_settings(boolean) from public, anon;
grant execute on function public.rw_reward_catalog(), public.rw_reward_redeem(uuid, text, integer), public.rw_my_redemptions(integer, integer), public.rw_my_redemption(uuid),
  public.rw_redemption_mark_read(), public.rw_admin_reward_overview(), public.rw_admin_rewards(text, text), public.rw_admin_reward(uuid), public.rw_admin_save_reward(uuid, jsonb),
  public.rw_admin_set_reward_stock(uuid, integer, text), public.rw_admin_save_reward_category(text, jsonb), public.rw_admin_redemptions(text, text, uuid, date, date, integer, integer),
  public.rw_admin_redemption(uuid), public.rw_admin_set_redemption_status(uuid, text, text, boolean), public.rw_admin_save_redeem_settings(boolean) to authenticated;
