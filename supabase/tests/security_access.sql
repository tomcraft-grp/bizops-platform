-- Security access tests (audit 2026-12): run in ONE transaction that always rolls back:
--   scripts/run-sql-tests.sh SECURITY_TESTS supabase/tests/security_access.sql
-- Every account used here is made up inside the transaction (no real person signs in or is changed) and disappears with the rollback.
-- It attacks the database the way a person with the public key and a browser console would: role "anon" / "authenticated" plus a user id, no screen involved.
create temp table t_res (n serial, test text, ok boolean, detail text);
create temp table t_ctx (k text primary key, v text);
grant all on t_res, t_ctx to authenticated, anon; grant usage on sequence t_res_n_seq to authenticated, anon;
create or replace function pg_temp.chk(p_test text, p_ok boolean, p_detail text default null) returns void language sql as $$ insert into t_res (test, ok, detail) values (p_test, coalesce(p_ok, false), p_detail) $$;
create or replace function pg_temp.c(k text) returns uuid language sql as $$ select v::uuid from t_ctx where t_ctx.k = $1 $$;
create or replace function pg_temp.as_user(uid uuid) returns void language plpgsql as $$ begin
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true); perform set_config('request.jwt.claim.sub', uid::text, true); end $$;
-- the statement must be refused; p_pat: what the message must look like
create or replace function pg_temp.refused(p_test text, p_sql text, p_pat text default '%') returns void language plpgsql as $$
declare m text; st text; begin
  begin execute p_sql; perform pg_temp.chk(p_test, false, 'NOT refused');
  exception when others then get stacked diagnostics m = message_text, st = returned_sqlstate; perform pg_temp.chk(p_test, m ilike p_pat, st || ' ' || m); end;
end $$;
-- how many rows a statement reached (an error counts as -1)
create or replace function pg_temp.rows_of(p_sql text) returns integer language plpgsql as $$
declare n integer; begin execute p_sql; get diagnostics n = row_count; return n; exception when others then return -1; end $$;

-- ---------------------------------------------------------------- the people (made up)
create or replace function pg_temp.person(p_key text, p_role text, p_line boolean) returns void language plpgsql as $$
declare u uuid := gen_random_uuid(); begin
  insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at, raw_app_meta_data, raw_user_meta_data)
    values ('00000000-0000-0000-0000-000000000000', u, 'authenticated', 'authenticated', 'sec-' || p_key || '-' || left(u::text, 8) || '@test.invalid', '', now(), now(), now(), '{}', '{}');
  delete from public.profiles where id = u;                       -- made again with the role this test needs (a role cannot be given by an update without a SUPER_ADMIN)
  insert into public.profiles (id, email, display_name, role, status, phone, line_user_id)
    values (u, 'sec-' || p_key || '@test.invalid', 'Sec ' || p_key, p_role, 'active', '0800000000', case when p_line then 'Usec' || replace(u::text, '-', '') end);
  insert into t_ctx values (p_key, u::text);
end $$;
select pg_temp.person('super', 'SUPER_ADMIN', false), pg_temp.person('admin', 'ADMIN', true), pg_temp.person('exadmin', 'ADMIN', true), pg_temp.person('offadmin', 'ADMIN', true),
       pg_temp.person('alice', 'USER', true), pg_temp.person('bob', 'USER', true), pg_temp.person('off', 'USER', true);
insert into public.finance_staff_roles (user_id, role) values (pg_temp.c('exadmin'), 'manager');
insert into public.expense_staff_roles (user_id, role) values (pg_temp.c('exadmin'), 'manager');
insert into public.customer_app_staff_roles (user_id, role) values (pg_temp.c('exadmin'), 'publisher');
insert into public.finance_customers (code, name, profile_id) values ('SEC-A', 'Alice', pg_temp.c('alice')), ('SEC-B', 'Bob', pg_temp.c('bob')), ('SEC-O', 'Off', pg_temp.c('off'));
select set_config('finance.defer_gl', 'on', true);
insert into public.finance_invoices (invoice_no, customer_id, issue_date, due_date, amount, description)
  select 'SEC-INV-' || right(code, 1), id, current_date, current_date, 100, 'security test' from public.finance_customers where code in ('SEC-A', 'SEC-B', 'SEC-O');
