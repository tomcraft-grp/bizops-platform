-- After the migration, a device movement and the rollback: the functions are gone, the wallet is back at its opening 500, and the book adds up.
do $$ declare r text := ''; begin
  if exists (select 1 from pg_proc where pronamespace = 'public'::regnamespace and proname in ('finance_cash_device_move', 'finance_cash_device_reverse')) then r := r || 'functions left; '; end if;
  if (select balance from public.finance_cash_balances where cash_wallet_id = (select id from t_w)) <> 500 then r := r || 'wallet not back at 500; '; end if;
  if exists (select 1 from public.finance_cash_balances b where b.balance <> coalesce((select sum(case direction when 'in' then amount else -amount end) from public.finance_cash_transactions t where t.cash_wallet_id = b.cash_wallet_id), 0)) then r := r || 'book does not add up; '; end if;
  raise exception E'CASH_BOOK_DOWN_PROOF %', case when r = '' then 'OK: the wallet is back at its opening balance, functions gone' else 'FAILED: ' || r end;
end $$;
