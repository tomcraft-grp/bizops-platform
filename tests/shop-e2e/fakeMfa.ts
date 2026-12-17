// Fake of the two-step sign-in (docs/mfa.md) on top of FakeShop: Supabase Auth's factor endpoints, and the server refusing a SUPER_ADMIN
// who has not passed the code (public.mfa_pre_request answers every API request with MFA_REQUIRED, 42501 -> HTTP 403).
// Install AFTER FakeShop.install: Playwright tries the newest route first, and everything this fake does not answer falls back to FakeShop.
import type { Page, Route } from '@playwright/test';
import type { FakeShop } from './fakeBackend';

export const GOOD_CODE = '123456';
export interface FFactor { id: string; factor_type: 'totp'; status: 'verified' | 'unverified'; friendly_name: string; created_at: string; updated_at: string }

export class FakeMfa {
  factors: FFactor[] = [];
  passed = false;                       // the session has passed the code (aal2)
  enrolls: { friendly_name?: string; issuer?: string }[] = [];
  removed: string[] = [];
  codes: string[] = [];
  refused: string[] = [];               // API paths refused for want of the code
  private n = 0;
  private shop: FakeShop;
  constructor(shop: FakeShop) { this.shop = shop; }

  /** a person who set the app up before: only the code is asked */
  withVerifiedFactor() { this.factors.push(this.factor('f-ok', 'verified')); return this; }
  /** a set-up left half-way (QR shown, tab closed before the code) */
  withUnverifiedFactor() { this.factors.push(this.factor('f-old', 'unverified')); return this; }
  private factor(id: string, status: FFactor['status']): FFactor { return { id, factor_type: 'totp', status, friendly_name: 'Authenticator ' + id, created_at: '2026-12-17T00:00:00Z', updated_at: '2026-12-17T00:00:00Z' }; }
  private user() { return { id: this.shop.profile.id, aud: 'authenticated', role: 'authenticated', email: this.shop.profile.email, user_metadata: {}, app_metadata: { provider: 'email' }, created_at: '2026-01-01T00:00:00Z', factors: this.factors }; }

  async install(page: Page) {
    const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*', 'access-control-expose-headers': '*' };
    const json = (route: Route, body: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', headers: cors, body: JSON.stringify(body) });
    await page.route(/https:\/\/hlvravynjalculvplrxc\.supabase\.co\/.*/, async (route) => {
      const req = route.request(); const p = new URL(req.url()).pathname; const m = req.method();
      if (m === 'OPTIONS') return route.fallback();
      if (p === '/auth/v1/user' && m === 'GET') return json(route, this.user());
      if (p === '/auth/v1/factors' && m === 'POST') {
        const b = JSON.parse(req.postData() || '{}') as { friendly_name?: string; issuer?: string };
        this.enrolls.push(b);
        const f = this.factor('f-' + ++this.n, 'unverified'); this.factors.push(f);
        return json(route, { id: f.id, type: 'totp', friendly_name: b.friendly_name, totp: { qr_code: '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="120"><rect width="120" height="120" fill="#000"/></svg>', secret: 'JBSWY3DPEHPK3PXP', uri: 'otpauth://totp/x' } });
      }
      const fm = /^\/auth\/v1\/factors\/([^/]+)(\/challenge|\/verify)?$/.exec(p);
      if (fm && m === 'DELETE') { this.removed.push(fm[1]); this.factors = this.factors.filter((f) => f.id !== fm[1]); return json(route, { id: fm[1] }); }
      if (fm && fm[2] === '/challenge') return json(route, { id: 'ch-' + ++this.n, type: 'totp', expires_at: Math.floor(Date.now() / 1000) + 300 });
      if (fm && fm[2] === '/verify') {
        const code = String((JSON.parse(req.postData() || '{}') as { code?: string }).code ?? ''); this.codes.push(code);
        if (code !== GOOD_CODE) return json(route, { code: 422, error_code: 'mfa_verification_failed', msg: 'Invalid TOTP code entered' }, 422);
        this.factors = this.factors.map((f) => (f.id === fm[1] ? { ...f, status: 'verified' } : f)); this.passed = true;
        return json(route, { access_token: 'm.f.a', refresh_token: 'r-mfa', token_type: 'bearer', expires_in: 3600, user: this.user() });
      }
      if (p.startsWith('/rest/v1/') && p !== '/rest/v1/rpc/record_login_attempt' && this.shop.profile.role === 'SUPER_ADMIN' && !this.passed) {
        this.refused.push(p);
        return json(route, { code: '42501', message: 'MFA_REQUIRED: a SUPER_ADMIN must enter the 6-digit code from the authenticator app', details: null, hint: 'mfa_required' }, 403);
      }
      return route.fallback();
    });
  }
}