insert into t_ctx select 'inv' || right(invoice_no, 1), id::text from public.finance_invoices where invoice_no like 'SEC-INV-_';
insert into public.finance_payment_evidence (invoice_id, customer_id, file_path, file_sha256, file_type, claimed_amount, claimed_transfer_at, review_note)
  select i.id, i.customer_id, f.profile_id || '/x.jpg', repeat(md5(i.id::text), 2), 'image/jpeg', 100, now(), 'INTERNAL: looks edited'
    from public.finance_invoices i join public.finance_customers f on f.id = i.customer_id where i.invoice_no like 'SEC-INV-_';
insert into storage.objects (bucket_id, name, owner, owner_id) values ('payment-evidence', pg_temp.c('bob') || '/x.jpg', pg_temp.c('bob'), pg_temp.c('bob')::text),
  ('payment-qr', pg_temp.c('bob') || '/payment-qr.png', pg_temp.c('bob'), pg_temp.c('bob')::text);
insert into public.bizops_feedback_issues (id, title, description, page_name, page_path, page_url, submitter_label, environment, browser_info, device_info, reporter_id, idempotency_key, root_cause)
  select 'FB-SEC-' || k, 'Issue ' || k, 'x', 'Test', '/app', 'https://test.invalid', k, 'test', '{}', '{}', pg_temp.c(lower(who)), 'sec-replay-' || k, 'INTERNAL root cause' from (values ('A', 'alice'), ('B', 'bob')) z(k, who);
insert into public.feedback_comments (issue_id, author_id, author_label, kind, body) values ('FB-SEC-A', pg_temp.c('admin'), 'Staff', 'reply', 'hello'), ('FB-SEC-A', pg_temp.c('admin'), 'Staff', 'internal', 'secret note');

-- ================================================================ G guest (only the public key)
set local role anon; select set_config('request.jwt.claims', '{"role":"anon"}', true), set_config('request.jwt.claim.sub', '', true);
do $$ declare t record; bad text := ''; begin
  for t in select c.oid, c.relname from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'v', 'm', 'p') and has_table_privilege('anon', c.oid, 'SELECT') loop
    if pg_temp.rows_of(format('select 1 from public.%I limit 1', t.relname)) > 0 then bad := bad || ' ' || t.relname; end if; end loop;
  perform pg_temp.chk('G1 a guest reads no row of any table', bad = '', bad); end $$;
reset role;
create temp view t_rights as select c.relname, c.relkind, r.r, p.p from pg_class c, unnest(array['anon', 'authenticated']) r(r), unnest(array['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER']) p(p)
  where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'v', 'm', 'p') and has_table_privilege(r.r, c.oid, p.p);
select pg_temp.chk('G2 a guest has no right at all on any business table (not only "no rows")', count(*) = 0, string_agg(distinct relname, ' ')) from t_rights where r = 'anon';
select pg_temp.chk('G3 a guest can only call the sign-in helpers, the two-step sign-in check, the published page and the landing counter', string_agg(p.proname, ' ' order by p.proname) = 'get_published_customer_layout mfa_pre_request mfa_satisfied recent_login_failures record_login_attempt shop_note_landing', string_agg(p.proname, ' ' order by p.proname))
  from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prorettype not in ('trigger'::regtype, 'event_trigger'::regtype) and has_function_privilege('anon', p.oid, 'execute');
select pg_temp.chk('G4 nobody who comes through the API can TRUNCATE a table (row security does not cover it)', count(*) = 0, string_agg(distinct relname, ' ')) from t_rights where p = 'TRUNCATE' and relkind <> 'v';
select pg_temp.chk('G5 every table in public has row security on', count(*) = 0, string_agg(c.relname, ' ')) from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p') and not c.relrowsecurity;

