-- Tests for 20261218100000_ar_receipt_account.sql, after the migration, in ONE transaction that always rolls back (scripts/run-ar-account-sql-tests.sh).
-- Real data: S = a real SUPER_ADMIN, E = a real USER without staff rights, C = a real customer with an opening balance, the real SCB / BBL
-- bank accounts and the two wallets the migration creates. Everything written disappears.
create temp table t_res (n serial, test text, ok boolean, detail text);
create temp table t_ctx (k text primary key, v text);
grant all on t_res, t_ctx to authenticated, anon; grant usage on sequence t_res_n_seq to authenticated, anon;
create or replace function pg_temp.chk(p_test text, p_ok boolean, p_detail text default null) returns void language sql as $$ insert into t_res (test, ok, detail) values (p_test, coalesce(p_ok, false), p_detail) $$;
create or replace function pg_temp.err_like(p_test text, p_sql text, p_pat text) returns void language plpgsql as $$
declare m text; begin
  begin execute p_sql; perform pg_temp.chk(p_test, false, 'no error (expected ' || p_pat || ')');
  exception when others then m := sqlerrm; perform pg_temp.chk(p_test, m ilike p_pat, m); end;
end $$;
create or replace function pg_temp.as_user(uid text) returns void language sql as $$ select set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true) $$;
create or replace function pg_temp.c(k text) returns text language sql as $$ select v from t_ctx where t_ctx.k = $1 $$;
create or replace function pg_temp.put(k text, v text) returns void language sql as $$ insert into t_ctx values (k, v) on conflict (k) do update set v = excluded.v $$;
create or replace function pg_temp.cbal(p_w text) returns numeric language sql as $$ select coalesce((select balance from public.finance_cash_balances where cash_wallet_id = p_w::uuid), 0) $$;
create or replace function pg_temp.bbal(p_b text) returns numeric language sql as $$ select coalesce((select balance from public.finance_bank_balances where bank_account_id = p_b::uuid), 0) $$;
create or replace function pg_temp.owed(p_c text) returns numeric language sql as $$ select coalesce(sum(balance_amount), 0) from public.ar_open_item_status where customer_id = p_c::uuid $$;
grant execute on all functions in schema pg_temp to authenticated, anon;

select pg_temp.put('S', (select id::text from public.profiles where role = 'SUPER_ADMIN' and status = 'active' order by created_at limit 1));
select pg_temp.put('E', (select id::text from public.profiles where role = 'USER' and status = 'active' order by created_at limit 1));
select pg_temp.put('C', (select customer_id::text from public.ar_customer_balances where balance_total >= 1000 order by balance_total desc limit 1));
select pg_temp.put('SCB', (select id::text from public.finance_bank_accounts where code = 'SCB'));
select pg_temp.put('BBL', (select id::text from public.finance_bank_accounts where code = 'BBL'));
select pg_temp.put('OY', (select id::text from public.finance_cash_wallets where code = 'CASH_OY'));
select pg_temp.put('EK', (select id::text from public.finance_cash_wallets where code = 'CASH_EK'));
select pg_temp.put('scb0', pg_temp.bbal(pg_temp.c('SCB'))::text);
select pg_temp.put('bbl0', pg_temp.bbal(pg_temp.c('BBL'))::text);
select pg_temp.put('owed0', pg_temp.owed(pg_temp.c('C'))::text);
select pg_temp.put('rc0', (select count(*) from public.ar_receipts)::text);
select pg_temp.chk('F0 fixtures: admin, user, customer with a balance, SCB, BBL, both new wallets', (select count(*) from t_ctx where v is not null) = 11);

-- ---------------------------------------------------------------- the migration itself
select pg_temp.chk('M1 receipts have the two account columns, and never both',
  exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'ar_receipts' and column_name = 'bank_account_id')
  and exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'ar_receipts' and column_name = 'cash_wallet_id')
  and exists (select 1 from pg_constraint where conname = 'ar_receipts_one_account'));
