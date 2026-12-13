-- Tests for 20261214100000_multichannel_access.sql, run after the migration in ONE transaction that always rolls back (scripts/run-multichannel-sql-tests.sh).
-- Real data: S = a real SUPER_ADMIN, A = a real ADMIN, M1..M3 = real LINE members (USER), the real products on sale and the real POD group. New people (a new LINE member,
-- an e-mail customer, a new ADMIN) are made up inside the transaction through auth.users, so their profile comes from the real sign-up trigger. Everything disappears with the rollback.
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
create or replace function pg_temp.as_anon() returns void language sql as $$ select set_config('request.jwt.claims', json_build_object('role', 'anon')::text, true) $$;
create or replace function pg_temp.c(k text) returns text language sql as $$ select v from t_ctx where t_ctx.k = $1 $$;
create or replace function pg_temp.put(k text, v text) returns void language sql as $$ insert into t_ctx values (k, v) on conflict (k) do update set v = excluded.v $$;
create or replace function pg_temp.sv(p_sql text) returns text language plpgsql security definer as $$ declare r text; begin execute p_sql into r; return r; end $$;
create or replace function pg_temp.sx(p_sql text) returns void language plpgsql security definer as $$ begin execute p_sql; end $$;
create or replace function pg_temp.act(k text) returns void language sql as $$ select pg_temp.as_user(pg_temp.c(k)::uuid) $$;
create or replace function pg_temp.audits(p uuid) returns integer language sql as $$
  select pg_temp.sv(format($q$select count(*) from public.auth_audit_logs where action = 'shop_access_change' and detail ->> 'target' = %L$q$, p))::int $$;
create or replace function pg_temp.cats(p_items jsonb) returns text language sql as $$ select string_agg(distinct e ->> 'category', ',' order by e ->> 'category') from jsonb_array_elements(p_items) e $$;
-- a new person exactly as a sign-up makes them: auth.users -> handle_new_user -> profiles (the column defaults decide the rest)
create or replace function pg_temp.newbie(p_key text, p_line boolean, p_role text default 'USER') returns void language plpgsql as $$
declare u uuid := gen_random_uuid(); begin
  insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at, raw_app_meta_data, raw_user_meta_data)
    values ('00000000-0000-0000-0000-000000000000', u, 'authenticated', 'authenticated', 'mc-' || p_key || '-' || left(u::text, 8) || '@test.invalid', '', now(), now(), now(), '{}', '{}');
  delete from public.profiles where id = u;                       -- made again with what this test needs (a role or a LINE id cannot be given by an update); shop_access keeps its default
  insert into public.profiles (id, email, display_name, role, status, phone, pdpa_consent_at, line_user_id)
    values (u, 'mc-' || p_key || '@test.invalid', 'MC ' || p_key, p_role, 'active', '0800000000', now(), case when p_line then 'Umc' || replace(u::text, '-', '') end);
  insert into t_ctx values (p_key, u::text);
end $$;

select pg_temp.put('S', (select id::text from public.profiles where role = 'SUPER_ADMIN' and status = 'active' order by created_at limit 1));
select pg_temp.put('A', (select id::text from public.profiles where role = 'ADMIN' and status = 'active' order by created_at limit 1));
select pg_temp.put('M' || n, id::text) from (select id, row_number() over (order by created_at) n from public.profiles where role = 'USER' and status = 'active' and line_user_id is not null) x where n <= 3;
select pg_temp.put('kratom_sku', (select sku_code from public.shop_sellable where category = 'Kratom drink' and available order by sku_code limit 1));
select pg_temp.put('all', (select count(*)::text from public.shop_sellable));
select pg_temp.put('pod_id', (select id::text from public.product_categories where code = 'POD'));
select pg_temp.put('pod', (select array_agg(c.code)::text from public.product_categories c join public.product_categories g on g.id = c.parent_id where g.code = 'POD'));
select pg_temp.put('profiles', (select count(*)::text from public.profiles));
select pg_temp.put('line_members', (select count(*)::text from public.profiles where line_user_id is not null));
select pg_temp.chk('F0 fixtures: S, A, M1..M3, a kratom drink, the POD group', (select count(*) from t_ctx where v is not null) = 11, (select string_agg(k, ',') from t_ctx where v is null));

