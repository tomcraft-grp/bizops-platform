-- Tests for 20261219120000_ar_debtors_credit.sql, after the migration, in ONE transaction that always rolls back (scripts/run-ar-debtors-sql-tests.sh).
-- Real data: S = a real SUPER_ADMIN (finance manager), A = a real ADMIN made a clerk for this run only, E = a real USER (a customer, no staff rights),
-- every real opening-balance customer and central customer. Scenario customers T (opening debt, no LINE) and U (central only, no LINE) are created here.
-- Everything written disappears.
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
-- one debtor row from the overview, by central customer id or opening customer id
create or replace function pg_temp.row_fc(p text) returns jsonb language sql as $$ select x from jsonb_array_elements(public.ar_debtor_overview()) x where x ->> 'finance_customer_id' = p $$;
create or replace function pg_temp.row_op(p text) returns jsonb language sql as $$ select x from jsonb_array_elements(public.ar_debtor_overview()) x where x ->> 'opening_customer_id' = p $$;
create or replace function pg_temp.num(j jsonb, k text) returns numeric language sql as $$ select (j ->> k)::numeric $$;
create or replace function pg_temp.hist_sum(p_fc text, p_op text) returns numeric language sql as $$
  select coalesce(sum((x ->> 'debit')::numeric - (x ->> 'credit')::numeric), 0) from jsonb_array_elements(public.ar_debtor_history(p_fc::uuid, p_op::uuid)) x $$;
grant execute on all functions in schema pg_temp to authenticated, anon;

select pg_temp.put('S', (select id::text from public.profiles where role = 'SUPER_ADMIN' and status = 'active' order by created_at limit 1));
select pg_temp.put('A', (select p.id::text from public.profiles p join public.finance_staff_roles r on r.user_id = p.id where p.role = 'ADMIN' and p.status = 'active' order by p.created_at limit 1));
select pg_temp.put('E', (select id::text from public.profiles where role = 'USER' and status = 'active' order by created_at limit 1));
select pg_temp.put('OY', (select id::text from public.finance_cash_wallets where code = 'CASH_OY'));
select pg_temp.put('n_fc', (select count(*) from public.finance_customers)::text);
select pg_temp.put('n_oc', (select count(*) from public.customers)::text);
select pg_temp.put('open_left', (select coalesce(sum(balance_amount), 0) from public.ar_open_item_status)::text);
select pg_temp.put('central_owing', (select coalesce(sum(greatest(i.amount - coalesce((select sum(a.amount) from public.finance_allocations a join public.finance_receipts r on r.id = a.receipt_id
   where a.invoice_id = i.id and a.active and r.status = 'posted'), 0), 0)), 0) from public.finance_invoices i where i.status = 'open')::text);
select pg_temp.put('n_inv', (select count(*) from public.finance_invoices)::text);
select pg_temp.put('n_rc', (select count(*) from public.finance_receipts)::text);
select pg_temp.put('n_arr', (select count(*) from public.ar_receipts)::text);
select pg_temp.put('LINEFC', (select id::text from public.finance_customers where profile_id is not null order by code limit 1));
select pg_temp.chk('F0 fixtures: manager, clerk-to-be, customer account, cash wallet, real counts', (select count(*) from t_ctx where v is not null) = 12, (select string_agg(k, ',') from t_ctx where v is null));

-- ---------------------------------------------------------------- the migration itself
select pg_temp.chk('M1 credit columns on the central customer, link column on the opening customer, their checks and the one-link index',
  (select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'finance_customers' and column_name like 'credit\_%') = 7
  and exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'customers' and column_name = 'finance_customer_id')
  and (select count(*) from pg_constraint where conname like 'finance_customers_credit_%_chk') = 4
  and exists (select 1 from pg_indexes where indexname = 'customers_finance_customer_uq'));
