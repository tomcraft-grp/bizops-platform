-- Tests for 20261212120000_storefront_builder.sql, run after the migration in ONE transaction that always rolls back (scripts/run-storefront-sql-tests.sh).
-- S = a real SUPER_ADMIN, A = a real ADMIN whose access level the tests set, M = a real customer. Everything disappears with the rollback.
create temp table t_res (n serial, test text, ok boolean, detail text);
create temp table t_ctx (k text primary key, v text);
grant all on t_res, t_ctx to authenticated, anon; grant usage on sequence t_res_n_seq to authenticated, anon;
create or replace function pg_temp.chk(p_test text, p_ok boolean, p_detail text default null) returns void language sql as $$ insert into t_res (test, ok, detail) values (p_test, coalesce(p_ok, false), p_detail) $$;
create or replace function pg_temp.err_like(p_test text, p_sql text, p_pat text) returns void language plpgsql as $$
declare m text; begin
  begin execute p_sql; perform pg_temp.chk(p_test, false, 'no error (expected ' || p_pat || ')');
  exception when others then m := sqlerrm; perform pg_temp.chk(p_test, m ilike p_pat, m); end;
end $$;
create or replace function pg_temp.c(k text) returns text language sql as $$ select v from t_ctx where t_ctx.k = $1 $$;
create or replace function pg_temp.put(k text, v text) returns void language sql as $$ insert into t_ctx values (k, v) on conflict (k) do update set v = excluded.v $$;
create or replace function pg_temp.act(k text) returns void language sql as $$ select set_config('request.jwt.claims', json_build_object('sub', pg_temp.c(k), 'role', 'authenticated')::text, true) $$;
create or replace function pg_temp.sv(p_sql text) returns text language plpgsql security definer as $$ declare r text; begin execute p_sql into r; return r; end $$;
create or replace function pg_temp.n(p_sql text) returns integer language plpgsql as $$ declare r integer; begin execute p_sql; get diagnostics r = row_count; return r; end $$;
create or replace function pg_temp.cfg(p_home jsonb, p_look jsonb default '{"brand": "", "corners": "soft"}') returns jsonb language sql as $$
  select jsonb_build_object('schemaVersion', 1, 'kind', 'storefront', 'theme', '{}'::jsonb, 'brand', '{}'::jsonb, 'nav', '[{"id": "home"}]'::jsonb, 'onboarding', '{"slides": []}'::jsonb, 'look', p_look, 'home', p_home) $$;
create or replace function pg_temp.blk(p_type text, p_id text, p_props jsonb default '{}', p_more jsonb default '{}') returns jsonb language sql as $$
  select jsonb_build_object('id', p_id, 'type', p_type, 'on', true, 'hide', '[]'::jsonb, 'from', '', 'to', '', 'gap', 'm', 'bg', 'none', 'props', p_props) || p_more $$;
create or replace function pg_temp.item(p_id text, p_more jsonb default '{}') returns jsonb language sql as $$
  select jsonb_build_object('id', p_id, 'on', true, 'image', '', 'src', '', 'title', 'Hello', 'text', '', 'button', '', 'link', '', 'from', '', 'to', '') || p_more $$;
create or replace function pg_temp.val(variadic p_blocks jsonb[]) returns text language sql as $$ select public.customer_app_validate(pg_temp.cfg(to_jsonb(p_blocks))) $$;
create or replace function pg_temp.ban(p_more jsonb) returns text language sql as $$ select pg_temp.val(pg_temp.blk('banners', 'b1', jsonb_build_object('items', jsonb_build_array(pg_temp.item('i1', p_more))))) $$;

select pg_temp.put('S', (select id::text from public.profiles where role = 'SUPER_ADMIN' and status = 'active' order by created_at limit 1));
select pg_temp.put('A', (select id::text from public.profiles where role = 'ADMIN' and status = 'active' order by created_at limit 1));
select pg_temp.put('M', (select id::text from public.profiles where role = 'USER' and status = 'active' order by created_at limit 1));
delete from public.customer_app_staff_roles where user_id = pg_temp.c('A')::uuid;
select pg_temp.put('live0', coalesce((select published_version_id::text from public.customer_apps where id = 'line-liff'), ''));
select pg_temp.chk('F0 fixtures: a super admin, an admin, a customer, the app', (select count(*) from t_ctx where v is not null) = 4 and exists (select 1 from public.customer_apps where id = 'line-liff'));

