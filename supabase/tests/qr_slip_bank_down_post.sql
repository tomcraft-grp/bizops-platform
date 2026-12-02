-- After the migration and the rollback: finance_submit_evidence is exactly the live one again (same body, same access).
do $$ declare r text := ''; begin
  if (select md5(prosrc) from pg_proc where oid = 'public.finance_submit_evidence(uuid, text, text, text, numeric, timestamp with time zone, text, text, uuid)'::regprocedure) is distinct from (select src from t_live) then r := r || 'body differs; '; end if;
  if (select proacl::text from pg_proc where oid = 'public.finance_submit_evidence(uuid, text, text, text, numeric, timestamp with time zone, text, text, uuid)'::regprocedure) is distinct from (select acl from t_live) then r := r || 'access differs; '; end if;
  raise exception E'QR_SLIP_BANK_DOWN_PROOF %', case when r = '' then 'OK: the function is exactly the live one again' else 'FAILED: ' || r end;
end $$;