select pg_temp.chk('M2 existing rows unchanged: nobody may buy on credit yet, no opening customer linked, no invoice/receipt added',
  not exists (select 1 from public.finance_customers where credit_allowed or credit_limit is not null or credit_days <> 0 or credit_status <> 'active')
  and not exists (select 1 from public.customers where finance_customer_id is not null)
  and (select count(*) from public.finance_invoices)::text = pg_temp.c('n_inv') and (select count(*) from public.finance_receipts)::text = pg_temp.c('n_rc'));
select pg_temp.chk('M3 anon runs none of the new functions; staff can; the internal row function is not callable by clients',
  not has_function_privilege('anon', 'public.ar_debtor_overview()', 'execute')
  and not has_function_privilege('anon', 'public.ar_set_credit_terms(uuid, boolean, numeric, integer, text, text, text)', 'execute')
  and not has_function_privilege('anon', 'public.finance_create_invoice(uuid, numeric, date, date, text, text, text)', 'execute')
  and not has_function_privilege('authenticated', 'public.ar_debtor_rows()', 'execute')
  and has_function_privilege('authenticated', 'public.ar_debtor_overview()', 'execute')
  and has_function_privilege('authenticated', 'public.ar_debtor_history(uuid, uuid)', 'execute')
  and has_function_privilege('authenticated', 'public.ar_link_opening_customer(uuid, uuid, boolean, text, text)', 'execute')
  and has_function_privilege('authenticated', 'public.finance_create_invoice(uuid, numeric, date, date, text, text, text)', 'execute')
  and not exists (select 1 from pg_proc where proname = 'finance_create_invoice' and pronargs = 6));

-- ---------------------------------------------------------------- the real debtors
select pg_temp.as_user(pg_temp.c('E'));
select pg_temp.err_like('R0 a customer account cannot see the debtor list', 'select public.ar_debtor_overview()', '%not allowed%');
select pg_temp.as_user(pg_temp.c('S'));
select pg_temp.put('ov', public.ar_debtor_overview()::text);
select pg_temp.chk('R1 one row per central customer + one per (unlinked) opening customer',
  jsonb_array_length(pg_temp.c('ov')::jsonb) = pg_temp.c('n_fc')::int + pg_temp.c('n_oc')::int,
  jsonb_array_length(pg_temp.c('ov')::jsonb) || ' rows');
select pg_temp.chk('R2 every opening customer with a balance is in the list, with that balance, without needing a sale',
  not exists (select 1 from public.ar_customer_balances b where b.balance_total > 0 and not exists (
    select 1 from jsonb_array_elements(pg_temp.c('ov')::jsonb) x where x ->> 'opening_customer_id' = b.customer_id::text
      and (x ->> 'opening_left')::numeric = b.balance_total and (x ->> 'outstanding')::numeric = b.balance_total and (x ->> 'credit_sales')::numeric = 0)));
select pg_temp.chk('R3 opening total and central total each counted once: list total = opening view + open invoices',
  (select sum((x ->> 'outstanding')::numeric) from jsonb_array_elements(pg_temp.c('ov')::jsonb) x) = pg_temp.c('open_left')::numeric + pg_temp.c('central_owing')::numeric
  and (select sum((x ->> 'opening_left')::numeric) from jsonb_array_elements(pg_temp.c('ov')::jsonb) x) = pg_temp.c('open_left')::numeric
  and (select sum((x ->> 'central_outstanding')::numeric) from jsonb_array_elements(pg_temp.c('ov')::jsonb) x) = pg_temp.c('central_owing')::numeric,
  'opening ' || pg_temp.c('open_left') || ' + central ' || pg_temp.c('central_owing'));
select pg_temp.chk('R4 aging buckets add up to what is owed, for every row',
  not exists (select 1 from jsonb_array_elements(pg_temp.c('ov')::jsonb) x where (x ->> 'age_0_30')::numeric + (x ->> 'age_31_60')::numeric + (x ->> 'age_61_90')::numeric
     + (x ->> 'age_90_plus')::numeric + (x ->> 'age_unknown')::numeric <> (x ->> 'outstanding')::numeric));
