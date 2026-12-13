// E-mail accounts, approval and channels in the fake backend. It mirrors the CONTRACT of the Edge Functions customer-signup / customer-admin and of migration
// 20261214100000_multichannel_access.sql (tested for real by supabase/tests/multichannel_access.sql, unit tests of the shared rules in tests/unit/customerAccount.test.ts).
// This file proves the SCREENS only. The fake has one signed-in person (USER_ID): signing up or in with e-mail makes that person the e-mail account.
// (no parameter properties: Playwright loads this file with Node's strip-only TypeScript)
import type { FakeShop } from './fakeBackend';
import { NOT_HANDLED } from './fakeWallet';
import { validateSignup } from '../../supabase/functions/_shared/customerAccount.ts';

export interface FAccount { email: string; password: string }

export class FakeAccounts {
  shop: FakeShop;
  accounts: FAccount[] = [];
  /** how customer-signup answers besides the rules: 'too_many' = the limit, 'fail' = a server error */
  signupMode: 'ok' | 'too_many' | 'fail' = 'ok';
  attempts: { email: string; success: boolean }[] = [];
  landings: Record<string, unknown>[] = [];
  visits: Record<string, unknown>[] = [];
  /** false = a database WITHOUT the migration: the new functions answer "not found" */
  installed = true;
  mustChange = false;
  passwordChanges: string[] = [];
  constructor(shop: FakeShop) { this.shop = shop; }

  add(email: string, password: string) { this.accounts.push({ email: email.toLowerCase(), password }); }

  signup(body: unknown): { status: number; body: unknown } {
    const v = validateSignup(body);
    if (!v.ok) return { status: 400, body: { code: v.code } };
    if (this.signupMode === 'too_many') return { status: 429, body: { code: 'too_many' } };
    if (this.signupMode === 'fail') return { status: 500, body: { code: 'failed' } };
    if (this.accounts.some((a) => a.email === v.value.email)) return { status: 409, body: { code: 'exists' } };
    this.accounts.push({ email: v.value.email, password: v.value.password });
    Object.assign(this.shop.profile, { email: v.value.email, display_name: v.value.name, phone: v.value.phone, pdpa_consent_at: new Date().toISOString(), line_user_id: null, shop_access: 'pending' });
    this.shop.userMeta = {};
    return { status: 200, body: { created: true } };
  }

  /** POST /auth/v1/token?grant_type=password, as Supabase Auth answers */
  token(body: { email?: string; password?: string }, uid: string): { status: number; body: unknown } {
    const email = String(body.email ?? '').toLowerCase();
    const ok = this.accounts.find((a) => a.email === email && a.password === body.password);
    if (!ok) return { status: 400, body: { error: 'invalid_grant', error_description: 'Invalid login credentials', code: 'invalid_credentials' } };
    this.shop.profile.email = email;
    const exp = Math.floor(Date.now() / 1000) + 3600;
    return { status: 200, body: { access_token: 'e.m.a', refresh_token: 'r2', token_type: 'bearer', expires_in: 3600, expires_at: exp,
      user: { id: uid, aud: 'authenticated', role: 'authenticated', email, user_metadata: {}, app_metadata: { provider: 'email' }, created_at: '2026-12-14T00:00:00Z' } } };
  }

  rpc(fn: string, a: Record<string, unknown>): unknown {
    const gone = () => { throw Object.assign(new Error(`Could not find the function public.${fn} in the schema cache`), { details: 'PGRST202' }); };
    switch (fn) {
      case 'recent_login_failures': return this.attempts.filter((x) => x.email === String(a.p_email).toLowerCase() && !x.success).length;
      case 'record_login_attempt': this.attempts.push({ email: String(a.p_email).toLowerCase(), success: !!a.p_success }); return null;
      case 'shop_note_landing': if (!this.installed) gone(); this.landings.push(a); return null;
      case 'shop_note_visit': if (!this.installed) gone(); this.visits.push(a); return { visit_id: `v-${this.visits.length}` };
      case 'shop_must_change_password': if (!this.installed) gone(); return this.mustChange;
      case 'shop_password_changed': if (!this.installed) gone(); this.mustChange = false; return null;
      default: return NOT_HANDLED;
    }
  }
}