select pg_temp.chk('M2 both books know AR_RECEIPT and AR_RECEIPT_REVERSAL; every older type is still allowed',
  pg_get_constraintdef((select oid from pg_constraint where conname = 'finance_bank_transactions_txn_type_check')) ilike '%AR_RECEIPT_REVERSAL%'
  and pg_get_constraintdef((select oid from pg_constraint where conname = 'finance_bank_transactions_txn_type_check')) ilike '%POS_RECEIPT_REVERSAL%'
  and pg_get_constraintdef((select oid from pg_constraint where conname = 'finance_cash_transactions_txn_type_check')) ilike '%AR_RECEIPT_REVERSAL%'
  and pg_get_constraintdef((select oid from pg_constraint where conname = 'finance_cash_transactions_txn_type_check')) ilike '%SUPPLIER_PAYMENT_REVERSAL%'
  and not exists (select 1 from public.finance_bank_transactions where txn_type not in ('OPENING', 'EXPENSE', 'EXPENSE_REVERSAL', 'ADJUSTMENT', 'RECEIPT', 'RECEIPT_REVERSAL', 'SUPPLIER_PAYMENT', 'SUPPLIER_PAYMENT_REVERSAL', 'POS_RECEIPT', 'POS_RECEIPT_REVERSAL', 'AR_RECEIPT', 'AR_RECEIPT_REVERSAL')));
select pg_temp.chk('M3 the two cash wallets exist once each: active, Cash on hand 1100, zero balance of their own',
  (select count(*) from public.finance_cash_wallets where name in ('บัญชีเงินสดออย', 'บัญชีเงินสดเอก') and active and gl_account_code = '1100') = 2
  and pg_temp.cbal(pg_temp.c('OY')) = 0 and pg_temp.cbal(pg_temp.c('EK')) = 0
  and (select count(*) from public.finance_cash_balances where cash_wallet_id in (pg_temp.c('OY')::uuid, pg_temp.c('EK')::uuid)) = 2);
-- the wallet step run again (as a second apply would) adds nothing
insert into public.finance_cash_wallets (code, name, description, gl_account_code, sort_order, active)
select v.code, v.name, v.descr, '1100', v.so, true
from (values ('CASH_OY', 'บัญชีเงินสดออย', 'เงินสดที่ออยรับ', 210), ('CASH_EK', 'บัญชีเงินสดเอก', 'เงินสดที่เอกรับ', 220)) v (code, name, descr, so)
where not exists (select 1 from public.finance_cash_wallets w where lower(btrim(w.name)) = lower(v.name) or w.code = v.code)
  and not exists (select 1 from public.finance_bank_accounts b where b.code = v.code);
select pg_temp.chk('M4 creating the wallets again makes no duplicate', (select count(*) from public.finance_cash_wallets where code in ('CASH_OY', 'CASH_EK')) = 2);
select pg_temp.chk('M5 anon cannot run the new or changed functions; staff can',
  not has_function_privilege('anon', 'public.ar_receipt_accounts()', 'execute')
  and not has_function_privilege('anon', 'public.ar_receive_payment(uuid, numeric, text, date, text, text, jsonb, text, uuid, uuid)', 'execute')
  and not has_function_privilege('anon', 'public.ar_receive_payment(uuid, numeric, text, date, text, text, jsonb, text)', 'execute')
  and has_function_privilege('authenticated', 'public.ar_receive_payment(uuid, numeric, text, date, text, text, jsonb, text, uuid, uuid)', 'execute')
  and has_function_privilege('authenticated', 'public.ar_receipt_accounts()', 'execute'));

-- ---------------------------------------------------------------- the accounts the dialog offers
select pg_temp.as_user(pg_temp.c('S'));
select pg_temp.put('acc', public.ar_receipt_accounts()::text);
select pg_temp.chk('A1 staff see the bank accounts and the cash wallets (names, last 4 digits, no balance)',
  jsonb_array_length(pg_temp.c('acc')::jsonb -> 'banks') = (select count(*) from public.finance_bank_accounts)
  and (pg_temp.c('acc')::jsonb -> 'wallets') @> '[{"code":"CASH_OY","name":"บัญชีเงินสดออย"},{"code":"CASH_EK","name":"บัญชีเงินสดเอก"}]'::jsonb
  and (pg_temp.c('acc')::jsonb -> 'banks') @> '[{"code":"SCB","account_tail":"6251"}]'::jsonb
  and pg_temp.c('acc') not ilike '%balance%' and pg_temp.c('acc') not ilike '%5194026251%');
select pg_temp.as_user(pg_temp.c('E'));
select pg_temp.err_like('A2 a customer account cannot list them', 'select public.ar_receipt_accounts()', 'Only staff%');
select pg_temp.err_like('A3 a customer account cannot record a payment', format('select public.ar_receive_payment(%L, 10, ''cash'', current_date, null, null, null, ''t-ar-e-0001'', null, %L)', pg_temp.c('C'), pg_temp.c('OY')), 'Only staff%');

