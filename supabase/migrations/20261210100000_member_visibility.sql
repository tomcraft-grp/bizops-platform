-- Product visibility per member (owner's request 2026-12-10): which product groups / categories ONE person sees in the customer shop.
--   e.g. member A = [POD, Kratom drink] sees both; member B = [Kratom drink] sees the drinks only. Nobody chosen for = sees everything, exactly as before.
--
-- What it adds
--   * public.shop_member_categories       one row per (member, product category or GROUP). A group covers every category in it, also the ones added later.
--                                         NO ROW for a person = everything is visible (the state of every member right after this migration).
--   * shop_visible_categories()           internal: the category codes the signed-in person may see; null = everything.
--   * shop_member_visibility()            staff: the choices with how many products each has on sale, and who has been limited to what.
--   * shop_member_set_categories(p, c)    SUPER_ADMIN: limit a member to these categories / groups; an empty list = everything again. Every real change is written to
--                                         auth_audit_logs (action 'visibility_change'), which the activity log already shows.
-- What it changes (CREATE OR REPLACE, same signature, same privileges; only the filter is new): every way a customer reaches a product
--   * shop_facets, shop_catalog, shop_product, shop_home                    browsing, searching, a direct link, options, best sellers
--   * shop_quote_internal                                                   the price check, the checkout QR and shop_place_order all use it: a product outside the person's
--                                                                           groups is 'not_found', so it cannot be ordered from an old cart or "order again" either
--   * customer_app_views.sku_catalog                                        the DEV APP data source
-- Not changed: public.shop_sellable (the back office and the rewards engine read it), orders already placed, and an ADMIN's back office. The limit follows the PERSON, so it
-- also applies to the shop screens of a member who is an ADMIN.
-- Rollback: supabase/rollbacks/20261210100000_member_visibility_down.sql (everybody sees everything again; the limits that were set are lost).

-- 1. Who sees what -----------------------------------------------------------------------------------------------------------------------------------------
create table public.shop_member_categories (
  profile_id  uuid not null references public.profiles (id) on delete cascade,
  category_id uuid not null references public.product_categories (id) on delete restrict,
  created_by  uuid default auth.uid(),
  created_at  timestamptz not null default now(),
  primary key (profile_id, category_id)
);
create index shop_member_categories_category_idx on public.shop_member_categories (category_id);
alter table public.shop_member_categories enable row level security;     -- no policy: read and written through the functions only
revoke all on public.shop_member_categories from public, anon, authenticated;
comment on table public.shop_member_categories is 'Which product categories / groups a member sees in the customer shop. No row for a member = everything.';

-- The shop's category of a product is the code of its category row (trigger sku_registry_category), so codes are what the shop functions compare.
create function public.shop_visible_categories() returns text[]
language sql stable security definer set search_path = public as $$
  select case when exists (select 1 from public.shop_member_categories m where m.profile_id = auth.uid()) then
    coalesce((select array_agg(distinct c.code) from public.shop_member_categories m
                join public.product_categories c on (c.id = m.category_id or c.parent_id = m.category_id) and not c.is_group
               where m.profile_id = auth.uid()), '{}'::text[]) end
$$;
revoke all on function public.shop_visible_categories() from public, anon, authenticated;

-- 2. Staff -------------------------------------------------------------------------------------------------------------------------------------------------
create function public.shop_member_visibility() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  perform public.shop_require_staff('see which products a member sees');
  return jsonb_build_object(
    'total', (select count(*) from public.shop_sellable),
    'choices', (select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'code', c.code, 'name_th', c.name_th, 'name_en', c.name_en, 'is_group', c.is_group, 'parent_id', c.parent_id,
        'on_sale', (select count(*) from public.shop_sellable v join public.product_categories k on k.code = v.category and not k.is_group where k.id = c.id or k.parent_id = c.id))
        order by coalesce(g.sort_order, c.sort_order), coalesce(g.name_th, c.name_th), c.is_group desc, c.sort_order, c.name_th), '[]'::jsonb)
      from public.product_categories c left join public.product_categories g on g.id = c.parent_id
      where c.is_active or exists (select 1 from public.shop_member_categories m where m.category_id = c.id)),
    'members', (select coalesce(jsonb_object_agg(m.profile_id, m.ids), '{}'::jsonb)
      from (select profile_id, jsonb_agg(category_id order by category_id) ids from public.shop_member_categories group by profile_id) m));