-- ================================================================================================ existing people: exactly as before
select pg_temp.chk('B1 every existing profile is approved', (select count(*) from public.profiles where shop_access <> 'approved') = 0);
select pg_temp.chk('B1 every existing LINE member has a backfilled acquisition row (line)',
  (select count(*) from public.customer_attribution a join public.profiles p on p.id = a.profile_id where a.source = 'line' and a.signed_up_via = 'line' and a.backfilled)::text = pg_temp.c('line_members'));
set local role authenticated; select pg_temp.act('M1');
select pg_temp.chk('B2 an existing member sees every product as before', (public.shop_catalog() ->> 'total') = pg_temp.c('all'), public.shop_catalog() ->> 'total');

-- ================================================================================================ a new member waits
reset role;
select pg_temp.newbie('NL', true), pg_temp.newbie('NE', false), pg_temp.newbie('NA', true, 'ADMIN');
select pg_temp.chk('W1 a new profile is pending by default', (select shop_access from public.profiles where id = pg_temp.c('NL')::uuid) = 'pending'
  and (select shop_access from public.profiles where id = pg_temp.c('NE')::uuid) = 'pending');
set local role authenticated; select pg_temp.act('NL');
select pg_temp.chk('W2 a pending member sees no product', (public.shop_catalog() ->> 'total') = '0', public.shop_catalog() ->> 'total');
select pg_temp.chk('W2 no category, no brand', jsonb_array_length(public.shop_facets() -> 'categories') = 0 and jsonb_array_length(public.shop_facets() -> 'brands') = 0);
select pg_temp.chk('W2 a product link shows nothing', public.shop_product(pg_temp.c('kratom_sku')) is null);
select pg_temp.chk('W2 the home page has no product', coalesce(jsonb_array_length(public.shop_home() -> 'popular'), 0) = 0);
select pg_temp.chk('W3 a pending member cannot get a price', (public.shop_quote(jsonb_build_array(jsonb_build_object('sku_code', pg_temp.c('kratom_sku'), 'qty', 1)), 'pickup') -> 'lines')::text like '%not_found%');
reset role;
update public.shop_settings set shop_open = true, pickup_enabled = true, require_payment_slip = false where id;
select pg_temp.put('orders', (select count(*)::text from public.shop_orders));
set local role authenticated; select pg_temp.act('NL');
select pg_temp.err_like('W3 a pending member cannot order by calling the database', format($q$select public.shop_place_order('multichannel-test-0', %L::jsonb, 'pickup', 'Test', '0812345678', null, null, null)$q$,
  jsonb_build_array(jsonb_build_object('sku_code', pg_temp.c('kratom_sku'), 'qty', 1))), '%');
select pg_temp.chk('W3 and no order was made', pg_temp.sv('select count(*) from public.shop_orders') = pg_temp.c('orders'));
select pg_temp.act('NA');
select pg_temp.chk('W4 a new ADMIN is not blocked by the waiting rule', (public.shop_catalog() ->> 'total') = pg_temp.c('all'));

-- ================================================================================================ approving and refusing
reset role;
select pg_temp.chk('P0 anon can call none of the staff functions', not has_function_privilege('anon', 'public.shop_member_set_access(uuid, text, uuid[], text)', 'execute')
  and not has_function_privilege('anon', 'public.shop_member_channels()', 'execute') and not has_function_privilege('anon', 'public.shop_admin_order_source(uuid)', 'execute'));
