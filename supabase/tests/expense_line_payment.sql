-- Tests for 20261219110000_expense_line_payment.sql, run after the migration in ONE transaction that always rolls back (scripts/run-expense-payment-sql-tests.sh).
-- Real data: S = a real SUPER_ADMIN (expense admin), E = a real USER given the employee role for the test, a real expense category with an account,
-- the real active bank accounts (two) and the real active cash wallets (two). Everything written, every bank / cash movement included, disappears
-- with the rollback; nothing is sent.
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
-- save one line with the new 18-argument form (today, no VAT, no account); p_id null = a new line
create or replace function pg_temp.save18(p_id text, p_desc text, p_amount numeric, p_method text, p_bank text, p_wallet text, p_bill text) returns public.expense_claims language sql as $$
  select public.expense_save(p_id::uuid, (now() at time zone 'Asia/Bangkok')::date, pg_temp.c('cat')::uuid, p_desc, p_amount, 'none', p_method, 'Test shop', null, 'T-PAY-1', null, null,
    p_bank::uuid, p_wallet::uuid, null, null, null, p_bill::uuid) $$;
create or replace function pg_temp.save17(p_desc text, p_amount numeric, p_wallet text) returns public.expense_claims language sql as $$
  select public.expense_save(null, (now() at time zone 'Asia/Bangkok')::date, pg_temp.c('cat')::uuid, p_desc, p_amount, 'none', 'cash', 'Test shop', null, 'T-PAY-1', null, null,
    null, p_wallet::uuid, null, null, null) $$;
create or replace function pg_temp.line(p_id text) returns text language sql as $$
  select payment_method || '/' || coalesce(bank_account_id::text, '-') || '/' || coalesce(cash_wallet_id::text, '-') || '/' || amount_paid::text from public.expense_claims where id = p_id::uuid $$;
create or replace function pg_temp.bank_bal(p text) returns numeric language sql as $$ select coalesce((select balance from public.finance_bank_balances where bank_account_id = p::uuid), 0) $$;
create or replace function pg_temp.cash_bal(p text) returns numeric language sql as $$ select coalesce((select balance from public.finance_cash_balances where cash_wallet_id = p::uuid), 0) $$;
grant execute on all functions in schema pg_temp to authenticated, anon;

select pg_temp.put('S', (select id::text from public.profiles where role = 'SUPER_ADMIN' and status = 'active' order by created_at limit 1));
select pg_temp.put('E', (select id::text from public.profiles p where role = 'USER' and status = 'active' and not exists (select 1 from public.expense_staff_roles r where r.user_id = p.id)
                           and not exists (select 1 from public.finance_staff_roles r where r.user_id = p.id) and not exists (select 1 from public.finance_customers c where c.profile_id = p.id) order by created_at limit 1));
select pg_temp.put('cat', (select id::text from public.expense_categories where active and treatment = 'expense' and account_code is not null order by sort limit 1));
select pg_temp.put('bank1', (select id::text from public.finance_bank_accounts where active order by code limit 1));
select pg_temp.put('bank2', (select id::text from public.finance_bank_accounts where active order by code offset 1 limit 1));
select pg_temp.put('cash1', (select id::text from public.finance_cash_wallets where active order by code limit 1));
select pg_temp.put('cash2', (select id::text from public.finance_cash_wallets where active order by code offset 1 limit 1));
select pg_temp.chk('F0 fixtures: admin, employee, an expense category, two active banks, two active cash wallets', (select count(*) from t_ctx where v is not null) = 7,
  (select string_agg(k || '=' || coalesce(v, 'NULL'), ',') from t_ctx));
select pg_temp.put('claims_fp', (select md5(string_agg(to_jsonb(c)::text, '|' order by id)) from public.expense_claims c));
select pg_temp.put('bank_txn_fp', (select md5(coalesce(string_agg(to_jsonb(t)::text, '|' order by id), '')) from public.finance_bank_transactions t));
select pg_temp.put('cash_txn_fp', (select md5(coalesce(string_agg(to_jsonb(t)::text, '|' order by id), '')) from public.finance_cash_transactions t));
select pg_temp.put('b1_0', pg_temp.bank_bal(pg_temp.c('bank1'))::text);
select pg_temp.put('b2_0', pg_temp.bank_bal(pg_temp.c('bank2'))::text);
select pg_temp.put('c1_0', pg_temp.cash_bal(pg_temp.c('cash1'))::text);
select pg_temp.put('c2_0', pg_temp.cash_bal(pg_temp.c('cash2'))::text);
select pg_temp.put('bill', gen_random_uuid()::text);

