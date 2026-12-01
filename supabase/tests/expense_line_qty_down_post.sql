-- After 20261201100000 and its rollback in ONE transaction that always rolls back (scripts/run-expense-qty-down-proof.sh): the columns and the
-- 16-argument expense_save are gone, the 14-argument one is the 20261130110000 version again (it no longer touches a quantity), the cash wallet stays.
do $$ declare r text := ''; begin
  if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'expense_claims' and column_name in ('quantity', 'unit_price')) then r := r || 'columns left; '; end if;
  if (select count(*) from pg_proc where proname = 'expense_save' and pronamespace = 'public'::regnamespace) <> 3 then r := r || 'expense_save versions; '; end if;
  if pg_get_functiondef('public.expense_save(uuid, date, uuid, text, numeric, text, text, text, text, text, text, text, uuid, uuid)'::regprocedure) ilike '%quantity%' then r := r || '14-argument version not restored; '; end if;
  if pg_get_functiondef('public.expense_save(uuid, date, uuid, text, numeric, text, text, text, text, text, text, text, uuid, uuid)'::regprocedure) not ilike '%cash_wallet_id%' then r := r || 'cash wallet lost; '; end if;
  if not has_function_privilege('authenticated', 'public.expense_save(uuid, date, uuid, text, numeric, text, text, text, text, text, text, text, uuid, uuid)', 'execute') then r := r || 'grant lost; '; end if;
  raise exception E'EXPENSE_QTY_DOWN_PROOF %', case when r = '' then 'OK: rollback leaves the database as before the migration' else 'FAILED: ' || r end;
end $$;
