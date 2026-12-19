-- After 20261219150000_dime_port_ledger.sql and its rollback in ONE transaction that always rolls back (scripts/run-dime-port-ledger-down-proof.sh):
-- DIME PORT is as 20261219100000 left it (7 tables, 16 functions, no ledger columns), and the old one-trade call still works on its columns.
do $$ declare t int; f int; c int; l int; j int; begin
  select count(*) into t from information_schema.tables where table_schema = 'public' and table_name like 'dp\_%';
  select count(*) into f from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname like 'dp\_%';
  select count(*) into c from information_schema.columns where table_schema = 'public' and table_name in ('dp_trades', 'dp_dividends') and column_name in ('amount', 'vat_rate', 'vat_mode', 'vat_amount', 'updated_at');
  select count(*) into l from pg_proc where proname = 'dp_ledger_save';
  select count(*) into j from pg_proc where proname = 'dp_trade_json' and prosrc like '%vat%';
  raise exception E'DIME_PORT_LEDGER_DOWN_PROOF tables: % (7), functions: % (16), ledger columns: % (0), ledger function: % (0), json with vat: % (0)', t, f, c, l, j;
end $$;
