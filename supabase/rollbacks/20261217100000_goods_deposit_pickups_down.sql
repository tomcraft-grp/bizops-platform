-- Rollback of 20261217100000_goods_deposit_pickups.sql. DELETES every pick-up recorded since and how much was picked up of each line (export them first if they
-- matter): deposits and their lines stay, each line again showing only what was left. A deposit the last pick-up ended stays ended.
-- gd_view goes back to its text in 20261211100000_security_hardening.sql, gd_create and gd_choices to theirs in 20261204140000_goods_deposits.sql (copied below). Then delete version 20261217100000 from
-- supabase_migrations.schema_migrations. An app still calling gd_pickup gets "function not found" (the page shows it as an error; nothing else breaks).
drop function if exists public.gd_pickup(uuid, jsonb, integer, text);
drop table if exists public.goods_deposit_pickup_lines;
drop table if exists public.goods_deposit_pickups;
create or replace function public.gd_view(p_id uuid) returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('id', d.id, 'deposit_no', d.deposit_no, 'status', d.status, 'profile_id', d.profile_id, 'customer_name', d.customer_name,
    'customer_phone', d.customer_phone, 'note', d.note, 'created_at', d.created_at, 'created_by_name', coalesce(cb.display_name, case when public.shop_is_staff() then cb.email end),
    'closed_at', d.closed_at, 'closed_as', d.closed_as, 'closed_by_name', coalesce(xb.display_name, case when public.shop_is_staff() then xb.email end), 'close_note', d.close_note,
    'lines', coalesce((select jsonb_agg(jsonb_build_object('line_no', l.line_no, 'sku_code', l.sku_code, 'item_name', l.item_name, 'unit', l.unit, 'qty', l.qty) order by l.line_no)
                       from public.goods_deposit_lines l where l.deposit_id = d.id), '[]'::jsonb))
  from public.goods_deposits d left join public.profiles cb on cb.id = d.created_by left join public.profiles xb on xb.id = d.closed_by
  where d.id = p_id
$$;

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
      select coalesce(nullif(btrim(m.name_th), ''), nullif(btrim(m.name_full), ''), nullif(btrim(m.name_en), ''), m.sku_code) as name, coalesce(m.unit_th, m.unit_en) as unit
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

create or replace function public.gd_choices() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  perform public.shop_require_staff('record a goods deposit');
  return jsonb_build_object(
    'customers', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'name', coalesce(nullif(btrim(p.display_name), ''), p.email, p.phone), 'phone', p.phone, 'role', p.role) order by p.display_name nulls last)
                           from public.profiles p where p.status = 'active' and (p.line_user_id is not null or p.role = 'USER')), '[]'::jsonb),
    'products', coalesce((select jsonb_agg(x order by (x ->> 'active')::boolean desc, x ->> 'name') from (
                           select jsonb_build_object('sku_code', m.sku_code, 'name', coalesce(nullif(btrim(m.name_th), ''), nullif(btrim(m.name_full), ''), nullif(btrim(m.name_en), ''), m.sku_code),
                                                     'unit', coalesce(m.unit_th, m.unit_en), 'active', m.status = 'active') as x
                             from public.sku_master m) s), '[]'::jsonb));
end $$;

alter table public.goods_deposit_lines drop constraint if exists goods_deposit_lines_qty_out;
alter table public.goods_deposit_lines drop column if exists qty_out;
drop function if exists public.gd_count_unit(text, text);
revoke all on function public.gd_view(uuid) from public, anon, authenticated;
