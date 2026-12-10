-- Rolls back 20261210100000_member_visibility.sql: the five shop functions and the DEV APP view exactly as before, then the new functions and the table are dropped.
-- WARNING: every member sees every product again, and the limits that were set are lost. Look first:  select * from public.shop_member_categories;
-- The audit rows (auth_audit_logs, action 'visibility_change') stay. Afterwards delete version 20261210100000 from supabase_migrations.schema_migrations.

create or replace function public.shop_facets()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  perform public.shop_require_user();
  return jsonb_build_object(
    'categories', (select coalesce(jsonb_agg(jsonb_build_object('code', x.category, 'name_th', g.name_th, 'name_en', g.name_en, 'count', x.n,
        'image_url', coalesce(public.shop_image_url(g.image_path), x.img)) order by coalesce(g.sort_order, 100), x.category), '[]'::jsonb)
      from (select v.category, count(*) n, (array_agg(v.image_urls[1] order by v.featured desc, v.sku_seq) filter (where v.image_urls[1] is not null))[1] img
            from public.shop_sellable v group by v.category) x
      left join public.shop_categories g on g.code = x.category),
    'brands', (select coalesce(jsonb_agg(jsonb_build_object('brand', b.brand, 'count', b.n) order by b.n desc, b.brand), '[]'::jsonb)
      from (select v.brand, count(*) n from public.shop_sellable v where v.brand is not null group by v.brand) b),
    'no_brand_count', (select count(*) from public.shop_sellable v where v.brand is null));
end $$;

create or replace function public.shop_catalog(p_search text default null, p_category text default null, p_brand text default null,
  p_sort text default 'recommended', p_limit integer default 24, p_offset integer default 0, p_featured boolean default false)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare lim integer := least(greatest(coalesce(p_limit, 24), 1), 60); off integer := greatest(coalesce(p_offset, 0), 0);
        q text := nullif(btrim(coalesce(p_search, '')), ''); pat text; res jsonb;