-- ================================================================ L the sign-in lockout
-- an attacker elsewhere reports 6 failures for the owner's address; the owner, on their own connection, must still be able to sign in
set local role anon; select set_config('request.headers', '{"cf-connecting-ip":"203.0.113.66"}', true);
do $$ begin for i in 1..6 loop perform public.record_login_attempt('victim@test.invalid', false); end loop; end $$;
select pg_temp.chk('L1 the connection that failed is slowed down', public.recent_login_failures('victim@test.invalid', 15) >= 5);
select set_config('request.headers', '{"cf-connecting-ip":"198.51.100.7"}', true);
select pg_temp.chk('L2 but the owner is NOT locked out by somebody else''s failures', public.recent_login_failures('victim@test.invalid', 15) = 0, 'failures counted for the owner: ' || public.recent_login_failures('victim@test.invalid', 15));
reset role;

-- ================================================================ C customer isolation (Alice attacks Bob)
set local role authenticated; select pg_temp.as_user(pg_temp.c('alice'));
select pg_temp.chk('C1 Alice sees only her own rows in every table she may read', (select count(*) from public.profiles where id <> pg_temp.c('alice')) = 0
  and (select count(*) from public.finance_customers where profile_id is distinct from pg_temp.c('alice')) = 0 and (select count(*) from public.finance_invoices where id <> pg_temp.c('invA')) = 0
  and (select count(*) from public.finance_receipts) = 0 and (select count(*) from public.finance_wallets) = 0 and (select count(*) from public.shop_orders) = 0 and (select count(*) from public.shop_order_items) = 0
  and (select count(*) from public.shop_order_delivery) = 0 and (select count(*) from public.shop_addresses) = 0 and (select count(*) from public.finance_payment_requests) = 0
  and (select count(*) from public.bizops_feedback_issues where id <> 'FB-SEC-A') = 0);
select pg_temp.chk('C2 none of the back-office tables gives her a row', (select count(*) from public.customers) + (select count(*) from public.ar_open_items) + (select count(*) from public.ar_receipts) + (select count(*) from public.login_attempts)
  + (select count(*) from public.auth_audit_logs) + (select count(*) from public.finance_staff_roles) + (select count(*) from public.finance_events) + (select count(*) from public.finance_bank_transactions) + (select count(*) from public.finance_cash_transactions)
  + (select count(*) from public.finance_settings) + (select count(*) from public.expense_claims) + (select count(*) from public.sku_registry) + (select count(*) from public.finance_slip_analysis) + (select count(*) from public.shop_events)
  + (select count(*) from public.ar_customer_balances) + (select count(*) from public.ar_open_item_status) = 0);
select pg_temp.chk('C3 another customer''s invoice by id: nothing', public.finance_invoice_state(pg_temp.c('invB')) is null);
select pg_temp.refused('C3 nor a payment QR for it', format('select public.finance_request_payment(%L)', pg_temp.c('invB')), '%not found%');
select pg_temp.refused('C3 nor the slip check of it', format('select public.finance_my_slip_check(%L)', pg_temp.c('invB')), '%not found%');
select pg_temp.refused('C3 nor paying it from a wallet', format('select public.finance_pay_invoice_with_wallet(%L, 100, %L)', pg_temp.c('invB'), 'sec-key-0001'), '%not found%');
select pg_temp.refused('C3 nor sending a slip for it', format('select public.finance_submit_evidence(%L, %L, repeat(%L, 64), %L, 100, now(), null, null)', pg_temp.c('invB'), pg_temp.c('alice') || '/a.jpg', 'a', 'image/jpeg'), '%not found%');
select pg_temp.refused('C4 nor paying her own invoice with Bob''s file', format('select public.finance_submit_evidence(%L, %L, repeat(%L, 64), %L, 100, now(), null, null)', pg_temp.c('invA'), pg_temp.c('bob') || '/x.jpg', 'b', 'image/jpeg'), '%Invalid file%');
select pg_temp.refused('C5 a random order id', 'select public.shop_my_order(gen_random_uuid())', '%not found%');
select pg_temp.chk('C6 Bob''s slip and QR pictures cannot be opened or listed', (select count(*) from storage.objects where name like pg_temp.c('bob') || '/%') = 0);
select pg_temp.refused('C6 nor can she put a file in his folder', format('insert into storage.objects (bucket_id, name) values (%L, %L)', 'payment-evidence', pg_temp.c('bob') || '/evil.jpg'), '%row-level security%');
select pg_temp.refused('C6 nor in the shop pictures', 'insert into storage.objects (bucket_id, name) values (''shop-products'', ''evil.png'')', '%row-level security%');
select pg_temp.refused('C6 nor in the app assets', 'insert into storage.objects (bucket_id, name) values (''customer-app-assets'', ''evil.png'')', '%row-level security%');
select pg_temp.chk('C7 staff notes on her own slip are not readable through the API either (the screen hides them; the server must too)',
  pg_temp.rows_of('select review_note from public.finance_payment_evidence where review_note is not null') <= 0);
