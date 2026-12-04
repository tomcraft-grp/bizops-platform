-- Goods deposits ("ฝากสินค้า", owner 2026-12-04): a customer leaves goods with the shop ("keep 10 packs of water for me"). Staff record what is kept and how much,
-- both sides see it, and either the customer or the staff end it when the goods have been handed over.
--   goods_deposits / goods_deposit_lines: one deposit (GD-000001, the document numbering) for one customer (a profile), with its items (a product of the
--     catalogue or a typed name), quantities and units. Active until it is ended; ending records who (customer or staff), when and an optional note.
--   This is a record for people, not stock: the inventory is not changed (the goods were sold before, or are counted by the shop as it already does).
-- Every read and write goes through the functions below (RLS on, no table grants): staff (ADMIN / SUPER_ADMIN) record, list and end any deposit; a customer
-- reads and ends only their own. Rollback: supabase/rollbacks/20261204140000_goods_deposits_down.sql.

insert into public.doc_number_formats (doc_type, prefix, period_mode, digits, description)
  values ('GOODS_DEPOSIT', 'GD', 'none', 6, 'Goods kept for a customer') on conflict (doc_type) do nothing;

create table public.goods_deposits (
  id uuid primary key default gen_random_uuid(),
  deposit_no text not null unique,
  profile_id uuid not null references public.profiles (id) on delete restrict,
  customer_name text not null check (length(btrim(customer_name)) between 1 and 120),
  customer_phone text check (customer_phone is null or length(customer_phone) <= 20),
  note text check (note is null or length(note) <= 500),
  status text not null default 'active' check (status in ('active', 'closed')),
  created_by uuid not null references public.profiles (id) on delete restrict,
  created_at timestamptz not null default now(),
  closed_at timestamptz,
  closed_by uuid references public.profiles (id) on delete restrict,
  closed_as text check (closed_as in ('customer', 'staff')),
  close_note text check (close_note is null or length(close_note) <= 500),
  constraint goods_deposits_closed_shape check ((status = 'closed') = (closed_at is not null and closed_by is not null and closed_as is not null))
);
create index goods_deposits_profile_idx on public.goods_deposits (profile_id, status);
create index goods_deposits_status_idx on public.goods_deposits (status, created_at desc);

create table public.goods_deposit_lines (
  id uuid primary key default gen_random_uuid(),
  deposit_id uuid not null references public.goods_deposits (id) on delete cascade,
  line_no integer not null check (line_no between 1 and 50),
  sku_code text,                                                                 -- null: an item typed by name
  item_name text not null check (length(btrim(item_name)) between 1 and 200),
  unit text check (unit is null or length(unit) <= 30),
  qty numeric(12, 2) not null check (qty > 0 and qty <= 100000),
  unique (deposit_id, line_no)
);

alter table public.goods_deposits enable row level security;
alter table public.goods_deposit_lines enable row level security;
revoke all on public.goods_deposits, public.goods_deposit_lines from public, anon, authenticated;

