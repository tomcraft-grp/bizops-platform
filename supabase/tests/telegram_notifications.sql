-- Tests for 20261204100000_telegram_notifications.sql against REAL data (real catalogue, profiles, bank accounts, the live LINE settings) in ONE transaction that is rolled back
-- (scripts/run-telegram-sql-tests.sh sends telegram_pre.sql, prod_dry_run_prelude.sql, the migration and this file). Nothing persists, nothing is sent:
-- pg_net requests are queued in the same transaction and vanish with the rollback.
-- People: S = the oldest active SUPER_ADMIN (finance manager), ADM = the ADMIN promoted by the prelude (shop staff, no finance role), A..D = customers.
create temp table t_res (n serial, test text, ok boolean, detail text);
create temp table t_ctx (k text primary key, v text);
grant all on t_res, t_ctx to authenticated, anon, service_role; grant usage on sequence t_res_n_seq to authenticated, anon, service_role;
create or replace function pg_temp.chk(p_test text, p_ok boolean, p_detail text default null) returns void language sql as $$ insert into t_res (test, ok, detail) values (p_test, coalesce(p_ok, false), p_detail) $$;
create or replace function pg_temp.err_like(p_test text, p_sql text, p_pat text) returns void language plpgsql as $$
declare m text; begin
  begin execute p_sql; perform pg_temp.chk(p_test, false, 'no error (expected ' || p_pat || ')');
  exception when others then m := sqlerrm; perform pg_temp.chk(p_test, m ilike p_pat, m); end;
end $$;
create or replace function pg_temp.err_state(p_test text, p_sql text, p_state text) returns void language plpgsql as $$
declare s text; begin
  begin execute p_sql; perform pg_temp.chk(p_test, false, 'no error (expected SQLSTATE ' || p_state || ')');
  exception when others then get stacked diagnostics s = returned_sqlstate; perform pg_temp.chk(p_test, s = p_state, s || ' ' || sqlerrm); end;
end $$;
create or replace function pg_temp.q(p_test text, p_sql text) returns void language plpgsql as $$
declare b boolean; m text; begin
  begin execute p_sql into b; perform pg_temp.chk(p_test, b, case when b is true then null else 'returned ' || coalesce(b::text, 'null') end);
  exception when others then m := sqlerrm; perform pg_temp.chk(p_test, false, m); end;
end $$;
create or replace function pg_temp.as_user(uid uuid) returns void language sql as $$
  select set_config('request.jwt.claim.sub', coalesce(uid::text, ''), true), set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true) $$;
create or replace function pg_temp.c(k text) returns text language sql as $$ select v from t_ctx where t_ctx.k = $1 $$;
create or replace function pg_temp.put(k text, v text) returns void language sql as $$ insert into t_ctx values (k, v) on conflict (k) do update set v = excluded.v $$;
create or replace function pg_temp.code(p_kind text) returns text language plpgsql as $$ declare r jsonb; begin r := public.tg_link_code(p_kind); return r ->> 'code'; end $$;

insert into t_ctx select 'A', id::text from public.profiles where role = 'USER' and status = 'active' order by created_at limit 1;
insert into t_ctx select 'B', id::text from public.profiles where role = 'USER' and status = 'active' order by created_at offset 1 limit 1;
insert into t_ctx select 'S', id::text from public.profiles where role = 'SUPER_ADMIN' and status = 'active' order by created_at limit 1;
insert into t_ctx select 'ADM', id::text from public.profiles where role = 'ADMIN' and status = 'active' order by created_at limit 1;
delete from public.finance_staff_roles where user_id = pg_temp.c('ADM')::uuid;      -- ADM is shop staff only (no finance role)
select pg_temp.chk('fixtures', (select count(*) from t_ctx) = 4, (select string_agg(k, ',') from t_ctx));