select pg_temp.chk('C7 nor the internal root cause of her own feedback', pg_temp.rows_of('select root_cause from public.bizops_feedback_issues where root_cause is not null') <= 0);
select pg_temp.chk('C7 her screens still get them, through functions that leave the notes out', (select count(*) from public.finance_my_evidence(pg_temp.c('invA'))) = 1 and (select count(*) from public.finance_my_evidence(pg_temp.c('invB'))) = 0
  and jsonb_array_length(public.feedback_my_issues()) = 1 and public.feedback_my_issues()::text not like '%INTERNAL%' and public.feedback_my_issues() -> 0 ->> 'id' = 'FB-SEC-A' and not public.feedback_is_mine('FB-SEC-B'));
select pg_temp.chk('C7 nor by sending the same feedback twice', (public.feedback_submit('bug', 'x', 'x', p_idempotency_key => 'sec-replay-A')).root_cause is null and (select count(*) from public.feedback_my_issues() f, jsonb_array_elements(f) e where e ->> 'id' = 'FB-SEC-A') = 1);
select pg_temp.chk('C8 an internal comment on her own feedback stays hidden, the reply is visible', (select string_agg(kind, ',') from public.feedback_comments where issue_id = 'FB-SEC-A') = 'reply');
do $$ declare t record; bad text := ''; begin
  for t in select c.relname from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p') and has_table_privilege('authenticated', c.oid, 'DELETE') loop
    if pg_temp.rows_of(format('delete from public.%I where true', t.relname)) > 0 then bad := bad || ' ' || t.relname; end if; end loop;
  perform pg_temp.chk('C9 she cannot delete a row of any table', bad = '', bad); end $$;
select pg_temp.chk('C9 nor change money, orders or settings directly', pg_temp.rows_of('update public.finance_invoices set amount = 1') <= 0 and pg_temp.rows_of('update public.shop_orders set total = 0') <= 0
  and pg_temp.rows_of('update public.finance_wallets set balance = 99999') <= 0 and pg_temp.rows_of('update public.shop_settings set shop_open = false') <= 0 and pg_temp.rows_of('update public.ar_receipts set amount = 1') <= 0);

-- ================================================================ P privilege escalation
select pg_temp.refused('P1 a customer cannot make herself ADMIN', format('update public.profiles set role = ''ADMIN'' where id = %L', pg_temp.c('alice')));
select pg_temp.refused('P1 nor SUPER_ADMIN together with an allowed field', format('update public.profiles set role = ''SUPER_ADMIN'', display_name = ''x'' where id = %L', pg_temp.c('alice')));
select pg_temp.chk('P1 nor touch another person''s profile', pg_temp.rows_of(format('update public.profiles set display_name = ''hacked'' where id = %L', pg_temp.c('bob'))) <= 0);
select pg_temp.chk('P1 nor add a staff role to herself', pg_temp.rows_of(format('insert into public.finance_staff_roles (user_id, role) values (%L, ''manager'')', pg_temp.c('alice'))) = -1
  and pg_temp.rows_of(format('insert into public.customer_app_staff_roles (user_id, role) values (%L, ''admin'')', pg_temp.c('alice'))) = -1 and pg_temp.rows_of(format('insert into public.expense_staff_roles (user_id, role) values (%L, ''manager'')', pg_temp.c('alice'))) = -1);
