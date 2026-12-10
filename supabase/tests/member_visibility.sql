-- Tests for 20261210100000_member_visibility.sql, run after the migration in ONE transaction that always rolls back (scripts/run-member-visibility-sql-tests.sh).
-- Real data: S = a real SUPER_ADMIN, A = a real ADMIN, M1..M3 = real LINE members (USER); the real categories (group POD with Puff…, Kratom drink). Expected numbers are counted
-- straight from the internal view shop_sellable, so the tests keep passing when products are switched on or off. Everything disappears with the rollback.
create temp table t_res (n serial, test text, ok boolean, detail text);
create temp table t_ctx (k text primary key, v text);
grant all on t_res, t_ctx to authenticated, anon; grant usage on sequence t_res_n_seq to authenticated, anon;
create or replace function pg_temp.chk(p_test text, p_ok boolean, p_detail text default null) returns void language sql as $$ insert into t_res (test, ok, detail) values (p_test, coalesce(p_ok, false), p_detail) $$;
create or replace function pg_temp.err_like(p_test text, p_sql text, p_pat text) returns void language plpgsql as $$
declare m text; begin
  begin execute p_sql; perform pg_temp.chk(p_test, false, 'no error (expected ' || p_pat || ')');
  exception when others then m := sqlerrm; perform pg_temp.chk(p_test, m ilike p_pat, m); end;
end $$;
create or replace function pg_temp.as_user(uid uuid) returns void language sql as $$ select set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true) $$;
create or replace function pg_temp.c(k text) returns text language sql as $$ select v from t_ctx where t_ctx.k = $1 $$;
create or replace function pg_temp.put(k text, v text) returns void language sql as $$ insert into t_ctx values (k, v) on conflict (k) do update set v = excluded.v $$;
create or replace function pg_temp.sv(p_sql text) returns text language plpgsql security definer as $$ declare r text; begin execute p_sql into r; return r; end $$;
create or replace function pg_temp.sx(p_sql text) returns void language plpgsql security definer as $$ begin execute p_sql; end $$;

select pg_temp.put('S', (select id::text from public.profiles where role = 'SUPER_ADMIN' and status = 'active' order by created_at limit 1));
create or replace function pg_temp.js(p_sql text) returns jsonb language plpgsql as $$ declare r jsonb; begin execute p_sql into r; return r; end $$;
create or replace function pg_temp.id_of(p_code text) returns uuid language sql as $$ select pg_temp.sv(format('select id from public.product_categories where code = %L', p_code))::uuid $$;
create or replace function pg_temp.n_in(p_codes text[]) returns integer language sql as $$ select pg_temp.sv(format('select count(*) from public.shop_sellable where category = any (%L::text[])', p_codes))::int $$;
create or replace function pg_temp.cats(p_items jsonb) returns text language sql as $$ select string_agg(distinct e ->> 'category', ',' order by e ->> 'category') from jsonb_array_elements(p_items) e $$;
create or replace function pg_temp.audits(p uuid) returns integer language sql as $$
  select pg_temp.sv(format($q$select count(*) from public.auth_audit_logs where action = 'visibility_change' and detail ->> 'target' = %L$q$, p))::int $$;
create or replace function pg_temp.act(k text) returns void language sql as $$ select pg_temp.as_user(pg_temp.c(k)::uuid) $$;

select pg_temp.put('S', (select id::text from public.profiles where role = 'SUPER_ADMIN' and status = 'active' order by created_at limit 1));
select pg_temp.put('A', (select id::text from public.profiles where role = 'ADMIN' and status = 'active' order by created_at limit 1));
select pg_temp.put('M' || n, id::text) from (select id, row_number() over (order by created_at) n from public.profiles where role = 'USER' and status = 'active' and line_user_id is not null) x where n <= 3;
select pg_temp.put('kratom_sku', (select sku_code from public.shop_sellable where category = 'Kratom drink' and available order by sku_code limit 1));
select pg_temp.put('puff_sku', (select sku_code from public.shop_sellable where category = 'Puff' and available order by sku_code limit 1));
select pg_temp.put('all', (select count(*)::text from public.shop_sellable));
select pg_temp.put('orders', (select count(*)::text from public.shop_orders));
select pg_temp.put('pod', (select array_agg(c.code)::text from public.product_categories c join public.product_categories g on g.id = c.parent_id where g.code = 'POD'));
select pg_temp.chk('F0 fixtures: people, a kratom drink and a puff on sale, the POD group', (select count(*) from t_ctx where v is not null) = 10, (select string_agg(k, ',') from t_ctx where v is null));
select pg_temp.chk('F1 right after the migration nobody is limited', (select count(*) from public.shop_member_categories) = 0);