select pg_temp.chk('R5 the statement of every real debtor ends at its balance',
  not exists (select 1 from jsonb_array_elements(pg_temp.c('ov')::jsonb) x
               where pg_temp.hist_sum(x ->> 'finance_customer_id', x ->> 'opening_customer_id') <> (x ->> 'outstanding')::numeric),
  (select string_agg((x ->> 'name') || ' ' || pg_temp.hist_sum(x ->> 'finance_customer_id', x ->> 'opening_customer_id') || '<>' || (x ->> 'outstanding'), '; ')
     from jsonb_array_elements(pg_temp.c('ov')::jsonb) x where pg_temp.hist_sum(x ->> 'finance_customer_id', x ->> 'opening_customer_id') <> (x ->> 'outstanding')::numeric));
select pg_temp.chk('R6 a LINE member is a central customer marked has_line; opening customers have no LINE and still appear',
  (pg_temp.row_fc(pg_temp.c('LINEFC')) ->> 'kind') = 'line_member' and (pg_temp.row_fc(pg_temp.c('LINEFC')) ->> 'has_line')::boolean
  and exists (select 1 from jsonb_array_elements(pg_temp.c('ov')::jsonb) x where x ->> 'kind' = 'opening' and not (x ->> 'has_line')::boolean));
select pg_temp.chk('R7 central figures of real customers match the invoices: sales - payments = owing (no cancelled invoice counted)',
  not exists (select 1 from jsonb_array_elements(pg_temp.c('ov')::jsonb) x where x ->> 'finance_customer_id' is not null
     and (x ->> 'credit_sales')::numeric - (x ->> 'central_paid')::numeric <> (x ->> 'central_outstanding')::numeric));

-- ---------------------------------------------------------------- scenario customers (no LINE account)
reset role;
insert into public.ar_import_batches (batch_code, source_file, source_sheet, source_sha256, record_count, original_total, paid_total, outstanding_total)
  values ('T-AR-DEBT', 'test.xlsx', 'T', 't-ar-debtors-' || gen_random_uuid(), 1, 12000, 2000, 10000);
insert into public.customers (customer_code, name) values ('T-DEBT-0001', 'ทดสอบ ลูกหนี้ยกมา'), ('T-DEBT-0002', 'ทดสอบ ยกมาคนที่สอง');
insert into public.ar_open_items (batch_id, customer_id, source_ref, register_no, business_line, doc_date, original_amount, paid_amount, outstanding_amount, source_workbook, source_sheet, source_row)
select b.id, c.id, 'T-DEBT-R1', 9001, 'kratom', current_date - 100, 12000, 2000, 10000, 'test.xlsx', 'T', 1 from public.ar_import_batches b, public.customers c where b.batch_code = 'T-AR-DEBT' and c.customer_code = 'T-DEBT-0001';
insert into public.ar_open_items (batch_id, customer_id, source_ref, business_line, doc_date, original_amount, paid_amount, outstanding_amount, source_workbook, source_sheet, source_row)
select b.id, c.id, 'T-DEBT-R2', 'pod', current_date - 10, 500, 0, 500, 'test.xlsx', 'T', 2 from public.ar_import_batches b, public.customers c where b.batch_code = 'T-AR-DEBT' and c.customer_code = 'T-DEBT-0002';
insert into public.finance_customers (code, name) values ('T-U-0001', 'ทดสอบ ลูกค้าหน้าร้าน');
select pg_temp.put('TOC', (select id::text from public.customers where customer_code = 'T-DEBT-0001'));
select pg_temp.put('TOC2', (select id::text from public.customers where customer_code = 'T-DEBT-0002'));
select pg_temp.put('U', (select id::text from public.finance_customers where code = 'T-U-0001'));
update public.finance_staff_roles set role = 'clerk' where user_id = pg_temp.c('A')::uuid;           -- this run only

