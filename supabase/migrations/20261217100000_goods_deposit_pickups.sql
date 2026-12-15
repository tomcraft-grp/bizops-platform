-- Goods deposits, round 2 (owner 2026-12-15, "รับออกบางส่วน + แก้หน่วยเป็นขวด"):
--   1. Partial pick-ups. A customer who left 10 bottles takes 3 today and 7 later: staff record each pick-up (which items, how many), the deposit shows what is
--      left, and it ends by itself when nothing is left. Every pick-up is kept (who, when, how many, note) and both sides see the history.
--        goods_deposit_lines.qty_out   how much of the line has been picked up (0 .. qty); what is left = qty - qty_out
--        goods_deposit_pickups         one pick-up: its number within the deposit (1, 2, ...), who recorded it, when, an optional note
--        goods_deposit_pickup_lines    how much of which line was taken in that pick-up
--      gd_pickup(deposit, lines, seen, note) is staff only (the goods are handed over at the shop). "seen" is the number of pick-ups the person's screen showed:
--      a double tap or a second person recording at the same time is refused (GD_CHANGED) instead of taking the goods twice.
--   2. The unit of a deposit line. The catalogue's unit (unit_th / unit_en) is the unit of the pack SIZE ("600 ml", "20000 คำ"), not a counting unit, so a
--      deposit of 10 bottles showed as "10 ml". A catalogue product now counts in "ขวด" when its size is a volume (ml, litre) and in "ชิ้น" otherwise; staff
--      can still type another unit. The catalogue itself is NOT changed (the shop shows its size with that unit).
-- This is still a record for people, not stock: no stock movement. Rollback: supabase/rollbacks/20261217100000_goods_deposit_pickups_down.sql.

-- ------------------------------------------------------------------------------------------------------------------------------------------- 1. tables
alter table public.goods_deposit_lines add column qty_out numeric(12, 2) not null default 0;
alter table public.goods_deposit_lines add constraint goods_deposit_lines_qty_out check (qty_out >= 0 and qty_out <= qty);

create table public.goods_deposit_pickups (
  id uuid primary key default gen_random_uuid(),
  deposit_id uuid not null references public.goods_deposits (id) on delete cascade,
  pickup_no integer not null check (pickup_no between 1 and 1000),
  created_by uuid not null references public.profiles (id) on delete restrict,
  created_at timestamptz not null default now(),
  note text check (note is null or length(note) <= 500),
  unique (deposit_id, pickup_no)
);
create table public.goods_deposit_pickup_lines (
  pickup_id uuid not null references public.goods_deposit_pickups (id) on delete cascade,
  line_no integer not null check (line_no between 1 and 50),
  qty numeric(12, 2) not null check (qty > 0 and qty <= 100000),
  primary key (pickup_id, line_no)
);
alter table public.goods_deposit_pickups enable row level security;
alter table public.goods_deposit_pickup_lines enable row level security;
revoke all on public.goods_deposit_pickups, public.goods_deposit_pickup_lines from public, anon, authenticated;

-- ------------------------------------------------------------------------------------------------------------------------------------------- 2. the counting unit
-- The counting unit of a catalogue product, from the unit of its pack size: a volume counts in bottles, anything else in pieces.
create or replace function public.gd_count_unit(p_unit_th text, p_unit_en text) returns text
language sql immutable set search_path = public as $$
  select case when lower(btrim(coalesce(p_unit_en, ''))) in ('ml', 'ml.', 'l', 'litre', 'liter', 'cc')
                or btrim(coalesce(p_unit_th, '')) in ('มล', 'มล.', 'มิลลิลิตร', 'ลิตร', 'ซีซี')
              then 'ขวด' else 'ชิ้น' end
$$;

