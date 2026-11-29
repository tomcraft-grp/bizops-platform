-- Tests for 20261130100000_financial_accounts.sql, after the migration in ONE transaction that always rolls back (scripts/run-financial-accounts-sql-tests.sh).
-- S = a real SUPER_ADMIN (finance manager); A = the app profile of a real central customer; U = a real USER profile with no finance role.
-- Every account, wallet, movement and event created here disappears with the rollback.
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
create or replace function pg_temp.put(k text, v text) returns void language sql as $$ insert into t_ctx values (k, v) on conflict (k) do update set v = excluded.v $$;
grant execute on all functions in schema pg_temp to authenticated;

select pg_temp.put('S', (select id::text from public.profiles where role = 'SUPER_ADMIN' and status = 'active' order by created_at limit 1));
select pg_temp.put('U', (select p.id::text from public.profiles p where p.role = 'USER' and p.status = 'active' and not exists (select 1 from public.finance_customers c where c.profile_id = p.id)
                           and not exists (select 1 from public.finance_staff_roles r where r.user_id = p.id) order by p.created_at limit 1));
select pg_temp.put('A', (select c.profile_id::text from public.finance_customers c join public.profiles p on p.id = c.profile_id where p.status = 'active' and p.role = 'USER' order by c.created_at limit 1));
select pg_temp.chk('fixtures ready', (select count(*) from t_ctx where v is not null) = 3, (select string_agg(k || '=' || coalesce(v, 'NULL'), ',') from t_ctx));

-- what is there before (the migration already ran in this transaction; compare with what it may not change)
select pg_temp.put('banks0', (select count(*)::text from public.finance_bank_accounts));
select pg_temp.put('fp0', (select md5(string_agg(id::text || code || account_no || account_name || coalesce(gl_account_code, '-') || active::text || sort_order::text, '|' order by id)) from public.finance_bank_accounts));
select pg_temp.put('ev0', (select count(*)::text from public.finance_events));
select pg_temp.put('txn0', (select count(*)::text from public.finance_bank_transactions));

-- ---------------------------------------------------------------------------------------------- F1 existing accounts keep what customers saw
select pg_temp.chk('F1 every existing bank account: shown to customers exactly when active', not exists (select 1 from public.finance_bank_accounts where show_to_customers <> active));
select pg_temp.chk('F1b a new row defaults to hidden', (select column_default from information_schema.columns where table_schema = 'public' and table_name = 'finance_bank_accounts' and column_name = 'show_to_customers') = 'false');

set local role authenticated; select pg_temp.as_user(pg_temp.c('A')::uuid);
select pg_temp.put('m_before', (select jsonb_array_length(public.finance_payment_methods() -> 'banks')::text));
reset role;
select pg_temp.chk('F2 the customer sees the same active banks as before', pg_temp.c('m_before')::int = (select count(*) from public.finance_bank_accounts where active), pg_temp.c('m_before'));

-- ---------------------------------------------------------------------------------------------- F3 create a bank account (manager)
set local role authenticated; select pg_temp.as_user(pg_temp.c('S')::uuid);
select pg_temp.put('B1', (select (public.finance_bank_account_save(jsonb_build_object('code', 'tfa1', 'bank_name_th', 'ธนาคารทดสอบ', 'bank_name_en', 'Test Bank', 'account_no', '998-877-665544',
  'account_name', 'ร้านทดสอบ', 'gl_account_code', '1110', 'display_name', 'Test daily account', 'description', 'for tests', 'account_type', 'current'))).id::text));
reset role;
select pg_temp.chk('F3 created with the cleaned code and number, hidden from customers by default',
  exists (select 1 from public.finance_bank_accounts where id = pg_temp.c('B1')::uuid and code = 'TFA1' and account_no = '998877665544' and not show_to_customers and active and gl_account_code = '1110' and account_type = 'current'));
select pg_temp.chk('F3b its balance row exists (0)', (select balance from public.finance_bank_balances where bank_account_id = pg_temp.c('B1')::uuid) = 0);
select pg_temp.chk('F3c the creation is in the audit log', exists (select 1 from public.finance_events where entity = 'bank_account' and entity_id = pg_temp.c('B1')::uuid and action = 'bank.create'));

