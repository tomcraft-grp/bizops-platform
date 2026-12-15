-- Tests for 20261217100000_goods_deposit_pickups.sql, run after the migration in ONE transaction that always rolls back (scripts/run-goods-deposit-pickups-sql-tests.sh).
-- Real data: A and B = two real USER profiles, S = a real SUPER_ADMIN, a real kratom drink of the catalogue (its size unit is ml). Everything written here disappears.
create temp table t_res (n serial, test text, ok boolean, detail text);
create temp table t_ctx (k text primary key, v text);
grant all on t_res, t_ctx to authenticated, anon; grant usage on sequence t_res_n_seq to authenticated, anon;
create or replace function pg_temp.chk(p_test text, p_ok boolean, p_detail text default null) returns void language sql as $$ insert into t_res (test, ok, detail) values (p_test, coalesce(p_ok, false), p_detail) $$;
create or replace function pg_temp.as_user(uid text) returns void language sql as $$ select set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true) $$;
create or replace function pg_temp.c(k text) returns text language sql as $$ select v from t_ctx where t_ctx.k = $1 $$;
create or replace function pg_temp.put(k text, v text) returns void language sql as $$ insert into t_ctx values (k, v) on conflict (k) do update set v = excluded.v $$;
create or replace function pg_temp.err(p_sql text) returns text language plpgsql as $$ begin execute p_sql; return ''; exception when others then return sqlerrm; end $$;
create or replace function pg_temp.j(k text) returns jsonb language sql as $$ select v::jsonb from t_ctx where t_ctx.k = $1 $$;
grant execute on all functions in schema pg_temp to authenticated, anon;

select pg_temp.put('A', (select id::text from public.profiles where role = 'USER' and status = 'active' order by created_at limit 1));
select pg_temp.put('B', (select id::text from public.profiles where role = 'USER' and status = 'active' order by created_at offset 1 limit 1));
select pg_temp.put('S', (select id::text from public.profiles where role = 'SUPER_ADMIN' and status = 'active' order by created_at limit 1));
select pg_temp.put('kratom', (select sku_code from public.sku_master where status = 'active' and lower(unit_en) = 'ml' and unit_th is null order by sku_code limit 1));
select pg_temp.put('puff', (select sku_code from public.sku_master where unit_th = 'คำ' order by sku_code limit 1));
select pg_temp.chk('F0 fixtures: two customers, an admin, a kratom drink, a puff product', (select count(*) from t_ctx where v is not null) = 5);

-- the counting unit
select pg_temp.chk('U1 a volume counts in bottles, anything else in pieces', public.gd_count_unit(null, 'ml') = 'ขวด' and public.gd_count_unit('มล', 'ml') = 'ขวด'
  and public.gd_count_unit('คำ', 'Puff') = 'ชิ้น' and public.gd_count_unit(null, null) = 'ชิ้น' and public.gd_count_unit('มิล', 'Mil') = 'ชิ้น');
select pg_temp.chk('U2 the catalogue is not changed (the kratom drink keeps its size unit)', (select unit_th is null and lower(unit_en) = 'ml' from public.sku_master where sku_code = pg_temp.c('kratom')));

set local role authenticated; select pg_temp.as_user(pg_temp.c('S'));
select pg_temp.chk('U3 the choices give the kratom drink in bottles, the puff product in pieces',
  (select x ->> 'unit' from jsonb_array_elements(public.gd_choices() -> 'products') x where x ->> 'sku_code' = pg_temp.c('kratom')) = 'ขวด'
  and (select x ->> 'unit' from jsonb_array_elements(public.gd_choices() -> 'products') x where x ->> 'sku_code' = pg_temp.c('puff')) = 'ชิ้น');
select pg_temp.put('d1', public.gd_create(pg_temp.c('A')::uuid, jsonb_build_array(jsonb_build_object('sku_code', pg_temp.c('kratom'), 'qty', 10),
  jsonb_build_object('sku_code', pg_temp.c('kratom'), 'qty', 2, 'unit', 'แพ็ค'), jsonb_build_object('item_name', 'น้ำแข็ง', 'qty', 2, 'unit', 'ถุง')))::text);