select pg_temp.as_user(pg_temp.c('S'));
-- Scenario 3: opening debt only
select pg_temp.chk('S3 opening debt 10,000 with no sale: in the list with 10,000 owed, opening type, no credit',
  pg_temp.num(pg_temp.row_op(pg_temp.c('TOC')), 'outstanding') = 10000 and pg_temp.num(pg_temp.row_op(pg_temp.c('TOC')), 'opening_balance') = 10000
  and pg_temp.num(pg_temp.row_op(pg_temp.c('TOC')), 'credit_sales') = 0 and pg_temp.row_op(pg_temp.c('TOC')) ->> 'kind' = 'opening'
  and not (pg_temp.row_op(pg_temp.c('TOC')) ->> 'credit_allowed')::boolean and pg_temp.num(pg_temp.row_op(pg_temp.c('TOC')), 'age_90_plus') = 10000,
  pg_temp.row_op(pg_temp.c('TOC'))::text);

-- link the opening customer to a new central customer (no LINE)
select pg_temp.as_user(pg_temp.c('E'));
select pg_temp.err_like('L0 a customer account cannot link customers', format('select public.ar_link_opening_customer(%L, null, true)', pg_temp.c('TOC')), '%not allowed%');
select pg_temp.as_user(pg_temp.c('S'));
select pg_temp.err_like('L1 choose one: an existing customer or create', format('select public.ar_link_opening_customer(%L, %L, true)', pg_temp.c('TOC'), pg_temp.c('U')), 'CHOOSE_ONE%');
select pg_temp.put('lk', public.ar_link_opening_customer(pg_temp.c('TOC')::uuid, null, true, '0812345670', null)::text);
select pg_temp.put('T', pg_temp.c('lk')::jsonb ->> 'finance_customer_id');
select pg_temp.chk('L2 creating from the opening customer: a central customer with the opening code, no LINE, one row in the list carrying the 10,000',
  (select code from public.finance_customers where id = pg_temp.c('T')::uuid) = 'T-DEBT-0001'
  and (select profile_id from public.finance_customers where id = pg_temp.c('T')::uuid) is null
  and pg_temp.row_op(pg_temp.c('TOC')) ->> 'key' = 'fc:' || pg_temp.c('T') and pg_temp.num(pg_temp.row_fc(pg_temp.c('T')), 'outstanding') = 10000
  and (select count(*) from jsonb_array_elements(public.ar_debtor_overview()) x where x ->> 'opening_customer_id' = pg_temp.c('TOC')) = 1
  and pg_temp.row_fc(pg_temp.c('T')) ->> 'kind' = 'store'
  and exists (select 1 from public.finance_events where entity_id = pg_temp.c('T')::uuid and action = 'customer.opening_link'), pg_temp.c('lk'));
select pg_temp.err_like('L3 the same central customer cannot take a second opening customer', format('select public.ar_link_opening_customer(%L, %L)', pg_temp.c('TOC2'), pg_temp.c('T')), 'LINK_TAKEN%');
select pg_temp.err_like('L4 changing an existing link needs a reason', format('select public.ar_link_opening_customer(%L, %L)', pg_temp.c('TOC'), pg_temp.c('U')), 'REASON_REQUIRED%');
select pg_temp.err_like('L5 removing a link needs a reason', format('select public.ar_link_opening_customer(%L, null)', pg_temp.c('TOC')), 'REASON_REQUIRED%');

-- credit terms
select pg_temp.err_like('C0 a central customer starts without credit: a credit invoice (30 days) is refused',
  format('select public.finance_create_invoice(%L, 5000, current_date, current_date + 30, ''t credit'', null)', pg_temp.c('T')), 'CREDIT_NOT_ALLOWED%');
