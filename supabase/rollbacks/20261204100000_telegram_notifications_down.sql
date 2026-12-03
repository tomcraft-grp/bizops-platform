-- Rolls back 20261204100000_telegram_notifications.sql: the minute job, the triggers, every tg_ function and table go; the Telegram secrets are removed from Vault.
-- LINE was never changed, so nothing of LINE is restored. The delivery log of Telegram is lost (it is only a log). Afterwards delete version 20261204100000 from
-- supabase_migrations.schema_migrations, and delete the Edge Functions tg-webhook and tg-dispatch (and the bot's webhook: https://api.telegram.org/bot<token>/deleteWebhook).
do $$ begin if exists (select 1 from cron.job where jobname = 'tg-dispatch') then perform cron.unschedule('tg-dispatch'); end if; end $$;

drop trigger if exists tg_order_new on public.shop_orders;
drop trigger if exists tg_order_status on public.shop_orders;
drop trigger if exists tg_evidence_new on public.finance_payment_evidence;
drop trigger if exists tg_evidence_issue on public.finance_payment_evidence;
drop trigger if exists tg_analysis_issue on public.finance_slip_analysis;
drop trigger if exists tg_preorder_notice on public.preorder_notices;

drop function public.tg_admin_resend(uuid);
drop function public.tg_admin_outbox(text, integer);
drop function public.tg_unlink_account(text);
drop function public.tg_link_code(text);
drop function public.tg_admin_set_token(text);
drop function public.tg_admin_save_settings(jsonb);
drop function public.tg_admin_settings();
drop function public.tg_note_bot(text, boolean);
drop function public.tg_group_moved(text, text);
drop function public.tg_group_left(text);
drop function public.tg_redeem_code(text, text, text, text);
drop function public.tg_update_seen(bigint);
drop function public.tg_credentials_internal();
drop function public.tg_act(text, text, uuid, integer);
drop function public.tg_trg_preorder_notice();
drop function public.tg_trg_analysis();
drop function public.tg_trg_evidence();
drop function public.tg_trg_order_status();
drop function public.tg_trg_order_new();
drop function public.tg_complete_outbox(uuid, boolean, boolean, text, bigint);
drop function public.tg_claim_outbox(integer);
drop trigger if exists tg_outbox_kick on public.tg_outbox;
drop function public.tg_trg_outbox_kick();
drop function public.tg_kick();
drop function public.tg_enqueue(text, uuid, uuid, jsonb, text);
drop function public.tg_person_via(uuid, text);

delete from vault.secrets where name in ('tg_bot_token', 'tg_webhook_secret', 'tg_dispatch_secret');
drop function public.tg_vault_get(text);
drop function public.tg_vault_put(text, text);

drop table public.tg_outbox;
drop table public.tg_updates;
drop table public.tg_code_attempts;
drop table public.tg_bind_codes;
drop table public.tg_staff_links;
drop table public.tg_settings;
