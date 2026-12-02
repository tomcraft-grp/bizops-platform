-- Rollback proof, step 1 (BEFORE the migration): remember the live function body and its access.
create temp table t_live as select md5(prosrc) as src, proacl::text as acl from pg_proc where oid = 'public.finance_submit_evidence(uuid, text, text, text, numeric, timestamp with time zone, text, text, uuid)'::regprocedure;
