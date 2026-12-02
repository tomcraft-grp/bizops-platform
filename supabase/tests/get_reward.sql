-- Tests for 20261203120000_get_reward.sql, after the migration in ONE transaction that always rolls back (scripts/run-get-reward-sql-tests.sh).
-- A, B, C = three real active customer profiles that have no points yet; ADM = a real ADMIN; S = a real SUPER_ADMIN. Their test points, rewards, redemptions and notices disappear with the rollback.
-- Customers and staff act through `set local role authenticated` + their jwt claims, exactly as the app does; internal numbers are read as the owner.
-- The brief's acceptance tests are marked T1..T9 in the test names.
create temp table t_res (n serial, test text, ok boolean, detail text);
create temp table t_ctx (k text primary key, v text);
grant all on t_res, t_ctx to authenticated; grant usage on sequence t_res_n_seq to authenticated;
create or replace function pg_temp.chk(p_test text, p_ok boolean, p_detail text default null) returns void language sql as $$ insert into t_res (test, ok, detail) values (p_test, coalesce(p_ok, false), p_detail) $$;
create or replace function pg_temp.err_like(p_test text, p_sql text, p_pat text) returns void language plpgsql as $$
declare m text; begin
  begin execute p_sql; perform pg_temp.chk(p_test, false, 'no error (expected ' || p_pat || ')');
  exception when others then m := sqlerrm; perform pg_temp.chk(p_test, m ilike p_pat, m); end;
end $$;
create or replace function pg_temp.as_user(uid uuid) returns void language sql as $$ select set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true) $$;
create or replace function pg_temp.c(k text) returns text language sql as $$ select v from t_ctx where t_ctx.k = $1 $$;
create or replace function pg_temp.j(k text) returns jsonb language sql as $$ select v::jsonb from t_ctx where t_ctx.k = $1 $$;
create or replace function pg_temp.put(k text, v text) returns void language sql as $$ insert into t_ctx values (k, v) on conflict (k) do update set v = excluded.v $$;
create or replace function pg_temp.bal(k text) returns integer language sql as $$ select public.rw_points_balance(pg_temp.c(k)::uuid) $$;
create or replace function pg_temp.used(k text) returns integer language sql as $$ select stock_used from public.rw_reward_items where id = (pg_temp.j(k) ->> 'id')::uuid $$;
create or replace function pg_temp.nred(k text) returns integer language sql as $$ select count(*)::integer from public.rw_redemptions where profile_id = pg_temp.c(k)::uuid $$;

select pg_temp.put('S', (select id::text from public.profiles where role = 'SUPER_ADMIN' and status = 'active' order by created_at limit 1));
select pg_temp.put('ADM', (select id::text from public.profiles where role = 'ADMIN' and status = 'active' order by created_at limit 1));
do $$ declare r record; i integer := 0; l text[] := array['A', 'B', 'C'];
begin
  for r in select p.id from public.profiles p where p.status = 'active' and p.role = 'USER' and not exists (select 1 from public.rw_points_ledger x where x.profile_id = p.id)
             and not exists (select 1 from public.rw_point_transfers t where t.sender_id = p.id and t.status = 'pending') order by p.created_at limit 3 loop
    i := i + 1; perform pg_temp.put(l[i], r.id::text);
  end loop;
end $$;
select pg_temp.chk('fixtures: S, ADM, A, B, C', (select count(*) from t_ctx where v is not null) = 5, (select string_agg(k, ',') from t_ctx));
select pg_temp.put('LEDGER0', (select count(*)::text from public.rw_points_ledger));
update public.rw_settings set enabled = true;                                       -- on in the live project already; certain for the test

-- ------------------------------------------------------------------------------------------------ M ships dark, closed to clients
select pg_temp.chk('M1 redemption ships OFF', (select enabled = false from public.rw_redeem_settings where id));
select pg_temp.chk('M1 the seven new tables have RLS and no client grants',
  (select count(*) = 7 and bool_and(c.relrowsecurity) from pg_class c where c.oid in ('public.rw_redeem_settings'::regclass, 'public.rw_reward_categories'::regclass, 'public.rw_reward_items'::regclass,
     'public.rw_reward_stock_moves'::regclass, 'public.rw_redemptions'::regclass, 'public.rw_redemption_events'::regclass, 'public.rw_redemption_notices'::regclass))
  and not exists (select 1 from information_schema.role_table_grants g where g.table_name in ('rw_redeem_settings', 'rw_reward_categories', 'rw_reward_items', 'rw_reward_stock_moves', 'rw_redemptions',
     'rw_redemption_events', 'rw_redemption_notices') and g.grantee in ('anon', 'authenticated')));
select pg_temp.chk('M1 anon runs none of the new functions',
  not has_function_privilege('anon', 'public.rw_reward_redeem(uuid, text, integer)', 'execute') and not has_function_privilege('anon', 'public.rw_reward_catalog()', 'execute')
  and not has_function_privilege('anon', 'public.rw_admin_save_reward(uuid, jsonb)', 'execute') and not has_function_privilege('anon', 'public.rw_admin_set_redemption_status(uuid, text, text, boolean)', 'execute'));
select pg_temp.chk('M1 a signed-in user cannot call the internal helpers',
  not has_function_privilege('authenticated', 'public.rw_redemption_note(uuid, uuid, text)', 'execute') and not has_function_privilege('authenticated', 'public.rw_new_claim_code()', 'execute')
  and not has_function_privilege('authenticated', 'public.rw_redemption_json(public.rw_redemptions, boolean)', 'execute') and not has_function_privilege('authenticated', 'public.rw_redeem_on()', 'execute'));
select pg_temp.chk('M1 the seven starting categories exist', (select count(*) from public.rw_reward_categories) = 7);
select pg_temp.err_like('M2 the ledger refuses a positive redeem row', format('insert into public.rw_points_ledger (profile_id, points, kind, source_key) values (%L, 5, %L, %L)', pg_temp.c('A'), 'redeem', 'adjust'), '%rw_points_ledger_check%');
select pg_temp.err_like('M2 the ledger refuses a redeem row with a source settle would rewrite', format('insert into public.rw_points_ledger (profile_id, points, kind, source_key) values (%L, -5, %L, %L)', pg_temp.c('A'), 'redeem', 'rule:x'), '%rw_points_ledger_check%');
select pg_temp.err_like('M2 the ledger refuses an unknown kind', format('insert into public.rw_points_ledger (profile_id, points, kind, source_key) values (%L, 5, %L, %L)', pg_temp.c('A'), 'gift', 'adjust'), '%violates check constraint%');

