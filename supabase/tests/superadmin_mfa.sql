-- Tests for 20261217110000_superadmin_mfa.sql (two-step sign-in for SUPER_ADMIN, docs/mfa.md), run after the migration in ONE transaction that
-- always rolls back (scripts/run-superadmin-mfa-sql-tests.sh). S = a made-up SUPER_ADMIN, A = a made-up ADMIN, U = a made-up customer.
create temp table t_res (n serial, test text, ok boolean, detail text);
create temp table t_ctx (k text primary key, v text);
grant all on t_res, t_ctx to authenticated, anon;
grant usage on sequence t_res_n_seq to authenticated, anon;
create or replace function pg_temp.chk(p_test text, p_ok boolean, p_detail text default null) returns void language sql as $$ insert into t_res (test, ok, detail) values (p_test, coalesce(p_ok, false), p_detail) $$;
create or replace function pg_temp.state(p_sql text) returns text language plpgsql as $$
declare st text; m text; begin
  begin execute p_sql; return 'no error'; exception when others then get stacked diagnostics st = returned_sqlstate, m = message_text; return st || ' ' || m; end;
end $$;
create or replace function pg_temp.c(k text) returns text language sql as $$ select v from t_ctx where t_ctx.k = $1 $$;
create or replace function pg_temp.put(k text, v text) returns void language sql as $$ insert into t_ctx values (k, v) on conflict (k) do update set v = excluded.v $$;
-- the request as PostgREST sets it: who (sub), how strongly signed in (aal), which path
create or replace function pg_temp.req(uid text, aal text, path text default '/profiles') returns void language sql as $$
  select set_config('request.jwt.claims', case when uid is null then json_build_object('role', 'anon')::text
                                               else json_build_object('sub', uid, 'role', 'authenticated', 'aal', aal)::text end, true),
         set_config('request.path', path, true) $$;
create or replace function pg_temp.person(p_key text, p_role text) returns uuid language plpgsql as $$
declare u uuid := gen_random_uuid(); begin
  insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at, raw_app_meta_data, raw_user_meta_data)
    values ('00000000-0000-0000-0000-000000000000', u, 'authenticated', 'authenticated', 'mfa-' || p_key || '-' || left(u::text, 8) || '@test.invalid', '', now(), now(), now(), '{}', '{}');
  delete from public.profiles where id = u;
  insert into public.profiles (id, email, display_name, role, status) values (u, 'mfa-' || p_key || '-' || left(u::text, 8) || '@test.invalid', 'MFA ' || p_key, p_role, 'active');
  perform pg_temp.put(p_key, u::text);
  return u;
end $$;
grant execute on all functions in schema pg_temp to authenticated, anon;

select pg_temp.person('S', 'SUPER_ADMIN'), pg_temp.person('A', 'ADMIN'), pg_temp.person('U', 'USER');
select pg_temp.put('objects', (select count(*) from storage.objects where bucket_id = 'shop-products')::text);

-- the API (PostgREST runs public.mfa_pre_request before every request, as the caller)
set local role authenticated;
select pg_temp.req(pg_temp.c('S'), 'aal1');
select pg_temp.chk('M1 a SUPER_ADMIN with the password only is refused: MFA_REQUIRED (42501 = HTTP 403)',
  not public.mfa_satisfied() and pg_temp.state('select public.mfa_pre_request()') like '42501 MFA_REQUIRED%', pg_temp.state('select public.mfa_pre_request()'));
select pg_temp.chk('M1 a token without an aal claim counts as the password only',
  (select set_config('request.jwt.claims', json_build_object('sub', pg_temp.c('S'), 'role', 'authenticated')::text, true)) is not null
  and pg_temp.state('select public.mfa_pre_request()') like '42501 MFA_REQUIRED%');
select pg_temp.req(pg_temp.c('S'), 'aal2');
select pg_temp.chk('M2 the same SUPER_ADMIN after the 6-digit code goes through', public.mfa_satisfied() and pg_temp.state('select public.mfa_pre_request()') = 'no error',
  pg_temp.state('select public.mfa_pre_request()'));
