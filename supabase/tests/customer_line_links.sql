-- Tests for 20261213100000_customer_line_links.sql, run after the migration in ONE transaction that always rolls back (scripts/run-customer-line-sql-tests.sh).
-- Real data: S = a real SUPER_ADMIN, A = a real ADMIN, M1..M3 = real active LINE members (USER), N = a real account without LINE. The customer cards are made-up ids on a
-- made-up device ("test-device-…"), as the Customers page of a browser would send them. Everything disappears with the rollback.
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
create or replace function pg_temp.act(k text) returns void language sql as $$ select pg_temp.as_user(pg_temp.c(k)::uuid) $$;
create or replace function pg_temp.m(k text) returns uuid language sql as $$ select pg_temp.c(k)::uuid $$;
-- link card p_card of the test device to member p_member
create or replace function pg_temp.link(p_card text, p_member text, p_move boolean default false) returns jsonb language sql as $$
  select public.customer_line_link(pg_temp.c('D'), p_card, 'M-' || p_card, 'Customer ' || p_card, '0811111111', pg_temp.m(p_member), p_move, null) $$;
create or replace function pg_temp.rows_of(p_card text) returns integer language sql as $$
  select pg_temp.sv(format('select count(*) from public.customer_line_links where device_id = %L and local_customer_id = %L', pg_temp.c('D'), p_card))::int $$;
create or replace function pg_temp.audits(p_action text) returns integer language sql as $$
  select pg_temp.sv(format('select count(*) from public.auth_audit_logs where action = %L and created_at >= now() and detail ->> ''device'' = %L', p_action, pg_temp.c('D')))::int $$;

select pg_temp.put('D', 'test-device-' || gen_random_uuid()::text);
select pg_temp.put('D2', 'test-device-' || gen_random_uuid()::text);
select pg_temp.put('S', (select id::text from public.profiles where role = 'SUPER_ADMIN' and status = 'active' order by created_at limit 1));
select pg_temp.put('A', (select id::text from public.profiles where role = 'ADMIN' and status = 'active' order by created_at limit 1));
select pg_temp.put('M' || n, id::text) from (select id, row_number() over (order by created_at) n from public.profiles where role = 'USER' and status = 'active' and line_user_id is not null) x where n <= 4;
select pg_temp.put('N', (select id::text from public.profiles where line_user_id is null order by created_at limit 1));
select pg_temp.put('M3_line', (select line_user_id from public.profiles where id = pg_temp.m('M3')));
select pg_temp.put('M1_line', (select line_user_id from public.profiles where id = pg_temp.m('M1')));
select pg_temp.put('M2_line', (select line_user_id from public.profiles where id = pg_temp.m('M2')));
-- fingerprints of everything this feature must never touch
create or replace function pg_temp.fp() returns text language sql as $$ select pg_temp.sv($q$select md5(
  coalesce((select string_agg(t::text, '|' order by t.id) from public.finance_customers t), '') ||
  coalesce((select string_agg((t.id, t.display_name, t.phone, t.line_user_id, t.role, t.status, t.email, t.pdpa_consent_at)::text, '|' order by t.id) from public.profiles t), '') ||
  coalesce((select string_agg(t::text, '|' order by t.id) from public.shop_orders t), '') ||
  coalesce((select string_agg(t::text, '|' order by t.id) from public.finance_invoices t), '') ||
  coalesce((select string_agg(t::text, '|' order by t.id) from public.finance_receipts t), '') ||
  coalesce((select string_agg(t::text, '|' order by t.id) from public.customers t), '') ||
  coalesce((select string_agg(t::text, '|' order by t.id) from public.finance_customer_links t), ''))$q$) $$;
select pg_temp.put('fp_before', pg_temp.fp());
select pg_temp.chk('F0 fixtures: S, A, M1..M4, N and their LINE ids', (select count(*) from t_ctx where v is not null) = 13, (select string_agg(k, ',') from t_ctx where v is null));
select pg_temp.chk('F1 right after the migration there is no relationship', (select count(*) from public.customer_line_links) = 0);

-- ================================================================================================ who may do what
select pg_temp.chk('A1 anon can call none of it', not has_function_privilege('anon', 'public.customer_line_link(text, text, text, text, text, uuid, boolean, text)', 'execute')
  and not has_function_privilege('anon', 'public.customer_line_overview()', 'execute') and not has_function_privilege('anon', 'public.customer_line_sync(text, jsonb)', 'execute')
  and not has_function_privilege('anon', 'public.customer_line_end(uuid, text)', 'execute') and not has_function_privilege('anon', 'public.customer_line_state(text)', 'execute'));
