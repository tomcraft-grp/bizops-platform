-- Tests for 20261204140000_goods_deposits.sql, run after the migration in ONE transaction that always rolls back (scripts/run-goods-deposits-sql-tests.sh).
-- Real data: A and B = two real USER profiles (customers), S = a real SUPER_ADMIN, a real catalogue product. Every deposit written here disappears with the rollback.
create temp table t_res (n serial, test text, ok boolean, detail text);
create temp table t_ctx (k text primary key, v text);
grant all on t_res, t_ctx to authenticated, anon; grant usage on sequence t_res_n_seq to authenticated, anon;
create or replace function pg_temp.chk(p_test text, p_ok boolean, p_detail text default null) returns void language sql as $$ insert into t_res (test, ok, detail) values (p_test, coalesce(p_ok, false), p_detail) $$;
create or replace function pg_temp.as_user(uid text) returns void language sql as $$ select set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true) $$;
create or replace function pg_temp.c(k text) returns text language sql as $$ select v from t_ctx where t_ctx.k = $1 $$;
create or replace function pg_temp.put(k text, v text) returns void language sql as $$ insert into t_ctx values (k, v) on conflict (k) do update set v = excluded.v $$;
create or replace function pg_temp.err(p_sql text) returns text language plpgsql as $$ begin execute p_sql; return ''; exception when others then return sqlerrm; end $$;
create or replace function pg_temp.val(p_sql text) returns text language plpgsql as $$ declare r text; begin execute p_sql into r; return r; exception when others then return 'ERR ' || sqlerrm; end $$;
grant execute on all functions in schema pg_temp to authenticated, anon;

select pg_temp.put('A', (select id::text from public.profiles where role = 'USER' and status = 'active' order by created_at limit 1));
select pg_temp.put('B', (select id::text from public.profiles where role = 'USER' and status = 'active' order by created_at offset 1 limit 1));
select pg_temp.put('S', (select id::text from public.profiles where role = 'SUPER_ADMIN' and status = 'active' order by created_at limit 1));
select pg_temp.put('sku', (select sku_code from public.sku_master where status = 'active' and name_th is not null order by sku_code limit 1));
select pg_temp.chk('F0 fixtures: two customers, an admin, a product', (select count(*) from t_ctx where v is not null) = 4);

-- staff record a deposit: a catalogue product (its name and unit come from the catalogue) and a typed item
set local role authenticated; select pg_temp.as_user(pg_temp.c('S'));
select pg_temp.put('d1', public.gd_create(pg_temp.c('A')::uuid, jsonb_build_array(jsonb_build_object('sku_code', pg_temp.c('sku'), 'qty', 10), jsonb_build_object('item_name', 'น้ำดื่ม 600 ml', 'qty', 3, 'unit', 'แพ็ค')), 'keep until Friday')::text);
select pg_temp.chk('C1 a deposit gets a GD number, active, for customer A', (pg_temp.c('d1')::jsonb ->> 'deposit_no') ~ '^GD-\d{6}$' and pg_temp.c('d1')::jsonb ->> 'status' = 'active' and pg_temp.c('d1')::jsonb ->> 'profile_id' = pg_temp.c('A'), pg_temp.c('d1')::jsonb ->> 'deposit_no');
select pg_temp.chk('C2 two lines: the product named from the catalogue, the typed one as typed', jsonb_array_length(pg_temp.c('d1')::jsonb -> 'lines') = 2
  and pg_temp.c('d1')::jsonb -> 'lines' -> 0 ->> 'item_name' = (select name_th from public.sku_master where sku_code = pg_temp.c('sku'))
  and (pg_temp.c('d1')::jsonb -> 'lines' -> 0 ->> 'qty')::numeric = 10 and pg_temp.c('d1')::jsonb -> 'lines' -> 1 ->> 'unit' = 'แพ็ค', pg_temp.c('d1')::jsonb ->> 'lines');