set local role authenticated; select pg_temp.act('M1');
select pg_temp.err_like('P1 a member cannot approve', format('select public.shop_member_set_access(%L, %L)', pg_temp.c('NL'), 'approved'), '%Only an ADMIN or SUPER_ADMIN%');
select pg_temp.act('NL');
select pg_temp.err_like('P1 nor approve themselves', format('select public.shop_member_set_access(%L, %L)', pg_temp.c('NL'), 'approved'), '%Only an ADMIN or SUPER_ADMIN%');
select pg_temp.act('A');
select pg_temp.err_like('P1 an unknown state is refused', format('select public.shop_member_set_access(%L, %L)', pg_temp.c('NL'), 'open'), '%BAD_VALUE%');
select pg_temp.chk('P2 an ADMIN approves with everything', (public.shop_member_set_access(pg_temp.c('NL')::uuid, 'approved') ->> 'changed') = 'true');
select pg_temp.act('NL');
select pg_temp.chk('P2 the approved member sees every product', (public.shop_catalog() ->> 'total') = pg_temp.c('all'));
select pg_temp.act('A');
select pg_temp.chk('P3 an ADMIN approves another member with the POD group only',
  (public.shop_member_set_access(pg_temp.c('NE')::uuid, 'approved', array[pg_temp.c('pod_id')::uuid]) ->> 'access') = 'approved');
select pg_temp.act('NE');
select pg_temp.chk('P3 that member sees only POD categories', (public.shop_catalog() ->> 'total')::int > 0
   and string_to_array(pg_temp.cats(public.shop_catalog(p_limit => 60) -> 'items'), ',') <@ pg_temp.c('pod')::text[], pg_temp.cats(public.shop_catalog(p_limit => 60) -> 'items'));
reset role;
select pg_temp.chk('P3 and the choice is stored as tags', (select count(*) from public.shop_member_categories where profile_id = pg_temp.c('NE')::uuid) = 1);
set local role authenticated; select pg_temp.act('A');
select pg_temp.err_like('P4 refusing needs a reason', format('select public.shop_member_set_access(%L, %L)', pg_temp.c('NE'), 'refused'), '%REASON_REQUIRED%');
select pg_temp.chk('P5 an ADMIN refuses with a reason', (public.shop_member_set_access(pg_temp.c('NE')::uuid, 'refused', null, 'ไม่ใช่ลูกค้าของร้าน') ->> 'access') = 'refused');
select pg_temp.act('NE');
select pg_temp.chk('P5 a refused member sees nothing', (public.shop_catalog() ->> 'total') = '0');
select pg_temp.act('A');
select pg_temp.chk('P6 the same state again changes nothing', (public.shop_member_set_access(pg_temp.c('NL')::uuid, 'approved') ->> 'changed') = 'false');
reset role;
select pg_temp.chk('P6 every real change is audited once', pg_temp.audits(pg_temp.c('NL')::uuid) = 1 and pg_temp.audits(pg_temp.c('NE')::uuid) = 2,
  pg_temp.audits(pg_temp.c('NL')::uuid) || '/' || pg_temp.audits(pg_temp.c('NE')::uuid));
select pg_temp.chk('P6 the audit row says from, to and who', (select detail ->> 'from' = 'pending' and detail ->> 'to' = 'approved' and actor_id = pg_temp.c('A')::uuid
  from public.auth_audit_logs where action = 'shop_access_change' and detail ->> 'target' = pg_temp.c('NL') limit 1));
set local role authenticated; select pg_temp.act('A');
select pg_temp.err_like('P7 an ADMIN still cannot edit the tags of an approved member', format('select public.shop_member_set_categories(%L, null)', pg_temp.c('NL')), '%Only a SUPER_ADMIN%');
select pg_temp.act('S');
select pg_temp.chk('P8 a SUPER_ADMIN can approve too', (public.shop_member_set_access(pg_temp.c('NE')::uuid, 'approved') ->> 'access') = 'approved');
reset role;
select pg_temp.chk('P9 a member cannot change their own access by writing the profile', not has_column_privilege('authenticated', 'public.profiles', 'shop_access', 'update'));

-- ================================================================================================ visits and the acquisition source
set local role authenticated; select pg_temp.act('NE');
select pg_temp.put('v1', public.shop_note_visit('k-ne-1', 'Instagram', 'Summer2026', 'l.instagram.com', 'TC-1',
  jsonb_build_object('source', 'instagram', 'campaign', 'summer2026', 'referrer', 'l.instagram.com', 'landing', 'TC-1', 'at', now() - interval '2 days')) ->> 'visit_id');