-- ------------------------------------------------------------------------------------------------------------------------------------------- one deposit as JSON
-- As in 20261211100000 (a customer sees the display name of staff, never their e-mail address), plus per line qty_out and left, and the pick-ups (oldest first).
create or replace function public.gd_view(p_id uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('id', d.id, 'deposit_no', d.deposit_no, 'status', d.status, 'profile_id', d.profile_id, 'customer_name', d.customer_name,
    'customer_phone', d.customer_phone, 'note', d.note, 'created_at', d.created_at, 'created_by_name', coalesce(cb.display_name, case when public.shop_is_staff() then cb.email end),
    'closed_at', d.closed_at, 'closed_as', d.closed_as, 'closed_by_name', coalesce(xb.display_name, case when public.shop_is_staff() then xb.email end), 'close_note', d.close_note,
    'lines', coalesce((select jsonb_agg(jsonb_build_object('line_no', l.line_no, 'sku_code', l.sku_code, 'item_name', l.item_name, 'unit', l.unit, 'qty', l.qty,
                                                           'qty_out', l.qty_out, 'left', l.qty - l.qty_out) order by l.line_no)
                       from public.goods_deposit_lines l where l.deposit_id = d.id), '[]'::jsonb),
    'pickups', coalesce((select jsonb_agg(jsonb_build_object('pickup_no', k.pickup_no, 'created_at', k.created_at, 'created_by_name', coalesce(kb.display_name, case when public.shop_is_staff() then kb.email end),
                                                             'note', k.note,
                                                             'lines', (select jsonb_agg(jsonb_build_object('line_no', pl.line_no, 'item_name', l.item_name, 'unit', l.unit, 'qty', pl.qty) order by pl.line_no)
                                                                         from public.goods_deposit_pickup_lines pl join public.goods_deposit_lines l on l.deposit_id = d.id and l.line_no = pl.line_no
                                                                        where pl.pickup_id = k.id)) order by k.pickup_no)
                         from public.goods_deposit_pickups k left join public.profiles kb on kb.id = k.created_by where k.deposit_id = d.id), '[]'::jsonb))
  from public.goods_deposits d left join public.profiles cb on cb.id = d.created_by left join public.profiles xb on xb.id = d.closed_by
  where d.id = p_id
$$;

-- ------------------------------------------------------------------------------------------------------------------------------------------- staff: record one
-- As in 20261204140000, except the unit of a catalogue product: its counting unit (gd_count_unit), not the unit of its size.
create or replace function public.gd_create(p_profile uuid, p_lines jsonb, p_note text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare p public.profiles; d public.goods_deposits; l jsonb; i integer := 0; v_sku text; v_name text; v_unit text; v_qty numeric; s record;
begin
  perform public.shop_require_staff('record a goods deposit');
  select * into p from public.profiles where id = p_profile;
  if not found then raise exception 'GD_CUSTOMER_NOT_FOUND: choose a customer' using errcode = '22023'; end if;
  if p_lines is null or jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) = 0 then raise exception 'GD_NO_ITEMS: add at least one item' using errcode = '22023'; end if;
  if jsonb_array_length(p_lines) > 50 then raise exception 'GD_TOO_MANY_ITEMS: at most 50 items' using errcode = '22023'; end if;
  if p_note is not null and length(p_note) > 500 then raise exception 'GD_NOTE_TOO_LONG: the note is at most 500 characters' using errcode = '22023'; end if;
  insert into public.goods_deposits (deposit_no, profile_id, customer_name, customer_phone, note, created_by)
    values (public.next_doc_no('GOODS_DEPOSIT'), p.id, left(coalesce(nullif(btrim(p.display_name), ''), p.phone, p.email, 'Customer'), 120), left(p.phone, 20),
            nullif(btrim(p_note), ''), auth.uid())
    returning * into d;
  for l in select value from jsonb_array_elements(p_lines) loop
    i := i + 1;
    if jsonb_typeof(l) <> 'object' then raise exception 'GD_BAD_ITEM: item % is not valid', i using errcode = '22023'; end if;
    v_sku := nullif(btrim(l ->> 'sku_code'), ''); v_name := nullif(btrim(l ->> 'item_name'), ''); v_unit := nullif(btrim(l ->> 'unit'), '');
    begin v_qty := (l ->> 'qty')::numeric; exception when others then v_qty := null; end;
    if v_qty is null or v_qty <= 0 or v_qty > 100000 or v_qty <> round(v_qty, 2) then raise exception 'GD_BAD_QTY: the quantity of item % must be more than 0', i using errcode = '22023'; end if;
    if v_sku is not null then
      select coalesce(nullif(btrim(m.name_th), ''), nullif(btrim(m.name_full), ''), nullif(btrim(m.name_en), ''), m.sku_code) as name, public.gd_count_unit(m.unit_th, m.unit_en) as unit
        into s from public.sku_master m where m.sku_code = v_sku;
      if not found then raise exception 'GD_UNKNOWN_PRODUCT: product % is not in the catalogue', v_sku using errcode = '22023'; end if;
      v_name := coalesce(v_name, s.name); v_unit := coalesce(v_unit, s.unit);
    end if;
    if v_name is null then raise exception 'GD_NO_NAME: item % needs a product or a name', i using errcode = '22023'; end if;
    insert into public.goods_deposit_lines (deposit_id, line_no, sku_code, item_name, unit, qty) values (d.id, i, v_sku, left(v_name, 200), left(v_unit, 30), v_qty);
  end loop;
  perform public.shop_log('goods_deposit', d.id::text, 'goods_deposit.create', jsonb_build_object('no', d.deposit_no, 'profile', p.id, 'items', i));
  return public.gd_view(d.id);
end $$;

-- staff: the customers and the products to choose from. As in 20261204140000, the product's unit being its counting unit.
create or replace function public.gd_choices() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  perform public.shop_require_staff('record a goods deposit');
  return jsonb_build_object(
    'customers', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'name', coalesce(nullif(btrim(p.display_name), ''), p.email, p.phone), 'phone', p.phone, 'role', p.role) order by p.display_name nulls last)
                           from public.profiles p where p.status = 'active' and (p.line_user_id is not null or p.role = 'USER')), '[]'::jsonb),
    'products', coalesce((select jsonb_agg(x order by (x ->> 'active')::boolean desc, x ->> 'name') from (
                           select jsonb_build_object('sku_code', m.sku_code, 'name', coalesce(nullif(btrim(m.name_th), ''), nullif(btrim(m.name_full), ''), nullif(btrim(m.name_en), ''), m.sku_code),
                                                     'unit', public.gd_count_unit(m.unit_th, m.unit_en), 'active', m.status = 'active') as x
                             from public.sku_master m) s), '[]'::jsonb));