select pg_temp.chk('C3 who recorded it and the note are kept', pg_temp.c('d1')::jsonb ->> 'created_by_name' is not null and pg_temp.c('d1')::jsonb ->> 'note' = 'keep until Friday');
select pg_temp.chk('C4 no items: refused', pg_temp.err(format('select public.gd_create(%L::uuid, ''[]''::jsonb)', pg_temp.c('A'))) like 'GD_NO_ITEMS%');
select pg_temp.chk('C5 a zero or negative quantity: refused', pg_temp.err(format('select public.gd_create(%L::uuid, ''[{"item_name":"x","qty":0}]''::jsonb)', pg_temp.c('A'))) like 'GD_BAD_QTY%'
  and pg_temp.err(format('select public.gd_create(%L::uuid, ''[{"item_name":"x","qty":-2}]''::jsonb)', pg_temp.c('A'))) like 'GD_BAD_QTY%');
select pg_temp.chk('C6 an unknown product: refused', pg_temp.err(format('select public.gd_create(%L::uuid, ''[{"sku_code":"NO-SUCH-SKU","qty":1}]''::jsonb)', pg_temp.c('A'))) like 'GD_UNKNOWN_PRODUCT%');
select pg_temp.chk('C7 an item with neither product nor name: refused', pg_temp.err(format('select public.gd_create(%L::uuid, ''[{"qty":1}]''::jsonb)', pg_temp.c('A'))) like 'GD_NO_NAME%');
select pg_temp.chk('C8 an unknown customer: refused', pg_temp.err('select public.gd_create(gen_random_uuid(), ''[{"item_name":"x","qty":1}]''::jsonb)') like 'GD_CUSTOMER_NOT_FOUND%');
select pg_temp.put('d2', public.gd_create(pg_temp.c('B')::uuid, '[{"item_name":"น้ำแข็ง","qty":2,"unit":"ถุง"}]'::jsonb)::text);
select pg_temp.chk('C9 numbers follow each other', right(pg_temp.c('d2')::jsonb ->> 'deposit_no', 6)::int = right(pg_temp.c('d1')::jsonb ->> 'deposit_no', 6)::int + 1);

-- staff list and search
select pg_temp.chk('L1 the active list has both, with the counts', (select count(*) from jsonb_array_elements(public.gd_list('active') -> 'items') x where x ->> 'id' in (pg_temp.c('d1')::jsonb ->> 'id', pg_temp.c('d2')::jsonb ->> 'id')) = 2
  and (public.gd_list('active') -> 'counts' ->> 'active')::int >= 2);
select pg_temp.chk('L2 search by an item name finds only that deposit', (select count(*) from jsonb_array_elements(public.gd_list('all', 'น้ำแข็ง') -> 'items') x where x ->> 'id' = pg_temp.c('d1')::jsonb ->> 'id') = 0
  and (select count(*) from jsonb_array_elements(public.gd_list('all', 'น้ำแข็ง') -> 'items') x where x ->> 'id' = pg_temp.c('d2')::jsonb ->> 'id') = 1);
select pg_temp.chk('L3 search by the number', jsonb_array_length(public.gd_list('all', pg_temp.c('d1')::jsonb ->> 'deposit_no') -> 'items') = 1);
select pg_temp.chk('L4 a bad filter is refused', pg_temp.err('select public.gd_list(''nope'')') like 'GD_BAD_FILTER%');
select pg_temp.chk('L5 the choices: customers include A, products include the product', exists (select 1 from jsonb_array_elements(public.gd_choices() -> 'customers') x where x ->> 'id' = pg_temp.c('A'))
  and exists (select 1 from jsonb_array_elements(public.gd_choices() -> 'products') x where x ->> 'sku_code' = pg_temp.c('sku')));
reset role;

-- customers: each sees only their own, and cannot record or list
set local role authenticated; select pg_temp.as_user(pg_temp.c('A'));
select pg_temp.chk('M1 A sees their deposit and not B''s', exists (select 1 from jsonb_array_elements(public.gd_my()) x where x ->> 'id' = pg_temp.c('d1')::jsonb ->> 'id')
  and not exists (select 1 from jsonb_array_elements(public.gd_my()) x where x ->> 'id' = pg_temp.c('d2')::jsonb ->> 'id'));