-- ================================================================================================ M. what the migration did
select pg_temp.chk('M1 six expense_save versions (11, 13, 14, 16, 17 and the new 18 arguments)',
  (select array_agg(pronargs order by pronargs) from pg_proc where proname = 'expense_save' and pronamespace = 'public'::regnamespace) = array[11, 13, 14, 16, 17, 18]::smallint[]);
select pg_temp.chk('M2 no 18-argument parameter has a default (the 14-, 16- and 17-argument calls stay unambiguous)',
  (select pronargdefaults from pg_proc where proname = 'expense_save' and pronamespace = 'public'::regnamespace and pronargs = 18) = 0);
select pg_temp.chk('M3 signed-in users may call the new save, expense_set_bill and the flag; anon may not',
  has_function_privilege('authenticated', 'public.expense_save(uuid, date, uuid, text, numeric, text, text, text, text, text, text, text, uuid, uuid, numeric, numeric, text, uuid)', 'execute')
  and not has_function_privilege('anon', 'public.expense_save(uuid, date, uuid, text, numeric, text, text, text, text, text, text, text, uuid, uuid, numeric, numeric, text, uuid)', 'execute')
  and has_function_privilege('authenticated', 'public.expense_set_bill(uuid[], uuid)', 'execute') and not has_function_privilege('anon', 'public.expense_set_bill(uuid[], uuid)', 'execute')
  and has_function_privilege('authenticated', 'public.expense_line_payment_enabled()', 'execute') and not has_function_privilege('anon', 'public.expense_line_payment_enabled()', 'execute'));
select pg_temp.chk('M4 the flag says yes', public.expense_line_payment_enabled());
select pg_temp.chk('M5 bill_id exists and is empty on every existing line', (select count(*) from public.expense_claims where bill_id is not null) = 0);

-- ================================================================================================ V. every line names a real source of money
select pg_temp.as_user(pg_temp.c('S'));
select pg_temp.err_like('V1 cash without a cash wallet is refused (the business has wallets)', 'select pg_temp.save18(null, ''Test cash no wallet'', 10, ''cash'', null, null, null)', 'EXP_CASH_REQUIRED%');
select pg_temp.err_like('V2 a bank transfer without a bank account is refused', 'select pg_temp.save18(null, ''Test bank no account'', 10, ''bank_transfer'', null, null, null)', '%Choose the bank account%');
select pg_temp.err_like('V3 a bank account that does not exist (or is closed) is refused', format('select pg_temp.save18(null, ''Test bank unknown'', 10, ''bank_transfer'', %L, null, null)', gen_random_uuid()), '%active bank account%');
select pg_temp.err_like('V4 a cash wallet that does not exist (or is closed) is refused', format('select pg_temp.save18(null, ''Test cash unknown'', 10, ''cash'', null, %L, null)', gen_random_uuid()), 'EXP_CASH_INACTIVE%');
select pg_temp.put('v5', (select (pg_temp.save18(null, 'Test bank also wallet', 10, 'bank_transfer', pg_temp.c('bank1'), pg_temp.c('cash1'), null)).id::text));
select pg_temp.chk('V5 a bank line never keeps a cash wallet (one source per line)', pg_temp.line(pg_temp.c('v5')) = 'bank_transfer/' || pg_temp.c('bank1') || '/-/10.00', pg_temp.line(pg_temp.c('v5')));
select pg_temp.put('v6', (select (pg_temp.save18(null, 'Test card', 10, 'card', null, null, null)).id::text));
select pg_temp.chk('V6 card is unchanged (no bank or wallet asked)', pg_temp.line(pg_temp.c('v6')) = 'card/-/-/10.00');
select pg_temp.put('v7', (select (pg_temp.save17('Test old 17-arg cash', 10, null)).id::text));
select pg_temp.chk('V7 the 17-argument save (the app live today) still accepts cash on hand: nothing breaks before the new app is published', pg_temp.c('v7') is not null);

