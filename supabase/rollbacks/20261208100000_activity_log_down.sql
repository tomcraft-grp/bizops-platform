-- Rollback of 20261208100000_activity_log.sql. DELETES the settings history recorded since (export it first if it matters: select * from public.settings_changes).
-- Restores the old direct-insert path to auth_audit_logs. Then delete version 20261208100000 from supabase_migrations.schema_migrations.
drop function if exists public.activity_feed(timestamptz, timestamptz, text, uuid, text, jsonb, integer);
drop function if exists public.activity_note(text);
do $$
declare t text;
begin
  foreach t in array array['shop_settings', 'finance_settings', 'expense_settings', 'line_settings', 'tg_settings', 'preorder_settings', 'rw_settings',
                           'rw_redeem_settings', 'rw_transfer_settings', 'doc_number_settings', 'finance_bank_accounts', 'finance_cash_wallets',
                           'finance_payment_accounts'] loop
    execute format('drop trigger if exists settings_change_log on public.%I', t);
  end loop;
end $$;
drop function if exists public.settings_change_log();
drop table if exists public.settings_changes;
drop function if exists public.settings_changes_append_only();
drop index if exists public.auth_audit_logs_created_idx;
grant insert on public.auth_audit_logs to authenticated;
create policy "authenticated can write audit logs" on public.auth_audit_logs as permissive for insert to authenticated with check ((actor_id = auth.uid()));