select pg_temp.chk('C0b nothing was written by the refused invoice', (select count(*) from public.finance_invoices where customer_id = pg_temp.c('T')::uuid) = 0);
select pg_temp.put('payNow', (public.finance_create_invoice(pg_temp.c('U')::uuid, 100, current_date, current_date, 'pay now', null)).id::text);
select pg_temp.chk('C1 a pay-now invoice (due today) is not a credit sale: allowed for a customer without credit',
  pg_temp.c('payNow') is not null and pg_temp.num(pg_temp.row_fc(pg_temp.c('U')), 'outstanding') = 100);
select pg_temp.as_user(pg_temp.c('A'));
select pg_temp.err_like('T0 a clerk cannot change credit terms', format('select public.ar_set_credit_terms(%L, true, 20000, 30, ''active'', null, ''test'')', pg_temp.c('T')), '%not allowed%');
select pg_temp.as_user(pg_temp.c('S'));
select pg_temp.err_like('T1 a reason is required', format('select public.ar_set_credit_terms(%L, true, 20000, 30, ''active'', null, '' '')', pg_temp.c('T')), 'REASON_REQUIRED%');
select pg_temp.err_like('T2 a negative limit is refused', format('select public.ar_set_credit_terms(%L, true, -1, 30, ''active'', null, ''test'')', pg_temp.c('T')), 'INVALID_CREDIT_LIMIT%');
select pg_temp.err_like('T3 terms over 365 days are refused', format('select public.ar_set_credit_terms(%L, true, 100, 400, ''active'', null, ''test'')', pg_temp.c('T')), 'INVALID_CREDIT_DAYS%');
select pg_temp.put('ct', public.ar_set_credit_terms(pg_temp.c('T')::uuid, true, 20000, 30, 'active', 'ลูกค้าประจำ', 'owner agreed')::text);
select pg_temp.chk('T4 credit allowed, limit 20,000, 30 days: available = 20,000 - 10,000 opening; the change is logged with before/after and reason',
  (pg_temp.c('ct')::jsonb ->> 'credit_allowed')::boolean and pg_temp.num(pg_temp.c('ct')::jsonb, 'available_credit') = 10000
  and (pg_temp.c('ct')::jsonb ->> 'credit_note') = 'ลูกค้าประจำ'
  and exists (select 1 from public.finance_events where entity_id = pg_temp.c('T')::uuid and action = 'credit.terms'
     and detail -> 'before' ->> 'allowed' = 'false' and detail -> 'after' ->> 'limit' = '20000' and detail ->> 'reason' = 'owner agreed'), pg_temp.c('ct'));
select pg_temp.put('ev0', (select count(*) from public.finance_events where action = 'credit.terms')::text);
select public.ar_set_credit_terms(pg_temp.c('T')::uuid, true, 20000, 30, 'active', 'ลูกค้าประจำ', null);
select pg_temp.chk('T5 saving the same terms again changes and logs nothing (no reason needed)', (select count(*) from public.finance_events where action = 'credit.terms')::text = pg_temp.c('ev0'));

-- Scenario 4: opening 10,000 + credit sale 5,000 - payment 3,000 = 12,000
select pg_temp.put('inv1', row_to_json(public.finance_create_invoice(pg_temp.c('T')::uuid, 5000, current_date, current_date + 30, 'credit sale', 'T-DEBT-SALE-1'))::text);
select pg_temp.chk('S4a a credit sale of 5,000 within the terms: receivable 15,000, available 5,000',
  pg_temp.num(pg_temp.row_fc(pg_temp.c('T')), 'outstanding') = 15000 and pg_temp.num(pg_temp.row_fc(pg_temp.c('T')), 'credit_sales') = 5000
  and pg_temp.num(pg_temp.row_fc(pg_temp.c('T')), 'available_credit') = 5000, pg_temp.row_fc(pg_temp.c('T'))::text);