begin
  perform public.shop_require_user();
  if q is not null then
    if length(q) > 80 then q := left(q, 80); end if;
    pat := '%' || replace(replace(replace(q, '\', '\\'), '%', '\%'), '_', '\_') || '%';
  end if;
  with m as (
    select v.* from public.shop_sellable v
    where (q is null or v.sku_code ilike pat or v.name_full ilike pat or v.name_th ilike pat or v.name_en ilike pat or v.brand ilike pat or v.barcode ilike pat)
      and (nullif(p_category, '') is null or v.category = p_category)
      and (nullif(p_brand, '') is null or case when p_brand = '__none__' then v.brand is null else v.brand = p_brand end)
      and (not coalesce(p_featured, false) or v.featured)),
  pg as (
    select * from m
    order by
      case when p_sort = 'price_asc' then price end asc,
      case when p_sort = 'price_desc' then price end desc,
      case when p_sort = 'newest' then sku_seq end desc,
      case when p_sort = 'name' then name_full end asc,
      case when coalesce(p_sort, 'recommended') = 'recommended' then featured end desc,
      available desc, sort_order, sku_seq
    limit lim offset off)
  select jsonb_build_object('total', (select count(*) from m),
    'items', coalesce((select jsonb_agg(public.shop_item_json(pg::public.shop_sellable)) from pg), '[]'::jsonb)) into res;
  return res;
end $$;

create or replace function public.shop_product(p_sku text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v public.shop_sellable;
begin
  perform public.shop_require_user();
  select * into v from public.shop_sellable where sku_code = p_sku;
  if not found then return null; end if;
  return public.shop_item_json(v) || jsonb_build_object(
    'siblings', case when v.family is null then '[]'::jsonb else (select coalesce(jsonb_agg(public.shop_item_json(s) order by s.sort_order, s.sku_seq), '[]'::jsonb)
      from public.shop_sellable s where s.family = v.family and s.sku_code <> v.sku_code) end,
    'related', (select coalesce(jsonb_agg(public.shop_item_json(r)), '[]'::jsonb) from (
      select * from public.shop_sellable r where r.category = v.category and r.sku_code <> v.sku_code
      order by (r.brand is not distinct from v.brand) desc, r.featured desc, r.sku_seq limit 6) r));
end $$;

create or replace function public.shop_home()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  perform public.shop_require_user();
  return jsonb_build_object(
    'featured', (select coalesce(jsonb_agg(public.shop_item_json(x)), '[]'::jsonb) from (select * from public.shop_sellable where featured order by sort_order, sku_seq limit 8) x),
    'newest', (select coalesce(jsonb_agg(public.shop_item_json(x)), '[]'::jsonb) from (select * from public.shop_sellable order by sku_seq desc limit 8) x),
    -- best sellers from real orders of the last 90 days (empty, and hidden by the app, until orders exist)
    'popular', (select coalesce(jsonb_agg(public.shop_item_json(s) order by p.qty desc), '[]'::jsonb) from (
      select i.sku_code, sum(i.qty) qty from public.shop_order_items i
        join public.shop_orders o on o.id = i.order_id and o.status <> 'cancelled' and o.created_at > now() - interval '90 days'
      group by i.sku_code order by sum(i.qty) desc limit 8) p
      join public.shop_sellable s on s.sku_code = p.sku_code));
end $$;

create or replace function public.shop_quote_internal(p_items jsonb, p_fulfilment text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare s public.shop_settings; lines jsonb := '[]'::jsonb; problems jsonb := '[]'::jsonb; subtotal numeric := 0; ship numeric := 0;
        r record; v public.shop_sellable; n integer; fee_free boolean;
begin
  select * into s from public.shop_settings where id;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then raise exception 'CART_EMPTY'; end if;
  if jsonb_array_length(p_items) > 40 then raise exception 'CART_TOO_LARGE'; end if;
  for r in
    select e ->> 'sku_code' as sku, sum(case when (e ->> 'qty') ~ '^[0-9]{1,3}$' then (e ->> 'qty')::int else 0 end) as qty
    from jsonb_array_elements(p_items) e where jsonb_typeof(e) = 'object' group by e ->> 'sku_code' order by e ->> 'sku_code'
  loop
    select * into v from public.shop_sellable where sku_code = r.sku;
    if r.qty < 1 or r.qty > 99 then
      lines := lines || jsonb_build_object('sku_code', r.sku, 'qty', r.qty, 'ok', false, 'problem', 'bad_qty', 'name', v.name_full);
      problems := problems || jsonb_build_array(jsonb_build_object('sku_code', r.sku, 'problem', 'bad_qty'));
    elsif v.sku_code is null then
      lines := lines || jsonb_build_object('sku_code', r.sku, 'qty', r.qty, 'ok', false, 'problem', 'not_found');
      problems := problems || jsonb_build_array(jsonb_build_object('sku_code', r.sku, 'problem', 'not_found'));
    elsif not v.available then
      lines := lines || jsonb_build_object('sku_code', r.sku, 'qty', r.qty, 'ok', false, 'problem', 'sold_out', 'name', v.name_full, 'unit_price', v.price, 'image_url', v.image_urls[1]);
      problems := problems || jsonb_build_array(jsonb_build_object('sku_code', r.sku, 'problem', 'sold_out'));
    elsif v.max_qty is not null and r.qty > v.max_qty then
      lines := lines || jsonb_build_object('sku_code', r.sku, 'qty', r.qty, 'ok', false, 'problem', 'over_limit', 'max_qty', v.max_qty, 'name', v.name_full, 'unit_price', v.price, 'image_url', v.image_urls[1]);
      problems := problems || jsonb_build_array(jsonb_build_object('sku_code', r.sku, 'problem', 'over_limit', 'max_qty', v.max_qty));
    else
      subtotal := subtotal + v.price * r.qty;
      lines := lines || jsonb_build_object('sku_code', r.sku, 'qty', r.qty, 'ok', true, 'name', v.name_full, 'unit', v.unit, 'pack_qty', v.pack_qty,
        'unit_price', v.price, 'line_total', v.price * r.qty, 'max_qty', v.max_qty, 'image_url', v.image_urls[1]);
    end if;
  end loop;
  if p_fulfilment = 'delivery' then
    if not s.delivery_enabled then problems := problems || jsonb_build_array(jsonb_build_object('problem', 'delivery_off')); end if;
    fee_free := s.free_shipping_min is not null and subtotal >= s.free_shipping_min;
    ship := case when fee_free then 0 else s.shipping_fee end;
  elsif p_fulfilment = 'pickup' then
    if not s.pickup_enabled then problems := problems || jsonb_build_array(jsonb_build_object('problem', 'pickup_off')); end if;
  else
    problems := problems || jsonb_build_array(jsonb_build_object('problem', 'bad_fulfilment'));
  end if;
  return jsonb_build_object('lines', lines, 'subtotal', subtotal, 'discount', 0, 'shipping_fee', ship, 'total', subtotal + ship,
    'fulfilment', p_fulfilment, 'free_shipping_min', s.free_shipping_min, 'ok', jsonb_array_length(problems) = 0 and subtotal > 0, 'problems', problems);
end $$;

create or replace view customer_app_views.sku_catalog with (security_barrier = true) as
select v.sku_code, v.name_full, v.name_th, v.name_en, v.brand, v.product_type, v.unit, v.price, v.retail_price,
       v.category, coalesce(v.description_th, v.description_en) as description, v.image_urls[1] as image_url,
       v.available, v.featured, v.badge
from public.shop_sellable v;

drop function public.shop_member_set_categories(uuid, uuid[]);
drop function public.shop_member_visibility();
drop function public.shop_visible_categories();
drop table public.shop_member_categories;