select pg_temp.chk('A1 the table and the helpers are closed to everybody', not has_table_privilege('authenticated', 'public.customer_line_links', 'select,insert,update,delete')
  and not has_table_privilege('anon', 'public.customer_line_links', 'select,insert,update,delete')
  and not has_function_privilege('authenticated', 'public.customer_line_json(public.customer_line_links)', 'execute')
  and not has_function_privilege('authenticated', 'public.customer_line_audit(text, uuid, jsonb)', 'execute'));
set local role authenticated;
select pg_temp.act('M1');
select pg_temp.err_like('A2 a member cannot read the relationships', 'select public.customer_line_overview()', '%not allowed%');
select pg_temp.err_like('A2 a member cannot read a device', format('select public.customer_line_state(%L)', pg_temp.c('D')), '%not allowed%');
select pg_temp.err_like('A2 a member cannot link themself to a customer', format('select public.customer_line_link(%L, ''c1'', ''X'', ''X'', null, %L)', pg_temp.c('D'), pg_temp.c('M1')), '%not allowed%');
select pg_temp.err_like('A2 a member cannot sync', format('select public.customer_line_sync(%L, ''[]'')', pg_temp.c('D')), '%not allowed%');
select pg_temp.err_like('A2 a member cannot unlink', format('select public.customer_line_end(%L)', gen_random_uuid()), '%not allowed%');
select pg_temp.err_like('A2 a member cannot read the history', format('select public.customer_line_history(%L)', pg_temp.c('M1')), '%not allowed%');