-- ================================================================================================= T1 ships dark, closed to clients, LINE untouched
select pg_temp.q('T1 Telegram ships OFF: no token, no group, default events on', $q$ select not enabled and token_set_at is null and group_chat_id is null and (events ->> 'order_new')::boolean from public.tg_settings $q$);
select pg_temp.q('T1 six tables with RLS and no client grants',
  $q$ select (select count(*) = 6 and bool_and(relrowsecurity) from pg_class where oid in ('public.tg_settings'::regclass, 'public.tg_staff_links'::regclass, 'public.tg_bind_codes'::regclass,
       'public.tg_code_attempts'::regclass, 'public.tg_updates'::regclass, 'public.tg_outbox'::regclass))
     and not exists (select 1 from information_schema.role_table_grants where table_name like 'tg\_%' and grantee in ('anon', 'authenticated')) $q$);
select pg_temp.q('T1 clients cannot call the webhook / dispatcher functions; even the service role cannot read the Vault helpers',
  $q$ select not has_function_privilege('authenticated', 'public.tg_act(text, text, uuid, integer)', 'execute') and not has_function_privilege('authenticated', 'public.tg_credentials_internal()', 'execute')
       and not has_function_privilege('anon', 'public.tg_admin_settings()', 'execute') and not has_function_privilege('authenticated', 'public.tg_claim_outbox(integer)', 'execute')
       and not has_function_privilege('service_role', 'public.tg_vault_get(text)', 'execute') and has_function_privilege('service_role', 'public.tg_act(text, text, uuid, integer)', 'execute') $q$);
select pg_temp.q('T1 every LINE, preorder, finance and shop function is byte-identical to before', $q$ select md5(string_agg(pg_get_functiondef(p.oid), '' order by p.oid::regprocedure::text)) = (select v from t_pre where k = 'line_fns')
     from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and (proname like 'line\_%' or proname like 'preorder\_%' or proname like 'finance\_%' or proname like 'shop\_%') and p.prokind = 'f' $q$);
select pg_temp.q('T1 the LINE settings row is unchanged', $q$ select (select row_to_json(s)::text from public.line_settings s) = (select v from t_pre where k = 'line_settings') $q$);
select pg_temp.q('T1 the minute job exists', $q$ select exists (select 1 from cron.job where jobname = 'tg-dispatch' and schedule = '* * * * *') $q$);

set local role authenticated;
select pg_temp.as_user(pg_temp.c('A')::uuid);
select pg_temp.err_state('T1 a customer cannot read the Telegram settings', 'select public.tg_admin_settings()', '42501');
select pg_temp.err_like('T1 a customer cannot read the tables', 'select * from public.tg_outbox', '%permission denied%');
select pg_temp.as_user(pg_temp.c('ADM')::uuid);
select pg_temp.q('T1 staff read the settings: no token, not editable, no list of other people', $q$ select (s ->> 'token_set') = 'false' and (s ->> 'can_edit') = 'false' and s -> 'links' = 'null'::jsonb
     and s::text not like '%token"%:%"[0-9]%' from (select public.tg_admin_settings() s) x $q$);
select pg_temp.err_state('T1 an ADMIN cannot save the token', $q$ select public.tg_admin_set_token('123456789:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA') $q$, '42501');
select pg_temp.err_state('T1 an ADMIN cannot switch Telegram on', $q$ select public.tg_admin_save_settings('{"enabled": true}') $q$, '42501');
select pg_temp.err_state('T1 an ADMIN cannot make a group code', $q$ select public.tg_link_code('group') $q$, '42501');

