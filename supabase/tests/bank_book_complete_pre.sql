-- Before 20261202100000 (first file of scripts/run-bank-book-sql-tests.sh and of the rollback proof): what the book and the queue are now.
create temp table t_pre_bal as select bank_account_id, balance from public.finance_bank_balances;
create temp table t_pre_n as select count(*) n_txn from public.finance_bank_transactions;
create temp table t_pre_q as select md5(string_agg(to_jsonb(q)::text, '|' order by id)) fp, count(*) n from public.finance_gl_queue q;
grant select on t_pre_bal, t_pre_n, t_pre_q to authenticated, anon;
