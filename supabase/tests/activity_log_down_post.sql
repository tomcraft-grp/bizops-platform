-- After 20261208100000_activity_log.sql and then its rollback, in ONE transaction that always rolls back: everything is back as before.
do $$ declare r text := ''; begin
  if to_regclass('public.settings_changes') is not null then r := r || 'FAIL settings_changes still there' || E'\n'; end if;
  if to_regprocedure('public.activity_feed(timestamptz, timestamptz, text, uuid, text, jsonb, integer)') is not null then r := r || 'FAIL activity_feed still there' || E'\n'; end if;
  if to_regprocedure('public.activity_note(text)') is not null then r := r || 'FAIL activity_note still there' || E'\n'; end if;
  if exists (select 1 from pg_trigger where tgname = 'settings_change_log') then r := r || 'FAIL a trigger is left' || E'\n'; end if;
  if not exists (select 1 from pg_policies where tablename = 'auth_audit_logs' and policyname = 'authenticated can write audit logs') then r := r || 'FAIL the old insert policy is not back' || E'\n'; end if;
  if not has_table_privilege('authenticated', 'public.auth_audit_logs', 'INSERT') then r := r || 'FAIL the old grant is not back' || E'\n'; end if;
  raise exception E'ACTIVITY_LOG_DOWN_TESTS %', case when r = '' then 'all back as before' else E'\n' || r end;
end $$;
