-- Tests for 20261215100000_customer_identities.sql, run after the migration in ONE transaction that always rolls back (scripts/run-customer-identity-sql-tests.sh).
-- Real data: S = a real SUPER_ADMIN, A = a real ADMIN, the real LINE members and real orders. New accounts are made up inside the transaction through auth.users
-- (so their profile comes from the real sign-up trigger) and disappear with the rollback.
create temp table t_res (n serial, test text, ok boolean, detail text);
create temp table t_ctx (k text primary key, v text);
grant all on t_res, t_ctx to authenticated, anon, service_role; grant usage on sequence t_res_n_seq to authenticated, anon, service_role;
create or replace function pg_temp.chk(p_test text, p_ok boolean, p_detail text default null) returns void language sql as $$ insert into t_res (test, ok, detail) values (p_test, coalesce(p_ok, false), p_detail) $$;
create or replace function pg_temp.err_like(p_test text, p_sql text, p_pat text) returns void language plpgsql as $$
declare m text; begin
  begin execute p_sql; perform pg_temp.chk(p_test, false, 'no error (expected ' || p_pat || ')');
  exception when others then m := sqlerrm; perform pg_temp.chk(p_test, m ilike p_pat, m); end;
end $$;
create or replace function pg_temp.as_user(uid uuid) returns void language sql as $$ select set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true) $$;
create or replace function pg_temp.as_service() returns void language sql as $$ select set_config('request.jwt.claims', json_build_object('role', 'service_role')::text, true) $$;
create or replace function pg_temp.c(k text) returns text language sql as $$ select v from t_ctx where t_ctx.k = $1 $$;
create or replace function pg_temp.u(k text) returns uuid language sql as $$ select v::uuid from t_ctx where t_ctx.k = $1 $$;
create or replace function pg_temp.put(k text, v text) returns void language sql as $$ insert into t_ctx values (k, v) on conflict (k) do update set v = excluded.v $$;
create or replace function pg_temp.sv(p_sql text) returns text language plpgsql security definer as $$ declare r text; begin execute p_sql into r; return r; end $$;
create or replace function pg_temp.act(k text) returns void language sql as $$ select pg_temp.as_user(pg_temp.c(k)::uuid) $$;
-- a new account as a sign-up makes it; p_mail: 'real' (an e-mail customer) or 'line' (the synthetic LINE address) or 'none' (synthetic, no LINE)
create or replace function pg_temp.newbie(p_key text, p_line boolean, p_mail text, p_phone text default null, p_name text default null) returns void language plpgsql as $$
declare u uuid := gen_random_uuid(); v_mail text; begin
  v_mail := case p_mail when 'real' then 'ci-' || lower(p_key) || '-' || left(u::text, 8) || '@example.com'
                        when 'line' then 'line_uci' || replace(u::text, '-', '') || '@line.invalid' else 'ci-' || lower(p_key) || '@test.invalid' end;
  insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at, raw_app_meta_data, raw_user_meta_data)
    values ('00000000-0000-0000-0000-000000000000', u, 'authenticated', 'authenticated', v_mail, '', now(), now(), now(), '{}', '{}');
  delete from public.profiles where id = u;                       -- made again with what the test needs (a LINE id cannot be given by an update)
  insert into public.profiles (id, email, display_name, role, status, phone, pdpa_consent_at, line_user_id)
    values (u, v_mail, coalesce(p_name, 'CI ' || p_key), 'USER', 'active', p_phone, now(), case when p_line then 'Uci' || replace(u::text, '-', '') end);
  insert into t_ctx values (p_key, u::text) on conflict (k) do update set v = excluded.v;
  insert into t_ctx values (p_key || '_mail', v_mail) on conflict (k) do update set v = excluded.v;
end $$;
create or replace function pg_temp.open_rows(p uuid, p_kind text) returns integer language sql as $$
  select count(*)::int from public.customer_identities where profile_id = p and kind = p_kind and unlinked_at is null $$;

