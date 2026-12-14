-- Multi-channel customer app, round 1 (docs/superpowers/specs/2026-12-14-multichannel-storefront-design.md, docs/multichannel.md).
-- People without LINE sign up with e-mail + password (Edge Function customer-signup); every NEW member waits until staff approve them; each customer, visit and order keeps
-- the channel it came from. Additive: orders, finance, points and shop_place_order are not changed.
--
-- What it adds
--   * profiles.shop_access ('pending' | 'approved' | 'refused') + shop_access_at. Every profile that exists now becomes 'approved' (they keep working exactly as today);
--     afterwards the default is 'pending' (a new e-mail customer, a new LINE member). Written only by shop_member_set_access (no client right on the column).
--   * shop_member_set_access(p, access, categories, reason)  ADMIN / SUPER_ADMIN: approve (everything, or only the chosen categories / groups), refuse (reason required)
--                                                             or put back to waiting. The categories are written only when a member BECOMES approved; changing the tags of an
--                                                             approved member stays shop_member_set_categories (SUPER_ADMIN). Audited as 'shop_access_change'.
--   * customer_attribution   how a person was acquired (first touch): written once, never replaced. Existing LINE members are backfilled as 'line'.
--   * shop_visits            where each visit came from. shop_note_visit (signed in) and shop_note_landing (before signing in: no person, capped).
--   * shop_order_attribution where each order came from: an AFTER INSERT trigger on shop_orders copies the person's latest visit (7 days), else 'direct'.
--   * customer_signup_attempts + customer_signup_allowed()   the sign-up limits of the Edge Function (service role only).
--   * customer_password_resets + shop_must_change_password() / shop_password_changed()   a temporary password set by staff must be replaced by the customer.
--   * shop_member_channels(), shop_admin_order_source()      staff reading.
-- What it changes
--   * shop_visible_categories() (CREATE OR REPLACE, same signature and privileges): a USER whose shop_access is not 'approved' sees nothing. Every way to a product
--     (catalogue, search, product page, home, quote, checkout, DEV APP data source) already goes through it. Staff roles are never blocked by it.
-- Rollback: supabase/rollbacks/20261214100000_multichannel_access_down.sql

-- 1. Waiting for approval ----------------------------------------------------------------------------------------------------------------------------------------
alter table public.profiles add column shop_access text not null default 'approved' check (shop_access in ('pending', 'approved', 'refused'));
alter table public.profiles alter column shop_access set default 'pending';            -- everybody who exists now: approved; everybody new: waits
alter table public.profiles add column shop_access_at timestamptz;
comment on column public.profiles.shop_access is 'Customer shop: pending = waits for staff approval (sees no product), approved, refused. Only shop_member_set_access writes it.';

create or replace function public.shop_visible_categories() returns text[]
language sql stable security definer set search_path = public as $$
  select case
    when exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'USER' and p.shop_access <> 'approved') then '{}'::text[]
    when exists (select 1 from public.shop_member_categories m where m.profile_id = auth.uid()) then
    coalesce((select array_agg(distinct c.code) from public.shop_member_categories m
                join public.product_categories c on (c.id = m.category_id or c.parent_id = m.category_id) and not c.is_group
               where m.profile_id = auth.uid()), '{}'::text[]) end
$$;
revoke all on function public.shop_visible_categories() from public, anon, authenticated;