-- ================================================================================================ B. one bill, several sources
select pg_temp.put('l1', (select (pg_temp.save18(null, 'Test office supplies', 2500, 'bank_transfer', pg_temp.c('bank1'), null, pg_temp.c('bill'))).id::text));
select pg_temp.put('l2', (select (pg_temp.save18(null, 'Test transportation', 500, 'cash', null, pg_temp.c('cash1'), pg_temp.c('bill'))).id::text));
select pg_temp.put('l3', (select (pg_temp.save18(null, 'Test raw materials', 8000, 'qr', pg_temp.c('bank2'), null, pg_temp.c('bill'))).id::text));
select pg_temp.put('l4', (select (pg_temp.save18(null, 'Test meals', 300, 'cash', null, pg_temp.c('cash2'), pg_temp.c('bill'))).id::text));
select pg_temp.put('l5', (select (pg_temp.save18(null, 'Test more supplies', 100, 'bank_transfer', pg_temp.c('bank1'), null, pg_temp.c('bill'))).id::text));
select pg_temp.chk('B1 each line keeps its own way of paying and its own account',
  pg_temp.line(pg_temp.c('l1')) = 'bank_transfer/' || pg_temp.c('bank1') || '/-/2500.00' and pg_temp.line(pg_temp.c('l2')) = 'cash/-/' || pg_temp.c('cash1') || '/500.00'
  and pg_temp.line(pg_temp.c('l3')) = 'qr/' || pg_temp.c('bank2') || '/-/8000.00' and pg_temp.line(pg_temp.c('l4')) = 'cash/-/' || pg_temp.c('cash2') || '/300.00',
  pg_temp.line(pg_temp.c('l1')) || ' | ' || pg_temp.line(pg_temp.c('l2')) || ' | ' || pg_temp.line(pg_temp.c('l3')) || ' | ' || pg_temp.line(pg_temp.c('l4')));
select pg_temp.chk('B2 all five lines belong to the same bill, total 11,400', (select count(*) = 5 and sum(amount_paid) = 11400 from public.expense_claims where bill_id = pg_temp.c('bill')::uuid));
select pg_temp.put('b3', pg_temp.line((pg_temp.save18(pg_temp.c('l2'), 'Test transportation', 500, 'cash', null, pg_temp.c('cash2'), pg_temp.c('bill'))).id::text));
select pg_temp.chk('B3 changing the wallet of one line changes only that line',
  pg_temp.c('b3') = 'cash/-/' || pg_temp.c('cash2') || '/500.00' and pg_temp.line(pg_temp.c('l1')) = 'bank_transfer/' || pg_temp.c('bank1') || '/-/2500.00'
  and pg_temp.line(pg_temp.c('l4')) = 'cash/-/' || pg_temp.c('cash2') || '/300.00');
select pg_temp.put('b4', pg_temp.line((pg_temp.save18(pg_temp.c('l2'), 'Test transportation', 500, 'cash', null, pg_temp.c('cash1'), null)).id::text));
select pg_temp.chk('B4 a save without a bill keeps the bill the line has (and the wallet change back is saved)',
  pg_temp.c('b4') = 'cash/-/' || pg_temp.c('cash1') || '/500.00' and (select bill_id from public.expense_claims where id = pg_temp.c('l2')::uuid) = pg_temp.c('bill')::uuid);
select pg_temp.chk('B5 the audit log records the way of paying of every save', (select count(*) from public.expense_events where expense_id = pg_temp.c('l2')::uuid and action in ('created', 'edited')) = 3);

-- ================================================================================================ S. expense_set_bill (older lines into a bill, without saving them again)
select pg_temp.put('s_bill', gen_random_uuid()::text);
select pg_temp.put('s1', (public.expense_set_bill(array[pg_temp.c('v7'), pg_temp.c('l1')]::uuid[], pg_temp.c('s_bill')::uuid))::text);
select pg_temp.chk('S1 only a line without a bill is put into it (a line already in a bill keeps its bill)',
  pg_temp.c('s1') = '1' and (select bill_id from public.expense_claims where id = pg_temp.c('v7')::uuid) = pg_temp.c('s_bill')::uuid
  and (select bill_id from public.expense_claims where id = pg_temp.c('l1')::uuid) = pg_temp.c('bill')::uuid);