select pg_temp.put('S', (select id::text from public.profiles where role = 'SUPER_ADMIN' and status = 'active' order by created_at limit 1));
select pg_temp.put('A', (select id::text from public.profiles where role = 'ADMIN' and status = 'active' order by created_at limit 1));
select pg_temp.put('buyer', (select o.profile_id::text from public.shop_orders o join public.profiles p on p.id = o.profile_id where p.role = 'USER' order by o.created_at limit 1));
select pg_temp.put('line_members', (select count(*)::text from public.profiles where line_user_id is not null));
select pg_temp.put('real_mails', (select count(*)::text from public.profiles where lower(email) not like '%.invalid'));
select pg_temp.chk('F0 fixtures: S, A, a real buyer', (select count(*) from t_ctx where v is not null) = 5, (select string_agg(k, ',') from t_ctx where v is null));

-- ================================================================================================ B what exists today becomes history
select pg_temp.chk('B1 one open LINE row per LINE member (backfill)',
  (select count(*) from public.customer_identities where kind = 'line' and unlinked_at is null and reason = 'backfill')::text = pg_temp.c('line_members'));
select pg_temp.chk('B2 one open e-mail row per real e-mail (backfill); synthetic addresses are not identities',
  (select count(*) from public.customer_identities where kind = 'email' and unlinked_at is null and reason = 'backfill')::text = pg_temp.c('real_mails')
  and not exists (select 1 from public.customer_identities where value like '%.invalid'));
select pg_temp.chk('B3 every profile can still be read as before, with merged_into empty', (select count(*) from public.profiles where merged_into is not null) = 0);
set local role authenticated; select pg_temp.act('A');
select pg_temp.err_like('B4 nobody signed in reads the history table directly, not even staff', 'select count(*) from public.customer_identities', '%permission denied%');
reset role;

-- ================================================================================================ H new accounts are recorded by the trigger
select pg_temp.newbie('E1', false, 'real'), pg_temp.newbie('L1', true, 'line');
select pg_temp.chk('H1 an e-mail sign-up gets an open e-mail row (sign_up)',
  exists (select 1 from public.customer_identities where profile_id = pg_temp.u('E1') and kind = 'email' and value = pg_temp.c('E1_mail') and reason = 'sign_up' and unlinked_at is null));
select pg_temp.chk('H2 a LINE sign-up gets an open LINE row and no e-mail row', pg_temp.open_rows(pg_temp.u('L1'), 'line') = 1 and pg_temp.open_rows(pg_temp.u('L1'), 'email') = 0);

-- a stale open row (e.g. an address changed by hand in the dashboard) must never stop a sign-up or a LINE sign-in: the history skips it
insert into public.customer_identities (profile_id, kind, value, reason) values (pg_temp.u('E1'), 'email', 'ci-stale@example.com', 'test');
create or replace function pg_temp.signup_ok(p_mail text) returns text language plpgsql as $f$
declare u uuid := gen_random_uuid(); begin
  insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at, raw_app_meta_data, raw_user_meta_data)
    values ('00000000-0000-0000-0000-000000000000', u, 'authenticated', 'authenticated', p_mail, '', now(), now(), now(), '{}', '{}');
  return case when exists (select 1 from public.profiles where id = u) then 'ok' else 'no profile' end;
exception when others then return sqlerrm; end $f$;
select pg_temp.chk('H3 a sign-up with an address that an old history row still holds works', pg_temp.signup_ok('ci-stale@example.com') = 'ok', pg_temp.signup_ok('ci-stale2@example.com') || ' / ' || pg_temp.signup_ok('ci-stale@example.com'));

-- ================================================================================================ P the e-mail is still protected
set local role authenticated; select pg_temp.act('E1');
select pg_temp.err_like('P1 a customer cannot change their e-mail on the profile', format('update public.profiles set email = %L where id = %L', 'x@example.com', pg_temp.c('E1')), '%permission denied%');   -- the column right refuses it before the trigger would
select pg_temp.err_like('P2 a customer cannot call the login e-mail function', format('select public.customer_set_login_email(%L, %L, %L, %L)', pg_temp.c('E1'), 'x@example.com', pg_temp.c('E1'), 'x'), '%permission denied%');
select pg_temp.err_like('P3 nor the merge functions', format('select public.customer_merge_check(%L, %L, %L)', pg_temp.c('E1'), pg_temp.c('L1'), pg_temp.c('E1')), '%permission denied%');
select pg_temp.err_like('P3 (finish)', format('select public.customer_merge_finish(%L, %L, %L, null)', pg_temp.c('E1'), pg_temp.c('L1'), pg_temp.c('E1')), '%permission denied%');
select pg_temp.act('A');
do $$ begin execute format('update public.profiles set status = %L where id = %L', 'disabled', pg_temp.c('E1')); exception when others then null; end $$;
reset role;
select pg_temp.chk('P4 an ADMIN still cannot disable a member directly (only SUPER_ADMIN, as before)', (select status from public.profiles where id = pg_temp.u('E1')) = 'active');

