-- Tests for 20261130110000_cash_wallet_ledger.sql, run after the migration in ONE transaction that always rolls back (scripts/run-cash-wallet-sql-tests.sh).
-- Real data: S = a real SUPER_ADMIN (finance manager, expense admin), E = a real USER given the employee role for the test, A = a real customer profile,
-- the shop's real SCB account and a real expense category. Two wallets are created here. Everything written disappears with the rollback.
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
create or replace function pg_temp.cbal(p_w text) returns numeric language sql as $$ select balance from public.finance_cash_balances where cash_wallet_id = p_w::uuid $$;
create or replace function pg_temp.bbal(p_b text) returns numeric language sql as $$ select balance from public.finance_bank_balances where bank_account_id = p_b::uuid $$;
-- save a claim as the current user with the new 14-argument form: today, no VAT
create or replace function pg_temp.save(p_desc text, p_amount numeric, p_method text, p_bank text, p_wallet text) returns text language sql as $$
  select (public.expense_save(null, (now() at time zone 'Asia/Bangkok')::date, pg_temp.c('cat')::uuid, p_desc, p_amount, 'none', p_method, null, null, null, null, null, p_bank::uuid, p_wallet::uuid)).id::text $$;
grant execute on all functions in schema pg_temp to authenticated, anon;

select pg_temp.put('S', (select id::text from public.profiles where role = 'SUPER_ADMIN' and status = 'active' order by created_at limit 1));
select pg_temp.put('E', (select id::text from public.profiles p where role = 'USER' and status = 'active' and not exists (select 1 from public.expense_staff_roles r where r.user_id = p.id)
                           and not exists (select 1 from public.finance_staff_roles r where r.user_id = p.id) and not exists (select 1 from public.finance_customers c where c.profile_id = p.id) order by created_at limit 1));
select pg_temp.put('A', (select c.profile_id::text from public.finance_customers c join public.profiles p on p.id = c.profile_id where p.status = 'active' and p.role = 'USER' order by c.created_at limit 1));
select pg_temp.put('SCB', (select id::text from public.finance_bank_accounts where code = 'SCB' and active));
select pg_temp.put('cat', (select id::text from public.expense_categories where active and treatment = 'expense' and account_code is not null order by sort limit 1));
select pg_temp.chk('F0 fixtures: admin, employee, customer, SCB, an expense category', (select count(*) from t_ctx where v is not null) = 5, (select string_agg(k || '=' || coalesce(v, 'NULL'), ',') from t_ctx));
select pg_temp.put('q0', (select count(*)::text from public.finance_gl_queue));
select pg_temp.put('scb0', pg_temp.bbal(pg_temp.c('SCB'))::text);
select pg_temp.put('claims_fp', (select md5(string_agg(to_jsonb(c)::text, '|' order by id)) from public.expense_claims c));

-- ================================================================================================ M. what the migration did
select pg_temp.chk('M1 an empty cash ledger, a zero balance row for every existing wallet', (select count(*) from public.finance_cash_transactions) = 0
  and (select count(*) from public.finance_cash_balances) = (select count(*) from public.finance_cash_wallets));
select pg_temp.chk('M1b real expense claims untouched (no wallet, no cash movement)', not exists (select 1 from public.expense_claims where cash_wallet_id is not null or cash_txn_id is not null));
select pg_temp.chk('M2 three expense_save versions (11, 13, 14 arguments) for old and new app builds', (select count(*) from pg_proc where proname = 'expense_save' and pronamespace = 'public'::regnamespace) = 3);
select pg_temp.chk('M3 internal writers are not callable by signed-in users or anon',
  not has_function_privilege('authenticated', 'public.finance_cash_apply(uuid, text, text, numeric, date, text, uuid, text, text, uuid, uuid, text)', 'execute')
  and not has_function_privilege('anon', 'public.finance_cash_apply(uuid, text, text, numeric, date, text, uuid, text, text, uuid, uuid, text)', 'execute')
  and not has_function_privilege('authenticated', 'public.expense_post_one(uuid)', 'execute')
  and not has_function_privilege('anon', 'public.finance_cash_overview()', 'execute') and not has_function_privilege('anon', 'public.expense_cash_options()', 'execute'));

