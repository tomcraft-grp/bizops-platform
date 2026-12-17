// Supabase Edge Function: sends the queued Telegram messages (public.tg_outbox) and serves the Settings page's "Connect" / "Test connection".
//   Called by pg_net from tg_kick() right after a message is queued and every minute by the pg_cron job "tg-dispatch", with the shared secret
//   x-tg-dispatch-secret (Vault: tg_dispatch_secret). A Telegram outage or a wrong token never touches an order: rows retry (1, 2, 5, 15, 60 minutes),
//   end "dead" after 6 attempts and are shown in Settings with a "Send again" button.
// Deploy (pg_net cannot send a user JWT; the shared secret is the credential, and the Settings ops check the caller's JWT themselves):
//   supabase functions deploy tg-dispatch --no-verify-jwt --project-ref hlvravynjalculvplrxc
import { createClient } from 'npm:@supabase/supabase-js@2.49.1';
import { telegramClient } from '../_shared/telegram.ts';
import { handleDispatch, type OutboxRow } from './handler.ts';
import { jwtAal } from '../_shared/aal.ts';

const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false, autoRefreshToken: false } });

Deno.serve(async (req) => {
  const { data: cred } = await admin.rpc('tg_credentials_internal');
  const c = (cred ?? {}) as { token?: string | null; dispatch_secret?: string | null; webhook_secret?: string | null };
  const tg = telegramClient(c.token ?? '', (url, init) => fetch(url, init));
  return handleDispatch(req, {
    secrets: async () => ({ token: c.token ?? null, dispatch: c.dispatch_secret ?? null, webhook: c.webhook_secret ?? null }),
    async claim(limit) {
      const { data, error } = await admin.rpc('tg_claim_outbox', { p_limit: limit });
      if (error) throw new Error(error.message);
      return (data ?? []) as OutboxRow[];
    },
    async complete(id, ok, retryable, error, messageId) {
      const { error: e } = await admin.rpc('tg_complete_outbox', { p_id: id, p_ok: ok, p_retryable: retryable, p_error: error, p_message_id: messageId });
      if (e) console.error('tg_complete_outbox failed: ' + e.message);
    },
    send: (chat, m) => tg.send(chat, m),
    clearButtons: (chat, id) => tg.clearButtons(chat, id),
    getMe: () => tg.getMe(),
    setWebhook: (url, secret) => tg.setWebhook(url, secret),
    webhookInfo: () => tg.webhookInfo(),
    async noteBot(username, webhook) { await admin.rpc('tg_note_bot', { p_username: username, p_webhook: webhook }); },
    async isSuperAdmin(jwt) {
      const { data, error } = await admin.auth.getUser(jwt);
      if (error || !data.user) return false;
      const { data: p } = await admin.from('profiles').select('role, status').eq('id', data.user.id).maybeSingle();
      return p?.role === 'SUPER_ADMIN' && p?.status === 'active' && jwtAal(jwt) === 'aal2';   // two-step sign-in passed (docs/mfa.md)
    },
    webhookUrl: 'https://hlvravynjalculvplrxc.supabase.co/functions/v1/tg-webhook',
  });
});
