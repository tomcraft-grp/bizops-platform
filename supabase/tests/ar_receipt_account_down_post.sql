-- Down proof part 2 (after the rollback file).
select pg_temp.chk('D1 SCB is back to its balance before, by a balancing adjustment (nothing deleted)', pg_temp.bbal(pg_temp.c('SCB'))::text = pg_temp.c('scb0')
  and exists (select 1 from public.finance_bank_transactions where txn_type = 'AR_RECEIPT') and exists (select 1 from public.finance_bank_transactions where idempotency_key like 'ROLLBACK:20261218100000:%'));
select pg_temp.chk('D2 ออย held a movement, so it stays (switched off) with a zero balance; เอก was never used and is gone',
  (select not active from public.finance_cash_wallets where code = 'CASH_OY') and (select balance from public.finance_cash_balances b join public.finance_cash_wallets w on w.id = b.cash_wallet_id where w.code = 'CASH_OY') = 0
  and not exists (select 1 from public.finance_cash_wallets where code = 'CASH_EK'));
select pg_temp.chk('D3 the functions are back to 8 arguments only; ar_receipt_accounts is gone',
  to_regprocedure('public.ar_receive_payment(uuid, numeric, text, date, text, text, jsonb, text, uuid, uuid)') is null
  and to_regprocedure('public.ar_receive_payment(uuid, numeric, text, date, text, text, jsonb, text)') is not null
  and to_regprocedure('public.ar_receipt_accounts()') is null);
select pg_temp.put('r', public.ar_receive_payment(pg_temp.c('C')::uuid, 10, 'cash', current_date, null, null, null, 't-ar-dn-0003')::text);
select pg_temp.chk('D4 the old function posts a cash payment again (no account, no book)', pg_temp.c('r')::jsonb ->> 'receipt_no' is not null
  and not exists (select 1 from public.finance_cash_transactions where ref_id = (pg_temp.c('r')::jsonb ->> 'receipt_id')::uuid));
select pg_temp.chk('D5 balance = sum of the book everywhere',
  not exists (select 1 from public.finance_cash_balances b where b.balance <> coalesce((select sum(case direction when 'in' then amount else -amount end) from public.finance_cash_transactions t where t.cash_wallet_id = b.cash_wallet_id), 0))
  and not exists (select 1 from public.finance_bank_balances b where b.balance <> coalesce((select sum(case direction when 'in' then amount else -amount end) from public.finance_bank_transactions t where t.bank_account_id = b.bank_account_id), 0)));
do $$ declare r text; begin
  select string_agg(case when ok then 'ok   ' else 'FAIL ' end || test || coalesce(' [' || detail || ']', ''), E'\n' order by n) into r from t_res;
  raise exception E'AR_ACCOUNT_DOWN_PROOF % of % passed\n%', (select count(*) filter (where ok) from t_res), (select count(*) from t_res), r;
end $$;