-- ================================================================================================= T2 token, group, links
select pg_temp.as_user(pg_temp.c('S')::uuid);
select pg_temp.err_like('T2 something that is not a bot token is refused', $q$ select public.tg_admin_set_token('hello') $q$, 'INVALID_TOKEN%');
select public.tg_admin_set_token(' 123456789:AAHtest_token-0123456789abcdefghijklmn ');
select pg_temp.q('T2 token saved: a flag and a time, never the value', $q$ select (s ->> 'token_set') = 'true' and s::text not like '%AAHtest%' from (select public.tg_admin_settings() s) x $q$);
select pg_temp.err_like('T2 switching on without a group is refused', $q$ select public.tg_admin_save_settings('{"enabled": true}') $q$, 'TG_NOT_READY%');
select pg_temp.err_like('T2 an unknown event is refused', $q$ select public.tg_admin_save_settings('{"events": {"customer_notify": true}}') $q$, 'INVALID_SETTING%');
insert into t_ctx select 'code_grp', pg_temp.code('group');
select pg_temp.as_user(pg_temp.c('ADM')::uuid);
insert into t_ctx select 'code_adm', pg_temp.code('staff');
select pg_temp.as_user(pg_temp.c('S')::uuid);
insert into t_ctx select 'code_s', pg_temp.code('staff');
reset role;
select pg_temp.chk('T2 codes are 6 digits', pg_temp.c('code_grp') ~ '^[0-9]{6}$' and pg_temp.c('code_adm') ~ '^[0-9]{6}$');
set local role service_role;
select pg_temp.q('T2 the service role reads the token and two generated secrets', $q$ select c ->> 'token' = '123456789:AAHtest_token-0123456789abcdefghijklmn' and length(c ->> 'webhook_secret') = 48
     and length(c ->> 'dispatch_secret') = 48 and c ->> 'webhook_secret' <> c ->> 'dispatch_secret' from (select public.tg_credentials_internal() c) x $q$);
select pg_temp.q('T2 a group code typed in a group binds it', format($q$ select public.tg_redeem_code('5001', 'Shop admins TG', %L, '-1001234567890') ->> 'result' = 'group_bound' $q$, pg_temp.c('code_grp')));
select pg_temp.q('T2 a staff code in a private chat links that Telegram account', format($q$ select public.tg_redeem_code('7001', 'Adm on TG', %L) ->> 'result' = 'linked' $q$, pg_temp.c('code_adm')));
select pg_temp.q('T2 the same code twice: refused', format($q$ select public.tg_redeem_code('7002', 'Other', %L) ->> 'result' = 'bad_code' $q$, pg_temp.c('code_adm')));
select pg_temp.q('T2 a staff code cannot bind a group', format($q$ select public.tg_redeem_code('7003', 'x', %L, '-100999') ->> 'result' = 'bad_code' $q$, pg_temp.c('code_s')));
select pg_temp.q('T2 ...and is still good in a private chat', format($q$ select public.tg_redeem_code('7003', 'Boss on TG', %L) ->> 'result' = 'linked' $q$, pg_temp.c('code_s')));
do $$ declare i int; begin for i in 1..5 loop perform public.tg_redeem_code('9999', null, '000000'); end loop; end $$;
select pg_temp.q('T2 the sixth wrong code in an hour is rate limited', $q$ select public.tg_redeem_code('9999', null, '000001') ->> 'result' = 'rate_limited' $q$);
select pg_temp.q('T2 an update is new the first time, a duplicate the second', $q$ select public.tg_update_seen(424242) and not public.tg_update_seen(424242) $q$);
select public.tg_group_moved('-1001234567890', '-1009876543210');
select pg_temp.q('T2 a group that became a supergroup keeps working (new id)', $q$ select group_chat_id = '-1009876543210' and group_name = 'Shop admins TG' from public.tg_settings $q$);
select pg_temp.as_user(null);   -- the Edge Functions call as the service role with no user
select pg_temp.err_state('T2 the service role cannot call the admin functions', $q$ select public.tg_admin_set_token('1:2') $q$, '42501');
reset role;
set local role authenticated;
select pg_temp.as_user(pg_temp.c('ADM')::uuid);
select pg_temp.q('T2 the staff member sees their own Telegram link', $q$ select public.tg_admin_settings() -> 'my_links' -> 0 ->> 'display_name' = 'Adm on TG' $q$);
select pg_temp.as_user(pg_temp.c('S')::uuid);
select pg_temp.q('T2 the Super Admin sees every link and the group', $q$ select jsonb_array_length(s -> 'links') = 2 and s -> 'group' ->> 'name' = 'Shop admins TG' from (select public.tg_admin_settings() s) x $q$);
select pg_temp.q('T2 switched on', $q$ select (public.tg_admin_save_settings('{"enabled": true}') ->> 'enabled')::boolean $q$);
reset role;