-- ---------------------------------------------------------------- the account must suit the method
select pg_temp.as_user(pg_temp.c('S'));
select pg_temp.err_like('R1 cash without a cash account is refused', format('select public.ar_receive_payment(%L, 10, ''cash'', current_date, null, null, null, ''t-ar-r1-001'', null, null)', pg_temp.c('C')), 'AR_ACCOUNT_REQUIRED%');
select pg_temp.err_like('R2 a transfer without a bank account is refused', format('select public.ar_receive_payment(%L, 10, ''transfer'', current_date, null, null, null, ''t-ar-r2-001'', null, null)', pg_temp.c('C')), 'AR_ACCOUNT_REQUIRED%');
select pg_temp.err_like('R2b a PromptPay QR without a bank account is refused', format('select public.ar_receive_payment(%L, 10, ''promptpay'', current_date, null, null, null, ''t-ar-r2-002'', null, null)', pg_temp.c('C')), 'AR_ACCOUNT_REQUIRED%');
select pg_temp.err_like('R3 cash into a bank account is refused', format('select public.ar_receive_payment(%L, 10, ''cash'', current_date, null, null, null, ''t-ar-r3-001'', %L, null)', pg_temp.c('C'), pg_temp.c('SCB')), 'AR_ACCOUNT_KIND%');
select pg_temp.err_like('R4 a transfer into a cash account is refused', format('select public.ar_receive_payment(%L, 10, ''transfer'', current_date, null, null, null, ''t-ar-r4-001'', null, %L)', pg_temp.c('C'), pg_temp.c('OY')), 'AR_ACCOUNT_KIND%');
select pg_temp.err_like('R4b two accounts at once are refused', format('select public.ar_receive_payment(%L, 10, ''other'', current_date, null, null, null, ''t-ar-r4-002'', %L, %L)', pg_temp.c('C'), pg_temp.c('SCB'), pg_temp.c('OY')), 'AR_ACCOUNT_KIND%');
select pg_temp.err_like('R5 an old app build (8 arguments) cannot post cash without its account', format('select public.ar_receive_payment(%L, 10, ''cash'', current_date, null, null, null, ''t-ar-r5-001'')', pg_temp.c('C')), 'AR_ACCOUNT_REQUIRED%');
select pg_temp.put('OFF', (select (public.finance_cash_wallet_save('{"code":"TARCASH","name":"Test AR wallet off","gl_account_code":"1100","active":false}'::jsonb)).id::text));
select pg_temp.err_like('R6 a switched-off cash account is refused', format('select public.ar_receive_payment(%L, 10, ''cash'', current_date, null, null, null, ''t-ar-r6-001'', null, %L)', pg_temp.c('C'), pg_temp.c('OFF')), 'AR_ACCOUNT_INACTIVE%');
select pg_temp.err_like('R7 an unknown bank account is refused', format('select public.ar_receive_payment(%L, 10, ''transfer'', current_date, null, null, null, ''t-ar-r7-001'', %L, null)', pg_temp.c('C'), gen_random_uuid()), 'AR_ACCOUNT_INACTIVE%');
select pg_temp.chk('R8 nothing was written by the refused payments', (select count(*) from public.ar_receipts)::text = pg_temp.c('rc0')
  and pg_temp.owed(pg_temp.c('C'))::text = pg_temp.c('owed0') and pg_temp.bbal(pg_temp.c('SCB'))::text = pg_temp.c('scb0'));

-- ---------------------------------------------------------------- Test B: cash into ออย, then into เอก
select pg_temp.put('p1', public.ar_receive_payment(pg_temp.c('C')::uuid, 100, 'cash', current_date, 'cash slip 1', null, null, 't-ar-p1-0001', null, pg_temp.c('OY')::uuid)::text);
select pg_temp.chk('P1 cash 100 into บัญชีเงินสดออย: ออย +100, เอก unchanged, the customer owes 100 less',
  pg_temp.cbal(pg_temp.c('OY')) = 100 and pg_temp.cbal(pg_temp.c('EK')) = 0 and pg_temp.owed(pg_temp.c('C')) = pg_temp.c('owed0')::numeric - 100
  and pg_temp.c('p1')::jsonb ->> 'book' = 'cash', pg_temp.c('p1'));
select pg_temp.chk('P1b the receipt names its account and the movement names the receipt',
  exists (select 1 from public.ar_receipts r join public.finance_cash_transactions t on t.ref_type = 'ar_receipt' and t.ref_id = r.id
          where r.id = (pg_temp.c('p1')::jsonb ->> 'receipt_id')::uuid and r.cash_wallet_id = pg_temp.c('OY')::uuid and r.bank_account_id is null
            and t.cash_wallet_id = pg_temp.c('OY')::uuid and t.txn_type = 'AR_RECEIPT' and t.direction = 'in' and t.amount = 100
            and t.ref_no = r.receipt_no and t.txn_no = pg_temp.c('p1')::jsonb ->> 'book_txn_no' and t.idempotency_key = 'ARRC:' || r.id::text));