-- ================================================================================================ the rules of a page
select pg_temp.chk('V1 a normal page is fine', pg_temp.val(pg_temp.blk('search', 'search'), pg_temp.blk('products', 'p1', '{"source": "newest", "skus": []}')) is null, pg_temp.val(pg_temp.blk('search', 'search')));
select pg_temp.chk('V2 a banner with a picture, a link and days is fine', pg_temp.ban('{"image": "https://x.supabase.co/storage/v1/object/public/customer-app-assets/a.webp", "link": "cat:Kratom drink", "from": "2026-12-01", "to": "2026-12-31"}') is null);
select pg_temp.chk('V3 every kind of link is accepted: ' || l, pg_temp.ban(jsonb_build_object('link', l)) is null, pg_temp.ban(jsonb_build_object('link', l)))
  from unnest(array['', 'shop', 'new', 'cart', 'orders', 'account', 'wallet', 'points', 'getreward', 'cat:พอต & น้ำ', 'sku:SKU-0001.A', 'url:https://line.me/R/ti/p/@shop']) l;
select pg_temp.chk('V4 a bad link is refused: ' || l, pg_temp.ban(jsonb_build_object('link', l)) like '%link%', pg_temp.ban(jsonb_build_object('link', l)))
  from unnest(array['url:http://x.com', 'url:data:text/html,x', 'http://x.com', 'admin', 'cat:', 'sku:a b', 'url:https://x.com/"onclick', E'cat:a\nb']) l;
select pg_temp.chk('V4 a javascript address is refused', pg_temp.ban('{"link": "url:javascript:alert(1)"}') is not null);
select pg_temp.chk('V5 a bad picture address is refused: ' || l, pg_temp.ban(jsonb_build_object('image', l)) like '%picture%', pg_temp.ban(jsonb_build_object('image', l)))
  from unnest(array['http://x.com/a.png', 'data:image/png;base64,AA', 'https://x.com/a b.png', '//x.com/a.png']) l;
select pg_temp.chk('V5 the uncropped picture is checked as well', pg_temp.ban('{"src": "http://x.com/a.png"}') like '%picture%');
select pg_temp.chk('V5 and the picture of a text part', pg_temp.val(pg_temp.blk('info', 'x', '{"image": "ftp://x.com/a.png", "link": ""}')) like '%picture%');
select pg_temp.chk('V6 an unknown part is refused', pg_temp.val(pg_temp.blk('html', 'x')) like '%not allowed%');
select pg_temp.chk('V6 parts with the same id are refused', pg_temp.val(pg_temp.blk('notice', 'x'), pg_temp.blk('info', 'x')) like '%unique%');
select pg_temp.chk('V6 a part of the app twice is refused', pg_temp.val(pg_temp.blk('search', 'x'), pg_temp.blk('search', 'y')) like '%once%');
select pg_temp.chk('V6 two banner parts are fine', pg_temp.val(pg_temp.blk('banners', 'x', '{"items": []}'), pg_temp.blk('banners', 'y', '{"items": []}')) is null);
select pg_temp.chk('V6 pictures with the same id are refused', pg_temp.val(pg_temp.blk('banners', 'x', jsonb_build_object('items', jsonb_build_array(pg_temp.item('i'), pg_temp.item('i'))))) like '%id%');
select pg_temp.chk('V7 more than 40 parts are refused', public.customer_app_validate(pg_temp.cfg((select jsonb_agg(pg_temp.blk('notice', 'n' || g)) from generate_series(1, 41) g))) like '%max 40%');
select pg_temp.chk('V7 40 parts are fine', public.customer_app_validate(pg_temp.cfg((select jsonb_agg(pg_temp.blk('notice', 'n' || g)) from generate_series(1, 40) g))) is null);
select pg_temp.chk('V7 more than 20 pictures are refused', pg_temp.val(pg_temp.blk('banners', 'x', jsonb_build_object('items', (select jsonb_agg(pg_temp.item('i' || g)) from generate_series(1, 21) g)))) like '%max 20%');
select pg_temp.chk('V7 more than 24 products are refused', pg_temp.val(pg_temp.blk('products', 'x', jsonb_build_object('skus', (select jsonb_agg('S' || g) from generate_series(1, 25) g)))) like '%max 24%');
select pg_temp.chk('V8 an end before the start is refused (part and picture)', pg_temp.val(pg_temp.blk('notice', 'x', '{}', '{"from": "2026-12-02", "to": "2026-12-01"}')) like '%ends before%' and pg_temp.ban('{"from": "2026-12-02", "to": "2026-12-01"}') like '%ends before%');
select pg_temp.chk('V8 a day that is no day is refused', pg_temp.ban('{"from": "tomorrow"}') like '%invalid day%');
select pg_temp.chk('V9 a page with everything hidden is refused', pg_temp.val(pg_temp.blk('notice', 'x', '{}', '{"on": false}')) like '%hidden%');
select pg_temp.chk('V9 code in a text is refused', pg_temp.ban('{"title": "<script>alert(1)</script>"}') like '%not allowed%');
select pg_temp.chk('V9 a very long text is refused', pg_temp.ban(jsonb_build_object('title', repeat('x', 1700))) like '%too long%');
select pg_temp.chk('V10 colours: own colour fine, anything else refused', public.customer_app_validate(pg_temp.cfg(jsonb_build_array(pg_temp.blk('all', 'a')), '{"brand": "#D6336C", "corners": "round"}')) is null
  and public.customer_app_validate(pg_temp.cfg(jsonb_build_array(pg_temp.blk('all', 'a')), '{"brand": "red;}", "corners": "round"}')) like '%colours%' and public.customer_app_validate(pg_temp.cfg(jsonb_build_array(pg_temp.blk('all', 'a')), '{"brand": ""}')) like '%colours%');