select pg_temp.refused('P2 her name has a sensible length', format('update public.profiles set display_name = repeat(''x'', 100000) where id = %L', pg_temp.c('alice')));
select pg_temp.refused('P2 her phone number has the shape of a phone number', format('update public.profiles set phone = ''=HYPERLINK("http://evil")'' where id = %L', pg_temp.c('alice')));
select pg_temp.refused('P2 the sign-up time of an account cannot be rewritten', format('update public.profiles set created_at = ''2000-01-01'' where id = %L', pg_temp.c('alice')));
select pg_temp.chk('P2 her normal profile edit still works', pg_temp.rows_of(format('update public.profiles set display_name = ''Alice B'', phone = ''0812345678'', pdpa_consent_at = now() where id = %L', pg_temp.c('alice'))) = 1);
select pg_temp.as_user(pg_temp.c('admin'));
select pg_temp.refused('P3 an ADMIN cannot make herself SUPER_ADMIN', format('update public.profiles set role = ''SUPER_ADMIN'' where id = %L', pg_temp.c('admin')));
select pg_temp.chk('P3 nor give a role to somebody else', pg_temp.rows_of(format('update public.profiles set role = ''ADMIN'' where id = %L', pg_temp.c('alice'))) <= 0);
select pg_temp.refused('P3 nor through the access function', format('select public.line_member_set_access(%L, true)', pg_temp.c('alice')), '%Only a SUPER_ADMIN%');
reset role;
select pg_temp.refused('P3 the guard below the column rights: own role', format('update public.profiles set role = ''SUPER_ADMIN'' where id = %L', pg_temp.c('admin')), '%cannot change your own role%');
select pg_temp.refused('P3 the guard below the column rights: somebody else''s role', format('update public.profiles set role = ''ADMIN'' where id = %L', pg_temp.c('alice')), '%only SUPER_ADMIN%');
set local role authenticated;
select pg_temp.chk('P4 an ADMIN cannot rewrite the name or phone of the owner', pg_temp.rows_of(format('update public.profiles set display_name = ''Owner (new phone)'', phone = ''0899999999'' where id = %L', pg_temp.c('super'))) <= 0);
select pg_temp.chk('P4 nor those of a customer (points, deposits and receivables find people by them)', pg_temp.rows_of(format('update public.profiles set phone = ''0899999999'' where id = %L', pg_temp.c('bob'))) <= 0);
select pg_temp.chk('P5 an ADMIN without a finance role has no finance access', public.finance_role() is null and not public.finance_can('view') and (select count(*) from public.finance_invoices) = 0);
select pg_temp.refused('P5 and cannot give one to herself', format('select public.finance_set_role(%L, ''manager'')', pg_temp.c('admin')), '%not allowed%');

-- ================================================================ T access taken back
select pg_temp.as_user(pg_temp.c('exadmin'));
select pg_temp.chk('T0 (setup) the manager has finance, expense and page-designer rights', public.finance_can('manage') and public.expense_can('approve') and public.customer_app_can('deploy'));
select pg_temp.as_user(pg_temp.c('super'));
select public.line_member_set_access(pg_temp.c('exadmin'), false, 'left the shop');
select pg_temp.as_user(pg_temp.c('exadmin'));
select pg_temp.chk('T1 after back-office access is taken back, finance is closed', not public.finance_can('view'), 'finance_role = ' || coalesce(public.finance_role(), 'none'));
select pg_temp.chk('T1 so are the customers'' invoices and the bank accounts', (select count(*) from public.finance_invoices where invoice_no like 'SEC-INV-_') = 0 and pg_temp.rows_of('select public.finance_bank_overview()') = -1,
  (select count(*) from public.finance_invoices where invoice_no like 'SEC-INV-_') || ' invoices of other customers readable');
select pg_temp.chk('T1 so are expense approval and the page designer', not public.expense_can('view_all') and not public.customer_app_can('view'), coalesce(public.expense_role(), 'none') || ' / ' || coalesce(public.customer_app_role(), 'none'));
reset role;
select pg_temp.chk('T2 and giving access again later does not silently bring the old roles back', not exists (select 1 from public.finance_staff_roles where user_id = pg_temp.c('exadmin'))
  and not exists (select 1 from public.expense_staff_roles where user_id = pg_temp.c('exadmin')) and not exists (select 1 from public.customer_app_staff_roles where user_id = pg_temp.c('exadmin')));