select pg_temp.put('p1b', public.ar_receive_payment(pg_temp.c('C')::uuid, 100, 'cash', current_date, 'cash slip 1', null, null, 't-ar-p1-0001', null, pg_temp.c('OY')::uuid)::text);
select pg_temp.chk('P2 pressing Record twice (same key) gives the same receipt and moves nothing more',
  (pg_temp.c('p1b')::jsonb ->> 'already_recorded')::boolean and pg_temp.c('p1b')::jsonb ->> 'receipt_id' = pg_temp.c('p1')::jsonb ->> 'receipt_id'
  and pg_temp.cbal(pg_temp.c('OY')) = 100 and (select count(*) from public.finance_cash_transactions where cash_wallet_id = pg_temp.c('OY')::uuid) = 1);
select pg_temp.put('p3', public.ar_receive_payment(pg_temp.c('C')::uuid, 50, 'cash', current_date, null, null, null, 't-ar-p3-0001', null, pg_temp.c('EK')::uuid)::text);
select pg_temp.chk('P3 cash 50 into บัญชีเงินสดเอก: เอก +50, ออย still 100 (independent balances)',
  pg_temp.cbal(pg_temp.c('EK')) = 50 and pg_temp.cbal(pg_temp.c('OY')) = 100 and pg_temp.owed(pg_temp.c('C')) = pg_temp.c('owed0')::numeric - 150);

-- ---------------------------------------------------------------- Test C: bank transfer and PromptPay
select pg_temp.put('p4', public.ar_receive_payment(pg_temp.c('C')::uuid, 200, 'transfer', current_date - 1, 'KBANK ref 99', null, null, 't-ar-p4-0001', pg_temp.c('SCB')::uuid, null)::text);
select pg_temp.chk('P4 a transfer of 200 into SCB: SCB +200 dated the day received, BBL and both wallets unchanged',
  pg_temp.bbal(pg_temp.c('SCB')) = pg_temp.c('scb0')::numeric + 200 and pg_temp.bbal(pg_temp.c('BBL'))::text = pg_temp.c('bbl0')
  and pg_temp.cbal(pg_temp.c('OY')) = 100 and pg_temp.cbal(pg_temp.c('EK')) = 50
  and exists (select 1 from public.finance_bank_transactions t where t.idempotency_key = 'ARRC:' || (pg_temp.c('p4')::jsonb ->> 'receipt_id')
              and t.txn_type = 'AR_RECEIPT' and t.value_date = current_date - 1 and t.bank_account_id = pg_temp.c('SCB')::uuid));
select pg_temp.put('p5', public.ar_receive_payment(pg_temp.c('C')::uuid, 30, 'promptpay', current_date, null, null, null, 't-ar-p5-0001', pg_temp.c('BBL')::uuid, null)::text);
select pg_temp.chk('P5 a PromptPay QR of 30 into BBL: only BBL moves', pg_temp.bbal(pg_temp.c('BBL')) = pg_temp.c('bbl0')::numeric + 30 and pg_temp.bbal(pg_temp.c('SCB')) = pg_temp.c('scb0')::numeric + 200);
select pg_temp.put('p6', public.ar_receive_payment(pg_temp.c('C')::uuid, 20, 'other', current_date, 'offset', null, null, 't-ar-p6-0001', null, null)::text);
select pg_temp.chk('P6 "other" with no account: the receipt is posted and no book moves',
  pg_temp.c('p6')::jsonb ->> 'book' is null and not exists (select 1 from public.finance_bank_transactions where ref_id = (pg_temp.c('p6')::jsonb ->> 'receipt_id')::uuid)
  and not exists (select 1 from public.finance_cash_transactions where ref_id = (pg_temp.c('p6')::jsonb ->> 'receipt_id')::uuid)
  and pg_temp.owed(pg_temp.c('C')) = pg_temp.c('owed0')::numeric - 400);
select pg_temp.put('p7', public.ar_receive_payment(pg_temp.c('C')::uuid, 5, 'other', current_date, null, null, null, 't-ar-p7-0001', null, pg_temp.c('EK')::uuid)::text);
select pg_temp.chk('P7 "other" may name an account and then moves it', pg_temp.cbal(pg_temp.c('EK')) = 55);