select pg_temp.chk('V11 the layouts of the advanced mode keep their own rules', public.customer_app_validate(pg_temp.cfg(jsonb_build_array(pg_temp.blk('search', 'a'))) - 'kind') is null
  and public.customer_app_validate(pg_temp.cfg(jsonb_build_array(pg_temp.blk('quick', 'a'))) - 'kind') like '%not allowed on home%');

-- ================================================================================================ who may do what
set local role authenticated;
select pg_temp.act('M');
select pg_temp.err_like('A1 a customer cannot make a draft', format('insert into public.customer_app_layouts (app_id, version_no, config, name) values (%L, 0, %L, %L)', 'line-liff', pg_temp.cfg(jsonb_build_array(pg_temp.blk('search', 's'))), 'x'), '%row-level security%');
select pg_temp.chk('A1 and sees no draft', (select count(*) from public.customer_app_layouts) = 0);
select pg_temp.act('A');
select pg_temp.err_like('A2 an admin without an access level cannot make a draft', format('insert into public.customer_app_layouts (app_id, version_no, config, name) values (%L, 0, %L, %L)', 'line-liff', pg_temp.cfg(jsonb_build_array(pg_temp.blk('search', 's'))), 'x'), '%row-level security%');
select pg_temp.act('S');
select public.customer_app_set_role(pg_temp.c('A')::uuid, 'designer');
select pg_temp.act('A');
with d as (insert into public.customer_app_layouts (app_id, version_no, config, name) values ('line-liff', 0, pg_temp.cfg(jsonb_build_array(pg_temp.blk('search', 's'))), 'First') returning id) select pg_temp.put('D1', (select id::text from d));
select pg_temp.chk('A3 an editor makes a draft; who made it and who changed it is written down', (select status = 'draft' and created_by::text = pg_temp.c('A') and updated_by::text = pg_temp.c('A') and updated_by_email is not null from public.customer_app_layouts where id = pg_temp.c('D1')::uuid));
select pg_temp.err_like('A4 an editor cannot publish', format('select public.customer_app_publish(%L)', pg_temp.c('D1')), '%Only a publisher%');
select pg_temp.err_like('A4 and cannot take the page back', 'select public.customer_app_unpublish(''line-liff'')', '%Only a publisher%');
select pg_temp.err_like('A4 and cannot set the status by hand', format('update public.customer_app_layouts set status = %L where id = %L', 'published', pg_temp.c('D1')), '%');
select pg_temp.err_like('A4 and cannot give access', format('select public.customer_app_set_role(%L, %L)', pg_temp.c('M'), 'publisher'), '%Only an administrator%');
select pg_temp.act('S');
update public.customer_app_layouts set name = 'Second', updated_by = null where id = pg_temp.c('D1')::uuid;
select pg_temp.chk('A5 somebody else changes it: their name, not what was sent', (select updated_by::text = pg_temp.c('S') and created_by::text = pg_temp.c('A') from public.customer_app_layouts where id = pg_temp.c('D1')::uuid));