select pg_temp.chk('S2 nothing else of that line changed (no new audit entry, still a draft)',
  (select status = 'draft' and amount_paid = 10 from public.expense_claims where id = pg_temp.c('v7')::uuid)
  and (select count(*) from public.expense_events where expense_id = pg_temp.c('v7')::uuid) = 1);
select pg_temp.err_like('S3 a bill is required', format('select public.expense_set_bill(array[%L]::uuid[], null)', pg_temp.c('v5')), 'EXP_BILL_REQUIRED%');
select pg_temp.as_user(pg_temp.c('S'));
select public.expense_set_role(pg_temp.c('E')::uuid, 'employee');
select pg_temp.as_user(pg_temp.c('E'));
select pg_temp.put('s4', (public.expense_set_bill(array[pg_temp.c('v5')]::uuid[], gen_random_uuid()))::text);
select pg_temp.chk('S4 nobody can move someone else''s line into a bill', pg_temp.c('s4') = '0' and (select bill_id from public.expense_claims where id = pg_temp.c('v5')::uuid) is null);
select pg_temp.as_user(pg_temp.c('S'));

-- ================================================================================================ P. posting moves each account by its own lines
select pg_temp.put('post1', (public.expense_post_bulk(array[pg_temp.c('l1'), pg_temp.c('l2'), pg_temp.c('l3'), pg_temp.c('l4'), pg_temp.c('l5')]::uuid[], 'test-pay-batch-1'))::text);
select pg_temp.chk('P1 all five lines posted', (select count(*) from public.expense_claims where bill_id = pg_temp.c('bill')::uuid and status = 'posted') = 5, pg_temp.c('post1'));
select pg_temp.chk('P2 bank 1 went down by its two lines (2,500 + 100), bank 2 by 8,000',
  pg_temp.bank_bal(pg_temp.c('bank1')) = pg_temp.c('b1_0')::numeric - 2600 and pg_temp.bank_bal(pg_temp.c('bank2')) = pg_temp.c('b2_0')::numeric - 8000,
  pg_temp.bank_bal(pg_temp.c('bank1'))::text || ' / ' || pg_temp.bank_bal(pg_temp.c('bank2'))::text);
select pg_temp.chk('P3 wallet 1 went down by 500, wallet 2 by 300',
  pg_temp.cash_bal(pg_temp.c('cash1')) = pg_temp.c('c1_0')::numeric - 500 and pg_temp.cash_bal(pg_temp.c('cash2')) = pg_temp.c('c2_0')::numeric - 300);
select pg_temp.chk('P4 one book movement per line, each traced to its line and its expense number',
  (select count(*) from public.finance_bank_transactions t join public.expense_claims c on c.id = t.ref_id where c.bill_id = pg_temp.c('bill')::uuid and t.txn_type = 'EXPENSE' and t.ref_no = c.expense_no) = 3
  and (select count(*) from public.finance_cash_transactions t join public.expense_claims c on c.id = t.ref_id where c.bill_id = pg_temp.c('bill')::uuid and t.txn_type = 'EXPENSE' and t.ref_no = c.expense_no) = 2);
select pg_temp.chk('P5 the money out of all books equals the bill total (11,400)',
  (select sum(t.amount) from public.finance_bank_transactions t join public.expense_claims c on c.id = t.ref_id where c.bill_id = pg_temp.c('bill')::uuid)
  + (select sum(t.amount) from public.finance_cash_transactions t join public.expense_claims c on c.id = t.ref_id where c.bill_id = pg_temp.c('bill')::uuid) = 11400);
select pg_temp.chk('P6 each journal credits the account the line was paid from',
  (select bool_and(case when c.payment_method = 'cash' then (q.plan -> -1 ->> 'cash_wallet_id') = c.cash_wallet_id::text else (q.plan -> -1 ->> 'bank_account_id') = c.bank_account_id::text end)
     from public.expense_claims c join public.finance_gl_queue q on q.id = c.gl_queue_id where c.bill_id = pg_temp.c('bill')::uuid));