set local role authenticated; select pg_temp.as_user(pg_temp.c('A')::uuid);
select pg_temp.err_like('M3 a customer cannot read the tables directly', $q$select * from public.rw_redemptions$q$, '%permission denied%');
select pg_temp.err_like('M3 nor the rewards table', $q$select * from public.rw_reward_items$q$, '%permission denied%');
select pg_temp.chk('M4 off: the catalogue says disabled', public.rw_reward_catalog() = '{"enabled": false}'::jsonb);
select pg_temp.err_like('M4 off: no redemption', format('select public.rw_reward_redeem(%L::uuid, %L, 1)', gen_random_uuid(), 'redeem-key-off-1'), '%REDEEM_OFF%');
select pg_temp.err_like('M5 a customer cannot create a reward', $q$select public.rw_admin_save_reward(null, '{"name": "x", "points": 1}')$q$, '%not allowed%');
select pg_temp.err_like('M5 nor see all redemptions', $q$select public.rw_admin_redemptions()$q$, '%not allowed%');
select pg_temp.err_like('M5 nor change a status', format('select public.rw_admin_set_redemption_status(%L::uuid, %L)', gen_random_uuid(), 'completed'), '%not allowed%');
select pg_temp.err_like('M5 nor switch it on', $q$select public.rw_admin_save_redeem_settings(true)$q$, '%not allowed%');
select pg_temp.as_user(pg_temp.c('ADM')::uuid);
select pg_temp.err_like('M5 an ADMIN cannot switch it on either (Super Admin only)', $q$select public.rw_admin_save_redeem_settings(true)$q$, '%Super Admin only%');