-- ------------------------------------------------------------------------------------------------------------------------------------------- one deposit as JSON
create or replace function public.gd_view(p_id uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('id', d.id, 'deposit_no', d.deposit_no, 'status', d.status, 'profile_id', d.profile_id, 'customer_name', d.customer_name,
    'customer_phone', d.customer_phone, 'note', d.note, 'created_at', d.created_at, 'created_by_name', coalesce(cb.display_name, cb.email),
    'closed_at', d.closed_at, 'closed_as', d.closed_as, 'closed_by_name', coalesce(xb.display_name, xb.email), 'close_note', d.close_note,
    'lines', coalesce((select jsonb_agg(jsonb_build_object('line_no', l.line_no, 'sku_code', l.sku_code, 'item_name', l.item_name, 'unit', l.unit, 'qty', l.qty) order by l.line_no)
                       from public.goods_deposit_lines l where l.deposit_id = d.id), '[]'::jsonb))
  from public.goods_deposits d left join public.profiles cb on cb.id = d.created_by left join public.profiles xb on xb.id = d.closed_by
  where d.id = p_id
$$;

-- ------------------------------------------------------------------------------------------------------------------------------------------- staff: record one
-- p_lines: [{sku_code?, item_name?, qty, unit?}] (1 to 50). A sku_code must be a product of the catalogue (its name and unit are taken from it unless typed).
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

-- ------------------------------------------------------------------------------------------------------------------------------------------- staff: the list
-- p_status: 'active' | 'closed' | 'all'; p_q: part of the number, the customer's name or phone, or an item's name.
create or replace function public.gd_list(p_status text default 'active', p_q text default null, p_limit integer default 200) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare q text := nullif(btrim(p_q), '');
begin
  perform public.shop_require_staff('see the goods deposits');
  if coalesce(p_status, 'active') not in ('active', 'closed', 'all') then raise exception 'GD_BAD_FILTER: the status is active, closed or all' using errcode = '22023'; end if;
  return jsonb_build_object(
    'counts', jsonb_build_object('active', (select count(*) from public.goods_deposits where status = 'active'), 'closed', (select count(*) from public.goods_deposits where status = 'closed')),
    'items', coalesce((select jsonb_agg(public.gd_view(d.id) order by d.status, d.created_at desc) from (
      select d.id, d.status, d.created_at from public.goods_deposits d
       where (coalesce(p_status, 'active') = 'all' or d.status = coalesce(p_status, 'active'))
         and (q is null or d.deposit_no ilike '%' || q || '%' or d.customer_name ilike '%' || q || '%' or coalesce(d.customer_phone, '') ilike '%' || q || '%'
              or exists (select 1 from public.goods_deposit_lines l where l.deposit_id = d.id and (l.item_name ilike '%' || q || '%' or coalesce(l.sku_code, '') ilike '%' || q || '%')))
       order by d.status, d.created_at desc limit greatest(1, least(coalesce(p_limit, 200), 500))) d), '[]'::jsonb));
end $$;

-- staff: the customers (LINE members and anyone who signed in) and the products to choose from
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

-- ------------------------------------------------------------------------------------------------------------------------------------------- the customer: mine
create or replace function public.gd_my() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Please sign in' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(public.gd_view(d.id) order by d.status, d.created_at desc) from (
    select id, status, created_at from public.goods_deposits where profile_id = auth.uid() and (status = 'active' or closed_at > now() - interval '60 days')
     order by status, created_at desc limit 50) d), '[]'::jsonb);
end $$;

-- ------------------------------------------------------------------------------------------------------------------------------------------- end a deposit
-- The customer ends their own; staff end any. Ending twice is refused (GD_ALREADY_CLOSED), so two people ending it at once leave one record.
create or replace function public.gd_close(p_id uuid, p_note text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare d public.goods_deposits; v_as text;
begin
  if auth.uid() is null then raise exception 'Please sign in' using errcode = '42501'; end if;
  if p_note is not null and length(p_note) > 500 then raise exception 'GD_NOTE_TOO_LONG: the note is at most 500 characters' using errcode = '22023'; end if;
  select * into d from public.goods_deposits where id = p_id for update;
  if not found then raise exception 'GD_NOT_FOUND: this deposit was not found' using errcode = '42501'; end if;
  if public.shop_is_staff() then v_as := 'staff';
  elsif d.profile_id = auth.uid() then v_as := 'customer';
  else raise exception 'GD_NOT_FOUND: this deposit was not found' using errcode = '42501'; end if;
  if d.status = 'closed' then raise exception 'GD_ALREADY_CLOSED: this deposit has already been ended' using errcode = '22023'; end if;
  update public.goods_deposits set status = 'closed', closed_at = now(), closed_by = auth.uid(), closed_as = v_as, close_note = nullif(btrim(p_note), '') where id = p_id;
  perform public.shop_log('goods_deposit', p_id::text, 'goods_deposit.close', jsonb_build_object('no', d.deposit_no, 'as', v_as));
  return public.gd_view(p_id);
end $$;

revoke all on function public.gd_view(uuid), public.gd_create(uuid, jsonb, text), public.gd_list(text, text, integer), public.gd_choices(), public.gd_my(), public.gd_close(uuid, text) from public, anon;
revoke all on function public.gd_view(uuid) from authenticated;                    -- an inner helper: no access check of its own
grant execute on function public.gd_create(uuid, jsonb, text), public.gd_list(text, text, integer), public.gd_choices(), public.gd_my(), public.gd_close(uuid, text) to authenticated;