-- ---------------------------------------------------------------------------------------------- F4 visibility
set local role authenticated; select pg_temp.as_user(pg_temp.c('A')::uuid);
select pg_temp.chk('F4 a hidden account is not offered to the customer', not (public.finance_payment_methods() -> 'banks') @> jsonb_build_array(jsonb_build_object('code', 'TFA1')));
select pg_temp.chk('F4b nor readable by the customer', not exists (select 1 from public.finance_bank_accounts where code = 'TFA1'));
reset role;
set local role authenticated; select pg_temp.as_user(pg_temp.c('S')::uuid);
select public.finance_bank_account_set(pg_temp.c('B1')::uuid, null, true, null);
reset role;
set local role authenticated; select pg_temp.as_user(pg_temp.c('A')::uuid);
select pg_temp.chk('F5 switched on: offered to the customer', (public.finance_payment_methods() -> 'banks') @> jsonb_build_array(jsonb_build_object('code', 'TFA1')));
select pg_temp.chk('F5b and readable by the customer', exists (select 1 from public.finance_bank_accounts where code = 'TFA1'));
reset role;
set local role authenticated; select pg_temp.as_user(pg_temp.c('S')::uuid);
select public.finance_bank_account_set(pg_temp.c('B1')::uuid, false, null, null);
reset role;
set local role authenticated; select pg_temp.as_user(pg_temp.c('A')::uuid);
select pg_temp.chk('F5c inactive (still marked shown): not offered', not (public.finance_payment_methods() -> 'banks') @> jsonb_build_array(jsonb_build_object('code', 'TFA1')));
reset role;
select pg_temp.chk('F5d the switches are logged with before/after', (select count(*) from public.finance_events where entity_id = pg_temp.c('B1')::uuid and action = 'bank.set') = 2
  and exists (select 1 from public.finance_events where entity_id = pg_temp.c('B1')::uuid and action = 'bank.set' and detail ->> 'active_before' = 'true' and detail ->> 'active' = 'false'));
set local role authenticated; select pg_temp.as_user(pg_temp.c('S')::uuid);
select public.finance_bank_account_set(pg_temp.c('B1')::uuid, true, null, 5);
reset role;
select pg_temp.chk('F5e reactivated, order changed, still shown', exists (select 1 from public.finance_bank_accounts where id = pg_temp.c('B1')::uuid and active and show_to_customers and sort_order = 5));

-- ---------------------------------------------------------------------------------------------- F6 who may change accounts
set local role authenticated; select pg_temp.as_user(pg_temp.c('U')::uuid);
select pg_temp.err_like('F6 a user without a finance role cannot create a bank account',
  $q$select public.finance_bank_account_save('{"code":"TFA9","bank_name_th":"x","bank_name_en":"x","account_no":"1234567890","account_name":"x","gl_account_code":"1110"}'::jsonb)$q$, '%not allowed%');
select pg_temp.err_like('F6b nor switch one', format('select public.finance_bank_account_set(%L, false, null, null)', pg_temp.c('B1')), '%not allowed%');
select pg_temp.err_like('F6c nor create a cash wallet', $q$select public.finance_cash_wallet_save('{"code":"TCW9","name":"x","gl_account_code":"1100"}'::jsonb)$q$, '%not allowed%');
select pg_temp.err_like('F6d nor write the tables directly', $q$update public.finance_bank_accounts set show_to_customers = true$q$, '%permission denied%');
reset role;
set local role authenticated; select pg_temp.as_user(pg_temp.c('A')::uuid);
select pg_temp.err_like('F6e a customer cannot create a bank account', $q$select public.finance_bank_account_save('{"code":"TFA8","bank_name_th":"x","bank_name_en":"x","account_no":"1234567891","account_name":"x","gl_account_code":"1110"}'::jsonb)$q$, '%not allowed%');
reset role;