select pg_temp.chk('M2 a customer cannot record a deposit', pg_temp.err(format('select public.gd_create(%L::uuid, ''[{"item_name":"x","qty":1}]''::jsonb)', pg_temp.c('A'))) like 'You are not allowed%');
select pg_temp.chk('M3 a customer cannot list everyone''s', pg_temp.err('select public.gd_list()') like 'You are not allowed%' and pg_temp.err('select public.gd_choices()') like 'You are not allowed%');
select pg_temp.chk('M4 a customer cannot end someone else''s', pg_temp.err(format('select public.gd_close(%L::uuid)', pg_temp.c('d2')::jsonb ->> 'id')) like 'GD_NOT_FOUND%');
select pg_temp.chk('M5 no direct table access', pg_temp.err('select count(*) from public.goods_deposits') like 'permission denied%' and pg_temp.err('select count(*) from public.goods_deposit_lines') like 'permission denied%');
select pg_temp.chk('M6 the inner view helper is not callable', pg_temp.err(format('select public.gd_view(%L::uuid)', pg_temp.c('d2')::jsonb ->> 'id')) like 'permission denied%');
select pg_temp.put('x1', public.gd_close((pg_temp.c('d1')::jsonb ->> 'id')::uuid, 'picked up all')::text);
select pg_temp.chk('E1 the customer ends their own: closed, by the customer, with the note', pg_temp.c('x1')::jsonb ->> 'status' = 'closed' and pg_temp.c('x1')::jsonb ->> 'closed_as' = 'customer'
  and pg_temp.c('x1')::jsonb ->> 'close_note' = 'picked up all' and pg_temp.c('x1')::jsonb ->> 'closed_at' is not null);
select pg_temp.chk('E2 ending it again is refused', pg_temp.err(format('select public.gd_close(%L::uuid)', pg_temp.c('d1')::jsonb ->> 'id')) like 'GD_ALREADY_CLOSED%');
select pg_temp.chk('E3 an ended deposit still shows in "mine"', exists (select 1 from jsonb_array_elements(public.gd_my()) x where x ->> 'id' = pg_temp.c('d1')::jsonb ->> 'id' and x ->> 'status' = 'closed'));
reset role;

set local role authenticated; select pg_temp.as_user(pg_temp.c('S'));
select pg_temp.put('x2', public.gd_close((pg_temp.c('d2')::jsonb ->> 'id')::uuid)::text);
select pg_temp.chk('E4 staff end a customer''s deposit: closed by staff', pg_temp.c('x2')::jsonb ->> 'closed_as' = 'staff' and pg_temp.c('x2')::jsonb ->> 'closed_by_name' is not null);
select pg_temp.chk('E5 the closed list has both', (select count(*) from jsonb_array_elements(public.gd_list('closed') -> 'items') x where x ->> 'id' in (pg_temp.c('d1')::jsonb ->> 'id', pg_temp.c('d2')::jsonb ->> 'id')) = 2);
reset role;

select pg_temp.chk('S1 anon can call nothing', not has_function_privilege('anon', 'public.gd_my()', 'execute') and not has_function_privilege('anon', 'public.gd_close(uuid, text)', 'execute')
  and not has_function_privilege('anon', 'public.gd_create(uuid, jsonb, text)', 'execute'));
select pg_temp.chk('S2 RLS is on both tables', (select bool_and(relrowsecurity) from pg_class where oid in ('public.goods_deposits'::regclass, 'public.goods_deposit_lines'::regclass)));
select pg_temp.chk('S3 the actions are logged', (select count(*) from public.shop_events where entity = 'goods_deposit' and entity_id in (pg_temp.c('d1')::jsonb ->> 'id', pg_temp.c('d2')::jsonb ->> 'id')) = 4);

-- the result
do $$ declare r text; begin
  select string_agg(case when ok then 'ok   ' else 'FAIL ' end || test || coalesce(' [' || detail || ']', ''), E'\n' order by n) into r from t_res;
  raise exception E'GOODS_DEPOSITS_TESTS % of % passed\n%', (select count(*) filter (where ok) from t_res), (select count(*) from t_res), r;
end $$;