-- ================================================================================================ W. wallets, opening, adjustment
select pg_temp.as_user(pg_temp.c('S'));
select public.expense_set_role(pg_temp.c('E')::uuid, 'employee');
select pg_temp.put('W1', (select (public.finance_cash_wallet_save('{"code":"TCASH1","name":"Test shop cash","gl_account_code":"1100"}'::jsonb)).id::text));
select pg_temp.put('W2', (select (public.finance_cash_wallet_save('{"code":"TCASH2","name":"Test delivery cash","gl_account_code":"1101"}'::jsonb)).id::text));
select pg_temp.chk('W1 a new wallet gets its zero balance row at once', pg_temp.cbal(pg_temp.c('W1')) = 0 and pg_temp.cbal(pg_temp.c('W2')) = 0);
select pg_temp.chk('W2 opening balance 5,000', ((public.finance_cash_opening(pg_temp.c('W1')::uuid, 5000, (now() at time zone 'Asia/Bangkok')::date, null)) ->> 'balance_after')::numeric = 5000);
select pg_temp.err_like('W2b a second opening balance is refused', format('select public.finance_cash_opening(%L, 100, current_date, null)', pg_temp.c('W1')), 'CASH_HAS_OPENING%');
select pg_temp.err_like('W2c a future opening date is refused', format('select public.finance_cash_opening(%L, 100, current_date + 5, null)', pg_temp.c('W2')), '%future%');
select pg_temp.err_like('W3 an adjustment needs a reason of 10+ characters', format('select public.finance_cash_adjust(%L, ''out'', 50, ''short'', ''key-adj-0001'')', pg_temp.c('W1')), 'REASON_TOO_SHORT%');
select pg_temp.chk('W3b a cash count 50 short: out 50', ((public.finance_cash_adjust(pg_temp.c('W1')::uuid, 'out', 50, 'Counted 4,950 at closing', 'key-adj-0001')) ->> 'balance_after')::numeric = 4950);
select pg_temp.chk('W3c the same request key twice moves the money once', ((public.finance_cash_adjust(pg_temp.c('W1')::uuid, 'out', 50, 'Counted 4,950 at closing', 'key-adj-0001')) ->> 'balance_after')::numeric = 4950
  and pg_temp.cbal(pg_temp.c('W1')) = 4950 and (select count(*) from public.finance_cash_transactions where cash_wallet_id = pg_temp.c('W1')::uuid) = 2);
select pg_temp.chk('W3d opening and adjustment are in the audit log', (select count(*) from public.finance_events where entity_id = pg_temp.c('W1')::uuid and action in ('cash.opening', 'cash.adjust')) = 2);
select pg_temp.err_like('W4 a movement is never changed', format('update public.finance_cash_transactions set amount = 1 where cash_wallet_id = %L', pg_temp.c('W1')), '%never changed%');
select pg_temp.err_like('W4b a balance never moves by hand', format('update public.finance_cash_balances set balance = 999999 where cash_wallet_id = %L', pg_temp.c('W1')), '%only change through a cash movement%');
select pg_temp.as_user(pg_temp.c('E'));
select pg_temp.err_like('W5 an employee cannot set an opening balance', format('select public.finance_cash_opening(%L, 100, current_date, null)', pg_temp.c('W2')), '%not allowed%');
select pg_temp.err_like('W5b nor adjust', format('select public.finance_cash_adjust(%L, ''in'', 100, ''found extra money'', ''key-adj-0002'')', pg_temp.c('W2')), '%not allowed%');
select pg_temp.err_like('W5c nor see the balances', 'select public.finance_cash_overview()', '%not allowed%');
select pg_temp.chk('W5d but sees the active wallets to choose from (no balance)', (public.expense_cash_options())::text ilike '%TCASH1%' and (public.expense_cash_options())::text not ilike '%balance%');
set local role authenticated; select pg_temp.as_user(pg_temp.c('A'));
select pg_temp.chk('W6 a customer reads no cash movement and no cash balance', not exists (select 1 from public.finance_cash_transactions) and not exists (select 1 from public.finance_cash_balances));
reset role;