-- ================================================================ D accounts switched off (their token works until it expires)
insert into auth.sessions (id, user_id, created_at, updated_at) values (gen_random_uuid(), pg_temp.c('off'), now(), now());
set local role authenticated; select pg_temp.as_user(pg_temp.c('super'));
select pg_temp.chk('D0 (setup) the owner switches two accounts off', pg_temp.rows_of(format('update public.profiles set status = ''disabled'' where id in (%L, %L)', pg_temp.c('off'), pg_temp.c('offadmin'))) = 2);
reset role;
select pg_temp.chk('D1 switching an account off ends its sessions', (select count(*) from auth.sessions where user_id = pg_temp.c('off')) = 0);
set local role authenticated; select pg_temp.as_user(pg_temp.c('offadmin'));
select pg_temp.chk('D2 a disabled ADMIN reads nobody else''s profile', (select count(*) from public.profiles where id <> pg_temp.c('offadmin')) = 0, (select count(*) from public.profiles) || ' profiles readable');
select pg_temp.chk('D2 nor the sign-in list and the access log', (select count(*) from public.login_attempts) = 0 and (select count(*) from public.auth_audit_logs) = 0);
select pg_temp.refused('D2 nor the activity log', 'select public.activity_feed(now() - interval ''7 days'', now())');
select pg_temp.refused('D2 nor the scheduled sales reports', 'select public.report_admin_list()');
select pg_temp.chk('D2 nor can they change a customer''s phone', pg_temp.rows_of(format('update public.profiles set phone = ''0811111111'' where id = %L', pg_temp.c('bob'))) <= 0);
select pg_temp.as_user(pg_temp.c('off'));
select pg_temp.chk('D3 a disabled customer has no customer record to use', public.finance_my_customer() is null);
select pg_temp.refused('D3 and cannot pay from the wallet', format('select public.finance_pay_invoice_with_wallet(%L, 100, %L)', pg_temp.c('invO'), 'sec-key-0002'), '%not found%');
select pg_temp.refused('D3 nor shop', 'select public.shop_home()', '%not active%');
select pg_temp.refused('D3 nor end a goods deposit', 'select public.gd_close(gen_random_uuid())', '%not active%');
select pg_temp.chk('D4 a disabled account can still see why (its own status)', (select status from public.profiles where id = pg_temp.c('off')) = 'disabled');
reset role;

-- ================================================================ M the whole function list, one call each, as a plain customer
-- Deny by default: a function a signed-in person can call is either on this list (it works only on the caller's own data) or it must refuse a customer.
-- A new staff function that forgets its check fails here without anybody writing a test for it.
create temp table t_open (f text primary key); grant select on t_open to authenticated;
insert into t_open select unnest(array[
  -- who am I
  'current_profile_role', 'customer_app_can', 'customer_app_role', 'customer_app_my_role', 'customer_app_current_email', 'expense_can', 'expense_role', 'finance_can', 'finance_role', 'finance_bank_can_view', 'finance_my_customer',
  -- unlinking works on the caller's own LINE / Telegram only (another person's: M4)
  'line_unlink', 'line_unlink_account', 'tg_unlink_account',
  'feedback_is_staff', 'feedback_actor_label', 'shop_is_staff', 'line_is_super', 'activity_note', 'recent_login_failures', 'record_login_attempt',
  -- two-step sign-in (20261217110000): the check runs for every caller and only says whether the caller may go on
  'mfa_satisfied',
  -- the customer's own money
  'finance_my_invoices', 'finance_my_evidence', 'finance_my_payment_notices', 'finance_my_payment_notice_seen', 'finance_my_wallet', 'finance_my_wallet_transactions', 'finance_my_deposits', 'finance_my_payment_policy', 'finance_my_slip_check', 'finance_payment_methods', 'finance_own_reader',
  'finance_deposit_create', 'finance_deposit_cancel', 'finance_deposit_qr', 'finance_deposit_qr_bank', 'finance_deposit_submit_slip', 'finance_invoice_state', 'finance_pay_invoice_with_wallet', 'finance_request_payment', 'finance_submit_evidence',
  -- the shop
  'shop_home', 'shop_catalog', 'shop_product', 'shop_items', 'shop_facets', 'shop_settings_public', 'shop_quote', 'shop_checkout_qr', 'shop_place_order', 'shop_my_order', 'shop_my_orders', 'shop_cancel_my_order',
  'shop_note_visit', 'shop_note_landing', 'shop_must_change_password', 'shop_password_changed',   -- the person's own visit and password state (20261214100000)
  'shop_address_list', 'shop_address_save', 'shop_address_delete', 'shop_address_set_default', 'preorder_options', 'preorder_slots', 'preorder_change_my_order', 'preorder_request_change', 'gd_my', 'gd_close',
  -- points, rewards, boards
  'rw_settings_public', 'rw_my_rewards', 'rw_preview_cart', 'rw_board_state', 'rw_board_rev', 'rw_claim_number', 'rw_confirm_selection', 'rw_reward_catalog', 'rw_reward_redeem', 'rw_my_redemption', 'rw_my_redemptions', 'rw_redemption_mark_read',
  'rw_transfer_overview', 'rw_transfer_lookup', 'rw_transfer_create', 'rw_transfer_accept', 'rw_transfer_cancel', 'rw_transfer_reject', 'rw_transfer_mark_read',
  -- feedback and the published page
  'feedback_submit', 'feedback_customer_message', 'feedback_add_attachment', 'feedback_mark_read', 'feedback_my_issues', 'feedback_is_mine', 'get_published_customer_layout', 'customer_app_query']);
