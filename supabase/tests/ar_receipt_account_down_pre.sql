-- Down proof for 20261218100000_ar_receipt_account.sql, part 1 (after the migration): note the books, post receipts into a wallet and a bank.
create temp table t_res (n serial, test text, ok boolean, detail text);
create temp table t_ctx (k text primary key, v text);
create or replace function pg_temp.chk(p_test text, p_ok boolean, p_detail text default null) returns void language sql as $$ insert into t_res (test, ok, detail) values (p_test, coalesce(p_ok, false), p_detail) $$;
create or replace function pg_temp.c(k text) returns text language sql as $$ select v from t_ctx where t_ctx.k = $1 $$;
create or replace function pg_temp.put(k text, v text) returns void language sql as $$ insert into t_ctx values (k, v) on conflict (k) do update set v = excluded.v $$;
create or replace function pg_temp.bbal(p_b text) returns numeric language sql as $$ select coalesce((select balance from public.finance_bank_balances where bank_account_id = p_b::uuid), 0) $$;
select pg_temp.put('SCB', (select id::text from public.finance_bank_accounts where code = 'SCB'));
select pg_temp.put('scb0', pg_temp.bbal(pg_temp.c('SCB'))::text);
select pg_temp.put('C', (select customer_id::text from public.ar_customer_balances where balance_total >= 1000 order by balance_total desc limit 1));
select set_config('request.jwt.claims', json_build_object('sub', (select id from public.profiles where role = 'SUPER_ADMIN' and status = 'active' order by created_at limit 1), 'role', 'authenticated')::text, true);
select public.ar_receive_payment(pg_temp.c('C')::uuid, 120, 'cash', current_date, null, null, null, 't-ar-dn-0001', null, (select id from public.finance_cash_wallets where code = 'CASH_OY'));
select public.ar_receive_payment(pg_temp.c('C')::uuid, 80, 'transfer', current_date, null, null, null, 't-ar-dn-0002', pg_temp.c('SCB')::uuid, null);
select pg_temp.chk('D0 receipts moved SCB (+80) and ออย (+120)', pg_temp.bbal(pg_temp.c('SCB')) = pg_temp.c('scb0')::numeric + 80
  and (select balance from public.finance_cash_balances b join public.finance_cash_wallets w on w.id = b.cash_wallet_id where w.code = 'CASH_OY') = 120);