select pg_temp.chk('U4 a new deposit of the kratom drink counts in bottles; a typed unit wins', pg_temp.j('d1') -> 'lines' -> 0 ->> 'unit' = 'ขวด'
  and pg_temp.j('d1') -> 'lines' -> 1 ->> 'unit' = 'แพ็ค' and pg_temp.j('d1') -> 'lines' -> 2 ->> 'unit' = 'ถุง', pg_temp.j('d1') ->> 'lines');
select pg_temp.chk('V1 a new deposit: nothing picked up, everything left, no pick-ups', (pg_temp.j('d1') -> 'lines' -> 0 ->> 'qty_out')::numeric = 0
  and (pg_temp.j('d1') -> 'lines' -> 0 ->> 'left')::numeric = 10 and jsonb_array_length(pg_temp.j('d1') -> 'pickups') = 0);

-- a partial pick-up
select pg_temp.put('id', pg_temp.j('d1') ->> 'id');
select pg_temp.put('p1', public.gd_pickup(pg_temp.c('id')::uuid, '[{"line_no":1,"qty":3},{"line_no":3,"qty":2}]'::jsonb, 0, 'วันจันทร์')::text);
select pg_temp.chk('P1 3 of 10 bottles and all the ice: 7 bottles left, the ice line at 0, still kept', (pg_temp.j('p1') -> 'lines' -> 0 ->> 'left')::numeric = 7
  and (pg_temp.j('p1') -> 'lines' -> 0 ->> 'qty_out')::numeric = 3 and (pg_temp.j('p1') -> 'lines' -> 1 ->> 'left')::numeric = 2 and (pg_temp.j('p1') -> 'lines' -> 2 ->> 'left')::numeric = 0
  and pg_temp.j('p1') ->> 'status' = 'active', pg_temp.j('p1') ->> 'lines');
select pg_temp.chk('P2 the pick-up is kept: number 1, who, the note, its items with names and units', jsonb_array_length(pg_temp.j('p1') -> 'pickups') = 1
  and (pg_temp.j('p1') -> 'pickups' -> 0 ->> 'pickup_no')::int = 1 and pg_temp.j('p1') -> 'pickups' -> 0 ->> 'created_by_name' is not null
  and pg_temp.j('p1') -> 'pickups' -> 0 ->> 'note' = 'วันจันทร์' and jsonb_array_length(pg_temp.j('p1') -> 'pickups' -> 0 -> 'lines') = 2
  and pg_temp.j('p1') -> 'pickups' -> 0 -> 'lines' -> 0 ->> 'unit' = 'ขวด' and (pg_temp.j('p1') -> 'pickups' -> 0 -> 'lines' -> 1 ->> 'qty')::numeric = 2, pg_temp.j('p1') ->> 'pickups');
select pg_temp.chk('P3 the same tap again (the screen still saw 0 pick-ups) is refused: nothing taken twice',
  pg_temp.err(format('select public.gd_pickup(%L::uuid, ''[{"line_no":1,"qty":3}]''::jsonb, 0)', pg_temp.c('id'))) like 'GD_CHANGED%');
select pg_temp.chk('P4 more than is left is refused', pg_temp.err(format('select public.gd_pickup(%L::uuid, ''[{"line_no":1,"qty":8}]''::jsonb, 1)', pg_temp.c('id'))) like 'GD_MORE_THAN_LEFT%'
  and pg_temp.err(format('select public.gd_pickup(%L::uuid, ''[{"line_no":3,"qty":1}]''::jsonb, 1)', pg_temp.c('id'))) like 'GD_MORE_THAN_LEFT%');