select pg_temp.req(pg_temp.c('A'), 'aal1');
select pg_temp.chk('M3 an ADMIN with the password (or LINE) only is not asked', public.mfa_satisfied() and pg_temp.state('select public.mfa_pre_request()') = 'no error');
select pg_temp.req(pg_temp.c('U'), 'aal1');
select pg_temp.chk('M3 a customer is not asked', public.mfa_satisfied() and pg_temp.state('select public.mfa_pre_request()') = 'no error');
select pg_temp.req(pg_temp.c('S'), 'aal1', '/rpc/record_login_attempt');
select pg_temp.chk('M4 the sign-in record still goes through for a SUPER_ADMIN who has only typed the password', pg_temp.state('select public.mfa_pre_request()') = 'no error');
select pg_temp.req(pg_temp.c('S'), 'aal1', '/rpc/record_login_attempt_x');
select pg_temp.chk('M4 but only that exact path', pg_temp.state('select public.mfa_pre_request()') like '42501 MFA_REQUIRED%');
reset role;
set local role anon;
select pg_temp.req(null, null);
select pg_temp.chk('M3 a guest (no sign-in) is not asked', public.mfa_satisfied() and pg_temp.state('select public.mfa_pre_request()') = 'no error');
reset role;

-- Storage (the file API checks storage.objects policies as the caller)
set local role authenticated;
select pg_temp.req(pg_temp.c('S'), 'aal1');
select pg_temp.chk('M5 Storage: a SUPER_ADMIN with the password only sees no file', (select count(*) from storage.objects where bucket_id = 'shop-products') = 0);
select pg_temp.chk('M5 Storage: nor can they upload one', pg_temp.state('insert into storage.objects (bucket_id, name) values (''shop-products'', ''mfa-test.png'')') like '%row-level security%');
select pg_temp.req(pg_temp.c('S'), 'aal2');
select pg_temp.chk('M5 Storage: after the code they see every product picture, as before',
  (select count(*) from storage.objects where bucket_id = 'shop-products')::text = pg_temp.c('objects'), pg_temp.c('objects') || ' pictures');
select pg_temp.req(pg_temp.c('A'), 'aal1');
select pg_temp.chk('M5 Storage: an ADMIN sees them as before', (select count(*) from storage.objects where bucket_id = 'shop-products')::text = pg_temp.c('objects'));
reset role;

select pg_temp.chk('M6 the Storage rule is restrictive, for every action, for signed-in callers',
  exists (select 1 from pg_policies where schemaname = 'storage' and tablename = 'objects' and policyname = 'super admins need two-step sign-in'
          and permissive = 'RESTRICTIVE' and cmd = 'ALL' and roles = '{authenticated}'));
select pg_temp.chk('M7 PostgREST runs the check before every request',
  exists (select 1 from pg_db_role_setting s join pg_roles r on r.oid = s.setrole where r.rolname = 'authenticator'
          and 'pgrst.db_pre_request=public.mfa_pre_request' = any (s.setconfig)),
  (select array_to_string(s.setconfig, ' ') from pg_db_role_setting s join pg_roles r on r.oid = s.setrole where r.rolname = 'authenticator' and s.setdatabase = 0));
select pg_temp.chk('M8 every API caller can run the check (it runs as the caller)',
  has_function_privilege('anon', 'public.mfa_pre_request()', 'execute') and has_function_privilege('authenticated', 'public.mfa_pre_request()', 'execute')
  and has_function_privilege('authenticated', 'public.mfa_satisfied()', 'execute')
  and (select prosecdef from pg_proc where oid = 'public.mfa_satisfied()'::regprocedure));

do $$ declare r text; begin
  select string_agg(case when ok then 'ok   ' else 'FAIL ' end || test || coalesce(' [' || detail || ']', ''), E'\n' order by n) into r from t_res;
  raise exception E'SUPERADMIN_MFA_TESTS % of % passed\n%', (select count(*) filter (where ok) from t_res), (select count(*) from t_res), r;
end $$;