-- ================================================================================================= T3 the queue: a real order through the shop
insert into t_ctx select 'scb', id::text from public.finance_bank_accounts where code = 'SCB';
insert into t_ctx select 'SKU', sku_code from public.shop_sellable where available and (max_qty is null or max_qty >= 12) order by sku_code limit 1;
insert into t_ctx select 'P1', price::text from public.shop_sellable where sku_code = pg_temp.c('SKU');
update public.shop_settings set shop_open = true, pickup_enabled = true, require_payment_slip = false;
create or replace function pg_temp.order_(p_key text, p_cust text default 'A', p_slip_at timestamptz default null) returns void language plpgsql as $$
declare r jsonb;
begin
  perform pg_temp.as_user(pg_temp.c(p_cust)::uuid);
  r := public.shop_place_order('tg-key-' || p_key, format('[{"sku_code":"%s","qty":1}]', pg_temp.c('SKU'))::jsonb, 'pickup', 'Somchai', '081-234-5678', null, null, pg_temp.c('P1')::numeric, 'bank:SCB');
  perform pg_temp.put('o_' || p_key, r -> 'order' ->> 'id'); perform pg_temp.put('i_' || p_key, r -> 'order' -> 'invoice' ->> 'id');
  if p_slip_at is not null then
    perform pg_temp.put('e_' || p_key, public.finance_submit_evidence(pg_temp.c('i_' || p_key)::uuid, pg_temp.c(p_cust) || '/tg-' || p_key || '.png', md5('tg-' || p_key) || md5('tg-b-' || p_key),
      'image/png', pg_temp.c('P1')::numeric, p_slip_at, 'SCB', null, pg_temp.c('scb')::uuid)::text);
  end if;
end $$;
set local role authenticated;
select pg_temp.order_('1');
select pg_temp.order_('2');
select pg_temp.order_('3', 'B');
reset role;
select pg_temp.q('T3 a new order is queued for Telegram once, to the bound group', format($q$ select count(*) = 1 and bool_and(target_id = '-1009876543210' and target_type = 'group' and status = 'queued')
     from public.tg_outbox where event = 'order_new' and order_id = %L $q$, pg_temp.c('o_1')));
select pg_temp.q('T3 LINE gets its card as before (LINE is on in the live project)', format($q$ select (select enabled from public.line_settings) is not true or exists (select 1 from public.line_outbox where event = 'order_new' and order_id = %L) $q$, pg_temp.c('o_1')));
select pg_temp.q('T3 a Telegram dispatcher kick was requested (pg_net, rolled back with the test)', $q$ select exists (select 1 from net.http_request_queue where url like '%/functions/v1/tg-dispatch') $q$);
insert into t_ctx select 'card_1', id::text from public.tg_outbox where event = 'order_new' and order_id = pg_temp.c('o_1')::uuid;
insert into t_ctx select 'card_2', id::text from public.tg_outbox where event = 'order_new' and order_id = pg_temp.c('o_2')::uuid;
insert into t_ctx select 'card_3', id::text from public.tg_outbox where event = 'order_new' and order_id = pg_temp.c('o_3')::uuid;

set local role service_role;
insert into t_ctx select 'claim', public.tg_claim_outbox(50)::text;
select pg_temp.q('T3 the dispatcher claims the cards with the CURRENT order data', format($q$ select exists (select 1 from jsonb_array_elements(%L::jsonb) x where x ->> 'id' = %L
     and x -> 'card' ->> 'order_no' is not null and x -> 'card' ->> 'status' = 'new' and (x -> 'card' ->> 'total')::numeric > 0) $q$, pg_temp.c('claim'), pg_temp.c('card_1')));
select public.tg_complete_outbox(pg_temp.c('card_1')::uuid, true, false, null, 111);
select public.tg_complete_outbox(pg_temp.c('card_2')::uuid, true, false, null, 112);
select public.tg_complete_outbox(pg_temp.c('card_3')::uuid, false, true, 'HTTP 502', null);
select pg_temp.q('T3 sent cards keep their Telegram message id; a failed one retries in 1 minute', format($q$ select (select status = 'sent' and message_id = 111 from public.tg_outbox where id = %L)
     and (select status = 'failed' and attempts = 1 and next_attempt_at > now() + interval '50 seconds' from public.tg_outbox where id = %L) $q$, pg_temp.c('card_1'), pg_temp.c('card_3')));