-- ---------------------------------------------------------------------------------------------- F7 validation
set local role authenticated; select pg_temp.as_user(pg_temp.c('S')::uuid);
select pg_temp.err_like('F7 a new bank account needs its ledger account', $q$select public.finance_bank_account_save('{"code":"TFA2","bank_name_th":"x","bank_name_en":"x","account_no":"1234567892","account_name":"x"}'::jsonb)$q$, 'FA_GL_REQUIRED%');
select pg_temp.err_like('F7b a bad ledger code', $q$select public.finance_bank_account_save('{"code":"TFA2","bank_name_th":"x","bank_name_en":"x","account_no":"1234567892","account_name":"x","gl_account_code":"11a0"}'::jsonb)$q$, 'FA_GL:%');
select pg_temp.err_like('F7c a code in use', $q$select public.finance_bank_account_save('{"code":"TFA1","bank_name_th":"x","bank_name_en":"x","account_no":"1234567892","account_name":"x","gl_account_code":"1110"}'::jsonb)$q$, 'FA_CODE_TAKEN%');
select pg_temp.err_like('F7d an account number already registered', $q$select public.finance_bank_account_save('{"code":"TFA2","bank_name_th":"x","bank_name_en":"x","account_no":"998877665544","account_name":"x","gl_account_code":"1110"}'::jsonb)$q$, 'FA_NO_TAKEN%');
select pg_temp.err_like('F7e a short account number', $q$select public.finance_bank_account_save('{"code":"TFA2","bank_name_th":"x","bank_name_en":"x","account_no":"12345","account_name":"x","gl_account_code":"1110"}'::jsonb)$q$, 'FA_ACCOUNT_NO%');
select pg_temp.err_like('F7f no holder name', $q$select public.finance_bank_account_save('{"code":"TFA2","bank_name_th":"x","bank_name_en":"x","account_no":"1234567892","account_name":" ","gl_account_code":"1110"}'::jsonb)$q$, 'FA_HOLDER%');
select pg_temp.err_like('F7g an unknown account type', $q$select public.finance_bank_account_save('{"code":"TFA2","bank_name_th":"x","bank_name_en":"x","account_no":"1234567892","account_name":"x","gl_account_code":"1110","account_type":"gold"}'::jsonb)$q$, '%account_type_ok%');
reset role;

-- ---------------------------------------------------------------------------------------------- F8 an account with history keeps its number, holder and code
do $$ begin
  perform public.finance_bank_apply(pg_temp.c('B1')::uuid, 'OPENING', 'in', 100, current_date, 'manual', null, null, 'TEST-FA-OPEN-' || pg_temp.c('B1'));
end $$;
set local role authenticated; select pg_temp.as_user(pg_temp.c('S')::uuid);
select pg_temp.err_like('F8 a used account cannot change its number', format($q$select public.finance_bank_account_save(jsonb_build_object('id', %L, 'code', 'TFA1', 'bank_name_th', 'ธนาคารทดสอบ', 'bank_name_en', 'Test Bank',
  'account_no', '998877665545', 'account_name', 'ร้านทดสอบ', 'gl_account_code', '1110'))$q$, pg_temp.c('B1')), 'FA_USED%');
select pg_temp.chk('F8b but its description, ledger account and visibility can change',
  (public.finance_bank_account_save(jsonb_build_object('id', pg_temp.c('B1'), 'code', 'TFA1', 'bank_name_th', 'ธนาคารทดสอบ', 'bank_name_en', 'Test Bank', 'account_no', '998877665544',
    'account_name', 'ร้านทดสอบ', 'gl_account_code', '1111', 'description', 'changed', 'show_to_customers', false))).gl_account_code = '1111');
reset role;
select pg_temp.chk('F8c the change of ledger account is logged with the old code', exists (select 1 from public.finance_events where entity_id = pg_temp.c('B1')::uuid and action = 'bank.update' and detail ->> 'gl_before' = '1110' and detail ->> 'gl' = '1111'));
select pg_temp.chk('F8d the movement is still on the account', (select count(*) from public.finance_bank_transactions where bank_account_id = pg_temp.c('B1')::uuid) = 1);

-- ---------------------------------------------------------------------------------------------- F9 the old save function still works and keeps visibility
set local role authenticated; select pg_temp.as_user(pg_temp.c('S')::uuid);
select public.finance_bank_account_set(pg_temp.c('B1')::uuid, null, true, null);
select public.finance_save_bank_account(pg_temp.c('B1')::uuid, 'TFA1', 'Test Bank', 'ธนาคารทดสอบ', '998877665544', 'ร้านทดสอบ', null, null, null, null, '1111', 7, true);
reset role;
select pg_temp.chk('F9 an old app build can still save, and the account stays shown', exists (select 1 from public.finance_bank_accounts where id = pg_temp.c('B1')::uuid and sort_order = 7 and show_to_customers));