select pg_temp.put('pay1', public.finance_receive_payment(pg_temp.c('T')::uuid, 'cash', 3000, now(), null, null, 'counter test',
  jsonb_build_array(jsonb_build_object('invoice', pg_temp.c('inv1')::jsonb ->> 'id', 'amount', 3000)), 't-ar-debt-pay-0001', true)::text);
select pg_temp.chk('S4b scenario 4: 10,000 + 5,000 - 3,000 = 12,000 (payments 3,000, invoice partly paid)',
  pg_temp.num(pg_temp.row_fc(pg_temp.c('T')), 'outstanding') = 12000 and pg_temp.num(pg_temp.row_fc(pg_temp.c('T')), 'payments') = 3000
  and pg_temp.num(pg_temp.row_fc(pg_temp.c('T')), 'central_outstanding') = 2000 and pg_temp.num(pg_temp.row_fc(pg_temp.c('T')), 'opening_left') = 10000,
  pg_temp.row_fc(pg_temp.c('T'))::text || ' / ' || pg_temp.c('pay1'));
select pg_temp.put('rc1', (select count(*) from public.finance_receipts)::text);
select pg_temp.put('pay1b', public.finance_receive_payment(pg_temp.c('T')::uuid, 'cash', 3000, now(), null, null, 'counter test',
  jsonb_build_array(jsonb_build_object('invoice', pg_temp.c('inv1')::jsonb ->> 'id', 'amount', 3000)), 't-ar-debt-pay-0001', true)::text);
select pg_temp.chk('D1 the same payment sent twice (same key) is recorded once: still 12,000 owed, no new receipt',
  (pg_temp.c('pay1b')::jsonb ->> 'replay')::boolean and pg_temp.num(pg_temp.row_fc(pg_temp.c('T')), 'outstanding') = 12000
  and (select count(*) from public.finance_receipts)::text = pg_temp.c('rc1'), pg_temp.c('pay1b'));

-- credit limit
select pg_temp.err_like('C2 a credit sale that would pass the limit is refused (12,000 + 9,000 > 20,000)',
  format('select public.finance_create_invoice(%L, 9000, current_date, current_date + 30, ''too much'', null)', pg_temp.c('T')), 'CREDIT_LIMIT%');
select pg_temp.as_user(pg_temp.c('A'));
select pg_temp.err_like('C3 a clerk cannot approve it outside the terms', format('select public.finance_create_invoice(%L, 9000, current_date, current_date + 30, ''too much'', null, ''owner said yes'')', pg_temp.c('T')), 'CREDIT_OVERRIDE_DENIED%');
select pg_temp.chk('C3b a clerk may still issue a sale within the terms',
  (public.finance_create_invoice(pg_temp.c('T')::uuid, 100, current_date, current_date + 30, 'small', null)).amount = 100);
select pg_temp.as_user(pg_temp.c('S'));
select pg_temp.err_like('C4 a manager approval needs a real reason', format('select public.finance_create_invoice(%L, 9000, current_date, current_date + 30, ''too much'', null, ''ok'')', pg_temp.c('T')), 'REASON_REQUIRED%');
select pg_temp.put('inv2', row_to_json(public.finance_create_invoice(pg_temp.c('T')::uuid, 9000, current_date, current_date + 30, 'big order', null, 'owner approved by phone'))::text);
select pg_temp.chk('C5 a manager approves it with a reason: issued, logged as credit.override, the row shows over the limit',
  (pg_temp.c('inv2')::jsonb ->> 'amount')::numeric = 9000
  and exists (select 1 from public.finance_events where entity_id = pg_temp.c('T')::uuid and action = 'credit.override' and detail ->> 'reason' = 'owner approved by phone' and detail ->> 'problem' like 'CREDIT_LIMIT%')
  and (pg_temp.row_fc(pg_temp.c('T')) ->> 'over_limit')::boolean and pg_temp.num(pg_temp.row_fc(pg_temp.c('T')), 'outstanding') = 21100
  and pg_temp.num(pg_temp.row_fc(pg_temp.c('T')), 'available_credit') = -1100, pg_temp.row_fc(pg_temp.c('T'))::text);