select public.tg_complete_outbox(pg_temp.c('card_3')::uuid, true, false, null, 113);

-- ================================================================================================= T4 taps in Telegram
select pg_temp.q('T4 an unknown Telegram account is told it is not linked', format($q$ select public.tg_act('8888', 'accept', %L) ->> 'result' = 'not_linked' $q$, pg_temp.c('card_1')));
select pg_temp.q('T4 a card that does not exist is refused', $q$ select public.tg_act('7001', 'accept', gen_random_uuid()) ->> 'code' = 'UNKNOWN_CARD' $q$);
insert into t_ctx select 'acc1', public.tg_act('7001', 'accept', pg_temp.c('card_1')::uuid)::text;
select pg_temp.q('T4 ADM accepts order 1 from Telegram', format($q$ select %L::jsonb ->> 'result' = 'done' and %L::jsonb ->> 'by' is not null $q$, pg_temp.c('acc1'), pg_temp.c('acc1')));
reset role;
select pg_temp.q('T4 the order is confirmed and the history says Telegram and who', format($q$ select (select status = 'confirmed' from public.shop_orders where id = %L)
     and exists (select 1 from public.shop_events where entity_id = %L and action = 'order.telegram') $q$, pg_temp.c('o_1'), pg_temp.c('o_1')));
select pg_temp.q('T4 Telegram answered the tapper itself: no Telegram follow-up for order 1', format($q$ select not exists (select 1 from public.tg_outbox where event = 'order_status' and order_id = %L) $q$, pg_temp.c('o_1')));
select pg_temp.q('T4 ...but LINE is told it was accepted (LINE on)', format($q$ select (select enabled from public.line_settings) is not true
     or exists (select 1 from public.line_outbox where event = 'order_status' and order_id = %L) $q$, pg_temp.c('o_1')));
set local role service_role;
select pg_temp.q('T4 a second tap: already accepted, by whom', format($q$ select r ->> 'result' = 'already_done' and r ->> 'status' = 'confirmed' and r ->> 'by' is not null
     from (select public.tg_act('7003', 'accept', %L) r) x $q$, pg_temp.c('card_1')));
reset role;
-- a tap in LINE: Telegram is told (each tap is its own transaction in real life: clear what the Telegram tap above set for this transaction)
select set_config('tg.via_tg', '', true), set_config('line.via_line', '', true);
insert into public.line_staff_links (profile_id, line_user_id, display_name) values (pg_temp.c('ADM')::uuid, 'Utgtest0000000000000000000000001', 'Adm LINE') on conflict do nothing;
insert into public.line_outbox (event, order_id, target_type, target_id) values ('order_new', pg_temp.c('o_2')::uuid, 'group', 'Ctgtest') on conflict do nothing;
insert into t_ctx select 'lcard_2', id::text from public.line_outbox where event = 'order_new' and order_id = pg_temp.c('o_2')::uuid order by created_at desc limit 1;
set local role service_role;
select pg_temp.q('T4 ADM accepts order 2 from LINE', format($q$ select public.line_act('Utgtest0000000000000000000000001', 'accept', %L, %L) ->> 'result' = 'done' $q$, pg_temp.c('o_2'), pg_temp.c('lcard_2')));
reset role;
select pg_temp.q('T4 a tap in LINE is told to Telegram, marked as from LINE', format($q$ select exists (select 1 from public.tg_outbox where event = 'order_status' and order_id = %L
     and payload ->> 'status' = 'confirmed' and payload ->> 'via' = 'line' and payload ->> 'by' is not null) $q$, pg_temp.c('o_2')));
