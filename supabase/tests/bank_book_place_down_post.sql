-- After the migration, a placing and the rollback: the function is gone, the guard refuses a plan change again (even with the old flag),
-- the check is back to its old shape, the money placed stays in SCB and every book adds up.
do $$ declare r text := ''; m text := ''; begin
  if exists (select 1 from pg_proc where pronamespace = 'public'::regnamespace and proname = 'finance_bank_book_place') then r := r || 'function left; '; end if;
  perform set_config('finance.bank_place', (select q::text from t_p), true);
  begin
    update public.finance_gl_queue set plan = jsonb_set(plan, '{0,note}', '"x"') where id = (select q from t_p);
    r := r || 'guard lets a plan change through; ';
  exception when others then m := sqlerrm; end;
  if m not ilike '%cannot be changed%' then r := r || 'guard error is ' || m || '; '; end if;
  if exists (select 1 from jsonb_array_elements(public.finance_bank_book_check()) x where x ? 'event_date') then r := r || 'check not restored; '; end if;
  if (select balance from public.finance_bank_balances b join public.finance_bank_accounts a on a.id = b.bank_account_id where a.code = 'SCB') <> (select scb0 + 430 from t_p) then r := r || 'SCB moved; '; end if;
  if exists (select 1 from public.finance_bank_balances b where b.balance <> coalesce((select sum(case direction when 'in' then amount else -amount end) from public.finance_bank_transactions t where t.bank_account_id = b.bank_account_id), 0)) then r := r || 'book does not add up; '; end if;
  raise exception E'BANK_PLACE_DOWN_PROOF %', case when r = '' then 'OK: function gone, guard and check as before, placed money kept, books add up' else 'FAILED: ' || r end;
end $$;
