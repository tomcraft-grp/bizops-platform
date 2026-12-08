// Client side of the Telegram order notifications (migration 20261204100000_telegram_notifications.sql, Edge Functions tg-webhook / tg-dispatch).
// Thin wrappers over the database functions; the database decides who may do what (staff read, SUPER_ADMIN changes) and never returns the token.
import { supabase } from './supabase';
import { t, type Lang } from './i18n';

export type TgEvent = 'order_new' | 'slip_new' | 'order_status' | 'payment_issue' | 'preorder' | 'preorder_staff';
export interface TgSettings {
  enabled: boolean;
  group: { name: string | null; bound_at: string } | null;
  group_left_at: string | null;
  events: Record<TgEvent, boolean>;
  token_set: boolean; token_set_at: string | null;
  bot_username: string | null; webhook_set_at: string | null;
  can_edit: boolean;
  my_links: { tg_user_id: string; display_name: string | null; linked_at: string }[];
  links: { profile_id: string; name: string; tg_name: string | null; linked_at: string; tg_user_id: string }[] | null;
}
export interface TgOutboxEntry {
  id: string; event: TgEvent | 'preorder' | 'report'; order_id: string | null; order_no: string | null; target_type: 'group' | 'user';
  status: 'queued' | 'sending' | 'sent' | 'failed' | 'dead' | 'skipped'; attempts: number; last_error: string | null; created_at: string; sent_at: string | null;
}
export interface TgCheck { ok: boolean; name?: string | null; username?: string | null; webhook_ok?: boolean; pending?: number; error?: string | null }

function must<T>(r: { data: T | null; error: { message: string } | null }, what: string): T {
  if (r.error) throw new Error(`${what}: ${r.error.message}`);
  return r.data as T;
}
async function invoke(op: 'test' | 'setup'): Promise<TgCheck> {
  const { data, error } = await supabase.functions.invoke('tg-dispatch', { body: { op } });
  if (error) {
    let detail = error.message;
    try { const b = await (error as { context?: Response }).context?.json(); if (b?.error) detail = b.error; } catch { /* keep the generic message */ }
    return { ok: false, error: detail };
  }
  return data as TgCheck;
}

export const telegram = {
  async settings(): Promise<TgSettings> { return must(await supabase.rpc('tg_admin_settings'), 'Telegram settings'); },
  async save(patch: Partial<Pick<TgSettings, 'enabled' | 'events'>>): Promise<TgSettings> { return must(await supabase.rpc('tg_admin_save_settings', { p_patch: patch }), 'Save Telegram settings'); },
  async setToken(token: string): Promise<void> { must(await supabase.rpc('tg_admin_set_token', { p_token: token }), 'Save the bot token'); },
  async linkCode(kind: 'staff' | 'group'): Promise<{ code: string; expires_at: string }> { return must(await supabase.rpc('tg_link_code', { p_kind: kind }), 'Telegram code'); },
  async unlink(tgUserId: string): Promise<void> { must(await supabase.rpc('tg_unlink_account', { p_tg_user: tgUserId }), 'Unlink Telegram'); },
  async outbox(filter: 'all' | 'failed'): Promise<TgOutboxEntry[]> { return must(await supabase.rpc('tg_admin_outbox', { p_filter: filter, p_limit: 100 }), 'Telegram delivery log') ?? []; },
  async resend(id: string): Promise<void> { must(await supabase.rpc('tg_admin_resend', { p_id: id }), 'Send again'); },
  /** getMe + setWebhook: the bot answers this platform from now on */
  connect: () => invoke('setup'),
  test: () => invoke('test'),
};

/** A token from @BotFather: digits, a colon, 30-60 letters, digits, _ or - (checked again by the database). */
export const validToken = (s: string) => /^[0-9]{5,15}:[A-Za-z0-9_-]{30,60}$/.test(s.trim());
/** The link that opens a private chat with the bot and sends the code (Telegram's /start parameter). */
export const linkUrl = (bot: string | null, code: string) => (bot && /^[A-Za-z0-9_]{5,64}$/.test(bot) ? `https://t.me/${bot}?start=${code}` : null);

const NOT_READY = 'Save the bot token and bind the admin group before switching Telegram on.';
const ONLY_SUPER = 'Only a SUPER_ADMIN can change this.';
const BAD_TOKEN = 'This does not look like a bot token from @BotFather.';
export function tgErrorText(lang: Lang, e: unknown): string {
  const raw = e instanceof Error ? e.message : String(e);
  if (/TG_NOT_READY/.test(raw)) return t(lang, NOT_READY);
  if (/INVALID_TOKEN/.test(raw)) return t(lang, BAD_TOKEN);
  if (/not allowed/i.test(raw)) return t(lang, ONLY_SUPER);
  return raw;
}
export const isTgMissing = (message: string) => /schema cache|does not exist|Could not find the function/i.test(message);
