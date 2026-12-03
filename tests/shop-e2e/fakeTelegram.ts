// The Telegram notifications part of the fake backend (Settings → Telegram notifications). It mirrors the CONTRACT of the tg_admin_* functions of
// supabase/migrations/20261204100000_telegram_notifications.sql (tested for real by supabase/tests/telegram_notifications.sql): staff read, a SUPER_ADMIN changes,
// the token is write-only, switching on needs a token and a bound group. It proves the SCREEN, nothing about the database.
// (no parameter properties: Playwright loads this file with Node's strip-only TypeScript)
import type { FakeShop } from './fakeBackend';
import { NOT_HANDLED } from './fakeWallet';

const fail = (message: string): never => { throw Object.assign(new Error(message), {}); };

export class FakeTelegram {
  installed = true;            // false = a database without the Telegram migration
  readOnly = false;            // true = the server says the caller may not change anything (can_edit false), whatever the page's role
  s = {
    enabled: false, group: null as { name: string; bound_at: string } | null, group_left_at: null as string | null,
    events: { order_new: true, slip_new: true, order_status: true, payment_issue: true, preorder: true, preorder_staff: true } as Record<string, boolean>,
    token_set_at: null as string | null, bot_username: null as string | null, webhook_set_at: null as string | null,
    my_links: [] as { tg_user_id: string; display_name: string; linked_at: string }[],
    links: [] as { profile_id: string; name: string; tg_name: string; linked_at: string; tg_user_id: string }[],
  };
  token: string | null = null;
  outbox: Record<string, unknown>[] = [];
  /** the answer of tg-dispatch {op: setup|test} */
  connectAnswer: { ok: boolean; name?: string; username?: string; error?: string | null; webhook_ok?: boolean } = { ok: true, name: 'Tom Orders', username: 'tom_orders_bot', webhook_ok: true };
  ops: string[] = [];
  private shop: FakeShop;
  constructor(shop: FakeShop) { this.shop = shop; }

  private sup() { return !this.readOnly && this.shop.profile.role === 'SUPER_ADMIN'; }
  private needSuper() { if (!this.sup()) fail('You are not allowed to change the Telegram settings'); }
  view() {
    return { enabled: this.s.enabled, group: this.s.group, group_left_at: this.s.group_left_at, events: this.s.events, token_set: !!this.s.token_set_at, token_set_at: this.s.token_set_at,
      bot_username: this.s.bot_username, webhook_set_at: this.s.webhook_set_at, can_edit: this.sup(), my_links: this.s.my_links, links: this.sup() ? this.s.links : null };
  }
  /** the tg-dispatch Edge Function's Settings ops */
  dispatch(body: Record<string, unknown>) {
    this.ops.push(String(body.op));
    if (!this.token) return { ok: false, error: 'TOKEN_MISSING' };
    if (body.op === 'setup' && this.connectAnswer.ok) { this.s.bot_username = this.connectAnswer.username ?? null; this.s.webhook_set_at = new Date().toISOString(); }
    return this.connectAnswer;
  }

  rpc(fn: string, a: Record<string, unknown>): unknown {
    if (!fn.startsWith('tg_')) return NOT_HANDLED;
    if (!this.installed) fail(`Could not find the function public.${fn} in the schema cache`);
    switch (fn) {
      case 'tg_admin_settings': return this.view();
      case 'tg_admin_save_settings': {
        this.needSuper();
        const p = (a.p_patch ?? {}) as { enabled?: boolean; events?: Record<string, boolean> };
        if (p.events) this.s.events = { ...this.s.events, ...p.events };
        if (p.enabled !== undefined) {
          if (p.enabled && (!this.s.token_set_at || !this.s.group)) fail('TG_NOT_READY: save the bot token and bind the admin group first');
          this.s.enabled = p.enabled;
        }
        return this.view();
      }
      case 'tg_admin_set_token': {
        this.needSuper();
        const t = String(a.p_token ?? '').trim();
        if (!/^[0-9]{5,15}:[A-Za-z0-9_-]{30,60}$/.test(t)) fail('INVALID_TOKEN: this does not look like a bot token from @BotFather');
        this.token = t; this.s.token_set_at = new Date().toISOString(); this.s.bot_username = null; this.s.webhook_set_at = null;
        return null;
      }
      case 'tg_link_code': {
        if (a.p_kind === 'group') this.needSuper();
        return { code: a.p_kind === 'group' ? '654321' : '123456', expires_at: new Date(Date.now() + 600_000).toISOString() };
      }
      case 'tg_unlink_account': {
        this.s.my_links = this.s.my_links.filter((l) => l.tg_user_id !== a.p_tg_user); this.s.links = this.s.links.filter((l) => l.tg_user_id !== a.p_tg_user);
        return null;
      }
      case 'tg_admin_outbox': return a.p_filter === 'failed' ? this.outbox.filter((o) => o.status === 'failed' || o.status === 'dead') : this.outbox;
      case 'tg_admin_resend': { const o = this.outbox.find((x) => x.id === a.p_id); if (o) { o.status = 'queued'; o.attempts = 0; } return null; }
      default: return NOT_HANDLED;
    }
  }
}
