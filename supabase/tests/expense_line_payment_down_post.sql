-- After 20261219110000 and its rollback, in ONE transaction that always rolls back (scripts/run-expense-payment-down-proof.sh): the functions are as before.
do $$ declare v smallint[]; f int; begin
  select array_agg(pronargs order by pronargs) into v from pg_proc where proname = 'expense_save' and pronamespace = 'public'::regnamespace;
  select count(*) into f from pg_proc where proname in ('expense_line_payment_enabled', 'expense_set_bill') and pronamespace = 'public'::regnamespace;
  raise exception E'EXPENSE_PAYMENT_DOWN_PROOF %', case when v = array[11, 13, 14, 16, 17]::smallint[] and f = 0 then 'OK: expense_save versions ' || v::text || ', new functions gone' else 'FAIL: ' || v::text || ' functions=' || f end;
end $$;