-- ================================================================================================ X. a cash expense paid from a wallet
select pg_temp.as_user(pg_temp.c('E'));
select pg_temp.put('c1', pg_temp.save('Test ice for the shop', 300, 'cash', null, pg_temp.c('W1')));
select pg_temp.put('c2', pg_temp.save('Test cash without a wallet', 120, 'cash', null, null));
select pg_temp.put('c3', pg_temp.save('Test transfer', 700, 'bank_transfer', pg_temp.c('SCB'), pg_temp.c('W1')));
select pg_temp.chk('X1 the wallet is kept on the cash expense; a transfer never keeps a wallet',
  (select cash_wallet_id::text from public.expense_claims where id = pg_temp.c('c1')::uuid) = pg_temp.c('W1') and (select cash_wallet_id from public.expense_claims where id = pg_temp.c('c3')::uuid) is null);
select pg_temp.chk('X1b an old app build (13 arguments) keeps the wallet while it stays a cash expense',
  (public.expense_save(pg_temp.c('c1')::uuid, (now() at time zone 'Asia/Bangkok')::date, pg_temp.c('cat')::uuid, 'Test ice for the shop', 300, 'none', 'cash', null, null, null, null, null, null)).cash_wallet_id::text = pg_temp.c('W1'));
select pg_temp.as_user(pg_temp.c('S'));
select pg_temp.chk('X2 the preview names the wallet with its balance and the money going out',
  (public.expense_post_preview(array[pg_temp.c('c1'), pg_temp.c('c2'), pg_temp.c('c3')]::uuid[]) -> 'by_cash') @> jsonb_build_array(jsonb_build_object('code', 'TCASH1', 'n', 1, 'out', 300, 'balance', 4950)));
select pg_temp.put('post', (public.expense_post_bulk(array[pg_temp.c('c1'), pg_temp.c('c2'), pg_temp.c('c3')]::uuid[], 'test-batch')::text));
select pg_temp.chk('X3 all three posted', jsonb_array_length((pg_temp.c('post')::jsonb) -> 'posted') = 3, pg_temp.c('post'));
select pg_temp.chk('X3b the wallet went down by 300', pg_temp.cbal(pg_temp.c('W1')) = 4650);
select pg_temp.chk('X3c the movement points at the expense and its journal',
  exists (select 1 from public.finance_cash_transactions t join public.expense_claims c on c.cash_txn_id = t.id where c.id = pg_temp.c('c1')::uuid and t.txn_type = 'EXPENSE' and t.direction = 'out' and t.amount = 300
          and t.ref_id = c.id and t.ref_no = c.expense_no and t.gl_queue_id = c.gl_queue_id and t.balance_before = 4950 and t.balance_after = 4650));
select pg_temp.chk('X3d the journal credits the wallet''s own ledger account 1100 and names the wallet',
  (select plan from public.finance_gl_queue q join public.expense_claims c on c.gl_queue_id = q.id where c.id = pg_temp.c('c1')::uuid)
    @> jsonb_build_array(jsonb_build_object('side', 'cr', 'role', '1100', 'amount', 300, 'cash_wallet_id', pg_temp.c('W1'))));
select pg_temp.chk('X4 a cash expense without a wallet posts exactly as before: role cash, no cash movement',
  (select plan from public.finance_gl_queue q join public.expense_claims c on c.gl_queue_id = q.id where c.id = pg_temp.c('c2')::uuid) @> jsonb_build_array(jsonb_build_object('side', 'cr', 'role', 'cash', 'amount', 120))
  and (select cash_txn_id from public.expense_claims where id = pg_temp.c('c2')::uuid) is null);
select pg_temp.chk('X5 the transfer still moves SCB and not the wallet', pg_temp.bbal(pg_temp.c('SCB')) = pg_temp.c('scb0')::numeric - 700
  and (select cash_txn_id from public.expense_claims where id = pg_temp.c('c3')::uuid) is null
  and (select plan from public.finance_gl_queue q join public.expense_claims c on c.gl_queue_id = q.id where c.id = pg_temp.c('c3')::uuid) @> jsonb_build_array(jsonb_build_object('role', 'bank', 'bank_account_id', pg_temp.c('SCB'))));