-- ================================================================================================ L a LINE member adds an e-mail login
set local role service_role; select pg_temp.as_service();
select public.customer_set_login_email(pg_temp.u('L1'), '  CI-L1-Added@Example.com ', pg_temp.u('L1'), 'added_by_customer');
select pg_temp.chk('L1 the profile e-mail is the new address, lower-cased', (select email from public.profiles where id = pg_temp.u('L1')) = 'ci-l1-added@example.com');
select pg_temp.chk('L1 an open e-mail row with the reason and who did it',
  exists (select 1 from public.customer_identities where profile_id = pg_temp.u('L1') and kind = 'email' and value = 'ci-l1-added@example.com' and reason = 'added_by_customer' and linked_by = pg_temp.u('L1') and unlinked_at is null));
select pg_temp.chk('L1 the LINE row is untouched', pg_temp.open_rows(pg_temp.u('L1'), 'line') = 1);
select pg_temp.chk('L1 the settings do not stay on', coalesce(current_setting('app.identity_change', true), '') = '');
select pg_temp.err_like('L2 not for staff accounts', format('select public.customer_set_login_email(%L, %L, null, null)', pg_temp.c('A'), 'z@example.com'), '%NOT_CUSTOMER%');
select pg_temp.err_like('L3 not a bad address', format('select public.customer_set_login_email(%L, %L, null, null)', pg_temp.c('E1'), 'not-an-email'), '%BAD_EMAIL%');
reset role;

-- ================================================================================================ E empty or not
select pg_temp.newbie('E2', false, 'real'), pg_temp.newbie('L2', true, 'line'), pg_temp.newbie('L3', true, 'line'), pg_temp.newbie('E3', false, 'real'),
       pg_temp.newbie('N1', false, 'none'), pg_temp.newbie('R1', true, 'line');
insert into public.rw_members (profile_id, code) values (pg_temp.u('R1'), 'CQWERTYZ');
select pg_temp.chk('E1 a fresh account is empty', (public.customer_is_empty(pg_temp.u('E2')) ->> 'empty')::boolean);
select pg_temp.chk('E2 a loyalty card makes it not empty, and says where', not (public.customer_is_empty(pg_temp.u('R1')) ->> 'empty')::boolean
  and public.customer_is_empty(pg_temp.u('R1')) -> 'found' ? 'rw_members', public.customer_is_empty(pg_temp.u('R1'))::text);
select pg_temp.chk('E3 a real buyer is not empty (orders)', public.customer_is_empty(pg_temp.u('buyer')) -> 'found' ? 'shop_orders', public.customer_is_empty(pg_temp.u('buyer'))::text);

-- ================================================================================================ X merge rules
set local role service_role; select pg_temp.as_service();
select pg_temp.err_like('X1 a customer cannot merge', format('select public.customer_merge_check(%L, %L, %L)', pg_temp.c('E2'), pg_temp.c('L2'), pg_temp.c('E3')), '%NOT_ALLOWED%');
select pg_temp.err_like('X2 not the same account twice', format('select public.customer_merge_check(%L, %L, %L)', pg_temp.c('E2'), pg_temp.c('E2'), pg_temp.c('A')), '%SAME%');
select pg_temp.err_like('X3 not two LINE accounts', format('select public.customer_merge_check(%L, %L, %L)', pg_temp.c('L2'), pg_temp.c('L3'), pg_temp.c('A')), '%BOTH_LINE%');
select pg_temp.err_like('X4 not two e-mail logins', format('select public.customer_merge_check(%L, %L, %L)', pg_temp.c('E2'), pg_temp.c('E3'), pg_temp.c('A')), '%BOTH_EMAIL%');
select pg_temp.err_like('X5 not a duplicate with history', format('select public.customer_merge_check(%L, %L, %L)', pg_temp.c('E2'), pg_temp.c('R1'), pg_temp.c('A')), '%NOT_EMPTY: rw_members%');
select pg_temp.err_like('X5 never a real buyer', format('select public.customer_merge_check(%L, %L, %L)', pg_temp.c('E2'), pg_temp.c('buyer'), pg_temp.c('A')), '%NOT_EMPTY%shop_orders%');
select pg_temp.err_like('X6 not a duplicate with nothing to move', format('select public.customer_merge_check(%L, %L, %L)', pg_temp.c('E2'), pg_temp.c('N1'), pg_temp.c('A')), '%NOTHING_TO_MOVE%');
select pg_temp.err_like('X7 not into a staff account', format('select public.customer_merge_check(%L, %L, %L)', pg_temp.c('A'), pg_temp.c('L2'), pg_temp.c('S')), '%NOT_CUSTOMER%');
select pg_temp.chk('X8 the check says what moves', public.customer_merge_check(pg_temp.u('L3'), pg_temp.u('E3'), pg_temp.u('A')) = jsonb_build_object('dup_email', pg_temp.c('E3_mail'), 'dup_line', false),
  public.customer_merge_check(pg_temp.u('L3'), pg_temp.u('E3'), pg_temp.u('A'))::text);