create function public.shop_member_set_access(p_profile uuid, p_access text, p_categories uuid[] default null, p_reason text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare t public.profiles; ids uuid[]; was uuid[]; r text := nullif(btrim(coalesce(p_reason, '')), ''); codes jsonb; becomes boolean;
begin
  if auth.uid() is null then raise exception 'Please sign in' using errcode = '42501'; end if;
  if not public.shop_is_staff() then raise exception 'Only an ADMIN or SUPER_ADMIN can approve members' using errcode = '42501'; end if;
  if p_access is null or p_access not in ('pending', 'approved', 'refused') then raise exception 'BAD_VALUE' using errcode = '22023'; end if;
  if p_access = 'refused' and r is null then raise exception 'REASON_REQUIRED' using errcode = '22023'; end if;
  if char_length(r) > 300 or cardinality(p_categories) > 200 then raise exception 'BAD_VALUE' using errcode = '22023'; end if;
  select * into t from public.profiles where id = p_profile for update;              -- two changes of the same member wait for each other
  if not found then raise exception 'NOT_FOUND' using errcode = '22023'; end if;
  becomes := p_access = 'approved' and t.shop_access <> 'approved';
  if becomes then
    if exists (select 1 from unnest(coalesce(p_categories, '{}')) x where not exists (select 1 from public.product_categories c where c.id = x)) then
      raise exception 'CATEGORY_UNKNOWN' using errcode = '22023'; end if;
    select coalesce(array_agg(c.id order by c.id), '{}') into ids from public.product_categories c
     where c.id = any (coalesce(p_categories, '{}')) and (c.parent_id is null or c.parent_id <> all (p_categories));      -- a group covers its own categories
    select coalesce(array_agg(m.category_id order by m.category_id), '{}') into was from public.shop_member_categories m where m.profile_id = t.id;
    if ids is distinct from was then
      delete from public.shop_member_categories where profile_id = t.id and category_id <> all (ids);
      insert into public.shop_member_categories (profile_id, category_id) select t.id, x from unnest(ids) x on conflict do nothing;
    end if;
  end if;
  select coalesce(array_agg(m.category_id order by m.category_id), '{}') into ids from public.shop_member_categories m where m.profile_id = t.id;
  if t.shop_access = p_access then return jsonb_build_object('changed', false, 'access', p_access, 'categories', to_jsonb(ids)); end if;
  update public.profiles set shop_access = p_access, shop_access_at = now() where id = t.id;
  select jsonb_agg(c.code order by c.code) into codes from public.product_categories c where c.id = any (ids);
  insert into public.auth_audit_logs (actor_id, action, detail)
    values (auth.uid(), 'shop_access_change', jsonb_build_object('target', t.id, 'target_name', t.display_name, 'from', t.shop_access, 'to', p_access, 'reason', r,
      'categories', case when p_access = 'approved' then coalesce(codes, to_jsonb('All products'::text)) end));
  return jsonb_build_object('changed', true, 'access', p_access, 'categories', to_jsonb(ids));
end $$;
revoke all on function public.shop_member_set_access(uuid, text, uuid[], text) from public, anon;
grant execute on function public.shop_member_set_access(uuid, text, uuid[], text) to authenticated;

-- 2. Where people, visits and orders come from -------------------------------------------------------------------------------------------------------------------
create table public.customer_attribution (
  profile_id    uuid primary key references public.profiles (id) on delete cascade,
  source        text not null,
  campaign      text,
  referrer_host text,
  landing       text,
  first_seen_at timestamptz not null,
  signed_up_via text not null check (signed_up_via in ('line', 'email')),
  backfilled    boolean not null default false,
  created_at    timestamptz not null default now()
);
create table public.shop_visits (
  id            uuid primary key default gen_random_uuid(),
  profile_id    uuid references public.profiles (id) on delete set null,          -- null = a landing before signing in (no person)
  visitor_key   text not null,
  source        text not null,
  campaign      text,
  referrer_host text,
  landing       text,
  started_at    timestamptz not null default now()
);
create index shop_visits_profile_idx on public.shop_visits (profile_id, started_at desc);
create index shop_visits_key_idx on public.shop_visits (visitor_key, started_at desc);
create index shop_visits_started_idx on public.shop_visits (started_at);
create table public.shop_order_attribution (
  order_id   uuid primary key references public.shop_orders (id) on delete restrict,
  source     text not null,
  campaign   text,
  visit_id   uuid references public.shop_visits (id) on delete set null,
  created_at timestamptz not null default now()
);
create table public.customer_signup_attempts (
  id         bigserial primary key,
  ip_hash    text not null,
  email_hash text not null,
  at         timestamptz not null default now()
);
create index customer_signup_attempts_ip_idx on public.customer_signup_attempts (ip_hash, at);
create index customer_signup_attempts_email_idx on public.customer_signup_attempts (email_hash, at);
create table public.customer_password_resets (
  id         uuid primary key default gen_random_uuid(),
  profile_id uuid not null references public.profiles (id) on delete cascade,
  set_by     uuid,
  set_at     timestamptz not null default now(),
  changed_at timestamptz
);
create index customer_password_resets_open_idx on public.customer_password_resets (profile_id) where changed_at is null;
do $$ declare t text; begin
  foreach t in array array['customer_attribution', 'shop_visits', 'shop_order_attribution', 'customer_signup_attempts', 'customer_password_resets'] loop
    execute format('alter table public.%I enable row level security', t);                    -- no policy: functions only
    execute format('revoke all on public.%I from public, anon, authenticated', t);
  end loop;
end $$;
revoke all on sequence public.customer_signup_attempts_id_seq from public, anon, authenticated;

insert into public.customer_attribution (profile_id, source, first_seen_at, signed_up_via, backfilled)
  select id, 'line', created_at, 'line', true from public.profiles where line_user_id is not null;

-- a short lower-case word, or null
create function public.shop_channel_word(p text, p_max integer) returns text
language sql immutable set search_path = public as $$
  select case when lower(btrim(coalesce(p, ''))) ~ ('^[a-z0-9_-]{1,' || p_max || '}$') then lower(btrim(p)) end
$$;
revoke all on function public.shop_channel_word(text, integer) from public, anon, authenticated;
create function public.shop_channel_host(p text) returns text
language sql immutable set search_path = public as $$
  select case when lower(btrim(coalesce(p, ''))) ~ '^[a-z0-9.-]{1,120}$' then lower(btrim(p)) end
$$;
revoke all on function public.shop_channel_host(text) from public, anon, authenticated;
create function public.shop_channel_landing(p text) returns text
language sql immutable set search_path = public as $$
  select case when btrim(coalesce(p, '')) ~ '^[A-Za-z0-9_.:-]{1,60}$' then btrim(p) end
$$;
revoke all on function public.shop_channel_landing(text) from public, anon, authenticated;

create function public.shop_note_visit(p_visitor text, p_source text, p_campaign text, p_referrer text, p_landing text, p_first jsonb default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me uuid := public.shop_require_user(); key text := coalesce(public.shop_channel_landing(p_visitor), 'unknown');
        src text := coalesce(public.shop_channel_word(p_source, 24), 'direct'); cmp text := public.shop_channel_word(p_campaign, 40); vid uuid; seen timestamptz;
begin
  select v.id into vid from public.shop_visits v
   where v.profile_id = me and v.source = src and v.campaign is not distinct from cmp and v.started_at > now() - interval '30 minutes'
   order by v.started_at desc limit 1;
  if vid is null then
    insert into public.shop_visits (profile_id, visitor_key, source, campaign, referrer_host, landing)
      values (me, key, src, cmp, public.shop_channel_host(p_referrer), public.shop_channel_landing(p_landing)) returning id into vid;
  end if;
  if not exists (select 1 from public.customer_attribution where profile_id = me) then
    begin seen := least(coalesce((p_first ->> 'at')::timestamptz, now()), now()); exception when others then seen := now(); end;
    insert into public.customer_attribution (profile_id, source, campaign, referrer_host, landing, first_seen_at, signed_up_via)
      select me, coalesce(public.shop_channel_word(p_first ->> 'source', 24), src),
             case when p_first is null then cmp else public.shop_channel_word(p_first ->> 'campaign', 40) end,
             case when p_first is null then public.shop_channel_host(p_referrer) else public.shop_channel_host(p_first ->> 'referrer') end,
             case when p_first is null then public.shop_channel_landing(p_landing) else public.shop_channel_landing(p_first ->> 'landing') end,
             seen, case when p.line_user_id is not null then 'line' else 'email' end
        from public.profiles p where p.id = me
    on conflict (profile_id) do nothing;
  end if;
  return jsonb_build_object('visit_id', vid);
end $$;
revoke all on function public.shop_note_visit(text, text, text, text, text, jsonb) from public, anon;
grant execute on function public.shop_note_visit(text, text, text, text, text, jsonb) to authenticated;

create function public.shop_note_landing(p_visitor text, p_source text, p_campaign text, p_referrer text, p_landing text) returns void
language plpgsql security definer set search_path = public as $$
declare key text := public.shop_channel_landing(p_visitor);
begin
  if key is null then return; end if;
  if exists (select 1 from public.shop_visits where visitor_key = key and started_at > now() - interval '30 minutes') then return; end if;
  if (select count(*) from public.shop_visits where profile_id is null and started_at > now() - interval '1 hour') >= 2000 then return; end if;
  insert into public.shop_visits (profile_id, visitor_key, source, campaign, referrer_host, landing)
    values (null, key, coalesce(public.shop_channel_word(p_source, 24), 'direct'), public.shop_channel_word(p_campaign, 40),
            public.shop_channel_host(p_referrer), public.shop_channel_landing(p_landing));
end $$;
revoke all on function public.shop_note_landing(text, text, text, text, text) from public;
grant execute on function public.shop_note_landing(text, text, text, text, text) to anon, authenticated;

create function public.shop_order_attribution_ins() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  begin
    insert into public.shop_order_attribution (order_id, source, campaign, visit_id)
      select new.id, coalesce(v.source, 'direct'), v.campaign, v.id
        from (select 1) one left join lateral (
          select * from public.shop_visits x where x.profile_id = new.profile_id and x.started_at > now() - interval '7 days' order by x.started_at desc limit 1) v on true
    on conflict (order_id) do nothing;
  exception when others then null;                                                     -- the channel never stops an order
  end;
  return null;
end $$;
revoke all on function public.shop_order_attribution_ins() from public, anon, authenticated;
create trigger shop_order_attribution_ins after insert on public.shop_orders for each row execute function public.shop_order_attribution_ins();

-- 3. Sign-up limits (customer-signup Edge Function) and temporary passwords ------------------------------------------------------------------------------------------
create function public.customer_signup_allowed(p_ip_hash text, p_email_hash text) returns boolean
language plpgsql security definer set search_path = public as $$
begin
  delete from public.customer_signup_attempts where at < now() - interval '2 days';
  if (select count(*) from public.customer_signup_attempts where email_hash = p_email_hash and at > now() - interval '1 day') >= 3 then return false; end if;
  if (select count(*) from public.customer_signup_attempts where ip_hash = p_ip_hash and at > now() - interval '1 hour') >= 5 then return false; end if;
  insert into public.customer_signup_attempts (ip_hash, email_hash) values (p_ip_hash, p_email_hash);
  return true;
end $$;
revoke all on function public.customer_signup_allowed(text, text) from public, anon, authenticated;
grant execute on function public.customer_signup_allowed(text, text) to service_role;

create function public.shop_must_change_password() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.customer_password_resets where profile_id = auth.uid() and changed_at is null)
$$;
revoke all on function public.shop_must_change_password() from public, anon;
grant execute on function public.shop_must_change_password() to authenticated;
create function public.shop_password_changed() returns void
language sql security definer set search_path = public as $$
  update public.customer_password_resets set changed_at = now() where profile_id = auth.uid() and changed_at is null
$$;
revoke all on function public.shop_password_changed() from public, anon;
grant execute on function public.shop_password_changed() to authenticated;

-- 4. Staff reading ---------------------------------------------------------------------------------------------------------------------------------------------------
create function public.shop_member_channels() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  perform public.shop_require_staff('see members');
  return coalesce((select jsonb_object_agg(a.profile_id::text, jsonb_build_object('source', a.source, 'campaign', a.campaign, 'referrer', a.referrer_host,
    'via', a.signed_up_via, 'first_seen_at', a.first_seen_at, 'backfilled', a.backfilled)) from public.customer_attribution a), '{}'::jsonb);
end $$;
revoke all on function public.shop_member_channels() from public, anon;
grant execute on function public.shop_member_channels() to authenticated;
create function public.shop_admin_order_source(p_order uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  perform public.shop_require_staff('see online orders');
  return (select jsonb_build_object('source', a.source, 'campaign', a.campaign) from public.shop_order_attribution a where a.order_id = p_order);
end $$;
revoke all on function public.shop_admin_order_source(uuid) from public, anon;
grant execute on function public.shop_admin_order_source(uuid) to authenticated;