select pg_temp.chk('P5 a zero, negative or 3-decimal quantity is refused', pg_temp.err(format('select public.gd_pickup(%L::uuid, ''[{"line_no":1,"qty":0}]''::jsonb, 1)', pg_temp.c('id'))) like 'GD_BAD_QTY%'
  and pg_temp.err(format('select public.gd_pickup(%L::uuid, ''[{"line_no":1,"qty":-1}]''::jsonb, 1)', pg_temp.c('id'))) like 'GD_BAD_QTY%'
  and pg_temp.err(format('select public.gd_pickup(%L::uuid, ''[{"line_no":1,"qty":1.005}]''::jsonb, 1)', pg_temp.c('id'))) like 'GD_BAD_QTY%');
select pg_temp.chk('P6 an item not in the deposit, an item twice, no items: refused', pg_temp.err(format('select public.gd_pickup(%L::uuid, ''[{"line_no":9,"qty":1}]''::jsonb, 1)', pg_temp.c('id'))) like 'GD_UNKNOWN_ITEM%'
  and pg_temp.err(format('select public.gd_pickup(%L::uuid, ''[{"line_no":1,"qty":1},{"line_no":1,"qty":1}]''::jsonb, 1)', pg_temp.c('id'))) like 'GD_DUPLICATE_ITEM%'
  and pg_temp.err(format('select public.gd_pickup(%L::uuid, ''[]''::jsonb, 1)', pg_temp.c('id'))) like 'GD_NO_ITEMS%'
  and pg_temp.err(format('select public.gd_pickup(%L::uuid, ''[{"qty":1}]''::jsonb, 1)', pg_temp.c('id'))) like 'GD_BAD_ITEM%');
reset role;
select pg_temp.chk('P7 a refused pick-up left nothing behind (one pick-up, the amounts as after P1)', (select count(*) from public.goods_deposit_pickups where deposit_id = pg_temp.c('id')::uuid) = 1
  and (select sum(qty_out) from public.goods_deposit_lines where deposit_id = pg_temp.c('id')::uuid) = 5);
set local role authenticated; select pg_temp.as_user(pg_temp.c('S'));
select pg_temp.chk('P8 an unknown deposit: refused', pg_temp.err('select public.gd_pickup(gen_random_uuid(), ''[{"line_no":1,"qty":1}]''::jsonb, 0)') like 'GD_NOT_FOUND%');
select pg_temp.chk('P9 the list shows what is left', (select (x -> 'lines' -> 0 ->> 'left')::numeric from jsonb_array_elements(public.gd_list('active') -> 'items') x where x ->> 'id' = pg_temp.c('id')) = 7);
reset role;

-- the customer: sees what is left and the history, cannot record a pick-up
update public.profiles set display_name = null where id = pg_temp.c('S')::uuid;            -- staff without a display name: only their e-mail is left to show
set local role authenticated; select pg_temp.as_user(pg_temp.c('A'));
select pg_temp.chk('M1 the customer sees 7 bottles left and pick-up 1', (select (x -> 'lines' -> 0 ->> 'left')::numeric = 7 and jsonb_array_length(x -> 'pickups') = 1
  from jsonb_array_elements(public.gd_my()) x where x ->> 'id' = pg_temp.c('id')));
select pg_temp.chk('M1b the customer never sees a staff e-mail address in the history', not exists (select 1 from jsonb_array_elements(public.gd_my()) x, jsonb_array_elements(x -> 'pickups') k
  where coalesce(k ->> 'created_by_name', '') like '%@%' or coalesce(x ->> 'created_by_name', '') like '%@%'));
select pg_temp.chk('M2 a customer cannot record a pick-up', pg_temp.err(format('select public.gd_pickup(%L::uuid, ''[{"line_no":1,"qty":1}]''::jsonb, 1)', pg_temp.c('id'))) like 'You are not allowed%');
select pg_temp.chk('M3 no direct access to the new tables, nor to the unit helper', pg_temp.err('select count(*) from public.goods_deposit_pickups') like 'permission denied%'
  and pg_temp.err('select count(*) from public.goods_deposit_pickup_lines') like 'permission denied%' and pg_temp.err('select public.gd_count_unit(null, null)') like 'permission denied%');