create temp view t_calls as select p.proname, p.oid, format('select public.%I(%s)', p.proname, (select string_agg('null::' || format_type(a, null), ', ' order by o) from unnest(p.proargtypes::oid[]) with ordinality x(a, o))) as q
  from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prokind = 'f' and p.prosecdef and p.prorettype not in ('trigger'::regtype, 'event_trigger'::regtype)
   and has_function_privilege('authenticated', p.oid, 'execute') and p.proname not in (select o.f from t_open o);
grant select on t_calls to authenticated;
set local role authenticated; select pg_temp.as_user(pg_temp.c('alice'));
do $$ declare f record; st text; m text; n integer := 0; weak text := ''; soft text := ''; begin
  for f in select * from t_calls order by 1 loop
    n := n + 1; st := null;
    begin execute f.q; exception when others then get stacked diagnostics st = returned_sqlstate, m = message_text; end;
    if st is null then weak := weak || ' ' || f.proname;
    elsif st <> '42501' and not (st = 'P0001' and m ~ '^(Only an? .*(can|administrator)|Expense not found|Unknown code kind)') then soft := soft || ' ' || f.proname || '(' || st || ' ' || left(m, 60) || ')'; end if;
  end loop;
  perform pg_temp.chk('M1 all ' || n || ' staff functions refuse a customer', weak = '', 'answered:' || weak);
  perform pg_temp.chk('M2 and each of them says so, instead of stopping on something else first', soft = '', soft);
end $$;
select pg_temp.refused('M4 a customer gets no LINE code for staff', 'select public.line_link_code(''staff'')', '%not allowed%');
select pg_temp.refused('M4 nor for the admin group', 'select public.line_link_code(''group'')', '%not allowed%');
select pg_temp.refused('M4 nor a Telegram code for staff', 'select public.tg_link_code(''staff'')', '%not allowed%');
select pg_temp.refused('M4 nor for the Telegram group', 'select public.tg_link_code(''group'')', '%not allowed%');
select pg_temp.refused('M4 and cannot unlink another person''s LINE', format('select public.line_unlink(%L)', pg_temp.c('admin')), '%not allowed%');
-- the same list for a disabled ADMIN whose token has not expired yet
select pg_temp.as_user(pg_temp.c('offadmin'));
do $$ declare f record; st text; n integer := 0; weak text := ''; begin
  for f in select * from t_calls order by 1 loop
    n := n + 1; st := null; begin execute f.q; exception when others then st := sqlstate; end;
    if st is null then weak := weak || ' ' || f.proname; end if; end loop;
  perform pg_temp.chk('D5 all ' || n || ' staff functions refuse a disabled ADMIN', weak = '', 'answered:' || weak); end $$;