-- ---------------------------------------------------------------- voiding (the way a payment is corrected)
select public.ar_void_receipt((pg_temp.c('p1')::jsonb ->> 'receipt_id')::uuid, 'Counted twice');
select pg_temp.chk('V1 voiding the ออย receipt takes its 100 back out of ออย only; the customer owes it again',
  pg_temp.cbal(pg_temp.c('OY')) = 0 and pg_temp.cbal(pg_temp.c('EK')) = 55 and pg_temp.owed(pg_temp.c('C')) = pg_temp.c('owed0')::numeric - 305
  and exists (select 1 from public.finance_cash_transactions r join public.finance_cash_transactions o on o.id = r.reversal_of
              where r.txn_type = 'AR_RECEIPT_REVERSAL' and r.direction = 'out' and r.amount = 100 and o.idempotency_key = 'ARRC:' || (pg_temp.c('p1')::jsonb ->> 'receipt_id')));
select pg_temp.err_like('V2 voiding it again is refused (no second reversal)', format('select public.ar_void_receipt(%L, ''again'')', pg_temp.c('p1')::jsonb ->> 'receipt_id'), '%already voided%');
select public.ar_void_receipt((pg_temp.c('p4')::jsonb ->> 'receipt_id')::uuid, 'Wrong customer');
select pg_temp.chk('V3 voiding the SCB receipt takes 200 back out of SCB', pg_temp.bbal(pg_temp.c('SCB'))::text = pg_temp.c('scb0')
  and exists (select 1 from public.finance_bank_transactions where txn_type = 'AR_RECEIPT_REVERSAL' and reversal_of is not null and ref_id = (pg_temp.c('p4')::jsonb ->> 'receipt_id')::uuid));
select public.ar_void_receipt((pg_temp.c('p6')::jsonb ->> 'receipt_id')::uuid, 'Not paid after all');
select pg_temp.chk('V4 voiding a receipt with no account moves no book', not exists (select 1 from public.finance_bank_transactions where ref_id = (pg_temp.c('p6')::jsonb ->> 'receipt_id')::uuid)
  and not exists (select 1 from public.finance_cash_transactions where ref_id = (pg_temp.c('p6')::jsonb ->> 'receipt_id')::uuid));

-- ---------------------------------------------------------------- integrity
reset role;
select pg_temp.err_like('I1 a posted receipt cannot be moved to another account', format('update public.ar_receipts set cash_wallet_id = %L where id = %L', pg_temp.c('OY'), pg_temp.c('p3')::jsonb ->> 'receipt_id'), '%cannot be edited%');
select pg_temp.err_like('I2 an AR movement needs its receipt', format('select public.finance_cash_apply(%L, ''AR_RECEIPT'', ''in'', 1, current_date, ''manual'', null, null, ''t-ar-i2-0001'')', pg_temp.c('OY')), '%finance_cash_transactions_ar_check%');
select pg_temp.chk('Z1 balance = sum of the book, for every bank account and every wallet',
  not exists (select 1 from public.finance_cash_balances b where b.balance <> coalesce((select sum(case direction when 'in' then amount else -amount end) from public.finance_cash_transactions t where t.cash_wallet_id = b.cash_wallet_id), 0))
  and not exists (select 1 from public.finance_bank_balances b where b.balance <> coalesce((select sum(case direction when 'in' then amount else -amount end) from public.finance_bank_transactions t where t.bank_account_id = b.bank_account_id), 0)));
select pg_temp.chk('Z2 every posted receipt with an account has exactly one AR_RECEIPT movement of its amount in that account',
  not exists (select 1 from public.ar_receipts r where (r.bank_account_id is not null or r.cash_wallet_id is not null) and (
    (select count(*) from public.finance_bank_transactions t where t.idempotency_key = 'ARRC:' || r.id::text and t.bank_account_id = r.bank_account_id and t.amount = r.amount)
  + (select count(*) from public.finance_cash_transactions t where t.idempotency_key = 'ARRC:' || r.id::text and t.cash_wallet_id = r.cash_wallet_id and t.amount = r.amount)) <> 1));
select pg_temp.chk('Z3 every voided receipt with an account has exactly one reversal',
  not exists (select 1 from public.ar_receipts r where r.status = 'voided' and (r.bank_account_id is not null or r.cash_wallet_id is not null) and (
    (select count(*) from public.finance_bank_transactions t where t.idempotency_key = 'ARRCV:' || r.id::text)
  + (select count(*) from public.finance_cash_transactions t where t.idempotency_key = 'ARRCV:' || r.id::text)) <> 1));

do $$ declare r text; begin
  select string_agg(case when ok then 'ok   ' else 'FAIL ' end || test || coalesce(' [' || detail || ']', ''), E'\n' order by n) into r from t_res;
  raise exception E'AR_ACCOUNT_TESTS % of % passed\n%', (select count(*) filter (where ok) from t_res), (select count(*) from t_res), r;
end $$;