select public.ar_set_credit_terms(pg_temp.c('T')::uuid, true, null, 30, 'suspended', null, 'late payer');
select pg_temp.err_like('C6 suspended credit: even a small credit sale is refused', format('select public.finance_create_invoice(%L, 10, current_date, current_date + 7, ''x'', null)', pg_temp.c('T')), 'CREDIT_SUSPENDED%');
select public.ar_set_credit_terms(pg_temp.c('T')::uuid, true, null, 30, 'active', null, 'paid up again');
select pg_temp.chk('C7 no limit (empty): any credit sale fits, available credit is not shown',
  (public.finance_create_invoice(pg_temp.c('T')::uuid, 50000, current_date, current_date + 30, 'no limit', null)).amount = 50000
  and pg_temp.row_fc(pg_temp.c('T')) ->> 'available_credit' is null and not (pg_temp.row_fc(pg_temp.c('T')) ->> 'over_limit')::boolean);

-- Scenarios 2 and 1 on the opening part: partial, then full
select pg_temp.put('op1', public.ar_receive_payment(pg_temp.c('TOC')::uuid, 2000, 'cash', current_date, null, 'test partial', null, 't-ar-debt-op-0001', null, pg_temp.c('OY')::uuid)::text);
select pg_temp.chk('S2 partial payment of 2,000 on the opening debt: opening left 8,000, total down by 2,000',
  pg_temp.num(pg_temp.row_fc(pg_temp.c('T')), 'opening_left') = 8000 and pg_temp.num(pg_temp.row_fc(pg_temp.c('T')), 'outstanding') = 71100 - 2000
  and pg_temp.num(pg_temp.row_fc(pg_temp.c('T')), 'payments') = 5000 and pg_temp.row_fc(pg_temp.c('T')) ->> 'last_payment_date' = current_date::text, pg_temp.row_fc(pg_temp.c('T'))::text);
select public.ar_receive_payment(pg_temp.c('TOC')::uuid, 2000, 'cash', current_date, null, 'test partial', null, 't-ar-debt-op-0001', null, pg_temp.c('OY')::uuid);
select pg_temp.chk('D2 the same opening payment sent twice (same key) is counted once',
  pg_temp.num(pg_temp.row_fc(pg_temp.c('T')), 'opening_left') = 8000 and (select count(*) from public.ar_receipts)::int = pg_temp.c('n_arr')::int + 1);
select public.ar_receive_payment(pg_temp.c('TOC')::uuid, 8000, 'cash', current_date, null, 'test full', null, 't-ar-debt-op-0002', null, pg_temp.c('OY')::uuid);
select pg_temp.chk('S1a the rest of the opening debt paid in full: opening left 0', pg_temp.num(pg_temp.row_fc(pg_temp.c('T')), 'opening_left') = 0);
-- settle every central invoice of T
select pg_temp.put('open', (select jsonb_agg(jsonb_build_object('invoice', x ->> 'id', 'amount', (x ->> 'available')::numeric)) from jsonb_array_elements(public.finance_customer_open_invoices(pg_temp.c('T')::uuid) -> 'invoices') x)::text);
select public.finance_receive_payment(pg_temp.c('T')::uuid, 'cash', (select sum((x ->> 'amount')::numeric) from jsonb_array_elements(pg_temp.c('open')::jsonb) x), now(), null, null, 'counter test',
  pg_temp.c('open')::jsonb, 't-ar-debt-pay-0002', true);