-- ================================================================================================ nobody limited = exactly as before
set local role authenticated; select pg_temp.act('M1');
select pg_temp.chk('B1 a member without a choice sees every product', (public.shop_catalog() ->> 'total') = pg_temp.c('all'), public.shop_catalog() ->> 'total');
select pg_temp.chk('B1 and every category', (select sum((c ->> 'count')::int) from jsonb_array_elements(public.shop_facets() -> 'categories') c) = pg_temp.c('all')::int);
select pg_temp.chk('B1 and may put any product in the cart', (public.shop_quote(jsonb_build_array(jsonb_build_object('sku_code', pg_temp.c('puff_sku'), 'qty', 1), jsonb_build_object('sku_code', pg_temp.c('kratom_sku'), 'qty', 1)), 'pickup') -> 'lines')::text not like '%not_found%');
select pg_temp.put('home_before', (public.shop_home() - 'popular')::text);
select pg_temp.put('popular_before', (select string_agg(e ->> 'sku_code', ',') from jsonb_array_elements(public.shop_home() -> 'popular') e));
select pg_temp.put('dev_before', public.customer_app_query('db:sku_catalog', null, '[]', null, 20, null, '{"fn":"count"}') #>> '{rows,0,value}');
select pg_temp.chk('B1 the DEV APP data source counts them all', pg_temp.c('dev_before') = pg_temp.c('all'), pg_temp.c('dev_before'));

-- ================================================================================================ who may read and set it
reset role;
select pg_temp.chk('A1 anon can call none of it', not has_function_privilege('anon', 'public.shop_member_set_categories(uuid, uuid[])', 'execute') and not has_function_privilege('anon', 'public.shop_member_visibility()', 'execute'));
select pg_temp.chk('A1 the internal function and the table are closed to everybody', not has_function_privilege('authenticated', 'public.shop_visible_categories()', 'execute')
  and not has_table_privilege('authenticated', 'public.shop_member_categories', 'select,insert,update,delete') and not has_table_privilege('anon', 'public.shop_member_categories', 'select,insert,update,delete'));
set local role authenticated;
select pg_temp.act('M1');
select pg_temp.err_like('A2 a member cannot read who sees what', 'select public.shop_member_visibility()', '%not allowed%');
select pg_temp.err_like('A2 a member cannot set it', format('select public.shop_member_set_categories(%L, null)', pg_temp.c('M1')), '%Only a SUPER_ADMIN%');
select pg_temp.act('A');
select pg_temp.chk('A3 an ADMIN can read it', jsonb_typeof(public.shop_member_visibility() -> 'choices') = 'array' and (public.shop_member_visibility() ->> 'total') = pg_temp.c('all'));
select pg_temp.err_like('A3 but cannot set it (not even their own)', format('select public.shop_member_set_categories(%L, null)', pg_temp.c('A')), '%Only a SUPER_ADMIN%');
select pg_temp.act('S');
select pg_temp.err_like('A4 an unknown category is refused', format('select public.shop_member_set_categories(%L, array[gen_random_uuid()])', pg_temp.c('M1')), '%CATEGORY_UNKNOWN%');
select pg_temp.err_like('A4 an unknown member is refused', 'select public.shop_member_set_categories(gen_random_uuid(), null)', '%NOT_FOUND%');
select pg_temp.chk('A5 the choices count what is on sale: the group counts all of its categories',
  (select (c ->> 'on_sale')::int from jsonb_array_elements(public.shop_member_visibility() -> 'choices') c where c ->> 'code' = 'POD') = pg_temp.n_in(pg_temp.c('pod')::text[])
  and (select (c ->> 'on_sale')::int from jsonb_array_elements(public.shop_member_visibility() -> 'choices') c where c ->> 'code' = 'Kratom drink') = pg_temp.n_in('{Kratom drink}'));

-- ================================================================================================ the owner's example: M1 = [POD, drinks], M2 = [drinks], M3 = nothing chosen
select pg_temp.chk('S1 M1 = POD + Kratom drink', (public.shop_member_set_categories(pg_temp.c('M1')::uuid, array[pg_temp.id_of('POD'), pg_temp.id_of('Kratom drink')]) ->> 'changed')::boolean);
select pg_temp.chk('S1 M2 = Kratom drink', (public.shop_member_set_categories(pg_temp.c('M2')::uuid, array[pg_temp.id_of('Kratom drink')]) ->> 'changed')::boolean);
select pg_temp.chk('S1 the same choice again changes nothing', not (public.shop_member_set_categories(pg_temp.c('M2')::uuid, array[pg_temp.id_of('Kratom drink'), pg_temp.id_of('Kratom drink')]) ->> 'changed')::boolean);
select pg_temp.chk('S1 one audit row per real change, with what it was and what it is', pg_temp.audits(pg_temp.c('M1')::uuid) = 1 and pg_temp.audits(pg_temp.c('M2')::uuid) = 1
  and pg_temp.sv(format($q$select detail #>> '{changes,products_seen,old}' || ' > ' || (detail #>> '{changes,products_seen,new}') from public.auth_audit_logs where action = 'visibility_change' and detail ->> 'target' = %L$q$, pg_temp.c('M2'))) = 'All products > ["Kratom drink"]');
select pg_temp.chk('S1 the staff list shows both members', (select count(*) from jsonb_object_keys(public.shop_member_visibility() -> 'members')) = 2
  and jsonb_array_length(public.shop_member_visibility() -> 'members' -> pg_temp.c('M1')) = 2);

select pg_temp.act('M1');
select pg_temp.chk('M1 sees exactly POD + drinks', (public.shop_catalog() ->> 'total')::int = pg_temp.n_in(pg_temp.c('pod')::text[] || 'Kratom drink'::text), public.shop_catalog() ->> 'total');
select pg_temp.chk('M1 can open both a puff and a drink', public.shop_product(pg_temp.c('puff_sku')) is not null and public.shop_product(pg_temp.c('kratom_sku')) is not null);

select pg_temp.act('M2');
select pg_temp.chk('M2 the catalogue has only drinks', (public.shop_catalog(p_limit => 60) ->> 'total')::int = pg_temp.n_in('{Kratom drink}') and pg_temp.cats(public.shop_catalog(p_limit => 60) -> 'items') = 'Kratom drink', pg_temp.cats(public.shop_catalog(p_limit => 60) -> 'items'));
select pg_temp.chk('M2 the filter offers only that category, no POD brand', jsonb_array_length(public.shop_facets() -> 'categories') = 1 and public.shop_facets() #>> '{categories,0,code}' = 'Kratom drink'
  and (select coalesce(sum((b ->> 'count')::int), 0) from jsonb_array_elements(public.shop_facets() -> 'brands') b) + (public.shop_facets() ->> 'no_brand_count')::int = pg_temp.n_in('{Kratom drink}'));
select pg_temp.chk('M2 asking for another category finds nothing', (public.shop_catalog(p_category => 'Puff') ->> 'total')::int = 0);
select pg_temp.chk('M2 searching for the exact code finds nothing', (public.shop_catalog(p_search => pg_temp.c('puff_sku')) ->> 'total')::int = 0);
select pg_temp.chk('M2 the direct link of a puff opens nothing', public.shop_product(pg_temp.c('puff_sku')) is null);
select pg_temp.chk('M2 a drink opens, and its options / related products are drinks', public.shop_product(pg_temp.c('kratom_sku')) is not null
  and coalesce(pg_temp.cats((public.shop_product(pg_temp.c('kratom_sku')) -> 'siblings') || (public.shop_product(pg_temp.c('kratom_sku')) -> 'related')), 'Kratom drink') = 'Kratom drink');
select pg_temp.chk('M2 the home page (featured, newest, best sellers) has only drinks', pg_temp.cats((public.shop_home() -> 'featured') || (public.shop_home() -> 'newest') || (public.shop_home() -> 'popular')) = 'Kratom drink',
  pg_temp.cats((public.shop_home() -> 'featured') || (public.shop_home() -> 'newest') || (public.shop_home() -> 'popular')));
select pg_temp.chk('M2 an old cart: the puff is refused as not found and its name and price are not given away',
  (public.shop_quote(jsonb_build_array(jsonb_build_object('sku_code', pg_temp.c('puff_sku'), 'qty', 1)), 'pickup') ->> 'ok')::boolean = false
  and public.shop_quote(jsonb_build_array(jsonb_build_object('sku_code', pg_temp.c('puff_sku'), 'qty', 1)), 'pickup') #>> '{lines,0,problem}' = 'not_found'
  and public.shop_quote(jsonb_build_array(jsonb_build_object('sku_code', pg_temp.c('puff_sku'), 'qty', 1)), 'pickup') #> '{lines,0,unit_price}' is null);
select pg_temp.chk('M2 the drink in the same cart is still fine', exists (select 1 from jsonb_array_elements(public.shop_quote(jsonb_build_array(jsonb_build_object('sku_code', pg_temp.c('puff_sku'), 'qty', 1), jsonb_build_object('sku_code', pg_temp.c('kratom_sku'), 'qty', 1)), 'pickup') -> 'lines') l
  where l ->> 'sku_code' = pg_temp.c('kratom_sku') and (l ->> 'ok')::boolean));
select pg_temp.chk('M2 the DEV APP data source has only drinks', (public.customer_app_query('db:sku_catalog', null, '[]', null, 20, null, '{"fn":"count"}') #>> '{rows,0,value}')::int = pg_temp.n_in('{Kratom drink}'));

select pg_temp.act('M3');
select pg_temp.chk('M3 (nothing chosen) still sees everything', (public.shop_catalog() ->> 'total') = pg_temp.c('all') and public.customer_app_query('db:sku_catalog', null, '[]', null, 20, null, '{"fn":"count"}') #>> '{rows,0,value}' = pg_temp.c('all'));
select pg_temp.chk('M3 the home page (featured, newest) is exactly what it was', (public.shop_home() - 'popular')::text = pg_temp.c('home_before'));
-- best sellers: products that sold equally often at the 8th place may swap (they always could: the function has no tie-break), so the rule is checked, not the exact list
select pg_temp.chk('M3 best sellers still follow the rule: on sale, and among the 8 most sold', not exists (
  select 1 from jsonb_array_elements(public.shop_home() -> 'popular') e where pg_temp.sv(format($q$
    with sold as (select i.sku_code, sum(i.qty) n from public.shop_order_items i join public.shop_orders o on o.id = i.order_id and o.status <> 'cancelled' and o.created_at > now() - interval '90 days' group by 1)
    select count(*) from sold where n > (select n from sold where sku_code = %L)$q$, e ->> 'sku_code'))::int >= 8),
  'before ' || pg_temp.c('popular_before') || ' / now ' || (select string_agg(e ->> 'sku_code', ',') from jsonb_array_elements(public.shop_home() -> 'popular') e));

-- ================================================================================================ ordering for real (the shop opened inside the test when it is closed)
reset role;
update public.shop_settings set shop_open = true, pickup_enabled = true, require_payment_slip = false where id;
set local role authenticated; select pg_temp.act('M2');
select pg_temp.err_like('O1 a product outside the choice cannot be ordered by calling the database directly', format($q$select public.shop_place_order('visibility-test-1', %L::jsonb, 'pickup', 'Test', '0812345678', null, null, null)$q$,
  jsonb_build_array(jsonb_build_object('sku_code', pg_temp.c('puff_sku'), 'qty', 1))), '%CART_INVALID%');
reset role;
select pg_temp.chk('O1 and no order was made', (select count(*)::text from public.shop_orders) = pg_temp.c('orders'));
set local role authenticated; select pg_temp.act('M2');
select pg_temp.put('cart', jsonb_build_array(jsonb_build_object('sku_code', pg_temp.c('kratom_sku'), 'qty', 1))::text);
select pg_temp.put('placed', public.shop_place_order('visibility-test-2', pg_temp.c('cart')::jsonb, 'pickup', 'Test', '0812345678', null, null, (public.shop_quote(pg_temp.c('cart')::jsonb, 'pickup') ->> 'total')::numeric)::text);
select pg_temp.chk('O2 a product inside the choice is ordered as always', pg_temp.c('placed')::jsonb ->> 'replay' = 'false' and pg_temp.c('placed')::jsonb #>> '{order,items,0,sku_code}' = pg_temp.c('kratom_sku'));
select pg_temp.act('S');
select pg_temp.put('x', public.shop_member_set_categories(pg_temp.c('M2')::uuid, array[pg_temp.id_of('POD')])::text);
select pg_temp.act('M2');
select pg_temp.chk('O3 after the choice changed, the order already placed is still there with its product, and a retry of that checkout returns it',
  (public.shop_my_order((pg_temp.c('placed')::jsonb #>> '{order,id}')::uuid) #>> '{items,0,sku_code}') = pg_temp.c('kratom_sku')
  and public.shop_place_order('visibility-test-2', pg_temp.c('cart')::jsonb, 'pickup', 'Test', '0812345678', null, null, null) ->> 'replay' = 'true');
select pg_temp.act('S');
select pg_temp.put('x', public.shop_member_set_categories(pg_temp.c('M2')::uuid, array[pg_temp.id_of('Kratom drink')])::text);
reset role;

-- ================================================================================================ an ADMIN who is limited; a category added to a group; back to everything
set local role authenticated; select pg_temp.act('S');
select pg_temp.put('x', public.shop_member_set_categories(pg_temp.c('A')::uuid, array[pg_temp.id_of('Kratom drink')])::text);
select pg_temp.act('A');
select pg_temp.chk('D1 the limit holds in the shop of an ADMIN too', (public.shop_catalog() ->> 'total')::int = pg_temp.n_in('{Kratom drink}'));
select pg_temp.chk('D1 their back office still has every product as on sale', (public.shop_admin_products(p_filter => 'visible') ->> 'total') = pg_temp.c('all') and (public.shop_admin_settings() ->> 'visible_products') = pg_temp.c('all'));
select pg_temp.act('S');
select pg_temp.put('x', public.shop_member_set_categories(pg_temp.c('M2')::uuid, array[pg_temp.id_of('POD'), pg_temp.id_of('Puff')])::text);
select pg_temp.chk('D2 a category is dropped when its group is chosen too', public.shop_member_visibility() -> 'members' -> pg_temp.c('M2') = jsonb_build_array(pg_temp.id_of('POD')));
select pg_temp.put('new_cat', public.product_category_save(null, jsonb_build_object('code', 'ZZ New pod', 'name_th', 'ทดสอบ', 'parent_id', pg_temp.id_of('POD'))) ->> 'id');
select pg_temp.put('x', public.sku_set_details(pg_temp.c('kratom_sku'), jsonb_build_object('category_id', pg_temp.c('new_cat')))::text);
select pg_temp.act('M2');
select pg_temp.chk('D3 a category added to the group later is seen without touching the member', public.shop_product(pg_temp.c('kratom_sku')) is not null);
select pg_temp.act('S');
select pg_temp.put('x', public.shop_member_set_categories(pg_temp.c('M2')::uuid, array[pg_temp.id_of('Device')])::text);
select pg_temp.act('M2');
select pg_temp.chk('D4 a category with nothing on sale shows an empty shop, never the whole shop', (public.shop_catalog() ->> 'total')::int = pg_temp.n_in('{Device}') and (public.shop_catalog() ->> 'total')::int < pg_temp.c('all')::int);
select pg_temp.act('S');
select pg_temp.chk('D5 an empty list = everything again', (public.shop_member_set_categories(pg_temp.c('M2')::uuid, '{}') ->> 'changed')::boolean);
select pg_temp.chk('D5 and the staff list no longer has the member', not (public.shop_member_visibility() -> 'members') ? pg_temp.c('M2'));
select pg_temp.act('M2');
select pg_temp.chk('D5 the member sees everything again at once', (public.shop_catalog() ->> 'total') = pg_temp.c('all'));
select pg_temp.act('S');
select pg_temp.chk('D6 the activity log shows the changes under "access"', exists (select 1 from jsonb_array_elements(public.activity_feed(now() - interval '1 hour', now() + interval '1 hour', 'access') -> 'items') i where i ->> 'action' = 'access.visibility_change'));
reset role;

do $$ declare r text; begin
  select string_agg(case when ok then 'ok   ' else 'FAIL ' end || test || coalesce(' [' || detail || ']', ''), E'\n' order by n) into r from t_res;
  raise exception E'MEMBER_VISIBILITY_TESTS % of % passed\n%', (select count(*) filter (where ok) from t_res), (select count(*) from t_res), r;
end $$;