-- ================================================================================================ Case A: a customer with LINE
select pg_temp.act('A');
select pg_temp.put('r1', pg_temp.link('c1', 'M1')::text);
select pg_temp.chk('L1 an ADMIN links card c1 to M1', (pg_temp.c('r1')::jsonb #>> '{link,status}') = 'linked' and (pg_temp.c('r1')::jsonb #>> '{link,member,id}') = pg_temp.c('M1')
  and (pg_temp.c('r1')::jsonb #>> '{link,local_name}') = 'Customer c1' and (pg_temp.c('r1')::jsonb #>> '{link,source}') = 'staff', pg_temp.c('r1'));
select pg_temp.chk('L1 the reply carries the member''s LINE id (kept on the card in this browser)', (pg_temp.c('r1')::jsonb #>> '{link,member,line_user_id}') = pg_temp.c('M1_line'));
select pg_temp.chk('L1 and who linked it', (pg_temp.c('r1')::jsonb #>> '{link,linked_by_name}') is not null);
select pg_temp.chk('L2 the same link again changes nothing', (pg_temp.link('c1', 'M1') ->> 'unchanged')::boolean and pg_temp.rows_of('c1') = 1);
select pg_temp.chk('L2 the device state shows c1 linked', (public.customer_line_state(pg_temp.c('D')) #>> '{current,c1,member,id}') = pg_temp.c('M1'));
select pg_temp.chk('L2 the overview (LINE members page) shows it', exists (select 1 from jsonb_array_elements(public.customer_line_overview()) e where e #>> '{member,id}' = pg_temp.c('M1') and e ->> 'local_id' = 'c1'));

-- ================================================================================================ no accidental reassignment
select pg_temp.err_like('R1 the same member cannot be linked to a second customer', 'select pg_temp.link(''c2'', ''M1'')', 'MEMBER_TAKEN:%Customer c1 (M-c1)%');
select pg_temp.err_like('R1 nor from another device', format('select public.customer_line_link(%L, ''z9'', ''Z'', ''Other device customer'', null, %L)', pg_temp.c('D2'), pg_temp.c('M1')), 'MEMBER_TAKEN:%');
select pg_temp.err_like('R2 a linked customer cannot silently get another member', 'select pg_temp.link(''c1'', ''M2'')', 'CUSTOMER_HAS_MEMBER:%');
select pg_temp.chk('R2 nothing was written by the refusals', pg_temp.rows_of('c1') = 1 and pg_temp.rows_of('c2') = 0);
reset role;
select pg_temp.err_like('R3 the database itself refuses a second linked row for a member', format('insert into public.customer_line_links (device_id, local_customer_id, profile_id, status) values (%L, ''c9'', %L, ''linked'')', pg_temp.c('D'), pg_temp.c('M1')), '%customer_line_links_one_member%');
select pg_temp.err_like('R3 and a second current row for a card', format('insert into public.customer_line_links (device_id, local_customer_id, status) values (%L, ''c1'', ''pending'')', pg_temp.c('D')), '%customer_line_links_one_current%');
set local role authenticated; select pg_temp.act('A');

-- explicit move (the confirmation in the app sends move = true)
select pg_temp.put('r5', pg_temp.link('c2', 'M1', true)::text);
select pg_temp.chk('M1 with the confirmation the member moves to c2', (pg_temp.c('r5')::jsonb #>> '{link,local_id}') = 'c2' and jsonb_array_length(pg_temp.c('r5')::jsonb -> 'ended') = 1
  and (pg_temp.c('r5')::jsonb #>> '{ended,0,local_id}') = 'c1' and (pg_temp.c('r5')::jsonb #>> '{ended,0,end_reason}') = 'moved to Customer c2', pg_temp.c('r5'));
select pg_temp.chk('M1 c1 is now without LINE, its history stays', public.customer_line_state(pg_temp.c('D')) #> '{current,c1}' is null
  and (public.customer_line_state(pg_temp.c('D')) #>> '{last_ended,c1,member,id}') = pg_temp.c('M1') and pg_temp.rows_of('c1') = 1);
select pg_temp.chk('M1 the member''s history has both customers', jsonb_array_length(public.customer_line_history(pg_temp.m('M1'))) = 2);
select pg_temp.put('r6', pg_temp.link('c2', 'M2', true)::text);
select pg_temp.chk('M2 changing the member of a customer ends the old one (with the confirmation)', (pg_temp.c('r6')::jsonb #>> '{link,member,id}') = pg_temp.c('M2')
  and (pg_temp.c('r6')::jsonb #>> '{ended,0,end_reason}') like 'changed to %' and jsonb_array_length(public.customer_line_history(null, pg_temp.c('D'), 'c2')) = 2);
select pg_temp.chk('M2 M1 is free again', not exists (select 1 from jsonb_array_elements(public.customer_line_overview()) e where e #>> '{member,id}' = pg_temp.c('M1')));

-- ================================================================================================ waiting for LINE
select pg_temp.put('p1', public.customer_line_set_pending(pg_temp.c('D'), 'c3', 'M-c3', 'Customer c3', null, true)::text);
select pg_temp.chk('P1 a customer can wait for LINE', (pg_temp.c('p1')::jsonb ->> 'status') = 'pending' and pg_temp.c('p1')::jsonb -> 'member' = 'null'::jsonb);
select pg_temp.chk('P1 asking again keeps the same row', (public.customer_line_set_pending(pg_temp.c('D'), 'c3', 'M-c3', 'Customer c3', null, true) ->> 'id') = (pg_temp.c('p1')::jsonb ->> 'id'));
select pg_temp.put('p2', pg_temp.link('c3', 'M3')::text);
select pg_temp.chk('P2 linking a waiting customer needs no confirmation and ends the waiting', (pg_temp.c('p2')::jsonb #>> '{link,status}') = 'linked'
  and (pg_temp.c('p2')::jsonb #>> '{ended,0,end_reason}') = 'LINE connected' and (pg_temp.c('p2')::jsonb #>> '{ended,0,status}') = 'ended');
select pg_temp.err_like('P3 a linked customer cannot be set to waiting', format('select public.customer_line_set_pending(%L, ''c3'', null, ''Customer c3'', null, true)', pg_temp.c('D')), 'ALREADY_LINKED:%');
select public.customer_line_set_pending(pg_temp.c('D'), 'c4', 'M-c4', 'Customer c4', null, true);
select pg_temp.chk('P4 waiting can be cleared', (public.customer_line_set_pending(pg_temp.c('D'), 'c4', null, null, null, false) ->> 'status') = 'ended');
select pg_temp.chk('P4 and the customer is no longer waiting', public.customer_line_state(pg_temp.c('D')) #> '{current,c4}' is null);
select pg_temp.chk('P4 clearing a customer that is not waiting does nothing', public.customer_line_set_pending(pg_temp.c('D'), 'c4', null, null, null, false) is null);

-- ================================================================================================ Case D: unlink
select pg_temp.put('l2', public.customer_line_state(pg_temp.c('D')) #>> '{current,c2,id}');
select pg_temp.put('u1', public.customer_line_end(pg_temp.c('l2')::uuid, 'customer asked')::text);
select pg_temp.chk('U1 unlinking ends only the relationship, with the reason', (pg_temp.c('u1')::jsonb ->> 'status') = 'ended' and (pg_temp.c('u1')::jsonb ->> 'end_reason') = 'customer asked'
  and (pg_temp.c('u1')::jsonb ->> 'ended_by_name') is not null);
select pg_temp.err_like('U1 it cannot be ended twice', format('select public.customer_line_end(%L)', pg_temp.c('l2')), 'ALREADY_ENDED:%');
select pg_temp.err_like('U1 an unknown relationship', format('select public.customer_line_end(%L)', gen_random_uuid()), 'NOT_FOUND:%');
select pg_temp.chk('U2 the member can be linked again afterwards', (pg_temp.link('c2', 'M2') #>> '{link,status}') = 'linked' and pg_temp.rows_of('c2') = 3);
reset role;
select pg_temp.err_like('U3 a relationship is never deleted', format('delete from public.customer_line_links where device_id = %L', pg_temp.c('D')), '%never deleted%');
select pg_temp.err_like('U3 an ended relationship cannot be changed', format('update public.customer_line_links set end_reason = ''x'' where id = %L', pg_temp.c('l2')), '%cannot be changed%');
select pg_temp.err_like('U3 nor reopened', format('update public.customer_line_links set status = ''linked'', ended_at = null where id = %L', pg_temp.c('l2')), '%cannot be changed%');
select pg_temp.err_like('U3 the member of a row cannot be swapped', format('update public.customer_line_links set profile_id = %L where device_id = %L and local_customer_id = ''c3'' and status = ''linked''', pg_temp.c('M4'), pg_temp.c('D')), '%cannot be changed%');
select pg_temp.err_like('U3 a current row can only be ended', format('update public.customer_line_links set status = ''pending'', profile_id = null where device_id = %L and local_customer_id = ''c3'' and status = ''linked''', pg_temp.c('D')), '%can only be ended%');
set local role authenticated; select pg_temp.act('A');

-- ================================================================================================ unavailable members
reset role;
select pg_temp.put('M4_status', (select status from public.profiles where id = pg_temp.m('M4')));
select pg_temp.as_user(pg_temp.m('S'));
select pg_temp.sx(format('update public.profiles set status = ''disabled'' where id = %L', pg_temp.c('M4')));
set local role authenticated; select pg_temp.act('A');
select pg_temp.err_like('V1 a switched-off member cannot be linked', 'select pg_temp.link(''c5'', ''M4'')', 'MEMBER_DISABLED:%');
select pg_temp.err_like('V2 an account that never used LINE cannot be linked', 'select pg_temp.link(''c5'', ''N'')', 'NOT_A_LINE_MEMBER:%');
select pg_temp.err_like('V3 an unknown member', format('select public.customer_line_link(%L, ''c5'', null, ''X'', null, %L)', pg_temp.c('D'), gen_random_uuid()), 'MEMBER_NOT_FOUND:%');
select pg_temp.err_like('V4 a customer needs a name', format('select public.customer_line_link(%L, ''c5'', null, ''  '', null, %L)', pg_temp.c('D'), pg_temp.c('M3')), 'NAME_REQUIRED:%');
select pg_temp.err_like('V4 and an id', format('select public.customer_line_link(%L, '''', null, ''X'', null, %L)', pg_temp.c('D'), pg_temp.c('M3')), 'INVALID_CUSTOMER%');
reset role;
select pg_temp.as_user(pg_temp.m('S'));
select pg_temp.sx(format('update public.profiles set status = %L where id = %L', pg_temp.c('M4_status'), pg_temp.c('M4')));
-- a removed member (on delete set null) leaves the row readable as "member removed"
select pg_temp.sx(format('update public.customer_line_links set profile_id = null where device_id = %L and local_customer_id = ''c3'' and status = ''linked''', pg_temp.c('D')));
set local role authenticated; select pg_temp.act('A');
select pg_temp.chk('V5 a removed member reads as "member removed", the row stays', (public.customer_line_state(pg_temp.c('D')) #>> '{current,c3,member_removed}')::boolean
  and public.customer_line_state(pg_temp.c('D')) #> '{current,c3,member}' = 'null'::jsonb);
select pg_temp.chk('V5 and can be ended', (public.customer_line_end((public.customer_line_state(pg_temp.c('D')) #>> '{current,c3,id}')::uuid) ->> 'status') = 'ended');

-- ================================================================================================ sync: cards that already carry a LINE id on this device
select pg_temp.put('s1', public.customer_line_sync(pg_temp.c('D'), jsonb_build_array(
  jsonb_build_object('id', 'c6', 'code', 'M-c6', 'name', 'Customer c6', 'phone', '0822222222', 'line', pg_temp.c('M3_line')),   -- never linked, M3 free: recorded
  jsonb_build_object('id', 'c1', 'code', 'M-c1', 'name', 'Customer c1', 'line', pg_temp.c('M1_line')),                          -- has history: a person decided, left alone
  jsonb_build_object('id', 'c7', 'code', 'M-c7', 'name', 'Customer c7', 'line', pg_temp.c('M2_line')),                          -- M2 is linked to c2: left alone
  jsonb_build_object('id', 'c8', 'code', 'M-c8', 'name', 'Customer c8', 'line', 'account:' || pg_temp.c('S')),                  -- not a LINE id
  jsonb_build_object('id', 'c2', 'code', 'M-c2', 'name', 'Renamed c2', 'phone', '0899999999')))::text);                         -- the name kept follows the card
select pg_temp.chk('S1 one card recorded', (pg_temp.c('s1')::jsonb ->> 'recorded')::int = 1, pg_temp.c('s1')::jsonb ->> 'recorded');
select pg_temp.chk('S1 c6 is linked to M3, marked as found on the device', (pg_temp.c('s1')::jsonb #>> '{current,c6,member,id}') = pg_temp.c('M3') and (pg_temp.c('s1')::jsonb #>> '{current,c6,source}') = 'device');
select pg_temp.chk('S1 an unlinked card is not linked back', pg_temp.c('s1')::jsonb #> '{current,c1}' is null and pg_temp.rows_of('c1') = 1);
select pg_temp.chk('S1 a member linked elsewhere is not taken', pg_temp.c('s1')::jsonb #> '{current,c7}' is null and (pg_temp.c('s1')::jsonb #>> '{current,c2,member,id}') = pg_temp.c('M2'));
select pg_temp.chk('S1 not a LINE id: nothing', pg_temp.c('s1')::jsonb #> '{current,c8}' is null);
select pg_temp.chk('S1 the name follows the card', (pg_temp.c('s1')::jsonb #>> '{current,c2,local_name}') = 'Renamed c2' and (pg_temp.c('s1')::jsonb #>> '{current,c2,local_phone}') = '0899999999');
select pg_temp.chk('S2 a second sync records nothing more', (public.customer_line_sync(pg_temp.c('D'), jsonb_build_array(jsonb_build_object('id', 'c6', 'code', 'M-c6', 'name', 'Customer c6', 'line', pg_temp.c('M3_line')))) ->> 'recorded')::int = 0
  and pg_temp.rows_of('c6') = 1);
select pg_temp.chk('S3 the state tells which cards were unlinked (to clear the LINE id kept in the browser)', (pg_temp.c('s1')::jsonb #>> '{last_ended,c1,member,line_user_id}') = pg_temp.c('M1_line'));
select pg_temp.err_like('S4 a bad list is refused', format('select public.customer_line_sync(%L, ''{}'')', pg_temp.c('D')), 'BAD_VALUE%');
select pg_temp.chk('S5 another device sees none of this device''s cards', public.customer_line_state(pg_temp.c('D2')) = '{"current": {}, "last_ended": {}}'::jsonb);

-- ================================================================================================ audit and what must not change
select pg_temp.act('S');
select pg_temp.chk('AU1 every link, unlink and waiting change is in the audit log', pg_temp.audits('customer_line_link') >= 6 and pg_temp.audits('customer_line_unlink') >= 4 and pg_temp.audits('customer_line_pending') >= 2,
  pg_temp.audits('customer_line_link') || ' / ' || pg_temp.audits('customer_line_unlink') || ' / ' || pg_temp.audits('customer_line_pending'));
select pg_temp.chk('AU2 the activity log shows them under "access"', exists (select 1 from jsonb_array_elements(public.activity_feed(now() - interval '1 hour', now() + interval '1 hour', 'access') -> 'items') i where i ->> 'action' = 'access.customer_line_link')
  and exists (select 1 from jsonb_array_elements(public.activity_feed(now() - interval '1 hour', now() + interval '1 hour', 'access') -> 'items') i where i ->> 'action' = 'access.customer_line_unlink'));
reset role;
select pg_temp.chk('X1 customers, LINE members, orders, invoices, receipts and customer links are exactly as before', pg_temp.fp() = pg_temp.c('fp_before'));

do $$ declare r text; begin
  select string_agg(case when ok then 'ok   ' else 'FAIL ' end || test || coalesce(' [' || detail || ']', ''), E'\n' order by n) into r from t_res;
  raise exception E'CUSTOMER_LINE_TESTS % of % passed\n%', (select count(*) filter (where ok) from t_res), (select count(*) from t_res), r;
end $$;