-- ---------------------------------------------------------------------------------------------- F10 cash wallets
set local role authenticated; select pg_temp.as_user(pg_temp.c('S')::uuid);
select pg_temp.put('W1', (select (public.finance_cash_wallet_save('{"code":"tcw1","name":"Test shop cash","gl_account_code":"1100","description":"counter"}'::jsonb)).id::text));
select pg_temp.put('W2', (select (public.finance_cash_wallet_save('{"code":"TCW2","name":"Test petty cash","gl_account_code":"1100"}'::jsonb)).id::text));
select pg_temp.chk('F10 two more wallets can be created (no limit)', (select count(*) from public.finance_cash_wallets where code in ('TCW1', 'TCW2')) = 2);
select pg_temp.err_like('F10b a wallet needs its ledger account', $q$select public.finance_cash_wallet_save('{"code":"TCW3","name":"No ledger"}'::jsonb)$q$, 'FA_GL_REQUIRED%');
select pg_temp.err_like('F10c names are unique (ignoring case and spaces)', $q$select public.finance_cash_wallet_save('{"code":"TCW3","name":"  test SHOP cash ","gl_account_code":"1100"}'::jsonb)$q$, 'FA_NAME_TAKEN%');
select pg_temp.err_like('F10d a code used by a bank account is refused', $q$select public.finance_cash_wallet_save('{"code":"TFA1","name":"Clash","gl_account_code":"1100"}'::jsonb)$q$, 'FA_CODE_TAKEN%');
select pg_temp.err_like('F10e and a bank account cannot take a wallet code', $q$select public.finance_bank_account_save('{"code":"TCW1","bank_name_th":"x","bank_name_en":"x","account_no":"1234567893","account_name":"x","gl_account_code":"1110"}'::jsonb)$q$, 'FA_CODE_TAKEN%');
select public.finance_cash_wallet_set(pg_temp.c('W2')::uuid, false, 3);
select pg_temp.chk('F10f a wallet is switched off, not deleted', exists (select 1 from public.finance_cash_wallets where id = pg_temp.c('W2')::uuid and not active and sort_order = 3));
select public.finance_cash_wallet_set(pg_temp.c('W2')::uuid, true, null);
select pg_temp.chk('F10g and back on', exists (select 1 from public.finance_cash_wallets where id = pg_temp.c('W2')::uuid and active));
select pg_temp.chk('F10h staff can read the wallets', (select count(*) from public.finance_cash_wallets where code in ('TCW1', 'TCW2')) = 2);
reset role;
select pg_temp.chk('F10i creation and switches are logged', (select count(*) from public.finance_events where entity = 'cash_wallet' and entity_id in (pg_temp.c('W1')::uuid, pg_temp.c('W2')::uuid)) = 4);
set local role authenticated; select pg_temp.as_user(pg_temp.c('A')::uuid);
select pg_temp.chk('F11 a customer can never read a cash wallet', not exists (select 1 from public.finance_cash_wallets));
select pg_temp.chk('F11b and is never offered one', not (public.finance_payment_methods()::text ilike '%TCW%'));
reset role;
set local role authenticated; select pg_temp.as_user(pg_temp.c('U')::uuid);
select pg_temp.chk('F11c nor a user without a finance role', not exists (select 1 from public.finance_cash_wallets));
reset role;
select pg_temp.chk('F11d anon has no access to cash wallets', not has_table_privilege('anon', 'public.finance_cash_wallets', 'select'));

-- ---------------------------------------------------------------------------------------------- Z nothing else moved
select pg_temp.chk('Z1 the real bank accounts are unchanged (id, code, number, holder, ledger, active, order)',
  (select md5(string_agg(id::text || code || account_no || account_name || coalesce(gl_account_code, '-') || active::text || sort_order::text, '|' order by id)) from public.finance_bank_accounts
   where code not like 'TFA%') = pg_temp.c('fp0'));
select pg_temp.chk('Z2 only the test movement was added', (select count(*) from public.finance_bank_transactions) = pg_temp.c('txn0')::int + 1);

-- the result
do $$ declare r text; begin
  select string_agg(case when ok then 'ok   ' else 'FAIL ' end || test || coalesce(' [' || detail || ']', ''), E'\n' order by n) into r from t_res;
  raise exception E'FINANCIAL_ACCOUNTS_TESTS % of % passed\n%', (select count(*) filter (where ok) from t_res), (select count(*) from t_res), r;
end $$;
