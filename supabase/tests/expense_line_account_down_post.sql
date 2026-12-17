-- After 20261218120000 and its rollback, in ONE transaction that always rolls back (scripts/run-expense-account-down-proof.sh): the database is as before.
do $$ declare v smallint[]; f int; begin
  select array_agg(pronargs order by pronargs) into v from pg_proc where proname = 'expense_save' and pronamespace = 'public'::regnamespace;
  select count(*) into f from pg_proc where proname = 'expense_line_account_enabled' and pronamespace = 'public'::regnamespace;
  raise exception E'EXPENSE_ACCOUNT_DOWN_PROOF %', case when v = array[11, 13, 14, 16]::smallint[] and f = 0 then 'OK: expense_save versions ' || v::text || ', flag gone' else 'FAIL: ' || v::text || ' flag=' || f end;
end $$;