select pg_temp.chk('S1b everything paid: owes 0 (sales 64,100 = payments 64,100 + 10,000 opening paid)',
  pg_temp.num(pg_temp.row_fc(pg_temp.c('T')), 'outstanding') = 0 and pg_temp.num(pg_temp.row_fc(pg_temp.c('T')), 'credit_sales') = 64100
  and pg_temp.num(pg_temp.row_fc(pg_temp.c('T')), 'payments') = 74100, pg_temp.row_fc(pg_temp.c('T'))::text);
select pg_temp.chk('S5 a credit customer with nothing owed stays credit-eligible (and stays in the list, with 0)',
  (pg_temp.row_fc(pg_temp.c('T')) ->> 'credit_allowed')::boolean and pg_temp.row_fc(pg_temp.c('T')) ->> 'credit_status' = 'active');

-- statement
select pg_temp.put('h', public.ar_debtor_history(pg_temp.c('T')::uuid)::text);
select pg_temp.chk('H1 the statement lists the opening item, the invoices and both kinds of payment, and ends at 0',
  pg_temp.hist_sum(pg_temp.c('T'), null) = 0
  and exists (select 1 from jsonb_array_elements(pg_temp.c('h')::jsonb) x where x ->> 'kind' = 'opening' and (x ->> 'debit')::numeric = 10000)
  and (select count(*) from jsonb_array_elements(pg_temp.c('h')::jsonb) x where x ->> 'kind' = 'invoice') = 4
  and (select count(*) from jsonb_array_elements(pg_temp.c('h')::jsonb) x where x ->> 'kind' = 'opening_receipt') = 2
  and (select count(*) from jsonb_array_elements(pg_temp.c('h')::jsonb) x where x ->> 'kind' = 'payment') >= 2, left(pg_temp.c('h'), 300));
select pg_temp.chk('H2 the statement of an opening customer not linked yet works with the opening id only',
  pg_temp.hist_sum(null, pg_temp.c('TOC2')) = 500 and pg_temp.num(pg_temp.row_op(pg_temp.c('TOC2')), 'outstanding') = 500);

-- link history kept when relinking / unlinking
select public.ar_link_opening_customer(pg_temp.c('TOC')::uuid, null, false, null, 'wrong person');
select pg_temp.chk('L6 unlinking keeps every document where it was: the opening row is back on its own, the central row keeps its invoices; logged',
  pg_temp.row_op(pg_temp.c('TOC')) ->> 'key' = 'op:' || pg_temp.c('TOC') and pg_temp.num(pg_temp.row_op(pg_temp.c('TOC')), 'opening_received') = 10000
  and pg_temp.num(pg_temp.row_fc(pg_temp.c('T')), 'credit_sales') = 64100 and pg_temp.num(pg_temp.row_fc(pg_temp.c('T')), 'opening_balance') = 0
  and exists (select 1 from public.finance_events where action = 'customer.opening_unlink' and detail ->> 'reason' = 'wrong person'));
select public.ar_link_opening_customer(pg_temp.c('TOC')::uuid, pg_temp.c('T')::uuid);
select pg_temp.chk('L7 linked again: one row, same totals as before', pg_temp.num(pg_temp.row_fc(pg_temp.c('T')), 'opening_balance') = 10000 and pg_temp.num(pg_temp.row_fc(pg_temp.c('T')), 'outstanding') = 0);

-- ---------------------------------------------------------------- real data untouched by the reads
select pg_temp.chk('Z1 the real customers keep their figures (the run added only the test customers)',
  (select sum((x ->> 'outstanding')::numeric) from jsonb_array_elements(public.ar_debtor_overview()) x where x ->> 'code' not like 'T-%') = pg_temp.c('open_left')::numeric + pg_temp.c('central_owing')::numeric);

do $$ declare r text; begin
  select string_agg(case when ok then 'ok   ' else 'FAIL ' end || test || coalesce(' [' || detail || ']', ''), E'\n' order by n) into r from t_res;
  raise exception E'AR_DEBTORS_TESTS % of % passed\n%', (select count(*) filter (where ok) from t_res), (select count(*) from t_res), r;
end $$;