select pg_temp.put('post2', (public.expense_post_bulk(array[pg_temp.c('l1'), pg_temp.c('l2'), pg_temp.c('l3'), pg_temp.c('l4'), pg_temp.c('l5')]::uuid[], 'test-pay-batch-2'))::text);
select pg_temp.chk('P7 confirming the same bill again moves nothing twice',
  pg_temp.bank_bal(pg_temp.c('bank1')) = pg_temp.c('b1_0')::numeric - 2600 and pg_temp.bank_bal(pg_temp.c('bank2')) = pg_temp.c('b2_0')::numeric - 8000
  and pg_temp.cash_bal(pg_temp.c('cash1')) = pg_temp.c('c1_0')::numeric - 500 and pg_temp.cash_bal(pg_temp.c('cash2')) = pg_temp.c('c2_0')::numeric - 300
  and (select count(*) from public.finance_gl_queue q join public.expense_claims c on c.id = q.ref_id where c.bill_id = pg_temp.c('bill')::uuid and q.event_type = 'EXPENSE_PAYMENT') = 5,
  pg_temp.c('post2'));
select pg_temp.err_like('P8 a posted line cannot be moved to another account', format('select pg_temp.save18(%L, ''Test raw materials'', 8000, ''qr'', %L, null, %L)', pg_temp.c('l3'), pg_temp.c('bank1'), pg_temp.c('bill')), '%Only drafts and rejected%');

-- ================================================================================================ R. reversal and cancel
select public.expense_reverse(pg_temp.c('l3')::uuid, 'Test reversal of a bank line');
select public.expense_reverse(pg_temp.c('l4')::uuid, 'Test reversal of a cash line');
select pg_temp.chk('R1 reversing a bank line gives its money back to that bank only; a cash line to that wallet only',
  pg_temp.bank_bal(pg_temp.c('bank2')) = pg_temp.c('b2_0')::numeric and pg_temp.cash_bal(pg_temp.c('cash2')) = pg_temp.c('c2_0')::numeric
  and pg_temp.bank_bal(pg_temp.c('bank1')) = pg_temp.c('b1_0')::numeric - 2600 and pg_temp.cash_bal(pg_temp.c('cash1')) = pg_temp.c('c1_0')::numeric - 500);
select pg_temp.err_like('R2 reversing it again is refused', format('select public.expense_reverse(%L, ''Test reversal twice'')', pg_temp.c('l3')), 'EXP_ALREADY_REVERSED%');
select pg_temp.put('r3_bank', (select count(*)::text from public.finance_bank_transactions));
select public.expense_cancel(pg_temp.c('v5')::uuid, 'Test cancel draft');
select pg_temp.chk('R3 cancelling a draft line moves no book', (select count(*)::text from public.finance_bank_transactions) = pg_temp.c('r3_bank'));

-- ================================================================================================ Z. nothing real moved
select pg_temp.chk('Z1 the real expense lines are unchanged', (select md5(string_agg(to_jsonb(c)::text, '|' order by id)) from public.expense_claims c where description not like 'Test %')
  is not distinct from pg_temp.c('claims_fp'));
select pg_temp.chk('Z2 the real bank and cash movements are unchanged',
  (select md5(coalesce(string_agg(to_jsonb(t)::text, '|' order by id), '')) from public.finance_bank_transactions t where not exists (select 1 from public.expense_claims c where c.id = t.ref_id and c.description like 'Test %'))
    is not distinct from pg_temp.c('bank_txn_fp')
  and (select md5(coalesce(string_agg(to_jsonb(t)::text, '|' order by id), '')) from public.finance_cash_transactions t where not exists (select 1 from public.expense_claims c where c.id = t.ref_id and c.description like 'Test %'))
    is not distinct from pg_temp.c('cash_txn_fp'));

do $$ declare r text; begin
  select string_agg(case when ok then 'ok   ' else 'FAIL ' end || test || coalesce(' [' || detail || ']', ''), E'\n' order by n) into r from t_res;
  raise exception E'EXPENSE_PAYMENT_TESTS % of % passed\n%', (select count(*) filter (where ok) from t_res), (select count(*) from t_res), r;
end $$;
