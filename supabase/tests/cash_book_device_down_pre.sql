-- Rollback proof, step 2 (after the migration): a wallet with an opening balance and a supplier payment written by a device, so the rollback has something to balance.
select set_config('request.jwt.claims', json_build_object('sub', (select id from public.profiles where role = 'SUPER_ADMIN' and status = 'active' order by created_at limit 1), 'role', 'authenticated')::text, true);
create temp table t_w as select (public.finance_cash_wallet_save('{"code":"TCASHD","name":"Test proof cash","gl_account_code":"1100"}'::jsonb)).id as id;
select public.finance_cash_opening((select id from t_w), 500, (now() at time zone 'Asia/Bangkok')::date, null);
select public.finance_cash_device_move((select id from t_w), 'SUPPLIER_PAYMENT', 120, (now() at time zone 'Asia/Bangkok')::date, 'SPY-9', 'test-cash-proof-01', null);
