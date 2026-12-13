-- Customer <-> LINE member relationship (owner's request 2026-12-13): a customer card (Customers page) may be tied to ONE LINE member (LINE members page), or to none.
--   A customer is a business record, a LINE member is a sign-in / chat identity: related, never dependent. A customer without LINE keeps working exactly as before.
--
-- Why a new table and not finance_customers.profile_id
--   * The Customers page keeps its cards in the browser (IndexedDB, one copy per device, docs/local-db-safety.md), so the server knows a card by (device id, local id), the
--     same key finance_customer_links already uses (src/finance/centralAr.ts deviceId).
--   * finance_customers.profile_id is what the online shop bills: the member's orders, invoices, slips and payment policy hang on it. Moving it to tag a customer card would move
--     those bills and hide them from the member. This relationship therefore lives on its own and changes NOTHING in orders, invoices, payments or accounting.
--
-- What it adds
--   * public.customer_line_links    one row per relationship, never deleted: status 'linked' (to a member), 'pending' (waiting for the customer to add LINE) or 'ended'
--                                   (unlinked / changed; who, when and why are kept). Unique: one current row per customer card, one 'linked' row per member.
--   * customer_line_state(device)                       staff: the current and last ended row of every card of this device
--   * customer_line_overview()                          staff: every current relationship (for the LINE members page, all devices)
--   * customer_line_sync(device, items)                 staff: refreshes the names kept for this device's cards; a card that already carries a LINE id on this device and was
--                                                       never linked or unlinked before is recorded as linked (the member must be free). Returns customer_line_state.
--   * customer_line_link(device, id, code, name, phone, member, move, reason)    staff: link a card to a member. A member already linked to another card, or a card already
--                                                       linked to another member, is refused (MEMBER_TAKEN / CUSTOMER_HAS_MEMBER) unless move = true (an explicit confirmation).
--   * customer_line_set_pending(device, id, code, name, phone, pending)          staff: mark / clear "waiting for LINE"
--   * customer_line_end(link, reason)                   staff: unlink (or clear waiting); only the relationship ends, both records stay
--   * customer_line_history(member, device, id)         staff: every row of one member or one card, newest first
-- Every link, move and unlink is written to auth_audit_logs (customer_line_link / customer_line_unlink / customer_line_pending), which the activity log shows.
-- Who: ADMIN and SUPER_ADMIN (shop_is_staff), the people who already see the LINE members page. Members and anon reach nothing (no table grants, no function grants).
-- Rollback: supabase/rollbacks/20261213100000_customer_line_links_down.sql

-- 1. The relationship ---------------------------------------------------------------------------------------------------------------------------------------
create table public.customer_line_links (
  id                uuid primary key default gen_random_uuid(),
  device_id         text not null check (length(device_id) between 4 and 80),
  local_customer_id text not null check (length(local_customer_id) between 1 and 80),
  local_code        text check (local_code is null or length(local_code) <= 40),
  local_name        text check (local_name is null or length(local_name) <= 200),
  local_phone       text check (local_phone is null or length(local_phone) <= 30),
  profile_id        uuid references public.profiles (id) on delete set null,      -- a removed member leaves the row (and its history); it then reads as "member removed"
  status            text not null check (status in ('linked', 'pending', 'ended')),
  source            text not null default 'staff' check (source in ('staff', 'device')),  -- device = found already linked on that device (customer_line_sync)
  linked_at         timestamptz not null default now(),
  linked_by         uuid default auth.uid(),
  ended_at          timestamptz,
  ended_by          uuid,
  end_reason        text check (end_reason is null or length(end_reason) <= 300),
  updated_at        timestamptz not null default now(),
  constraint customer_line_links_ended check ((status = 'ended') = (ended_at is not null)),
  constraint customer_line_links_pending check (status <> 'pending' or profile_id is null)
);
create unique index customer_line_links_one_current on public.customer_line_links (device_id, local_customer_id) where status <> 'ended';
create unique index customer_line_links_one_member on public.customer_line_links (profile_id) where status = 'linked';
create index customer_line_links_card_idx on public.customer_line_links (device_id, local_customer_id, linked_at desc);
create index customer_line_links_profile_idx on public.customer_line_links (profile_id) where profile_id is not null;
alter table public.customer_line_links enable row level security;           -- no policy: read and written through the functions only
revoke all on public.customer_line_links from public, anon, authenticated;
comment on table public.customer_line_links is 'Which LINE member a Customers-page card (device id + local id) is tied to. Never deleted: an unlinked row stays with status ended.';

-- History is kept: a row is never deleted, its card and member never change, an ended row never changes again.
create function public.customer_line_links_guard() returns trigger language plpgsql set search_path = public as $$
begin
  if tg_op = 'DELETE' then raise exception 'A customer / LINE relationship is never deleted (end it instead)'; end if;
  if new.device_id is distinct from old.device_id or new.local_customer_id is distinct from old.local_customer_id or new.linked_at is distinct from old.linked_at
     or new.linked_by is distinct from old.linked_by or new.source is distinct from old.source then
    raise exception 'The customer, the time and the person of a relationship cannot be changed'; end if;
  -- the member of a row only changes when the member is removed (on delete set null)
  if new.profile_id is distinct from old.profile_id and new.profile_id is not null then raise exception 'The member of a relationship cannot be changed (end it and link again)'; end if;
  if old.status = 'ended' and (new.status <> 'ended' or new.ended_at is distinct from old.ended_at or new.ended_by is distinct from old.ended_by
     or new.end_reason is distinct from old.end_reason) then raise exception 'An ended relationship cannot be changed'; end if;
  if old.status <> 'ended' and new.status <> old.status and new.status <> 'ended' then raise exception 'A relationship can only be ended'; end if;
  new.updated_at := now();
  return new;
end $$;
revoke all on function public.customer_line_links_guard() from public, anon, authenticated;
create trigger customer_line_links_guard before update or delete on public.customer_line_links for each row execute function public.customer_line_links_guard();

-- 2. Internal helpers ---------------------------------------------------------------------------------------------------------------------------------------
-- one row as the screens need it: the card, the member (name, phone, LINE id, status) and who did it
create function public.customer_line_json(l public.customer_line_links) returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('id', l.id, 'device_id', l.device_id, 'local_id', l.local_customer_id, 'local_code', l.local_code, 'local_name', l.local_name, 'local_phone', l.local_phone,
    'status', l.status, 'source', l.source, 'linked_at', l.linked_at, 'linked_by_name', (select coalesce(b.display_name, b.email) from public.profiles b where b.id = l.linked_by),
    'ended_at', l.ended_at, 'ended_by_name', (select coalesce(b.display_name, b.email) from public.profiles b where b.id = l.ended_by), 'end_reason', l.end_reason,
    'member', case when l.profile_id is null then null else (select jsonb_build_object('id', p.id, 'display_name', p.display_name, 'phone', p.phone, 'line_user_id', p.line_user_id,
                 'status', p.status, 'role', p.role, 'joined_at', p.created_at) from public.profiles p where p.id = l.profile_id) end,
    'member_removed', l.status = 'linked' and l.profile_id is null)
$$;
revoke all on function public.customer_line_json(public.customer_line_links) from public, anon, authenticated;

create function public.customer_line_check_card(p_device text, p_local_id text) returns void language plpgsql immutable set search_path = public as $$
begin
  if p_device is null or length(btrim(p_device)) < 4 or length(p_device) > 80 then raise exception 'INVALID_DEVICE' using errcode = '22023'; end if;
  if p_local_id is null or length(btrim(p_local_id)) = 0 or length(p_local_id) > 80 then raise exception 'INVALID_CUSTOMER' using errcode = '22023'; end if;
end $$;
revoke all on function public.customer_line_check_card(text, text) from public, anon, authenticated;

create function public.customer_line_audit(p_action text, p_member uuid, p_detail jsonb) returns void language sql security definer set search_path = public as $$
  insert into public.auth_audit_logs (actor_id, action, detail)
  values (auth.uid(), p_action, jsonb_build_object('target', p_member, 'target_name', (select p.display_name from public.profiles p where p.id = p_member)) || coalesce(p_detail, '{}'::jsonb))
$$;
revoke all on function public.customer_line_audit(text, uuid, jsonb) from public, anon, authenticated;

-- 3. Reading ------------------------------------------------------------------------------------------------------------------------------------------------
-- {current: {local_id: row}, last_ended: {local_id: row}} for one device
create function public.customer_line_state(p_device text) returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  perform public.shop_require_staff('see which customers are linked to LINE');
  return jsonb_build_object(
    'current', coalesce((select jsonb_object_agg(l.local_customer_id, public.customer_line_json(l)) from public.customer_line_links l
                          where l.device_id = p_device and l.status <> 'ended'), '{}'::jsonb),
    'last_ended', coalesce((select jsonb_object_agg(x.local_customer_id, public.customer_line_json(x)) from (
                             select distinct on (l.local_customer_id) l.* from public.customer_line_links l
                              where l.device_id = p_device and l.status = 'ended' order by l.local_customer_id, l.ended_at desc) x), '{}'::jsonb));
end $$;
revoke all on function public.customer_line_state(text) from public, anon;
grant execute on function public.customer_line_state(text) to authenticated;

-- every current relationship (linked and waiting), all devices: the LINE members page
create function public.customer_line_overview() returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  perform public.shop_require_staff('see which customers are linked to LINE');
  return coalesce((select jsonb_agg(public.customer_line_json(l) order by l.linked_at desc) from public.customer_line_links l where l.status <> 'ended'), '[]'::jsonb);
end $$;
revoke all on function public.customer_line_overview() from public, anon;
grant execute on function public.customer_line_overview() to authenticated;

-- every row of one member (p_member) or one card (p_device + p_local_id), newest first, at most 100
create function public.customer_line_history(p_member uuid default null, p_device text default null, p_local_id text default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  perform public.shop_require_staff('see the LINE history of a customer');
  if p_member is null and (p_device is null or p_local_id is null) then raise exception 'CHOOSE_ONE: a member or a customer' using errcode = '22023'; end if;
  return coalesce((select jsonb_agg(public.customer_line_json(x) order by x.linked_at desc) from (
      select l.* from public.customer_line_links l
       where (p_member is not null and l.profile_id = p_member) or (p_member is null and l.device_id = p_device and l.local_customer_id = p_local_id)
       order by l.linked_at desc limit 100) x), '[]'::jsonb);
end $$;
revoke all on function public.customer_line_history(uuid, text, text) from public, anon;
grant execute on function public.customer_line_history(uuid, text, text) to authenticated;

-- 4. Writing ------------------------------------------------------------------------------------------------------------------------------------------------
-- p_items: [{id, code, name, phone, line}] = this device's cards (line = the LINE id the card carries on this device, if any). At most 5000.
create function public.customer_line_sync(p_device text, p_items jsonb) returns jsonb language plpgsql security definer set search_path = public as $$
declare it jsonb; v_id text; v_line text; v_member public.profiles; v_new public.customer_line_links; n_found integer := 0;
begin
  perform public.shop_require_staff('link customers to LINE');
  perform public.customer_line_check_card(p_device, 'x');
  if p_items is null or jsonb_typeof(p_items) <> 'array' then raise exception 'BAD_VALUE: items' using errcode = '22023'; end if;
  if jsonb_array_length(p_items) > 5000 then raise exception 'BAD_VALUE: too many customers' using errcode = '22023'; end if;
  perform pg_advisory_xact_lock(hashtext('customer_line_device'), hashtext(p_device));
  for it in select * from jsonb_array_elements(p_items) loop
    v_id := left(btrim(coalesce(it ->> 'id', '')), 80);
    continue when v_id = '';
    -- the names kept for the LINE members page follow the card
    update public.customer_line_links set local_code = left(it ->> 'code', 40), local_name = left(it ->> 'name', 200), local_phone = left(it ->> 'phone', 30)
     where device_id = p_device and local_customer_id = v_id and status <> 'ended'
       and (local_code, local_name, local_phone) is distinct from (left(it ->> 'code', 40), left(it ->> 'name', 200), left(it ->> 'phone', 30));
    v_line := nullif(btrim(coalesce(it ->> 'line', '')), '');
    continue when v_line is null or v_line like 'account:%';
    -- only a card that never had a relationship: anything recorded (linked, waiting, ended) is a person's decision and wins
    continue when exists (select 1 from public.customer_line_links l where l.device_id = p_device and l.local_customer_id = v_id);
    select * into v_member from public.profiles p where p.line_user_id = v_line;
    continue when not found;
    continue when exists (select 1 from public.customer_line_links l where l.profile_id = v_member.id and l.status = 'linked');
    insert into public.customer_line_links (device_id, local_customer_id, local_code, local_name, local_phone, profile_id, status, source)
      values (p_device, v_id, left(it ->> 'code', 40), left(it ->> 'name', 200), left(it ->> 'phone', 30), v_member.id, 'linked', 'device') returning * into v_new;
    perform public.customer_line_audit('customer_line_link', v_member.id, jsonb_build_object('customer_code', v_new.local_code, 'customer_name', v_new.local_name,
      'device', p_device, 'via', 'already linked on this device'));
    n_found := n_found + 1;
  end loop;
  return public.customer_line_state(p_device) || jsonb_build_object('recorded', n_found);
end $$;
revoke all on function public.customer_line_sync(text, jsonb) from public, anon;
grant execute on function public.customer_line_sync(text, jsonb) to authenticated;

-- Link a card to a member. p_move = true is the explicit confirmation to take the member from another card and / or replace the card's current member.
-- Returns {link, ended: [rows ended by this call]}.
create function public.customer_line_link(p_device text, p_local_id text, p_local_code text, p_local_name text, p_local_phone text, p_member uuid,
  p_move boolean default false, p_reason text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare m public.profiles; cur public.customer_line_links; other public.customer_line_links; v_new public.customer_line_links; ended jsonb := '[]'::jsonb;
        v_reason text := nullif(btrim(left(coalesce(p_reason, ''), 300)), '');
begin
  perform public.shop_require_staff('link customers to LINE');
  perform public.customer_line_check_card(p_device, p_local_id);
  if p_local_name is null or length(btrim(p_local_name)) = 0 then raise exception 'NAME_REQUIRED: the customer has no name' using errcode = '22023'; end if;
  -- the member row is the lock: two people linking the same member wait for each other; the card lock covers two links of the same card
  select * into m from public.profiles where id = p_member for update;
  if not found then raise exception 'MEMBER_NOT_FOUND: this LINE member no longer exists' using errcode = '22023'; end if;
  if m.line_user_id is null then raise exception 'NOT_A_LINE_MEMBER: this account did not sign in with LINE' using errcode = '22023'; end if;
  if m.status <> 'active' then raise exception 'MEMBER_DISABLED: this LINE member is switched off; switch the account on first' using errcode = '22023'; end if;
  perform pg_advisory_xact_lock(hashtext('customer_line_card'), hashtext(p_device || ':' || p_local_id));

  select * into cur from public.customer_line_links where device_id = p_device and local_customer_id = p_local_id and status <> 'ended';
  if found and cur.status = 'linked' and cur.profile_id = m.id then
    update public.customer_line_links set local_code = left(p_local_code, 40), local_name = left(p_local_name, 200), local_phone = left(p_local_phone, 30)
     where id = cur.id returning * into cur;
    return jsonb_build_object('link', public.customer_line_json(cur), 'ended', ended, 'unchanged', true);
  end if;
  select * into other from public.customer_line_links where profile_id = m.id and status = 'linked';
  if found and not coalesce(p_move, false) then
    raise exception 'MEMBER_TAKEN: % is already linked to % (%)', coalesce(m.display_name, 'this member'), coalesce(other.local_name, '?'), coalesce(other.local_code, '?') using errcode = '23505';
  end if;
  if cur.id is not null and cur.status = 'linked' and not coalesce(p_move, false) then
    raise exception 'CUSTOMER_HAS_MEMBER: this customer is already linked to another LINE member' using errcode = '23505';
  end if;

  if other.id is not null then
    update public.customer_line_links set status = 'ended', ended_at = now(), ended_by = auth.uid(),
           end_reason = coalesce(v_reason, 'moved to ' || coalesce(btrim(p_local_name), '?')) where id = other.id returning * into other;
    ended := ended || jsonb_build_array(public.customer_line_json(other));
    perform public.customer_line_audit('customer_line_unlink', m.id, jsonb_build_object('customer_code', other.local_code, 'customer_name', other.local_name,
      'device', other.device_id, 'reason', other.end_reason));
  end if;
  if cur.id is not null then
    update public.customer_line_links set status = 'ended', ended_at = now(), ended_by = auth.uid(),
           end_reason = coalesce(v_reason, case when cur.status = 'pending' then 'LINE connected' else 'changed to ' || coalesce(m.display_name, 'another member') end)
     where id = cur.id returning * into cur;
    ended := ended || jsonb_build_array(public.customer_line_json(cur));
    if cur.profile_id is not null then
      perform public.customer_line_audit('customer_line_unlink', cur.profile_id, jsonb_build_object('customer_code', cur.local_code, 'customer_name', cur.local_name,
        'device', cur.device_id, 'reason', cur.end_reason));
    end if;
  end if;
  insert into public.customer_line_links (device_id, local_customer_id, local_code, local_name, local_phone, profile_id, status, source)
    values (p_device, left(p_local_id, 80), left(p_local_code, 40), left(btrim(p_local_name), 200), left(p_local_phone, 30), m.id, 'linked', 'staff') returning * into v_new;
  perform public.customer_line_audit('customer_line_link', m.id, jsonb_build_object('customer_code', v_new.local_code, 'customer_name', v_new.local_name, 'device', p_device,
    'previous_customer', case when other.id is null then null else other.local_name end, 'reason', v_reason));
  return jsonb_build_object('link', public.customer_line_json(v_new), 'ended', ended, 'unchanged', false);
end $$;
revoke all on function public.customer_line_link(text, text, text, text, text, uuid, boolean, text) from public, anon;
grant execute on function public.customer_line_link(text, text, text, text, text, uuid, boolean, text) to authenticated;

-- "waiting for LINE": the customer said they will add the shop's LINE. Linking later ends it by itself.
create function public.customer_line_set_pending(p_device text, p_local_id text, p_local_code text, p_local_name text, p_local_phone text, p_pending boolean) returns jsonb
language plpgsql security definer set search_path = public as $$
declare cur public.customer_line_links;
begin
  perform public.shop_require_staff('link customers to LINE');
  perform public.customer_line_check_card(p_device, p_local_id);
  perform pg_advisory_xact_lock(hashtext('customer_line_card'), hashtext(p_device || ':' || p_local_id));
  select * into cur from public.customer_line_links where device_id = p_device and local_customer_id = p_local_id and status <> 'ended';
  if coalesce(p_pending, false) then
    if found and cur.status = 'linked' then raise exception 'ALREADY_LINKED: this customer is already linked to a LINE member' using errcode = '23505'; end if;
    if found then return public.customer_line_json(cur); end if;
    insert into public.customer_line_links (device_id, local_customer_id, local_code, local_name, local_phone, status, source)
      values (p_device, left(p_local_id, 80), left(p_local_code, 40), left(p_local_name, 200), left(p_local_phone, 30), 'pending', 'staff') returning * into cur;
    perform public.customer_line_audit('customer_line_pending', null, jsonb_build_object('customer_code', cur.local_code, 'customer_name', cur.local_name, 'device', p_device, 'pending', true));
    return public.customer_line_json(cur);
  end if;
  if not found or cur.status <> 'pending' then return null; end if;
  update public.customer_line_links set status = 'ended', ended_at = now(), ended_by = auth.uid(), end_reason = 'no longer waiting' where id = cur.id returning * into cur;
  perform public.customer_line_audit('customer_line_pending', null, jsonb_build_object('customer_code', cur.local_code, 'customer_name', cur.local_name, 'device', p_device, 'pending', false));
  return public.customer_line_json(cur);
end $$;
revoke all on function public.customer_line_set_pending(text, text, text, text, text, boolean) from public, anon;
grant execute on function public.customer_line_set_pending(text, text, text, text, text, boolean) to authenticated;

-- Unlink (or stop waiting). Only the relationship ends: the customer card, the member, orders, bills and points are untouched.
create function public.customer_line_end(p_link uuid, p_reason text default null) returns jsonb language plpgsql security definer set search_path = public as $$
declare l public.customer_line_links; v_was text;
begin
  perform public.shop_require_staff('unlink customers from LINE');
  select * into l from public.customer_line_links where id = p_link for update;
  if not found then raise exception 'NOT_FOUND: relationship' using errcode = '22023'; end if;
  if l.status = 'ended' then raise exception 'ALREADY_ENDED: this relationship was already ended' using errcode = '22023'; end if;
  v_was := l.status;
  update public.customer_line_links set status = 'ended', ended_at = now(), ended_by = auth.uid(),
         end_reason = coalesce(nullif(btrim(left(coalesce(p_reason, ''), 300)), ''), case when l.status = 'pending' then 'no longer waiting' else 'unlinked' end)
   where id = l.id returning * into l;
  perform public.customer_line_audit(case when v_was = 'pending' then 'customer_line_pending' else 'customer_line_unlink' end, l.profile_id,
    jsonb_build_object('customer_code', l.local_code, 'customer_name', l.local_name, 'device', l.device_id, 'reason', l.end_reason));
  return public.customer_line_json(l);
end $$;
revoke all on function public.customer_line_end(uuid, text) from public, anon;
grant execute on function public.customer_line_end(uuid, text) to authenticated;