select pg_temp.err_like('X9 finish refuses an e-mail that is not the duplicate''s', format('select public.customer_merge_finish(%L, %L, %L, %L)', pg_temp.c('L3'), pg_temp.c('E3'), pg_temp.c('A'), 'other@example.com'), '%EMAIL_MISMATCH%');
reset role;

-- ================================================================================================ M1 a LINE duplicate into an e-mail account
insert into auth.sessions (id, user_id, created_at, updated_at) values (gen_random_uuid(), pg_temp.u('L2'), now(), now());
select pg_temp.put('L2_line', (select line_user_id from public.profiles where id = pg_temp.u('L2')));
set local role service_role; select pg_temp.as_service();
select public.customer_merge_finish(pg_temp.u('E2'), pg_temp.u('L2'), pg_temp.u('A'), null);
reset role;
select pg_temp.chk('M1 the main account has the LINE id now', (select line_user_id from public.profiles where id = pg_temp.u('E2')) = pg_temp.c('L2_line'));
select pg_temp.chk('M1 the duplicate has none, is disabled and points at the main account',
  (select line_user_id is null and status = 'disabled' and merged_into = pg_temp.u('E2') and merged_at is not null from public.profiles where id = pg_temp.u('L2')));
select pg_temp.chk('M1 history: the duplicate''s LINE row closed (merge), the main account''s opened (merge, by the ADMIN)',
  exists (select 1 from public.customer_identities where profile_id = pg_temp.u('L2') and kind = 'line' and unlinked_at is not null and unlink_reason = 'merge' and unlinked_by = pg_temp.u('A'))
  and exists (select 1 from public.customer_identities where profile_id = pg_temp.u('E2') and kind = 'line' and value = pg_temp.c('L2_line') and reason = 'merge' and linked_by = pg_temp.u('A') and unlinked_at is null));
select pg_temp.chk('M1 the duplicate is signed out everywhere', (select count(*) from auth.sessions where user_id = pg_temp.u('L2')) = 0);
select pg_temp.chk('M1 written to the audit log', exists (select 1 from public.auth_audit_logs where action = 'customer_merge' and detail ->> 'dup' = pg_temp.c('L2') and actor_id = pg_temp.u('A')));
select pg_temp.chk('M1 the merge settings do not stay on', coalesce(current_setting('app.customer_merge', true), '') = '');
set local role service_role; select pg_temp.as_service();
select pg_temp.err_like('M1 a merged account cannot be merged again', format('select public.customer_merge_check(%L, %L, %L)', pg_temp.c('E2'), pg_temp.c('L2'), pg_temp.c('A')), '%ALREADY_MERGED%');
reset role;

-- ================================================================================================ M2 an e-mail duplicate into a LINE account, with addresses
insert into public.shop_addresses (profile_id, recipient_name, recipient_phone, address_line, lat, lng, pin_source, is_default)
  values (pg_temp.u('E3'), 'CI E3', '0811111111', '1 CI road, Bangkok', 13.7, 100.5, 'tap', true),
         (pg_temp.u('L3'), 'CI L3', '0822222222', '2 CI road, Bangkok', 13.7, 100.5, 'tap', true);
