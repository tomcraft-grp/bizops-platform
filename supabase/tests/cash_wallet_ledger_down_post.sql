-- After 20261130110000 and its rollback in ONE transaction that always rolls back (scripts/run-cash-wallet-down-proof.sh): everything it added is gone,
-- the expense functions are the 20261128160000 ones again (no cash wallet in them), and the financial accounts of 20261130100000 are untouched.
do $$ declare r text := ''; begin
  if to_regclass('public.finance_cash_transactions') is not null or to_regclass('public.finance_cash_balances') is not null then r := r || 'tables left; '; end if;
  if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'expense_claims' and column_name in ('cash_wallet_id', 'cash_txn_id')) then r := r || 'columns left; '; end if;
  if (select count(*) from pg_proc where proname = 'expense_save' and pronamespace = 'public'::regnamespace) <> 2 then r := r || 'expense_save versions; '; end if;
  if exists (select 1 from pg_proc where pronamespace = 'public'::regnamespace and proname in ('finance_cash_apply', 'finance_cash_overview', 'finance_cash_ledger', 'finance_cash_opening', 'finance_cash_adjust', 'expense_cash_options')) then r := r || 'functions left; '; end if;
  if pg_get_functiondef('public.expense_post_one(uuid)'::regprocedure) ilike '%cash_wallet%' or pg_get_functiondef('public.expense_reverse(uuid, text)'::regprocedure) ilike '%cash%txn%' then r := r || 'expense functions not restored; '; end if;
  if to_regclass('public.finance_cash_wallets') is null or not exists (select 1 from pg_proc where proname = 'finance_cash_wallet_save') then r := r || 'financial accounts damaged; '; end if;
  raise exception E'CASH_DOWN_PROOF %', case when r = '' then 'OK: rollback leaves the database as before the migration' else 'FAILED: ' || r end;
end $$;
