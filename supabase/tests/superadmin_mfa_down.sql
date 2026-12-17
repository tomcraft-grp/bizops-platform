-- After 20261217110000_superadmin_mfa.sql and its rollback file, in ONE transaction that always rolls back: nothing of it is left.
do $$ begin
  raise exception E'SUPERADMIN_MFA_DOWN hook_gone=% policy_gone=% functions_gone=%',
    not exists (select 1 from pg_db_role_setting s join pg_roles r on r.oid = s.setrole where r.rolname = 'authenticator'
                and exists (select 1 from unnest(s.setconfig) c where c like 'pgrst.db_pre_request=%')),
    not exists (select 1 from pg_policies where schemaname = 'storage' and policyname = 'super admins need two-step sign-in'),
    to_regprocedure('public.mfa_pre_request()') is null and to_regprocedure('public.mfa_satisfied()') is null;
end $$;