set local role service_role;
insert into t_ctx select 'claim2', public.tg_claim_outbox(50)::text;
select pg_temp.q('T4 the follow-up carries the Telegram cards of that order, to take their buttons away', format($q$ select exists (select 1 from jsonb_array_elements(%L::jsonb) x
     where x ->> 'event' = 'order_status' and x -> 'cards' @> '[{"message_id": 112}]'::jsonb) $q$, pg_temp.c('claim2')));
-- reject from Telegram with reason 2
select pg_temp.q('T4 reject asks for a reason, with the LINE reasons', format($q$ select r ->> 'result' = 'ask_reason' and jsonb_array_length(r -> 'reasons') >= 1
     from (select public.tg_act('7001', 'reject_ask', %L) r) x $q$, pg_temp.c('card_3')));
select pg_temp.q('T4 a reason that does not exist is refused', format($q$ select public.tg_act('7001', 'reject', %L, 99) ->> 'code' = 'BAD_REASON' $q$, pg_temp.c('card_3')));
select pg_temp.q('T4 reject with a reason: the order is cancelled', format($q$ select r ->> 'result' = 'done' and r ->> 'action' = 'reject' and r ->> 'reason' is not null
     from (select public.tg_act('7001', 'reject', %L, 0) r) x $q$, pg_temp.c('card_3')));
reset role;
select pg_temp.q('T4 order 3 is cancelled with the first LINE reason', format($q$ select status = 'cancelled' and cancel_reason = (select reject_reasons[1] from public.line_settings) from public.shop_orders where id = %L $q$, pg_temp.c('o_3')));
select pg_temp.q('T4 still no Telegram follow-up for a Telegram tap', format($q$ select not exists (select 1 from public.tg_outbox where event = 'order_status' and order_id = %L) $q$, pg_temp.c('o_3')));

-- quick approve from Telegram: a finance verifier (S), the LINE quick-approve settings
set local role authenticated;
select pg_temp.order_('4', 'B', now());
reset role;
insert into t_ctx select 'card_4', id::text from public.tg_outbox where event = 'order_new' and order_id = pg_temp.c('o_4')::uuid;
update public.line_settings set quick_approve_enabled = true, quick_approve_max_amount = 1000000;
set local role service_role;
select pg_temp.q('T4 a shop-only ADMIN cannot approve payments', format($q$ select r ->> 'result' = 'not_allowed' and r ->> 'why' = 'not_verifier' from (select public.tg_act('7001', 'quick_ask', %L) r) x $q$, pg_temp.c('card_4')));
insert into t_ctx select 'qa', public.tg_act('7003', 'quick_ask', pg_temp.c('card_4')::uuid)::text;
select pg_temp.q('T4 the Super Admin is asked to confirm the amount, bank and transfer time', format($q$ select %L::jsonb ->> 'result' = 'ask_quick' and (%L::jsonb ->> 'amount')::numeric = %s $q$, pg_temp.c('qa'), pg_temp.c('qa'), pg_temp.c('P1')));
insert into t_ctx select 'qc', public.tg_act('7003', 'quick_confirm', pg_temp.c('card_4')::uuid)::text;
select pg_temp.q('T4 confirming: accepted + payment approved, by the Super Admin', format($q$ select %L::jsonb ->> 'result' = 'done' and %L::jsonb ->> 'action' = 'quick_confirm' $q$, pg_temp.c('qc'), pg_temp.c('qc')));
reset role;
select pg_temp.q('T4 the order is confirmed and the slip confirmed as a chat quick approval (Post at the end of the day as always)', format($q$ select (select status = 'confirmed' from public.shop_orders where id = %L)
     and (select status = 'confirmed' and confirmed_via = 'line_quick' from public.finance_payment_evidence where id = %L) $q$, pg_temp.c('o_4'), pg_temp.c('e_4')));
set local role service_role;
reset role;