end $$;

-- ------------------------------------------------------------------------------------------------------------------------------------------- staff: a pick-up
-- p_lines: [{line_no, qty}] (1 to 50, each line at most once, qty > 0 with at most 2 decimals and no more than is left).
-- p_seen: how many pick-ups the screen showed; when it no longer matches, nothing is recorded (GD_CHANGED) and the screen reloads.
-- When nothing is left afterwards the deposit ends (closed by staff, the pick-up's note as the closing note).
create or replace function public.gd_pickup(p_id uuid, p_lines jsonb, p_seen integer, p_note text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare d public.goods_deposits; l jsonb; i integer := 0; v_line integer; v_qty numeric; v_left numeric; v_n integer; k uuid; v_lines integer[] := '{}';
begin
  perform public.shop_require_staff('record a pick-up');
  if p_note is not null and length(p_note) > 500 then raise exception 'GD_NOTE_TOO_LONG: the note is at most 500 characters' using errcode = '22023'; end if;
  select * into d from public.goods_deposits where id = p_id for update;
  if not found then raise exception 'GD_NOT_FOUND: this deposit was not found' using errcode = '42501'; end if;
  if d.status = 'closed' then raise exception 'GD_ALREADY_CLOSED: this deposit has already been ended' using errcode = '22023'; end if;
  select count(*) into v_n from public.goods_deposit_pickups where deposit_id = d.id;
  if p_seen is null or p_seen <> v_n then raise exception 'GD_CHANGED: this deposit changed meanwhile (% pick-ups now), look again', v_n using errcode = '22023'; end if;
  if p_lines is null or jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) = 0 then raise exception 'GD_NO_ITEMS: add at least one item' using errcode = '22023'; end if;
  if jsonb_array_length(p_lines) > 50 then raise exception 'GD_TOO_MANY_ITEMS: at most 50 items' using errcode = '22023'; end if;
  insert into public.goods_deposit_pickups (deposit_id, pickup_no, created_by, note) values (d.id, v_n + 1, auth.uid(), nullif(btrim(p_note), '')) returning id into k;
  for l in select value from jsonb_array_elements(p_lines) loop
    i := i + 1;
    if jsonb_typeof(l) <> 'object' then raise exception 'GD_BAD_ITEM: item % is not valid', i using errcode = '22023'; end if;
    begin v_line := (l ->> 'line_no')::integer; exception when others then v_line := null; end;
    begin v_qty := (l ->> 'qty')::numeric; exception when others then v_qty := null; end;
    if v_line is null then raise exception 'GD_BAD_ITEM: item % is not valid', i using errcode = '22023'; end if;
    if v_line = any (v_lines) then raise exception 'GD_DUPLICATE_ITEM: item % is there twice', v_line using errcode = '22023'; end if;
    v_lines := v_lines || v_line;
    select qty - qty_out into v_left from public.goods_deposit_lines where deposit_id = d.id and line_no = v_line;
    if not found then raise exception 'GD_UNKNOWN_ITEM: item % is not in this deposit', v_line using errcode = '22023'; end if;
    if v_qty is null or v_qty <= 0 or v_qty <> round(v_qty, 2) then raise exception 'GD_BAD_QTY: the quantity of item % must be more than 0', v_line using errcode = '22023'; end if;
    if v_qty > v_left then raise exception 'GD_MORE_THAN_LEFT: item % has only % left', v_line, v_left using errcode = '22023'; end if;
    update public.goods_deposit_lines set qty_out = qty_out + v_qty where deposit_id = d.id and line_no = v_line;
    insert into public.goods_deposit_pickup_lines (pickup_id, line_no, qty) values (k, v_line, v_qty);
  end loop;
  perform public.shop_log('goods_deposit', d.id::text, 'goods_deposit.pickup', jsonb_build_object('no', d.deposit_no, 'pickup', v_n + 1, 'items', i));
  if not exists (select 1 from public.goods_deposit_lines where deposit_id = d.id and qty_out < qty) then
    update public.goods_deposits set status = 'closed', closed_at = now(), closed_by = auth.uid(), closed_as = 'staff', close_note = nullif(btrim(p_note), '') where id = d.id;
    perform public.shop_log('goods_deposit', d.id::text, 'goods_deposit.close', jsonb_build_object('no', d.deposit_no, 'as', 'staff', 'all_picked_up', true));
  end if;
  return public.gd_view(d.id);
end $$;

revoke all on function public.gd_count_unit(text, text), public.gd_pickup(uuid, jsonb, integer, text) from public, anon;
revoke all on function public.gd_view(uuid) from public, anon, authenticated;            -- still an inner helper
revoke all on function public.gd_count_unit(text, text) from authenticated;
grant execute on function public.gd_pickup(uuid, jsonb, integer, text) to authenticated;
