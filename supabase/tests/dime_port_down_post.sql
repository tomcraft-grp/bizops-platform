-- After 20261219100000_dime_port.sql and its rollback in ONE transaction that always rolls back (scripts/run-dime-port-down-proof.sh):
-- nothing of DIME PORT is left.
do $$ declare t int; f int; begin
  select count(*) into t from information_schema.tables where table_schema = 'public' and table_name like 'dp\_%';
  select count(*) into f from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname like 'dp\_%';
  raise exception E'DIME_PORT_DOWN_PROOF tables left: %, functions left: % (both must be 0)', t, f;
end $$;