-- the finance and owner-only functions, as an ADMIN without extra roles
select pg_temp.as_user(pg_temp.c('admin'));
do $$ declare f record; st text; n integer := 0; weak text := ''; begin
  for f in select * from t_calls where proname like 'finance\_%' or proname in ('line_member_set_access', 'line_admin_save_settings', 'line_admin_set_credentials', 'tg_admin_save_settings', 'tg_admin_set_token',
                'preorder_admin_save_settings', 'report_admin_save', 'report_send_now', 'report_admin_set_active', 'rw_admin_adjust_points', 'rw_admin_save_settings', 'rw_admin_save_transfer_settings', 'rw_admin_save_redeem_settings', 'rw_admin_cancel_transfer',
                'rw_board_reset', 'rw_board_undo_reset', 'rw_release_selection', 'customer_app_set_role', 'customer_app_staff', 'customer_app_save_source', 'expense_set_role', 'expense_staff', 'expense_settings_save', 'expense_category_save') order by 1 loop
    n := n + 1; st := null;
    begin execute f.q; exception when others then st := sqlstate; end;
    if st is null then weak := weak || ' ' || f.proname; end if;
  end loop;
  perform pg_temp.chk('M3 an ADMIN without a finance role is refused by all ' || n || ' finance and owner-only functions', weak = '', 'answered:' || weak);
end $$;

-- ================================================================ S staff still work (nothing above closed a door that must stay open)
select pg_temp.chk('S1 an ADMIN still reads members, orders, the activity log and feedback', (select count(*) from public.profiles) >= 7 and public.feedback_is_staff() and (public.shop_admin_orders(null, null, 1, 0) ->> 'total')::int >= 0
  and public.activity_feed(now() - interval '1 day', now() + interval '1 minute') ? 'items' and (select count(*) from public.bizops_feedback_issues where id like 'FB-SEC-%') = 2);
select pg_temp.as_user(pg_temp.c('super'));
select pg_temp.chk('S2 the owner keeps everything', public.finance_can('manage') and public.expense_can('manage_roles') and public.customer_app_can('admin') and public.line_is_super()
  and (select count(*) from public.finance_payment_evidence where review_note like 'INTERNAL%') = 3 and (select count(*) from public.profiles) >= 7);
select public.finance_set_role(pg_temp.c('admin'), 'verifier');
select pg_temp.as_user(pg_temp.c('admin'));
select pg_temp.chk('S3 a finance role given to an ADMIN by the owner works, and only as far as it goes', public.finance_can('verify') and not public.finance_can('manage') and (select count(*) from public.finance_invoices where invoice_no like 'SEC-INV-_') = 3);
select pg_temp.as_user(pg_temp.c('alice'));
reset role;
select pg_temp.person('noname', 'ADMIN', false); update public.profiles set display_name = null where id = pg_temp.c('noname');
insert into public.goods_deposits (deposit_no, profile_id, customer_name, created_by) values ('SEC-GD-1', pg_temp.c('alice'), 'Alice', pg_temp.c('noname'));
set local role authenticated; select pg_temp.as_user(pg_temp.c('alice'));
select pg_temp.chk('C10 the e-mail address of a member of staff without a name is not shown to a customer', jsonb_array_length(public.gd_my()) = 1 and public.gd_my()::text not like '%@test.invalid%', left(public.gd_my()::text, 200));
select pg_temp.chk('S4 a customer still reads her own invoice, profile and the reply to her feedback', jsonb_array_length(public.finance_my_invoices()) = 1 and (public.finance_invoice_state(pg_temp.c('invA')) ->> 'outstanding')::numeric = 100
  and (select count(*) from public.profiles) = 1 and (select count(*) from public.feedback_comments where issue_id = 'FB-SEC-A') = 1);
reset role;

do $$ declare v text; n int; f int; begin
  select count(*), count(*) filter (where not ok) into n, f from t_res;
  select string_agg((case when ok then 'PASS ' else 'FAIL ' end) || test || case when ok then '' else ' -- ' || left(coalesce(detail, ''), 900) end, E'\n' order by t_res.n) into v from t_res;
  raise exception E'SECURITY_TESTS % of % passed (% failed)\n%', n - f, n, f, v; end $$;
