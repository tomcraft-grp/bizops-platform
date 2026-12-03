// Supabase Edge Function: the Telegram bot webhook (card buttons, link codes, the bot leaving the admin group).
//   1. checks X-Telegram-Bot-Api-Secret-Token against the secret in Vault (set on the bot by "Connect" on the Settings page, through tg-dispatch),
//   2. drops updates already handled (tg_update_seen: Telegram redelivers until it gets 200),
//   3. hands each card tap to tg_act, which acts AS the linked staff member through the existing order and finance functions (their role checks, locks and
//      audit rows apply unchanged), and answers in the chat.
// It writes ONLY through the RPCs tg_update_seen / tg_redeem_code / tg_group_left / tg_group_moved / tg_act (service role).
// Deploy (callers are Telegram's servers, not signed-in users; the secret token is the credential):
//   supabase functions deploy tg-webhook --no-verify-jwt --project-ref hlvravynjalculvplrxc
import { createClient } from 'npm:@supabase/supabase-js@2.49.1';
import { telegramClient } from '../_shared/telegram.ts';
import type { ActResult } from '../_shared/lineCards.ts';
import { handleWebhook } from './handler.ts';

const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false, autoRefreshToken: false } });

Deno.serve(async (req) => {
  const { data: cred } = await admin.rpc('tg_credentials_internal');
  const c = (cred ?? {}) as { token?: string | null; webhook_secret?: string | null; group_chat_id?: string | null; app_url?: string | null };
  const tg = telegramClient(c.token ?? '', (url, init) => fetch(url, init));
  return handleWebhook(req, {
    webhookSecret: async () => c.webhook_secret ?? null,
    async seen(updateId) {
      const { data, error } = await admin.rpc('tg_update_seen', { p_update_id: updateId });
      if (error) throw new Error(error.message);
      return data === true;
    },
    boundGroup: async () => c.group_chat_id ?? null,
    appUrl: async () => c.app_url ?? 'https://tomcraft-grp.github.io/bizops-platform/',
    async cardOrder(card) {
      const { data } = await admin.from('tg_outbox').select('order_id').eq('id', card).maybeSingle();
      return (data?.order_id as string | undefined) ?? null;
    },
    async redeem(tgUser, name, code, chat) {
      const { data, error } = await admin.rpc('tg_redeem_code', { p_tg_user: tgUser, p_display_name: name, p_code: code, p_chat: chat });
      if (error) throw new Error(error.message);
      return data as { result: string; name?: string };
    },
    async groupLeft(chat) { await admin.rpc('tg_group_left', { p_chat: chat }); },
    async groupMoved(oldChat, newChat) { await admin.rpc('tg_group_moved', { p_old: oldChat, p_new: newChat }); },
    async act(a) {
      const { data, error } = await admin.rpc('tg_act', { p_tg_user: a.tgUser, p_action: a.action, p_card: a.card, p_reason: a.reason });
      if (error) throw new Error(error.message);
      return data as ActResult;
    },
    send: (chat, m, replyTo) => tg.send(chat, m, replyTo),
    answer: (id, text, alert) => tg.answer(id, text, alert),
    clearButtons: (chat, id) => tg.clearButtons(chat, id),
    log: (m) => console.error(m),
  });
});