-- ================================================================================================ publish, history, back
select pg_temp.put('u1', (select updated_at::text from public.customer_app_layouts where id = pg_temp.c('D1')::uuid));
select pg_temp.err_like('P1 a draft that was changed after it was looked at is not published', format('select public.customer_app_publish(%L, null, %L::timestamptz - interval ''1 second'')', pg_temp.c('D1'), pg_temp.c('u1')), 'CHANGED_MEANWHILE%');
select pg_temp.chk('P1 nothing went live', coalesce((select published_version_id::text from public.customer_apps where id = 'line-liff'), '') = pg_temp.c('live0'));
update public.customer_app_layouts set config = pg_temp.cfg(jsonb_build_array(pg_temp.blk('html', 'x'))) where id = pg_temp.c('D1')::uuid;
select pg_temp.err_like('P2 a page that breaks a rule is not published', format('select public.customer_app_publish(%L)', pg_temp.c('D1')), '%not valid%');
update public.customer_app_layouts set config = pg_temp.cfg(jsonb_build_array(pg_temp.blk('search', 'one'))) where id = pg_temp.c('D1')::uuid;
select public.customer_app_set_role(pg_temp.c('A')::uuid, 'publisher');
select pg_temp.act('A');
select pg_temp.chk('P3 somebody with the right publishes', (select action = 'deploy' and status = 'succeeded' and actor_email is not null and message = 'hello' from public.customer_app_publish(pg_temp.c('D1')::uuid, ' hello ', (select updated_at from public.customer_app_layouts where id = pg_temp.c('D1')::uuid))));
select pg_temp.chk('P3 who and when is written down', (select status = 'published' and published_by::text = pg_temp.c('A') and published_at is not null and updated_by::text = pg_temp.c('S') from public.customer_app_layouts where id = pg_temp.c('D1')::uuid));
select pg_temp.act('M');
select pg_temp.chk('P3 customers get it', public.get_published_customer_layout('line-liff') ->> 'version_id' = pg_temp.c('D1'));
select pg_temp.act('A');
select pg_temp.err_like('P4 the same version twice is refused', format('select public.customer_app_publish(%L)', pg_temp.c('D1')), 'CHANGED_MEANWHILE%');
select pg_temp.chk('P4 a published version cannot be edited', pg_temp.n(format('update public.customer_app_layouts set name = %L where id = %L', 'x', pg_temp.c('D1'))) = 0);
select pg_temp.chk('P4 nor deleted', pg_temp.n(format('delete from public.customer_app_layouts where id = %L', pg_temp.c('D1'))) = 0);
with d as (insert into public.customer_app_layouts (app_id, version_no, config, name) values ('line-liff', 0, pg_temp.cfg(jsonb_build_array(pg_temp.blk('search', 'two'))), 'Next') returning id) select pg_temp.put('D2', (select id::text from d));
select pg_temp.act('M');
select pg_temp.chk('P5 a new draft changes nothing for customers', public.get_published_customer_layout('line-liff') ->> 'version_id' = pg_temp.c('D1'));
select pg_temp.act('A');
select pg_temp.put('x', (select id::text from public.customer_app_publish(pg_temp.c('D2')::uuid)));
select pg_temp.chk('P6 the next one takes its place', (select string_agg(status, ',' order by version_no) from public.customer_app_layouts where id in (pg_temp.c('D1')::uuid, pg_temp.c('D2')::uuid)) = 'superseded,published');
select pg_temp.put('x', (select id::text from public.customer_app_rollback(pg_temp.c('D1')::uuid, null)));
select pg_temp.chk('P7 an earlier one can be put back', public.get_published_customer_layout('line-liff') ->> 'version_id' = pg_temp.c('D1'));
select pg_temp.chk('P8 back to the original page', (select version_id is null and action = 'rollback' and from_version_id::text = pg_temp.c('D1') from public.customer_app_unpublish('line-liff', null)));
select pg_temp.chk('P8 customers get nothing = the built-in page', public.get_published_customer_layout('line-liff') is null);
select pg_temp.err_like('P8 twice is refused', 'select public.customer_app_unpublish(''line-liff'')', '%already live%');
select pg_temp.chk('P9 the history has the four changes with the person', (select count(*) = 4 and bool_and(actor_email is not null) from public.customer_app_deployments where version_id in (pg_temp.c('D1')::uuid, pg_temp.c('D2')::uuid) or from_version_id = pg_temp.c('D1')::uuid));
with d as (insert into public.customer_app_layouts (app_id, version_no, config, name) values ('line-liff', 0, pg_temp.cfg(jsonb_build_array(pg_temp.blk('search', 'x'))) - 'kind', 'Advanced') returning id) select pg_temp.put('D3', (select id::text from d));
select pg_temp.err_like('P10 a layout of the advanced mode does not skip its approval', format('select public.customer_app_publish(%L)', pg_temp.c('D3')), '%advanced mode%');
select pg_temp.chk('P11 a draft can be thrown away', pg_temp.n(format('delete from public.customer_app_layouts where id = %L', pg_temp.c('D3'))) = 1);