end $$;
revoke all on function public.shop_member_visibility() from public, anon;
grant execute on function public.shop_member_visibility() to authenticated;

-- p_categories: ids of categories and / or groups; null or empty = the member sees everything. Replaces what was set before. A category whose group is also in the list is
-- dropped (the group already covers it).
create function public.shop_member_set_categories(p_profile uuid, p_categories uuid[]) returns jsonb
language plpgsql security definer set search_path = public as $$
declare t public.profiles; ids uuid[]; was uuid[]; was_codes jsonb; now_codes jsonb;
begin
  if auth.uid() is null then raise exception 'Please sign in' using errcode = '42501'; end if;
  if not public.line_is_super() then raise exception 'Only a SUPER_ADMIN can choose which products a member sees' using errcode = '42501'; end if;
  if cardinality(p_categories) > 200 then raise exception 'BAD_VALUE' using errcode = '22023'; end if;
  select * into t from public.profiles where id = p_profile for update;          -- two changes of the same member wait for each other
  if not found then raise exception 'NOT_FOUND' using errcode = '22023'; end if;
  if exists (select 1 from unnest(p_categories) x where not exists (select 1 from public.product_categories c where c.id = x)) then
    raise exception 'CATEGORY_UNKNOWN' using errcode = '22023'; end if;
  select coalesce(array_agg(c.id order by c.id), '{}') into ids from public.product_categories c
   where c.id = any (p_categories) and (c.parent_id is null or c.parent_id <> all (p_categories));
  select coalesce(array_agg(m.category_id order by m.category_id), '{}') into was from public.shop_member_categories m where m.profile_id = t.id;
  if ids = was then return jsonb_build_object('changed', false, 'categories', to_jsonb(ids)); end if;
  select jsonb_agg(c.code order by c.code) into was_codes from public.product_categories c where c.id = any (was);
  select jsonb_agg(c.code order by c.code) into now_codes from public.product_categories c where c.id = any (ids);
  delete from public.shop_member_categories where profile_id = t.id and category_id <> all (ids);
  insert into public.shop_member_categories (profile_id, category_id) select t.id, x from unnest(ids) x on conflict do nothing;
  insert into public.auth_audit_logs (actor_id, action, detail)
    values (auth.uid(), 'visibility_change', jsonb_build_object('target', t.id, 'target_name', t.display_name,
      'changes', jsonb_build_object('products_seen', jsonb_build_object('old', coalesce(was_codes, to_jsonb('All products'::text)), 'new', coalesce(now_codes, to_jsonb('All products'::text))))));
  return jsonb_build_object('changed', true, 'categories', to_jsonb(ids));
end $$;
revoke all on function public.shop_member_set_categories(uuid, uuid[]) from public, anon;
grant execute on function public.shop_member_set_categories(uuid, uuid[]) to authenticated;

-- 3. The customer side: the same functions with the filter ---------------------------------------------------------------------------------------------------
create or replace function public.shop_facets()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare vis text[] := public.shop_visible_categories();   -- null = everything
begin
  perform public.shop_require_user();
  return jsonb_build_object(
    'categories', (select coalesce(jsonb_agg(jsonb_build_object('code', x.category, 'name_th', g.name_th, 'name_en', g.name_en, 'count', x.n,
        'image_url', coalesce(public.shop_image_url(g.image_path), x.img)) order by coalesce(g.sort_order, 100), x.category), '[]'::jsonb)
      from (select v.category, count(*) n, (array_agg(v.image_urls[1] order by v.featured desc, v.sku_seq) filter (where v.image_urls[1] is not null))[1] img
            from public.shop_sellable v where (vis is null or v.category = any (vis)) group by v.category) x
      left join public.shop_categories g on g.code = x.category),
    'brands', (select coalesce(jsonb_agg(jsonb_build_object('brand', b.brand, 'count', b.n) order by b.n desc, b.brand), '[]'::jsonb)
      from (select v.brand, count(*) n from public.shop_sellable v where v.brand is not null and (vis is null or v.category = any (vis)) group by v.brand) b),
    'no_brand_count', (select count(*) from public.shop_sellable v where v.brand is null and (vis is null or v.category = any (vis))));
