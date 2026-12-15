// E-mail accounts, approval and channels in the fake backend. It mirrors the CONTRACT of the Edge Functions customer-signup / customer-admin and of migration
// 20261214100000_multichannel_access.sql (tested for real by supabase/tests/multichannel_access.sql, unit tests of the shared rules in tests/unit/customerAccount.test.ts).
// This file proves the SCREENS only. The fake has one signed-in person (USER_ID): signing up or in with e-mail makes that person the e-mail account.
// (no parameter properties: Playwright loads this file with Node's strip-only TypeScript)
import type { FakeShop } from './fakeBackend';
import { NOT_HANDLED } from './fakeWallet';
import { validateLogin, validateSignup } from '../../supabase/functions/_shared/customerAccount.ts';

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
  /** what shop_member_channels answers (profile id -> where they came from) */
  channels: Record<string, Record<string, unknown>> = {};
  /** shop_admin_order_source per order id */
  orderSources: Record<string, { source: string; campaign: string | null }> = {};
  accessCalls: { p_profile: unknown; p_access: unknown; p_categories: unknown; p_reason: unknown }[] = [];
  /** round 2: the e-mail login a LINE member added (null = none: the LINE member's sign-in record has the synthetic address) */
  loginEmail: string | null = null;
  /** false = a database without migration 20261215100000 (round 2): identities and duplicates answer "not found" */
  identitiesInstalled = true;
  /** how customer-account answers besides the rules: 'exists' = another account has the address, 'gone' = the function is not deployed */
  addLoginMode: 'ok' | 'exists' | 'too_many' | 'fail' | 'gone' = 'ok';
  addLoginCalls: Record<string, unknown>[] = [];
  constructor(shop: FakeShop) { this.shop = shop; }

  /** the e-mail of the signed-in person's sign-in record, as Supabase Auth has it */
  sessionEmail(): string {
    const line = this.shop.userMeta.line_user_id;
    if (this.loginEmail) return this.loginEmail;
    return line ? `line_${line.toLowerCase()}@line.invalid` : this.shop.profile.email;
  }
  /** POST functions/v1/customer-account {action:'add_login', email, password} */
  account(body: Record<string, unknown>): { status: number; body: unknown } {
    this.addLoginCalls.push(body);
    if (this.addLoginMode === 'gone') return { status: 404, body: { code: 'NOT_FOUND', message: 'Requested function was not found' } };
    if (body.action !== 'add_login') return { status: 400, body: { code: 'bad_request' } };
    const v = validateLogin(body);
    if (!v.ok) return { status: 400, body: { code: v.code } };
    if (!this.shop.userMeta.line_user_id) return { status: 403, body: { code: 'not_line_member' } };
    if (this.loginEmail) return { status: 409, body: { code: 'has_login' } };
    if (this.addLoginMode === 'exists') return { status: 409, body: { code: 'exists' } };
    if (this.addLoginMode === 'too_many') return { status: 429, body: { code: 'too_many' } };
    if (this.addLoginMode === 'fail') return { status: 500, body: { code: 'failed' } };
    this.loginEmail = v.value.email;
    this.add(v.value.email, v.value.password);
    return { status: 200, body: { email: v.value.email } };
  }

  private staffOnly() { if (this.shop.profile.role !== 'ADMIN' && this.shop.profile.role !== 'SUPER_ADMIN') throw new Error('You are not allowed to see members'); }
  /** round 3: what shop_channel_report answers (Reports → Sales by channel), in the order the database gives (all first, campaigns after their channel).
   *  The real counting is proved by supabase/tests/channel_report.sql; this only feeds the screen. */
  channelReportInstalled = true;
  channelCalls: { from: string; to: string }[] = [];
  channelRows: Record<string, unknown>[] = [
    { level: 'all', source: null, campaign: null, landings: 12, signups: 5, approved: 4, orders: 6, revenue: '3000.00', customers: 4, returning: 2 },
    { level: 'source', source: 'instagram', campaign: null, landings: 8, signups: 3, approved: 3, orders: 4, revenue: '2400.00', customers: 3, returning: 2 },
    { level: 'campaign', source: 'instagram', campaign: 'summer', landings: 6, signups: 2, approved: 2, orders: 3, revenue: '1800.00', customers: 2, returning: 1 },
    { level: 'campaign', source: 'instagram', campaign: null, landings: 2, signups: 1, approved: 1, orders: 1, revenue: '600.00', customers: 1, returning: 1 },
    { level: 'source', source: 'untracked', campaign: null, landings: 0, signups: 0, approved: 0, orders: 2, revenue: '600.00', customers: 1, returning: 0 },
    { level: 'campaign', source: 'untracked', campaign: null, landings: 0, signups: 0, approved: 0, orders: 2, revenue: '600.00', customers: 1, returning: 0 },
    { level: 'source', source: 'facebook', campaign: null, landings: 4, signups: 2, approved: 1, orders: 0, revenue: '0', customers: 0, returning: 0 },
    { level: 'campaign', source: 'facebook', campaign: null, landings: 4, signups: 2, approved: 1, orders: 0, revenue: '0', customers: 0, returning: 0 },
  ];
  /** a period with nothing in it answers only the all-channels row of zeros */
  channelEmptyFrom = '2001-01-01';
  /** round 2: shop_member_identities per profile, shop_member_duplicates, and the merge calls to customer-admin */
  identities: Record<string, Record<string, unknown>[]> = {};
  duplicates: Record<string, unknown>[] = [];
  /** how a merge answers: 'ok', or a refusal code (e.g. 'not_empty', 'both_line') */
  mergeMode: string = 'ok';
  mergeCalls: Record<string, unknown>[] = [];
  resetCalls: Record<string, unknown>[] = [];

  /** POST functions/v1/customer-admin {action:'reset_password', profile_id} | {action:'merge', main_id, dup_id} */
  admin(body: Record<string, unknown>): { status: number; body: unknown } {
    if (this.shop.profile.role !== 'ADMIN' && this.shop.profile.role !== 'SUPER_ADMIN') return { status: 403, body: { code: 'not_allowed' } };
    if (body.action === 'merge') {
      this.mergeCalls.push(body);
      if (this.mergeMode !== 'ok') return { status: 400, body: { code: this.mergeMode, ...(this.mergeMode === 'not_empty' ? { found: 'shop_orders' } : {}) } };
      const dup = this.shop.members.find((x) => x.id === body.dup_id) as { email?: string | null; line_user_id?: string | null; status: string } | undefined;
      const movedEmail = !!dup?.email && !dup.email.endsWith('.invalid');
      if (dup) dup.status = 'disabled';
      this.duplicates = this.duplicates.filter((d) => ![(d.a as { id: string }).id, (d.b as { id: string }).id].includes(String(body.dup_id)));
      return { status: 200, body: { moved: { email: movedEmail, line: !!dup?.line_user_id }, ...(movedEmail ? { temp_password: 'Mrg5Tp8Kx2' } : {}) } };
    }
    this.resetCalls.push(body);
    const m = this.shop.members.find((x) => x.id === body.profile_id) as { line_user_id?: string | null; role: string } | undefined;
    if (!m) return { status: 404, body: { code: 'not_found' } };
    if (m.role !== 'USER' || !(m as { email?: string | null }).email || String((m as { email?: string | null }).email).endsWith('.invalid')) return { status: 400, body: { code: 'not_email_account' } };
    return { status: 200, body: { temp_password: 'Tmp4Ab7Cd9' } };
  }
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
      case 'shop_channel_report': {
        if (!this.channelReportInstalled) gone();
        if (this.shop.profile.role !== 'ADMIN' && this.shop.profile.role !== 'SUPER_ADMIN') throw new Error('You are not allowed to see sales by channel');
        const from = String(a.p_from ?? ''), to = String(a.p_to ?? '');
        if (!from || !to || to < from) throw new Error('CHANNEL_BAD_PERIOD: choose a start and an end date');
        if ((Date.parse(to) - Date.parse(from)) / 864e5 > 366) throw new Error('CHANNEL_PERIOD_TOO_LONG: at most one year at a time');
        this.channelCalls.push({ from, to });
        if (from === this.channelEmptyFrom) return { from, to, rows: [{ level: 'all', source: null, campaign: null, landings: 0, signups: 0, approved: 0, orders: 0, revenue: 0, customers: 0, returning: 0 }] };
        return { from, to, rows: this.channelRows };
      }
      case 'shop_member_channels': if (!this.installed) gone(); this.staffOnly(); return this.channels;
      case 'shop_member_identities': if (!this.installed || !this.identitiesInstalled) gone(); this.staffOnly(); return this.identities[String(a.p_profile)] ?? [];
      case 'shop_member_duplicates': if (!this.installed || !this.identitiesInstalled) gone(); this.staffOnly(); return this.duplicates;
      case 'shop_admin_order_source': if (!this.installed) gone(); this.staffOnly(); return this.orderSources[String(a.p_order)] ?? null;
      case 'shop_member_set_access': {
        if (!this.installed) gone();
        if (this.shop.profile.role !== 'ADMIN' && this.shop.profile.role !== 'SUPER_ADMIN') throw new Error('Only an ADMIN or SUPER_ADMIN can approve members');
        const access = String(a.p_access);
        if (!['pending', 'approved', 'refused'].includes(access)) throw new Error('BAD_VALUE');
        if (access === 'refused' && !String(a.p_reason ?? '').trim()) throw new Error('REASON_REQUIRED');
        const m = this.shop.members.find((x) => x.id === a.p_profile) as (FakeShop['members'][number] & { shop_access?: string }) | undefined;
        if (!m) throw new Error('NOT_FOUND');
        this.accessCalls.push({ p_profile: a.p_profile, p_access: a.p_access, p_categories: a.p_categories ?? null, p_reason: a.p_reason ?? null });
        const becomes = access === 'approved' && m.shop_access !== 'approved';
        if (becomes && this.shop.visibility) { const c = (a.p_categories as string[] | null) ?? []; if (c.length) this.shop.visibility.members[m.id] = c; else delete this.shop.visibility.members[m.id]; }
        const changed = m.shop_access !== access; m.shop_access = access;
        return { changed, access, categories: this.shop.visibility?.members[m.id] ?? [] };
      }
      default: return NOT_HANDLED;
    }
  }
}