-- ================================================================================================ pictures
reset role;
insert into storage.objects (bucket_id, name) values ('customer-app-assets', 'library/aaaaaaaa-used.webp'), ('customer-app-assets', 'library/bbbbbbbb-free.webp');
set local role authenticated; select pg_temp.act('A');
with d as (insert into public.customer_app_layouts (app_id, version_no, config, name) values ('line-liff', 0, pg_temp.cfg(jsonb_build_array(pg_temp.blk('banners', 'b', jsonb_build_object('items', jsonb_build_array(pg_temp.item('i', '{"image": "https://x.supabase.co/storage/v1/object/public/customer-app-assets/library/aaaaaaaa-used.webp"}')))))), 'Pics') returning id) select pg_temp.put('D4', (select id::text from d));
select pg_temp.chk('S1 staff see the pictures', (select count(*) from storage.objects where bucket_id = 'customer-app-assets' and name in ('library/aaaaaaaa-used.webp', 'library/bbbbbbbb-free.webp')) = 2);
select pg_temp.chk('S2 a used picture is known as used', public.customer_app_asset_used('library/aaaaaaaa-used.webp') and not public.customer_app_asset_used('library/bbbbbbbb-free.webp'));
select set_config('storage.allow_delete_query', 'true', true);       -- the storage service sets this when it deletes
select pg_temp.chk('S3 a used picture cannot be deleted, a free one can', pg_temp.n('delete from storage.objects where bucket_id = ''customer-app-assets'' and name = ''library/aaaaaaaa-used.webp''') = 0
  and pg_temp.n('delete from storage.objects where bucket_id = ''customer-app-assets'' and name = ''library/bbbbbbbb-free.webp''') = 1);
select pg_temp.act('M');
select pg_temp.chk('S4 a customer cannot list them or delete one', (select count(*) from storage.objects where bucket_id = 'customer-app-assets') = 0 and pg_temp.n('delete from storage.objects where bucket_id = ''customer-app-assets''') = 0);
select pg_temp.chk('S5 a customer cannot use the "is it used" check to read an unpublished page', not public.customer_app_asset_used('library/aaaaaaaa-used.webp') and not public.customer_app_asset_used('"kind": "storefront"'));

-- ================================================================================================ chosen products
reset role;
select pg_temp.put('k1', (select sku_code from public.shop_sellable order by sku_code limit 1)), pg_temp.put('k2', (select sku_code from public.shop_sellable order by sku_code desc limit 1));
set local role authenticated; select pg_temp.act('M');
select pg_temp.chk('I1 the chosen products in the chosen order, each once, unknown ones left out', (select string_agg(e ->> 'sku_code', ',') from jsonb_array_elements(public.shop_items(array[pg_temp.c('k2'), 'NO-SUCH', pg_temp.c('k1'), pg_temp.c('k2')])) e) = pg_temp.c('k2') || ',' || pg_temp.c('k1'));
select pg_temp.chk('I1 nothing chosen = nothing', public.shop_items('{}') = '[]'::jsonb and public.shop_items(null) = '[]'::jsonb);
reset role;
insert into public.shop_member_categories (profile_id, category_id)
  select pg_temp.c('M')::uuid, c.id from public.product_categories c where not c.is_group and c.code <> (select category from public.shop_sellable where sku_code = pg_temp.c('k1')) limit 1 on conflict do nothing;
set local role authenticated; select pg_temp.act('M');
select pg_temp.chk('I2 a product the customer may not see is left out', public.shop_items(array[pg_temp.c('k1')]) = '[]'::jsonb);
reset role;
set local role anon; select set_config('request.jwt.claims', '{"role": "anon"}', true);
select pg_temp.err_like('I3 not signed in: products', 'select public.shop_items(''{x}'')', '%permission denied%');
select pg_temp.err_like('I3 not signed in: publish', format('select public.customer_app_publish(%L)', pg_temp.c('D4')), '%permission denied%');
select pg_temp.err_like('I3 not signed in: is a picture used', 'select public.customer_app_asset_used(''library/aaaaaaaa'')', '%permission denied%');
reset role;

do $$ declare r text; begin
  select string_agg(case when ok then 'ok   ' else 'FAIL ' end || test || coalesce(' [' || detail || ']', ''), E'\n' order by n) into r from t_res;
  raise exception E'STOREFRONT_TESTS % of % passed\n%', (select count(*) filter (where ok) from t_res), (select count(*) from t_res), r;
end $$;