-- ------------------------------------------------------------------------------------------------ R staff create rewards (T1)
select pg_temp.put('DRINK', public.rw_admin_save_reward(null, '{"name": "Free Tom-Craft Drink", "points": 100, "stock_total": 20, "status": "active", "category": "product", "type": "free_product",
  "description": "One drink of your choice", "instructions": "Show the claim code at the counter"}')::text);
select pg_temp.chk('R1 T1 an ADMIN creates "Free Tom-Craft Drink" 100 points, 20 in stock, active; it gets a code RW-nnnn',
  pg_temp.j('DRINK') ->> 'code' ~ '^RW-[0-9]{4,}$' and (pg_temp.j('DRINK') ->> 'points')::int = 100 and (pg_temp.j('DRINK') ->> 'stock_total')::int = 20 and (pg_temp.j('DRINK') ->> 'stock_left')::int = 20
  and pg_temp.j('DRINK') ->> 'status' = 'active' and pg_temp.j('DRINK') ->> 'state' = 'available', pg_temp.c('DRINK'));
select pg_temp.put('DRAFT', public.rw_admin_save_reward(null, '{"name": "Secret Draft", "points": 10}')::text);
select pg_temp.chk('R1 a new reward is a draft unless staff publish it; no stock limit = unlimited', pg_temp.j('DRAFT') ->> 'status' = 'draft' and pg_temp.j('DRAFT') -> 'stock_total' = 'null'::jsonb);
select pg_temp.put('LAST', public.rw_admin_save_reward(null, '{"name": "Last Gift Set", "points": 30, "stock_total": 1, "status": "active", "category": "gift", "type": "merchandise_gift"}')::text);
select pg_temp.put('ONCE', public.rw_admin_save_reward(null, '{"name": "Once Per Customer", "points": 10, "max_per_customer": 1, "status": "active", "type": "discount_coupon", "category": "coupon"}')::text);
select pg_temp.put('OLD', public.rw_admin_save_reward(null, '{"name": "Old Reward", "points": 1, "status": "active", "starts_at": "2026-01-01T00:00:00+07:00", "ends_at": "2026-01-02T00:00:00+07:00"}')::text);
select pg_temp.put('SOON', public.rw_admin_save_reward(null, '{"name": "Soon Reward", "points": 1, "status": "active", "starts_at": "2099-01-01T00:00:00+07:00"}')::text);
select pg_temp.put('OFF', public.rw_admin_save_reward(null, '{"name": "Inactive Reward", "points": 1, "status": "inactive"}')::text);
select pg_temp.err_like('R2 a reward needs a name and points', $q$select public.rw_admin_save_reward(null, '{"name": "x"}')$q$, '%BAD_VALUE%');
select pg_temp.err_like('R2 points must be a whole number above 0', $q$select public.rw_admin_save_reward(null, '{"name": "x", "points": 0}')$q$, '%BAD_VALUE%');
select pg_temp.err_like('R2 a fraction of a point is refused', $q$select public.rw_admin_save_reward(null, '{"name": "x", "points": 2.5}')$q$, '%BAD_VALUE%');
select pg_temp.err_like('R2 an unknown field is refused', $q$select public.rw_admin_save_reward(null, '{"name": "x", "points": 5, "stock_used": 0}')$q$, '%BAD_FIELD%');
select pg_temp.err_like('R2 an unknown category is refused', $q$select public.rw_admin_save_reward(null, '{"name": "x", "points": 5, "category": "nope"}')$q$, '%CATEGORY_UNKNOWN%');
select pg_temp.err_like('R2 the end must be after the start', $q$select public.rw_admin_save_reward(null, '{"name": "x", "points": 5, "starts_at": "2026-05-02T00:00:00Z", "ends_at": "2026-05-01T00:00:00Z"}')$q$, '%BAD_VALUE%');
select pg_temp.err_like('R2 a picture path from anywhere else is refused', $q$select public.rw_admin_save_reward(null, '{"name": "x", "points": 5, "image_path": "../secret.png"}')$q$, '%BAD_VALUE%');
select pg_temp.err_like('R2 an unknown SKU is refused', $q$select public.rw_admin_save_reward(null, '{"name": "x", "points": 5, "sku_code": "NOPE-0000"}')$q$, '%BAD_VALUE%');
select pg_temp.err_like('R2 the stock of an existing reward changes only with a reason', format('select public.rw_admin_save_reward(%L::uuid, %L)', pg_temp.j('DRINK') ->> 'id', '{"stock_total": 5}'), '%BAD_FIELD%');
select pg_temp.put('PIC', public.rw_admin_save_reward((pg_temp.j('DRAFT') ->> 'id')::uuid, '{"image_path": "rewards/m-abc123.webp", "name": "Secret Draft 2"}')::text);
select pg_temp.chk('R3 name and picture are editable; the picture becomes a public URL', pg_temp.j('PIC') ->> 'name' = 'Secret Draft 2'
  and pg_temp.j('PIC') ->> 'image_url' like '%/shop-products/rewards/m-abc123.webp', pg_temp.c('PIC'));
select pg_temp.put('CAT', public.rw_admin_save_reward_category('seasonal', '{"name_th": "ตามฤดูกาล", "name_en": "Seasonal", "sort_order": 70}')::text);
select pg_temp.chk('R4 staff add a custom category', pg_temp.j('CAT') ->> 'code' = 'seasonal' and exists (select 1 from jsonb_array_elements(public.rw_admin_reward_overview() -> 'categories') x where x ->> 'code' = 'seasonal'));
select pg_temp.err_like('R4 a category code must be simple', $q$select public.rw_admin_save_reward_category('Bad Code!', '{"name_th": "x", "name_en": "x"}')$q$, '%BAD_VALUE%');
select pg_temp.chk('R4 and use it', (public.rw_admin_save_reward((pg_temp.j('OFF') ->> 'id')::uuid, '{"category": "seasonal"}') ->> 'category') = 'seasonal');
reset role;
select pg_temp.chk('R5 creating a reward wrote a stock move and an audit row', (select count(*) from public.rw_reward_stock_moves where reward_id = (pg_temp.j('DRINK') ->> 'id')::uuid and kind = 'create') = 1
  and exists (select 1 from public.rw_events_log where action = 'reward.create' and entity_id = pg_temp.j('DRINK') ->> 'id'));

-- switch on (Super Admin) and give the customers points
set local role authenticated; select pg_temp.as_user(pg_temp.c('S')::uuid);
select pg_temp.chk('R6 a Super Admin switches redemption on', (public.rw_admin_save_redeem_settings(true) ->> 'enabled')::boolean);
reset role;
insert into public.rw_points_ledger (profile_id, points, kind, source_key, note) values (pg_temp.c('A')::uuid, 500, 'adjust', 'adjust', 'test seed'), (pg_temp.c('B')::uuid, 50, 'adjust', 'adjust', 'test seed'),
  (pg_temp.c('C')::uuid, 100, 'adjust', 'adjust', 'test seed');

-- ------------------------------------------------------------------------------------------------ K the customer catalogue
set local role authenticated; select pg_temp.as_user(pg_temp.c('A')::uuid);
select pg_temp.put('CATA', public.rw_reward_catalog()::text);
reset role;
select pg_temp.chk('K1 T1 the new reward appears in the customer app at once, with 20 left', exists (select 1 from jsonb_array_elements(pg_temp.j('CATA') -> 'rewards') x
  where x ->> 'id' = pg_temp.j('DRINK') ->> 'id' and (x ->> 'stock_left')::int = 20 and x ->> 'state' = 'available' and (x ->> 'points')::int = 100), pg_temp.c('CATA'));
select pg_temp.chk('K1 the catalogue shows the customer''s available points (500)', (pg_temp.j('CATA') ->> 'available')::int = 500 and (pg_temp.j('CATA') ->> 'balance')::int = 500);
select pg_temp.chk('K2 draft, inactive, expired and not-yet-started rewards are not shown', not exists (select 1 from jsonb_array_elements(pg_temp.j('CATA') -> 'rewards') x
  where x ->> 'id' in (pg_temp.j('DRAFT') ->> 'id', pg_temp.j('OFF') ->> 'id', pg_temp.j('OLD') ->> 'id', pg_temp.j('SOON') ->> 'id')));
select pg_temp.chk('K2 only categories that have something to show are offered', (select array_agg(x ->> 'code' order by x ->> 'code') from jsonb_array_elements(pg_temp.j('CATA') -> 'categories') x) @> array['coupon', 'gift', 'product']
  and not exists (select 1 from jsonb_array_elements(pg_temp.j('CATA') -> 'categories') x where x ->> 'code' = 'seasonal'));
select pg_temp.chk('K2 a customer sees no internal fields', not exists (select 1 from jsonb_array_elements(pg_temp.j('CATA') -> 'rewards') x where x ?| array['stock_used', 'stock_total', 'created_by', 'sku_code', 'status']));

-- ------------------------------------------------------------------------------------------------ T2 a successful redemption: 500 - 100 = 400
set local role authenticated; select pg_temp.as_user(pg_temp.c('A')::uuid);
select pg_temp.put('R1', public.rw_reward_redeem((pg_temp.j('DRINK') ->> 'id')::uuid, 'redeem-key-a-0001', 100)::text);
reset role;
select pg_temp.chk('T2 the redemption is pending with a number RD-nnnnnn and an 8-character claim code', pg_temp.j('R1') ->> 'status' = 'pending' and pg_temp.j('R1') ->> 'redemption_no' ~ '^RD-[0-9]{6}$'
  and pg_temp.j('R1') ->> 'claim_code' ~ '^[A-HJ-NP-Z2-9]{8}$' and not (pg_temp.j('R1') ->> 'replay')::boolean and (pg_temp.j('R1') ->> 'available')::int = 400, pg_temp.c('R1'));
select pg_temp.chk('T2 points 500 -> 400', pg_temp.bal('A') = 400);
select pg_temp.chk('T2 stock 20 -> 19 (used 1)', pg_temp.used('DRINK') = 1 and (select stock_total - stock_used from public.rw_reward_items where id = (pg_temp.j('DRINK') ->> 'id')::uuid) = 19);
select pg_temp.chk('T2 one ledger row: kind redeem, -100, source adjust, the reward name as its note, linked from the redemption',
  (select count(*) = 1 and bool_and(l.points = -100 and l.kind = 'redeem' and l.source_key = 'adjust' and l.note = 'Free Tom-Craft Drink') from public.rw_points_ledger l
    join public.rw_redemptions d on d.redeem_ledger_id = l.id where d.id = (pg_temp.j('R1') ->> 'id')::uuid));
select pg_temp.chk('T2 the redemption keeps a copy of the reward and the balance before', (select reward_name = 'Free Tom-Craft Drink' and balance_before = 500 and instructions = 'Show the claim code at the counter'
  from public.rw_redemptions where id = (pg_temp.j('R1') ->> 'id')::uuid));
select pg_temp.chk('T2 a stock move, a timeline row, a "redeemed" notice and an audit row were written',
  (select count(*) from public.rw_reward_stock_moves where redemption_id = (pg_temp.j('R1') ->> 'id')::uuid and kind = 'redeem' and used_before = 0 and used_after = 1) = 1
  and (select count(*) from public.rw_redemption_events where redemption_id = (pg_temp.j('R1') ->> 'id')::uuid and to_status = 'pending') = 1
  and (select count(*) from public.rw_redemption_notices where redemption_id = (pg_temp.j('R1') ->> 'id')::uuid and kind = 'redeemed' and read_at is null) = 1
  and exists (select 1 from public.rw_events_log where action = 'redeem.create' and entity_id = pg_temp.j('R1') ->> 'id'));
set local role authenticated; select pg_temp.as_user(pg_temp.c('A')::uuid);
select pg_temp.put('MR', public.rw_my_rewards()::text);
select pg_temp.chk('T2 the redemption shows in the customer''s points history with its kind and note (not hidden like an adjustment)',
  pg_temp.j('MR') -> 'points_history' -> 0 ->> 'kind' = 'redeem' and (pg_temp.j('MR') -> 'points_history' -> 0 ->> 'points')::int = -100 and pg_temp.j('MR') -> 'points_history' -> 0 ->> 'note' = 'Free Tom-Craft Drink'
  and (pg_temp.j('MR') ->> 'points')::int = 400, pg_temp.j('MR') -> 'points_history' ->> 0);
select pg_temp.chk('T2 the catalogue now says 400 available, 19 left and 1 unread notice', (public.rw_reward_catalog() ->> 'available')::int = 400 and (public.rw_reward_catalog() ->> 'unread')::int = 1
  and (select (x ->> 'stock_left')::int from jsonb_array_elements(public.rw_reward_catalog() -> 'rewards') x where x ->> 'id' = pg_temp.j('DRINK') ->> 'id') = 19);

-- ------------------------------------------------------------------------------------------------ T5 a double tap: the same key is the same redemption
select pg_temp.put('R1b', public.rw_reward_redeem((pg_temp.j('DRINK') ->> 'id')::uuid, 'redeem-key-a-0001', 100)::text);
select pg_temp.chk('T5 the same key again returns the same redemption (replay) and deducts nothing', (pg_temp.j('R1b') ->> 'replay')::boolean and pg_temp.j('R1b') ->> 'id' = pg_temp.j('R1') ->> 'id'
  and (pg_temp.j('R1b') ->> 'available')::int = 400);
select pg_temp.err_like('T5 the same key for another reward is refused', format('select public.rw_reward_redeem(%L::uuid, %L, 30)', pg_temp.j('LAST') ->> 'id', 'redeem-key-a-0001'), '%KEY_REUSED%');
select pg_temp.err_like('T5 a key that is not a key is refused', format('select public.rw_reward_redeem(%L::uuid, %L, 100)', pg_temp.j('DRINK') ->> 'id', 'x'), '%INVALID_KEY%');
reset role;
select pg_temp.chk('T5 still one redemption, one ledger row, 400 points, 1 used', pg_temp.nred('A') = 1 and pg_temp.bal('A') = 400 and pg_temp.used('DRINK') = 1
  and (select count(*) from public.rw_points_ledger where profile_id = pg_temp.c('A')::uuid and kind = 'redeem') = 1);

-- ------------------------------------------------------------------------------------------------ T3 not enough points; the price the customer saw
set local role authenticated; select pg_temp.as_user(pg_temp.c('B')::uuid);
select pg_temp.err_like('T3 50 points cannot buy a 100-point reward: "50 more points needed"', format('select public.rw_reward_redeem(%L::uuid, %L, 100)', pg_temp.j('DRINK') ->> 'id', 'redeem-key-b-0001'), 'INSUFFICIENT_POINTS: 50 more points needed%');
reset role;
select pg_temp.chk('T3 nothing moved: B 50 points, no redemption, stock still 1 used', pg_temp.bal('B') = 50 and pg_temp.nred('B') = 0 and pg_temp.used('DRINK') = 1);
set local role authenticated; select pg_temp.as_user(pg_temp.c('A')::uuid);
select pg_temp.err_like('P1 the server never takes the browser''s price: a stale price is refused', format('select public.rw_reward_redeem(%L::uuid, %L, 99)', pg_temp.j('DRINK') ->> 'id', 'redeem-key-a-0099'), 'POINTS_CHANGED: this reward now needs 100%');
select pg_temp.err_like('P1 a cheaper "price" from the browser cannot buy it either', format('select public.rw_reward_redeem(%L::uuid, %L, 1)', pg_temp.j('DRINK') ->> 'id', 'redeem-key-a-0098'), '%POINTS_CHANGED%');
reset role;
select pg_temp.chk('P1 nothing moved', pg_temp.bal('A') = 400 and pg_temp.nred('A') = 1);

-- ------------------------------------------------------------------------------------------------ T4 out of stock; limits; dates; status
set local role authenticated; select pg_temp.as_user(pg_temp.c('C')::uuid);
select pg_temp.put('RL', public.rw_reward_redeem((pg_temp.j('LAST') ->> 'id')::uuid, 'redeem-key-c-0001', 30)::text);
select pg_temp.chk('T4 C takes the last gift set', pg_temp.j('RL') ->> 'status' = 'pending');
select pg_temp.as_user(pg_temp.c('A')::uuid);
select pg_temp.err_like('T4 sold out: A cannot redeem it, also not by calling the API directly', format('select public.rw_reward_redeem(%L::uuid, %L, 30)', pg_temp.j('LAST') ->> 'id', 'redeem-key-a-0002'), '%OUT_OF_STOCK%');
select pg_temp.chk('T4 the catalogue shows it sold out with 0 left', (select x ->> 'state' = 'sold_out' and (x ->> 'stock_left')::int = 0 from jsonb_array_elements(public.rw_reward_catalog() -> 'rewards') x where x ->> 'id' = pg_temp.j('LAST') ->> 'id'));
select pg_temp.put('RO', public.rw_reward_redeem((pg_temp.j('ONCE') ->> 'id')::uuid, 'redeem-key-a-0003', 10)::text);
select pg_temp.err_like('L1 once per customer: a second one with a new key is refused', format('select public.rw_reward_redeem(%L::uuid, %L, 10)', pg_temp.j('ONCE') ->> 'id', 'redeem-key-a-0004'), '%LIMIT_REACHED%');
select pg_temp.chk('L1 and the catalogue tells the customer', (select x ->> 'state' from jsonb_array_elements(public.rw_reward_catalog() -> 'rewards') x where x ->> 'id' = pg_temp.j('ONCE') ->> 'id') = 'limit_reached');
select pg_temp.err_like('L2 an expired reward cannot be redeemed', format('select public.rw_reward_redeem(%L::uuid, %L, 1)', pg_temp.j('OLD') ->> 'id', 'redeem-key-a-0005'), '%REWARD_EXPIRED%');
select pg_temp.err_like('L2 nor one that has not started', format('select public.rw_reward_redeem(%L::uuid, %L, 1)', pg_temp.j('SOON') ->> 'id', 'redeem-key-a-0006'), '%REWARD_NOT_STARTED%');
select pg_temp.err_like('L2 nor an inactive one', format('select public.rw_reward_redeem(%L::uuid, %L, 1)', pg_temp.j('OFF') ->> 'id', 'redeem-key-a-0007'), '%REWARD_UNAVAILABLE%');
select pg_temp.err_like('L2 nor a draft', format('select public.rw_reward_redeem(%L::uuid, %L, 10)', pg_temp.j('DRAFT') ->> 'id', 'redeem-key-a-0008'), '%REWARD_UNAVAILABLE%');
select pg_temp.err_like('L2 nor one that does not exist', format('select public.rw_reward_redeem(%L::uuid, %L, 10)', gen_random_uuid(), 'redeem-key-a-0009'), '%REWARD_UNAVAILABLE%');
reset role;
select pg_temp.chk('L2 none of the refusals moved anything: A 390 (400 - the 10-point coupon), 2 redemptions', pg_temp.bal('A') = 390 and pg_temp.nred('A') = 2);

-- ------------------------------------------------------------------------------------------------ X points held by a pending transfer cannot be redeemed
update public.rw_transfer_settings set transfers_enabled = true;
set local role authenticated; select pg_temp.as_user(pg_temp.c('B')::uuid);
select pg_temp.put('CODEB', replace(public.rw_transfer_overview() ->> 'member_code', '-', ''));
select pg_temp.as_user(pg_temp.c('A')::uuid);
select pg_temp.put('TX', public.rw_transfer_create(pg_temp.c('CODEB'), 350, 'transfer-key-gr-01', null)::text);
select pg_temp.chk('X1 A holds 350 for a pending transfer: 40 available', (public.rw_reward_catalog() ->> 'available')::int = 40 and (public.rw_reward_catalog() ->> 'reserved')::int = 350);
select pg_temp.err_like('X1 the held points cannot buy the 100-point drink', format('select public.rw_reward_redeem(%L::uuid, %L, 100)', pg_temp.j('DRINK') ->> 'id', 'redeem-key-a-0010'), 'INSUFFICIENT_POINTS: 60 more points needed%');
select pg_temp.chk('X1 cancel the transfer: 390 available again', (public.rw_transfer_cancel((pg_temp.j('TX') ->> 'id')::uuid) ->> 'status') = 'cancelled' and (public.rw_reward_catalog() ->> 'available')::int = 390);
reset role;

-- ------------------------------------------------------------------------------------------------ G settle never reverses a redemption
select public.rw_settle_profile(pg_temp.c('A')::uuid);
select public.rw_settle_profile(pg_temp.c('C')::uuid);
select pg_temp.chk('G1 the earning settle leaves redemption rows alone (A 390, C 70)', pg_temp.bal('A') = 390 and pg_temp.bal('C') = 70
  and (select count(*) from public.rw_points_ledger where profile_id in (pg_temp.c('A')::uuid, pg_temp.c('C')::uuid) and kind in ('earn', 'reverse')) = 0);

-- ------------------------------------------------------------------------------------------------ T7 staff cancel: refund once, stock back, history kept
set local role authenticated; select pg_temp.as_user(pg_temp.c('ADM')::uuid);
select pg_temp.err_like('T7 a reason is required to cancel', format('select public.rw_admin_set_redemption_status(%L::uuid, %L, %L)', pg_temp.j('R1') ->> 'id', 'cancelled', ' '), '%REASON_REQUIRED%');
select pg_temp.put('CX', public.rw_admin_set_redemption_status((pg_temp.j('R1') ->> 'id')::uuid, 'cancelled', 'customer changed their mind')::text);
select pg_temp.chk('T7 cancelled, refunded, stock restored', pg_temp.j('CX') ->> 'status' = 'cancelled' and (pg_temp.j('CX') ->> 'refunded')::boolean and (pg_temp.j('CX') ->> 'stock_restored')::boolean, pg_temp.c('CX'));
select pg_temp.put('CX2', public.rw_admin_set_redemption_status((pg_temp.j('R1') ->> 'id')::uuid, 'cancelled', 'again')::text);
select pg_temp.chk('T7 cancelling again is a replay', (pg_temp.j('CX2') ->> 'replay')::boolean);
select pg_temp.err_like('T7 a cancelled redemption cannot be completed afterwards', format('select public.rw_admin_set_redemption_status(%L::uuid, %L)', pg_temp.j('R1') ->> 'id', 'completed'), '%BAD_STATUS_CHANGE%');
select pg_temp.err_like('T7 nor rejected (no second refund this way either)', format('select public.rw_admin_set_redemption_status(%L::uuid, %L, %L)', pg_temp.j('R1') ->> 'id', 'rejected', 'double'), '%BAD_STATUS_CHANGE%');
reset role;
select pg_temp.chk('T7 the points came back exactly once: A 490, one refund row of +100', pg_temp.bal('A') = 490
  and (select count(*) = 1 and sum(points) = 100 from public.rw_points_ledger where profile_id = pg_temp.c('A')::uuid and kind = 'refund'));
select pg_temp.chk('T7 the stock came back exactly once: used 0, a restore move', pg_temp.used('DRINK') = 0
  and (select count(*) from public.rw_reward_stock_moves where redemption_id = (pg_temp.j('R1') ->> 'id')::uuid and kind = 'restore') = 1);
select pg_temp.chk('T7 the original deduction stays in the history: the redeem row is still there next to the refund', (select count(*) from public.rw_points_ledger where profile_id = pg_temp.c('A')::uuid and kind = 'redeem') = 2
  and (select refund_ledger_id is not null and redeem_ledger_id is not null and decision_reason = 'customer changed their mind' from public.rw_redemptions where id = (pg_temp.j('R1') ->> 'id')::uuid));
select pg_temp.chk('T7 the timeline says pending -> cancelled with the reason, and the customer got a notice', (select string_agg(coalesce(from_status, '-') || '>' || to_status, ',' order by id) from public.rw_redemption_events where redemption_id = (pg_temp.j('R1') ->> 'id')::uuid) = '->pending,pending>cancelled'
  and exists (select 1 from public.rw_redemption_notices where redemption_id = (pg_temp.j('R1') ->> 'id')::uuid and kind = 'cancelled'));
select pg_temp.err_like('T7 even the owner cannot change a finished redemption', format('update public.rw_redemptions set status = %L where id = %L', 'pending', pg_temp.j('R1') ->> 'id'), '%already cancelled%');

-- ------------------------------------------------------------------------------------------------ F the hand-over flow, reject, keep-out-of-stock
set local role authenticated; select pg_temp.as_user(pg_temp.c('A')::uuid);
select pg_temp.put('R2', public.rw_reward_redeem((pg_temp.j('DRINK') ->> 'id')::uuid, 'redeem-key-a-0011', 100)::text);
select pg_temp.as_user(pg_temp.c('ADM')::uuid);
select pg_temp.chk('F1 pending -> approved', (public.rw_admin_set_redemption_status((pg_temp.j('R2') ->> 'id')::uuid, 'approved') ->> 'status') = 'approved');
select pg_temp.err_like('F1 an approved redemption cannot be rejected (only cancelled)', format('select public.rw_admin_set_redemption_status(%L::uuid, %L, %L)', pg_temp.j('R2') ->> 'id', 'rejected', 'no'), '%BAD_STATUS_CHANGE%');
select pg_temp.chk('F1 -> preparing -> ready for pickup -> completed', (public.rw_admin_set_redemption_status((pg_temp.j('R2') ->> 'id')::uuid, 'preparing') ->> 'status') = 'preparing'
  and (public.rw_admin_set_redemption_status((pg_temp.j('R2') ->> 'id')::uuid, 'ready', 'at the counter') ->> 'status') = 'ready'
  and (public.rw_admin_set_redemption_status((pg_temp.j('R2') ->> 'id')::uuid, 'completed') ->> 'status') = 'completed');
select pg_temp.err_like('F1 a completed redemption cannot be cancelled', format('select public.rw_admin_set_redemption_status(%L::uuid, %L, %L)', pg_temp.j('R2') ->> 'id', 'cancelled', 'too late'), '%BAD_STATUS_CHANGE%');
select pg_temp.err_like('F1 an unknown status is refused', format('select public.rw_admin_set_redemption_status(%L::uuid, %L)', pg_temp.j('R2') ->> 'id', 'lost'), '%BAD_VALUE%');
select pg_temp.put('AD', public.rw_admin_redemption((pg_temp.j('R2') ->> 'id')::uuid)::text);
select pg_temp.chk('F2 the staff detail shows the customer, the ledger row, the timeline with who did what', pg_temp.j('AD') -> 'customer' ->> 'id' = pg_temp.c('A') and pg_temp.j('AD') ->> 'redeem_ledger_id' is not null
  and jsonb_array_length(pg_temp.j('AD') -> 'timeline') = 5 and pg_temp.j('AD') -> 'timeline' -> 3 ->> 'note' = 'at the counter' and pg_temp.j('AD') -> 'timeline' -> 1 ->> 'by' is not null, pg_temp.c('AD'));
reset role;
select pg_temp.chk('F2 notices for approved, ready and completed (none for preparing), completed_at set', (select string_agg(kind, ',' order by id) from public.rw_redemption_notices where redemption_id = (pg_temp.j('R2') ->> 'id')::uuid) = 'redeemed,approved,ready,completed'
  and (select completed_at is not null from public.rw_redemptions where id = (pg_temp.j('R2') ->> 'id')::uuid));
set local role authenticated; select pg_temp.as_user(pg_temp.c('S')::uuid);
select pg_temp.put('RJ', public.rw_admin_set_redemption_status((pg_temp.j('RL') ->> 'id')::uuid, 'rejected', 'gift set damaged', false)::text);
select pg_temp.chk('F3 a Super Admin rejects the gift set and keeps it out of stock', pg_temp.j('RJ') ->> 'status' = 'rejected' and not (pg_temp.j('RJ') ->> 'stock_restored')::boolean);
reset role;
select pg_temp.chk('F3 C got the 30 points back (100), the gift set stays used (1 of 1)', pg_temp.bal('C') = 100 and pg_temp.used('LAST') = 1);

-- ------------------------------------------------------------------------------------------------ T8 each customer sees only their own
set local role authenticated; select pg_temp.as_user(pg_temp.c('B')::uuid);
select pg_temp.err_like('T8 B cannot open A''s redemption', format('select public.rw_my_redemption(%L::uuid)', pg_temp.j('R2') ->> 'id'), '%NOT_FOUND%');
select pg_temp.chk('T8 B''s history is empty', (public.rw_my_redemptions() ->> 'total')::int = 0);
select pg_temp.err_like('T8 B cannot change A''s redemption through a staff function', format('select public.rw_admin_set_redemption_status(%L::uuid, %L, %L)', pg_temp.j('R2') ->> 'id', 'cancelled', 'mine now'), '%not allowed%');
select pg_temp.as_user(pg_temp.c('A')::uuid);
select pg_temp.put('MY', public.rw_my_redemptions()::text);
select pg_temp.chk('T8 A sees exactly A''s three redemptions, newest first, with the reward picture field, the code and the status', (pg_temp.j('MY') ->> 'total')::int = 3
  and pg_temp.j('MY') -> 'items' -> 0 ->> 'id' = pg_temp.j('R2') ->> 'id' and pg_temp.j('MY') -> 'items' -> 0 ->> 'status' = 'completed' and pg_temp.j('MY') -> 'items' -> 0 -> 'reward' ? 'image_url'
  and not (pg_temp.j('MY') -> 'items' -> 0 ?| array['customer', 'redeem_ledger_id', 'balance_before']), pg_temp.c('MY'));
select pg_temp.put('MY1', public.rw_my_redemption((pg_temp.j('R1') ->> 'id')::uuid)::text);
select pg_temp.chk('T8 A opens the cancelled one: status, reason, refunded, a timeline without staff names or notes', pg_temp.j('MY1') ->> 'status' = 'cancelled' and pg_temp.j('MY1') ->> 'reason' = 'customer changed their mind'
  and (pg_temp.j('MY1') ->> 'refunded')::boolean and jsonb_array_length(pg_temp.j('MY1') -> 'timeline') = 2 and not (pg_temp.j('MY1') -> 'timeline' -> 1 ?| array['by', 'note']), pg_temp.c('MY1'));
select pg_temp.chk('T8 notices are marked read', public.rw_redemption_mark_read() >= 1 and (public.rw_reward_catalog() ->> 'unread')::int = 0);
reset role;

-- ------------------------------------------------------------------------------------------------ S stock adjustments with an audit record
set local role authenticated; select pg_temp.as_user(pg_temp.c('ADM')::uuid);
select pg_temp.err_like('S1 a stock change needs a reason', format('select public.rw_admin_set_reward_stock(%L::uuid, 5, %L)', pg_temp.j('DRINK') ->> 'id', ''), '%REASON_REQUIRED%');
select pg_temp.err_like('S1 the quantity cannot go below what is already redeemed (1 of the gift set)', format('select public.rw_admin_set_reward_stock(%L::uuid, 0, %L)', pg_temp.j('LAST') ->> 'id', 'recount'), 'STOCK_BELOW_COMMITTED: 1 already%');
select pg_temp.chk('S1 more stock for the gift set: 3, so 2 left', (public.rw_admin_set_reward_stock((pg_temp.j('LAST') ->> 'id')::uuid, 3, 'new delivery') ->> 'stock_left')::int = 2);
select pg_temp.chk('S1 unlimited (null)', public.rw_admin_set_reward_stock((pg_temp.j('LAST') ->> 'id')::uuid, null, 'no limit') -> 'stock_total' = 'null'::jsonb);
select pg_temp.put('RW', public.rw_admin_reward((pg_temp.j('LAST') ->> 'id')::uuid)::text);
select pg_temp.chk('S1 the stock history shows every move with its reason and who did it', (select string_agg(x ->> 'kind', ',' order by (x ->> 'id')::bigint) from jsonb_array_elements(pg_temp.j('RW') -> 'moves') x) = 'create,redeem,set_total,set_total'
  and pg_temp.j('RW') -> 'moves' -> 0 ->> 'reason' = 'no limit' and pg_temp.j('RW') -> 'moves' -> 0 ->> 'by' is not null, pg_temp.c('RW'));
select pg_temp.err_like('S1 a negative quantity is refused', format('select public.rw_admin_set_reward_stock(%L::uuid, -1, %L)', pg_temp.j('DRINK') ->> 'id', 'oops'), '%BAD_VALUE%');

-- ------------------------------------------------------------------------------------------------ A the staff lists, filters and counts
select pg_temp.put('OV', public.rw_admin_reward_overview()::text);
select pg_temp.chk('A1 the dashboard counts: redemptions, pending, completed; rewards active / inactive / draft / expired',
  (pg_temp.j('OV') -> 'counts' ->> 'redemptions')::int >= 4 and (pg_temp.j('OV') -> 'counts' ->> 'completed')::int >= 1 and (pg_temp.j('OV') -> 'counts' ->> 'pending')::int >= 1
  and (pg_temp.j('OV') -> 'counts' ->> 'draft')::int >= 1 and (pg_temp.j('OV') -> 'counts' ->> 'inactive')::int >= 1 and (pg_temp.j('OV') -> 'counts' ->> 'expired')::int >= 1
  and (pg_temp.j('OV') -> 'settings' ->> 'enabled')::boolean, pg_temp.j('OV') ->> 'counts');
select pg_temp.chk('A2 filter rewards: draft, expired, search by code', exists (select 1 from jsonb_array_elements(public.rw_admin_rewards('draft', null)) x where x ->> 'id' = pg_temp.j('DRAFT') ->> 'id')
  and not exists (select 1 from jsonb_array_elements(public.rw_admin_rewards('draft', null)) x where x ->> 'id' = pg_temp.j('DRINK') ->> 'id')
  and exists (select 1 from jsonb_array_elements(public.rw_admin_rewards('expired', null)) x where x ->> 'id' = pg_temp.j('OLD') ->> 'id')
  and jsonb_array_length(public.rw_admin_rewards('all', pg_temp.j('DRINK') ->> 'code')) = 1);
select pg_temp.chk('A3 find a redemption by its claim code (any case, with a dash)', ((public.rw_admin_redemptions(null, lower(substr(pg_temp.j('R2') ->> 'claim_code', 1, 4)) || '-' || substr(pg_temp.j('R2') ->> 'claim_code', 5))) -> 'items' -> 0 ->> 'id') = pg_temp.j('R2') ->> 'id');
select pg_temp.chk('A3 filter by status, reward and today''s date', (public.rw_admin_redemptions('completed', null, (pg_temp.j('DRINK') ->> 'id')::uuid, (now() at time zone 'Asia/Bangkok')::date, (now() at time zone 'Asia/Bangkok')::date) ->> 'total')::int >= 1
  and (public.rw_admin_redemptions('open', null, (pg_temp.j('DRINK') ->> 'id')::uuid) ->> 'total')::int = 0
  and (public.rw_admin_redemptions(null, null, null, '2020-01-01', '2020-01-02') ->> 'total')::int = 0);
select pg_temp.chk('A3 staff rows carry the customer and the reward code', (select bool_and(x -> 'customer' ->> 'id' is not null and x ->> 'reward_code' like 'RW-%') from jsonb_array_elements(public.rw_admin_redemptions() -> 'items') x));
reset role;

-- ------------------------------------------------------------------------------------------------ E failures: all or nothing; a broken notice never touches points
create function pg_temp.boom() returns trigger language plpgsql as $$ begin raise exception 'forced failure'; end $$;
create trigger t_boom after insert on public.rw_redemption_events for each row execute function pg_temp.boom();
select pg_temp.put('E0', json_build_object('bal', pg_temp.bal('A'), 'used', pg_temp.used('DRINK'), 'n', pg_temp.nred('A'), 'led', (select count(*) from public.rw_points_ledger))::text);
set local role authenticated; select pg_temp.as_user(pg_temp.c('A')::uuid);
select pg_temp.err_like('E1 a failure after the points were deducted fails the whole redemption', format('select public.rw_reward_redeem(%L::uuid, %L, 100)', pg_temp.j('DRINK') ->> 'id', 'redeem-key-a-0012'), '%forced failure%');
reset role;
select pg_temp.chk('E1 ...and nothing stayed: points, stock, redemptions and ledger as before', pg_temp.bal('A') = (pg_temp.j('E0') ->> 'bal')::int and pg_temp.used('DRINK') = (pg_temp.j('E0') ->> 'used')::int
  and pg_temp.nred('A') = (pg_temp.j('E0') ->> 'n')::int and (select count(*) from public.rw_points_ledger) = (pg_temp.j('E0') ->> 'led')::int);
drop trigger t_boom on public.rw_redemption_events;
create trigger t_boom before insert on public.rw_redemption_notices for each row execute function pg_temp.boom();
set local role authenticated; select pg_temp.as_user(pg_temp.c('A')::uuid);
select pg_temp.put('E2', public.rw_reward_redeem((pg_temp.j('DRINK') ->> 'id')::uuid, 'redeem-key-a-0013', 100)::text);
reset role;
drop trigger t_boom on public.rw_redemption_notices;
select pg_temp.chk('E2 a notice that cannot be written does not stop the redemption: deducted once, logged as notice_error', pg_temp.j('E2') ->> 'status' = 'pending' and pg_temp.bal('A') = (pg_temp.j('E0') ->> 'bal')::int - 100
  and exists (select 1 from public.rw_events_log where action = 'redeem.notice_error' and entity_id = pg_temp.j('E2') ->> 'id')
  and not exists (select 1 from public.rw_redemption_notices where redemption_id = (pg_temp.j('E2') ->> 'id')::uuid));

-- ------------------------------------------------------------------------------------------------ Z records never change; the books agree
select pg_temp.err_like('Z1 a redemption cannot be deleted', $q$delete from public.rw_redemptions$q$, '%never deleted%');
select pg_temp.err_like('Z1 nor truncated', $q$truncate public.rw_redemptions cascade$q$, '%truncat%');
select pg_temp.err_like('Z1 the points of a redemption cannot be changed', format('update public.rw_redemptions set points = 1 where id = %L', pg_temp.j('E2') ->> 'id'), '%cannot be changed%');
select pg_temp.err_like('Z1 a reward cannot be deleted', format('delete from public.rw_reward_items where id = %L', pg_temp.j('OFF') ->> 'id'), '%never deleted%');
select pg_temp.err_like('Z1 the timeline cannot be edited', $q$update public.rw_redemption_events set note = 'x'$q$, '%never deleted or edited%');
select pg_temp.err_like('Z1 stock moves cannot be deleted', $q$delete from public.rw_reward_stock_moves$q$, '%never deleted or edited%');
select pg_temp.err_like('Z2 the table refuses stock below zero even without the functions', format('update public.rw_reward_items set stock_total = 0 where id = %L', pg_temp.j('DRINK') ->> 'id'), '%check%');
select pg_temp.chk('Z3 the books agree: every redemption has one redeem row of -points for its customer; refunded ones one refund row of +points',
  (select bool_and(l.points = -d.points and l.profile_id = d.profile_id and l.kind = 'redeem' and (d.refund_ledger_id is null or (f.points = d.points and f.profile_id = d.profile_id and f.kind = 'refund')))
     from public.rw_redemptions d join public.rw_points_ledger l on l.id = d.redeem_ledger_id left join public.rw_points_ledger f on f.id = d.refund_ledger_id));
select pg_temp.chk('Z4 every reward''s used count equals its open + completed redemptions, minus refused ones kept out of stock',
  (select bool_and(r.stock_used = (select count(*) from public.rw_redemptions d where d.reward_id = r.id and (d.status not in ('rejected', 'cancelled') or not d.stock_restored))) from public.rw_reward_items r));
select pg_temp.chk('Z5 no customer went below zero', (select bool_and(public.rw_points_balance(p) >= 0) from (select distinct profile_id p from public.rw_redemptions) q));

-- =========================================================================================== result
do $$ declare r text; bad int; tot int;
begin
  select count(*) filter (where ok is not true), count(*) into bad, tot from t_res;
  select string_agg(format('%s [%s] %s%s', case when ok is true then 'PASS' else 'FAIL' end, n, test, case when ok is true then '' else ' => ' || coalesce(detail, '') end), E'\n' order by n) into r from t_res;
  raise exception E'GET_REWARD_TESTS % of % passed\n%', tot - bad, tot, r;
end $$;