end $$;

create or replace function public.shop_catalog(p_search text default null, p_category text default null, p_brand text default null,
  p_sort text default 'recommended', p_limit integer default 24, p_offset integer default 0, p_featured boolean default false)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare lim integer := least(greatest(coalesce(p_limit, 24), 1), 60); off integer := greatest(coalesce(p_offset, 0), 0);
        q text := nullif(btrim(coalesce(p_search, '')), ''); pat text; res jsonb;
        vis text[] := public.shop_visible_categories();   -- null = everything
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
      and (not coalesce(p_featured, false) or v.featured)
      and (vis is null or v.category = any (vis))),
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
declare v public.shop_sellable; vis text[] := public.shop_visible_categories();   -- null = everything
begin
  perform public.shop_require_user();
  select * into v from public.shop_sellable where sku_code = p_sku and (vis is null or category = any (vis));
  if not found then return null; end if;
  return public.shop_item_json(v) || jsonb_build_object(
    'siblings', case when v.family is null then '[]'::jsonb else (select coalesce(jsonb_agg(public.shop_item_json(s) order by s.sort_order, s.sku_seq), '[]'::jsonb)
      from public.shop_sellable s where s.family = v.family and s.sku_code <> v.sku_code and (vis is null or s.category = any (vis))) end,
    'related', (select coalesce(jsonb_agg(public.shop_item_json(r)), '[]'::jsonb) from (
      select * from public.shop_sellable r where r.category = v.category and r.sku_code <> v.sku_code
      order by (r.brand is not distinct from v.brand) desc, r.featured desc, r.sku_seq limit 6) r));
end $$;

create or replace function public.shop_home()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare vis text[] := public.shop_visible_categories();   -- null = everything
begin
  perform public.shop_require_user();
  return jsonb_build_object(
    'featured', (select coalesce(jsonb_agg(public.shop_item_json(x)), '[]'::jsonb) from (select * from public.shop_sellable where featured and (vis is null or category = any (vis)) order by sort_order, sku_seq limit 8) x),
    'newest', (select coalesce(jsonb_agg(public.shop_item_json(x)), '[]'::jsonb) from (select * from public.shop_sellable where (vis is null or category = any (vis)) order by sku_seq desc limit 8) x),
    -- best sellers from real orders of the last 90 days (empty, and hidden by the app, until orders exist)
    'popular', (select coalesce(jsonb_agg(public.shop_item_json(s) order by p.qty desc), '[]'::jsonb) from (
      select i.sku_code, sum(i.qty) qty from public.shop_order_items i
        join public.shop_orders o on o.id = i.order_id and o.status <> 'cancelled' and o.created_at > now() - interval '90 days'
      where vis is null or exists (select 1 from public.shop_sellable m where m.sku_code = i.sku_code and m.category = any (vis))
      group by i.sku_code order by sum(i.qty) desc limit 8) p
      join public.shop_sellable s on s.sku_code = p.sku_code));
end $$;

create or replace function public.shop_quote_internal(p_items jsonb, p_fulfilment text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare s public.shop_settings; lines jsonb := '[]'::jsonb; problems jsonb := '[]'::jsonb; subtotal numeric := 0; ship numeric := 0;
        r record; v public.shop_sellable; n integer; fee_free boolean;
        vis text[] := public.shop_visible_categories();   -- null = everything
begin
  select * into s from public.shop_settings where id;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then raise exception 'CART_EMPTY'; end if;
  if jsonb_array_length(p_items) > 40 then raise exception 'CART_TOO_LARGE'; end if;
  for r in
    select e ->> 'sku_code' as sku, sum(case when (e ->> 'qty') ~ '^[0-9]{1,3}$' then (e ->> 'qty')::int else 0 end) as qty
    from jsonb_array_elements(p_items) e where jsonb_typeof(e) = 'object' group by e ->> 'sku_code' order by e ->> 'sku_code'
  loop
    select * into v from public.shop_sellable where sku_code = r.sku and (vis is null or category = any (vis));   -- a product outside the person's groups is 'not_found', as if it did not exist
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
from public.shop_sellable v
where (select public.shop_visible_categories()) is null or v.category = any ((select public.shop_visible_categories())::text[]);