reset role;
set local role authenticated; select pg_temp.as_user(pg_temp.c('B'));
select pg_temp.chk('M4 another customer does not see it', not exists (select 1 from jsonb_array_elements(public.gd_my()) x where x ->> 'id' = pg_temp.c('id')));
reset role;

-- the rest: the deposit ends by itself
set local role authenticated; select pg_temp.as_user(pg_temp.c('S'));
select pg_temp.put('p2', public.gd_pickup(pg_temp.c('id')::uuid, '[{"line_no":1,"qty":4}]'::jsonb, 1)::text);
select pg_temp.chk('P10 a second pick-up: number 2, 3 bottles left, still kept', (pg_temp.j('p2') -> 'pickups' -> 1 ->> 'pickup_no')::int = 2 and (pg_temp.j('p2') -> 'lines' -> 0 ->> 'left')::numeric = 3
  and pg_temp.j('p2') ->> 'status' = 'active');
select pg_temp.put('p3', public.gd_pickup(pg_temp.c('id')::uuid, '[{"line_no":1,"qty":3},{"line_no":2,"qty":2}]'::jsonb, 2, 'รับครบ')::text);
select pg_temp.chk('P11 the last pick-up ends the deposit: closed by staff, its note kept', pg_temp.j('p3') ->> 'status' = 'closed' and pg_temp.j('p3') ->> 'closed_as' = 'staff'
  and pg_temp.j('p3') ->> 'close_note' = 'รับครบ' and jsonb_array_length(pg_temp.j('p3') -> 'pickups') = 3
  and (select bool_and((x ->> 'left')::numeric = 0) from jsonb_array_elements(pg_temp.j('p3') -> 'lines') x));
select pg_temp.chk('P12 no pick-up on an ended deposit', pg_temp.err(format('select public.gd_pickup(%L::uuid, ''[{"line_no":1,"qty":1}]''::jsonb, 3)', pg_temp.c('id'))) like 'GD_ALREADY_CLOSED%');
-- ending by hand with goods still kept still works (a deposit picked up in part)
select pg_temp.put('d2', public.gd_create(pg_temp.c('B')::uuid, '[{"item_name":"น้ำดื่ม","qty":6,"unit":"แพ็ค"}]'::jsonb)::text);
select public.gd_pickup((pg_temp.j('d2') ->> 'id')::uuid, '[{"line_no":1,"qty":1}]'::jsonb, 0);
select pg_temp.chk('E1 staff can still end a deposit with goods left (5 of 6 left shown)', (public.gd_close((pg_temp.j('d2') ->> 'id')::uuid, 'ลูกค้าไม่รับแล้ว') -> 'lines' -> 0 ->> 'left')::numeric = 5);
reset role;

select pg_temp.chk('S1 anon can call nothing new', not has_function_privilege('anon', 'public.gd_pickup(uuid, jsonb, integer, text)', 'execute')
  and not has_function_privilege('anon', 'public.gd_count_unit(text, text)', 'execute') and not has_function_privilege('authenticated', 'public.gd_view(uuid)', 'execute'));
select pg_temp.chk('S2 RLS is on the new tables', (select bool_and(relrowsecurity) from pg_class where oid in ('public.goods_deposit_pickups'::regclass, 'public.goods_deposit_pickup_lines'::regclass)));
select pg_temp.chk('S3 pick-ups and the automatic end are logged', (select count(*) from public.shop_events where entity = 'goods_deposit' and entity_id = pg_temp.c('id') and action = 'goods_deposit.pickup') = 3
  and (select count(*) from public.shop_events where entity = 'goods_deposit' and entity_id = pg_temp.c('id') and action = 'goods_deposit.close') = 1);

-- the result
do $$ declare r text; begin
  select string_agg(case when ok then 'ok   ' else 'FAIL ' end || test || coalesce(' [' || detail || ']', ''), E'\n' order by n) into r from t_res;
  raise exception E'GOODS_DEPOSIT_PICKUPS_TESTS % of % passed\n%', (select count(*) filter (where ok) from t_res), (select count(*) from t_res), r;
end $$;