select pg_temp.chk('X6 posting again changes nothing (no second deduction)',
  (public.expense_post_bulk(array[pg_temp.c('c1')]::uuid[], 'test-batch-2') -> 'skipped' -> 0 ->> 'result') = 'already_posted' and pg_temp.cbal(pg_temp.c('W1')) = 4650);
select pg_temp.chk('X7 the overview: balance equals the ledger, the expense total is shown',
  (select (x ->> 'balance')::numeric = (x ->> 'ledger')::numeric and (x ->> 'expense_out')::numeric = 300 and (x ->> 'has_opening')::boolean from jsonb_array_elements(public.finance_cash_overview()) x where x ->> 'code' = 'TCASH1'));
select pg_temp.chk('X7b the wallet ledger lists 3 movements, newest first, with the expense',
  (select (l ->> 'total')::int = 3 and l -> 'items' -> 0 ->> 'txn_type' = 'EXPENSE' and l -> 'items' -> 0 -> 'expense' ->> 'description' = 'Test ice for the shop' from (select public.finance_cash_ledger(pg_temp.c('W1')::uuid) l) z));

-- ================================================================================================ R. reversal puts the money back
select pg_temp.chk('R1 reversing the cash expense puts 300 back with a reversal row', ((public.expense_reverse(pg_temp.c('c1')::uuid, 'Wrong shop: test')) ->> 'cash_back')::numeric = 300
  and pg_temp.cbal(pg_temp.c('W1')) = 4950);
select pg_temp.chk('R1b the reversal points at the original, the original is untouched',
  exists (select 1 from public.finance_cash_transactions r join public.finance_cash_transactions o on o.id = r.reversal_of where r.txn_type = 'EXPENSE_REVERSAL' and r.direction = 'in' and r.amount = 300
          and o.ref_id = pg_temp.c('c1')::uuid and o.txn_type = 'EXPENSE' and o.amount = 300));
select pg_temp.err_like('R1c a second reversal is refused', format('select public.expense_reverse(%L, ''again test'')', pg_temp.c('c1')), 'EXP_ALREADY_REVERSED%');
select pg_temp.chk('R1d the transfer reversal still gives SCB its money back', ((public.expense_reverse(pg_temp.c('c3')::uuid, 'Wrong account: test')) ->> 'bank_back')::numeric = 700
  and pg_temp.bbal(pg_temp.c('SCB')) = pg_temp.c('scb0')::numeric);

-- ================================================================================================ I. inactive wallet
select pg_temp.as_user(pg_temp.c('E'));
select pg_temp.put('c4', pg_temp.save('Test later wallet off', 80, 'cash', null, pg_temp.c('W2')));
select pg_temp.as_user(pg_temp.c('S'));
select public.finance_cash_wallet_set(pg_temp.c('W2')::uuid, false, null);
select pg_temp.chk('I1 a wallet switched off after saving: posting reports why, nothing moves',
  ((public.expense_post_bulk(array[pg_temp.c('c4')]::uuid[], 'test-batch-3')) -> 'failed' -> 0 ->> 'code') = 'EXP_CASH_INACTIVE' and pg_temp.cbal(pg_temp.c('W2')) = 0);
select pg_temp.as_user(pg_temp.c('E'));
select pg_temp.err_like('I2 a new expense cannot name a switched-off wallet', format('select pg_temp.save(''x test'', 10, ''cash'', null, %L)', pg_temp.c('W2')), 'EXP_CASH_INACTIVE%');

-- ================================================================================================ Z. nothing else moved
select pg_temp.chk('Z1 the real expense claims are unchanged', (select md5(string_agg(to_jsonb(c)::text, '|' order by id)) from public.expense_claims c
  where description not like 'Test %' and description not like 'x test%') is not distinct from pg_temp.c('claims_fp'));
select pg_temp.chk('Z2 only the test expenses added ledger rows', (select count(*) from public.finance_gl_queue) = pg_temp.c('q0')::int + 3);   -- 3 posted; both reversals voided their pending rows (no new row)

do $$ declare r text; begin
  select string_agg(case when ok then 'ok   ' else 'FAIL ' end || test || coalesce(' [' || detail || ']', ''), E'\n' order by n) into r from t_res;
  raise exception E'CASH_WALLET_TESTS % of % passed\n%', (select count(*) filter (where ok) from t_res), (select count(*) from t_res), r;
end $$;