select pg_temp.chk('V1 a visit is written with a lower-case source', pg_temp.sv(format('select source || ''/'' || campaign from public.shop_visits where id = %L', pg_temp.c('v1'))) = 'instagram/summer2026');
select pg_temp.chk('V2 the same source within 30 minutes is the same visit',
  public.shop_note_visit('k-ne-1', 'instagram', 'summer2026', null, null, null) ->> 'visit_id' = pg_temp.c('v1'));
select pg_temp.chk('V2 another source is a new visit', public.shop_note_visit('k-ne-1', 'facebook', null, null, null, null) ->> 'visit_id' <> pg_temp.c('v1'));
select pg_temp.chk('V1 nonsense is not stored (falls back to direct)', pg_temp.sv(format($q$select source from public.shop_visits where id = %L$q$,
  public.shop_note_visit('k-ne-1', '<script>', repeat('x', 41), null, null, null) ->> 'visit_id')) = 'direct');
select public.shop_note_visit('k-ne-1', 'website', null, null, null, jsonb_build_object('source', 'website', 'at', now()));
select pg_temp.chk('V3 the acquisition source is written once and never replaced',
  pg_temp.sv(format('select source || ''/'' || campaign || ''/'' || signed_up_via from public.customer_attribution where profile_id = %L', pg_temp.c('NE'))) = 'instagram/summer2026/email');
select pg_temp.act('NL');
select public.shop_note_visit('k-nl-1', 'line', null, null, null, jsonb_build_object('source', 'line', 'at', now() + interval '3 days'));
select pg_temp.chk('V4 a new LINE member gets via = line, and a future time is clamped to now',
  pg_temp.sv(format('select signed_up_via || ''/'' || (first_seen_at <= now())::text from public.customer_attribution where profile_id = %L', pg_temp.c('NL'))) = 'line/true');

-- ================================================================================================ landings before signing in
reset role;
select pg_temp.chk('L1 anon may record a landing and nothing else new', has_function_privilege('anon', 'public.shop_note_landing(text, text, text, text, text)', 'execute')
  and not has_function_privilege('anon', 'public.shop_note_visit(text, text, text, text, text, jsonb)', 'execute')
  and not has_function_privilege('anon', 'public.shop_must_change_password()', 'execute'));
set local role anon; select pg_temp.as_anon();
select public.shop_note_landing('anon-key-1', 'facebook', 'promo1', 'l.facebook.com', null);
select public.shop_note_landing('anon-key-1', 'facebook', 'promo1', 'l.facebook.com', null);
reset role;
select pg_temp.chk('L2 one landing per visitor per 30 minutes, no person attached',
  (select count(*) from public.shop_visits where visitor_key = 'anon-key-1') = 1 and (select profile_id from public.shop_visits where visitor_key = 'anon-key-1') is null);

