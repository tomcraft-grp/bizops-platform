-- Rollback proof, step 2 (after the migration): the real PAY-000009 line is put in SCB, so the rollback has something to leave in place.
select set_config('request.jwt.claims', json_build_object('sub', (select id from public.profiles where role = 'SUPER_ADMIN' and status = 'active' order by created_at limit 1), 'role', 'authenticated')::text, true);
create temp table t_p as select (select balance from public.finance_bank_balances b join public.finance_bank_accounts a on a.id = b.bank_account_id where a.code = 'SCB') as scb0,
  (select id from public.finance_gl_queue where ref_no = 'PAY-000009' and event_type = 'BANK_RECEIPT') as q;
select public.finance_bank_book_place((select q from t_p), 1, (select id from public.finance_bank_accounts where code = 'SCB'), 'down proof');