set local role service_role; select pg_temp.as_service();
select public.customer_merge_finish(pg_temp.u('L3'), pg_temp.u('E3'), pg_temp.u('A'), pg_temp.c('E3_mail'));
reset role;
select pg_temp.chk('M2 the main account has the e-mail', (select email from public.profiles where id = pg_temp.u('L3')) = pg_temp.c('E3_mail'));
select pg_temp.chk('M2 the duplicate''s address is freed', (select email from public.profiles where id = pg_temp.u('E3')) = 'merged_' || pg_temp.c('E3') || '@merged.invalid');
select pg_temp.chk('M2 history: e-mail closed on the duplicate, opened on the main account',
  exists (select 1 from public.customer_identities where profile_id = pg_temp.u('E3') and kind = 'email' and unlink_reason = 'merge')
  and pg_temp.open_rows(pg_temp.u('L3'), 'email') = 1 and pg_temp.open_rows(pg_temp.u('L3'), 'line') = 1);
select pg_temp.chk('M2 the addresses moved; the main account keeps its own default',
  (select count(*) from public.shop_addresses where profile_id = pg_temp.u('L3')) = 2 and (select count(*) from public.shop_addresses where profile_id = pg_temp.u('L3') and is_default) = 1
  and (select recipient_name from public.shop_addresses where profile_id = pg_temp.u('L3') and is_default) = 'CI L3');

-- ================================================================================================ D duplicates and history for staff
select pg_temp.newbie('P1', true, 'line', '0899990001', 'Same Name'), pg_temp.newbie('P2', false, 'real', '0899990001', 'Other'),
       pg_temp.newbie('Q1', true, 'line', '0899990002', 'Same Name'), pg_temp.newbie('Q2', false, 'real', '0899990003', 'Same Name');
set local role authenticated; select pg_temp.act('A');
select pg_temp.put('dups', public.shop_member_duplicates()::text);
select pg_temp.chk('D1 a pair with the same phone is listed (phone), with the way in and empty on each side',
  exists (select 1 from jsonb_array_elements(pg_temp.c('dups')::jsonb) x where x ->> 'why' = 'phone'
          and (x #>> '{a,id}', x #>> '{b,id}') in ((pg_temp.c('P1'), pg_temp.c('P2')), (pg_temp.c('P2'), pg_temp.c('P1')))
          and (x #>> '{a,empty}')::boolean and (x #>> '{b,empty}')::boolean and x #>> '{a,way}' in ('line', 'email')), pg_temp.c('dups'));
select pg_temp.chk('D2 the same name alone is never a pair',
  not exists (select 1 from jsonb_array_elements(pg_temp.c('dups')::jsonb) x where pg_temp.c('Q1') in (x #>> '{a,id}', x #>> '{b,id}')));
select pg_temp.chk('D3 a merged account is not listed again',
  not exists (select 1 from jsonb_array_elements(pg_temp.c('dups')::jsonb) x where pg_temp.c('L2') in (x #>> '{a,id}', x #>> '{b,id}')));
select pg_temp.put('ids', public.shop_member_identities(pg_temp.u('E2'))::text);
select pg_temp.chk('D4 staff see the history of an account, LINE ids shortened',
  jsonb_array_length(pg_temp.c('ids')::jsonb) = 2 and exists (select 1 from jsonb_array_elements(pg_temp.c('ids')::jsonb) x where x ->> 'kind' = 'line' and x ->> 'value' like '%…%' and x ->> 'linked_by' is not null),
  pg_temp.c('ids'));
select pg_temp.act('P2');
select pg_temp.err_like('D5 a customer cannot see duplicates', 'select public.shop_member_duplicates()', '%not allowed%');
select pg_temp.err_like('D5 nor anybody''s history', format('select public.shop_member_identities(%L)', pg_temp.c('E2')), '%not allowed%');
reset role;

do $$ declare v_total integer; v_ok integer; v_fail text; begin
  select count(*), count(*) filter (where ok), string_agg(format('FAIL [%s] %s => %s', n, test, coalesce(detail, '')), E'\n' order by n) filter (where not ok)
    into v_total, v_ok, v_fail from t_res;
  raise exception E'CUSTOMER_IDENTITY_TESTS % of % passed\n%', v_ok, v_total, coalesce(v_fail, '');
end $$;