-- ================================================================================================= T5 preorder alerts, the log, off
insert into public.preorder_notices (order_id, audience, profile_id, kind, dedupe_key, data, text_th)
  values (pg_temp.c('o_2')::uuid, 'staff', null, 'request', 'tg-test-1', '{}'::jsonb, 'ลูกค้าขอเปลี่ยนเวลารับ (ทดสอบ)'),
         (pg_temp.c('o_2')::uuid, 'staff', pg_temp.c('ADM')::uuid, 'assigned', 'tg-test-2', '{}'::jsonb, 'คุณได้รับมอบหมายพรีออเดอร์ (ทดสอบ)'),
         (pg_temp.c('o_2')::uuid, 'customer', null, 'ready', 'tg-test-3', '{}'::jsonb, 'พร้อมรับ (ทดสอบ)'),
         (pg_temp.c('o_2')::uuid, 'staff', null, 'new', 'tg-test-4', '{}'::jsonb, 'ใหม่ (ทดสอบ)');
select pg_temp.q('T5 a preorder staff alert goes to the group with the same Thai sentence', format($q$ select exists (select 1 from public.tg_outbox where event = 'preorder' and order_id = %L
     and target_type = 'group' and payload ->> 'text' = 'ลูกค้าขอเปลี่ยนเวลารับ (ทดสอบ)') $q$, pg_temp.c('o_2')));
select pg_temp.q('T5 an alert for one employee goes to their linked Telegram', format($q$ select exists (select 1 from public.tg_outbox where event = 'preorder' and order_id = %L
     and target_type = 'user' and target_id = '7001') $q$, pg_temp.c('o_2')));
select pg_temp.q('T5 customer notices and the "new" notice are not sent to Telegram', format($q$ select not exists (select 1 from public.tg_outbox where event = 'preorder' and order_id = %L
     and payload ->> 'text' in ('พร้อมรับ (ทดสอบ)', 'ใหม่ (ทดสอบ)')) $q$, pg_temp.c('o_2')));
set local role authenticated;
select pg_temp.as_user(pg_temp.c('ADM')::uuid);
select pg_temp.q('T5 staff see the delivery log', $q$ select jsonb_array_length(public.tg_admin_outbox('all', 100)) >= 3 $q$);
select pg_temp.as_user(pg_temp.c('A')::uuid);
select pg_temp.err_state('T5 a customer cannot see the log', $q$ select public.tg_admin_outbox('all', 10) $q$, '42501');
select pg_temp.as_user(pg_temp.c('S')::uuid);
select public.tg_admin_save_settings('{"enabled": false}');
reset role;
set local role service_role;
select pg_temp.q('T5 off: the dispatcher claims nothing', $q$ select public.tg_claim_outbox(50) = '[]'::jsonb $q$);
reset role;
set local role authenticated;
select pg_temp.order_('5');
reset role;
select pg_temp.q('T5 off: a new order is not queued for Telegram', format($q$ select not exists (select 1 from public.tg_outbox where order_id = %L) $q$, pg_temp.c('o_5')));
set local role service_role;
do $$ declare i int; begin for i in 1..6 loop perform public.tg_complete_outbox((select id from public.tg_outbox where event = 'preorder' and target_type = 'group' limit 1), false, true, 'HTTP 502', null); end loop; end $$;
reset role;
select pg_temp.q('T5 after 6 failed tries a message is dead (shown as failed in the log)', $q$ select status = 'dead' and attempts = 6 from public.tg_outbox where event = 'preorder' and target_type = 'group' limit 1 $q$);
select pg_temp.q('T5 LINE settings still unchanged except the quick-approve test change', $q$ select enabled = (select (v::jsonb ->> 'enabled')::boolean from t_pre where k = 'line_settings')
     and group_id is not distinct from (select v::jsonb ->> 'group_id' from t_pre where k = 'line_settings') from public.line_settings $q$);

-- =========================================================================================== result
do $$ declare r text; bad int; tot int;
begin
  select count(*) filter (where ok is not true), count(*) into bad, tot from t_res;
  select string_agg(format('%s [%s] %s%s', case when ok is true then 'PASS' else 'FAIL' end, n, test, case when ok is true then '' else ' => ' || coalesce(detail, '') end), E'\n' order by n) into r from t_res;
  raise exception E'TELEGRAM_TESTS % of % passed\n%', tot - bad, tot, r;
end $$;
