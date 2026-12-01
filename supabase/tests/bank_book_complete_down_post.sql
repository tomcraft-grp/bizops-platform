-- After bank_book_complete_pre.sql, 20261202100000 and its rollback, in ONE transaction that always rolls back (scripts/run-bank-book-down-proof.sh):
-- the trigger and the new functions are gone, and every bank balance is what it was before the migration (the history keeps both sides).
do $$ declare r text := ''; begin
  if exists (select 1 from pg_trigger where tgname = 'finance_gl_queue_bank') then r := r || 'trigger left; '; end if;
  if exists (select 1 from pg_proc where pronamespace = 'public'::regnamespace and proname in ('finance_bank_from_queue', 'finance_gl_queue_bank_trg', 'finance_bank_device_move', 'finance_bank_device_reverse', 'finance_bank_book_check')) then r := r || 'functions left; '; end if;
  if exists (select 1 from t_pre_bal p join public.finance_bank_balances b using (bank_account_id) where b.balance <> p.balance) then r := r || 'balances differ; '; end if;
  if exists (select 1 from public.finance_bank_balances b where b.balance <> coalesce((select sum(case direction when 'in' then amount else -amount end) from public.finance_bank_transactions t where t.bank_account_id = b.bank_account_id), 0)) then r := r || 'book does not add up; '; end if;
  if (select md5(string_agg(to_jsonb(q)::text, '|' order by id)) from public.finance_gl_queue q) is distinct from (select fp from t_pre_q) then r := r || 'queue changed; '; end if;
  raise exception E'BANK_BOOK_DOWN_PROOF %', case when r = '' then 'OK: balances as before the migration, trigger and functions gone' else 'FAILED: ' || r end;
end $$;