-- ================================================================================================ the order source
set local role authenticated; select pg_temp.act('M2');
select public.shop_note_visit('k-m2-1', 'messenger', 'xmas', null, null, null);
select pg_temp.put('cart', jsonb_build_array(jsonb_build_object('sku_code', pg_temp.c('kratom_sku'), 'qty', 1))::text);
select pg_temp.put('o1', public.shop_place_order('multichannel-test-1', pg_temp.c('cart')::jsonb, 'pickup', 'Test', '0812345678', null, null,
  (public.shop_quote(pg_temp.c('cart')::jsonb, 'pickup') ->> 'total')::numeric) #>> '{order,id}');
select pg_temp.act('M3');
select pg_temp.put('o2', public.shop_place_order('multichannel-test-2', pg_temp.c('cart')::jsonb, 'pickup', 'Test', '0812345678', null, null,
  (public.shop_quote(pg_temp.c('cart')::jsonb, 'pickup') ->> 'total')::numeric) #>> '{order,id}');
reset role;
select pg_temp.chk('O1 an order after a visit carries that source', (select source || '/' || campaign from public.shop_order_attribution where order_id = pg_temp.c('o1')::uuid) = 'messenger/xmas');
select pg_temp.chk('O2 an order without a visit is direct', (select source from public.shop_order_attribution where order_id = pg_temp.c('o2')::uuid) = 'direct');
set local role authenticated; select pg_temp.act('A');
select pg_temp.chk('O3 staff read the source of an order', (public.shop_admin_order_source(pg_temp.c('o1')::uuid) ->> 'source') = 'messenger');
select pg_temp.chk('O3 staff read the channels of members', (public.shop_member_channels() #>> array[pg_temp.c('NE'), 'source']) = 'instagram'
  and (public.shop_member_channels() #>> array[pg_temp.c('M1'), 'via']) = 'line');
select pg_temp.act('M2');
select pg_temp.err_like('O4 a member cannot read the source of an order', format('select public.shop_admin_order_source(%L)', pg_temp.c('o1')), '%not allowed%');
select pg_temp.err_like('O4 nor the channels of members', 'select public.shop_member_channels()', '%not allowed%');
select pg_temp.chk('O4 a member cannot read the tables', not has_table_privilege('authenticated', 'public.shop_order_attribution', 'select')
  and not has_table_privilege('authenticated', 'public.customer_attribution', 'select') and not has_table_privilege('authenticated', 'public.shop_visits', 'select'));

-- ================================================================================================ sign-up limits (used by the customer-signup Edge Function)
reset role;
select pg_temp.chk('S2 only the service role may check the sign-up limit', not has_function_privilege('authenticated', 'public.customer_signup_allowed(text, text)', 'execute')
  and not has_function_privilege('anon', 'public.customer_signup_allowed(text, text)', 'execute') and has_function_privilege('service_role', 'public.customer_signup_allowed(text, text)', 'execute'));
select pg_temp.put('e3', (select string_agg(public.customer_signup_allowed('ip-e', 'same-mail')::text, ',') from generate_series(1, 4)));
select pg_temp.chk('S1 the same e-mail may try 3 times a day', pg_temp.c('e3') = 'true,true,true,false', pg_temp.c('e3'));
select pg_temp.put('i5', (select string_agg(public.customer_signup_allowed('ip-x', 'mail-' || g)::text, ',' order by g) from generate_series(1, 6) g));
select pg_temp.chk('S1 one address may try 5 times an hour', pg_temp.c('i5') = 'true,true,true,true,true,false', pg_temp.c('i5'));

-- ================================================================================================ temporary password from staff
insert into public.customer_password_resets (profile_id, set_by) values (pg_temp.c('NE')::uuid, pg_temp.c('A')::uuid);
set local role authenticated; select pg_temp.act('NE');
select pg_temp.chk('R1 after a staff reset the customer must choose a new password', public.shop_must_change_password());
select public.shop_password_changed();
select pg_temp.chk('R1 and after choosing it, not any more', not public.shop_must_change_password());
select pg_temp.act('M1');
select pg_temp.chk('R1 someone else is not affected', not public.shop_must_change_password());

-- ================================================================================================ closed by default
reset role;
select pg_temp.chk('G1 the new tables are closed to anon and signed-in people', not exists (
  select 1 from unnest(array['customer_attribution', 'shop_visits', 'shop_order_attribution', 'customer_signup_attempts', 'customer_password_resets']) t, unnest(array['anon', 'authenticated']) r
   where has_table_privilege(r, 'public.' || t, 'select,insert,update,delete')));
select pg_temp.chk('G1 and have row security on', (select bool_and(relrowsecurity) from pg_class where relnamespace = 'public'::regnamespace
  and relname in ('customer_attribution', 'shop_visits', 'shop_order_attribution', 'customer_signup_attempts', 'customer_password_resets')));
select pg_temp.chk('G2 nothing else changed in the people table', (select count(*)::text from public.profiles) = (pg_temp.c('profiles')::int + 3)::text);

do $$ declare r text; begin
  select string_agg(case when ok then 'ok   ' else 'FAIL ' end || test || coalesce(' [' || detail || ']', ''), E'\n' order by n) into r from t_res;
  raise exception E'MULTICHANNEL_TESTS % of % passed\n%', (select count(*) filter (where ok) from t_res), (select count(*) from t_res), r;
end $$;
