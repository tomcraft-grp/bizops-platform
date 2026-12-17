# SUPER_ADMIN two-step sign-in Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** SUPER_ADMIN accounts need a TOTP code after the password, enforced by the server.
**Architecture:** one DB check `mfa_satisfied()` wired into PostgREST (pre-request) and Storage (restrictive policy); Edge Functions check the JWT `aal`; the app shows an enroll/verify screen when the server answers MFA_REQUIRED.
**Tech Stack:** Postgres/Supabase, supabase-js 2.119 (auth.mfa), React, vitest, Playwright (fake backend), Deno Edge Functions.
**Spec:** docs/superpowers/specs/2026-12-17-superadmin-mfa-design.md
Execution: native (owner's standing rule: no subagents unless asked).

## Global Constraints
- Live DB = production: SQL tests only through scripts/run-sql-tests.sh (always rolls back). No apply/deploy/publish without the owner's OK.
- Thai on every screen (bilingual small English line like other auth screens is fine).
- ADMIN and USER behaviour must not change.

## Review Focus
- A SUPER_ADMIN with aal2 must get every request through (no false refusals). Test: M2 + e2e after verify the back office loads.
- Anonymous / customer / ADMIN requests unaffected by the pre-request. Test: M3.
- Wrong code: stays on the screen with a Thai message, can retry. Test: e2e wrong code.
- Half-done set-up (unverified factor left from a closed tab): enroll again works. Test: e2e unverified factor removed before enroll.
- Old tab after go-live: MFA_REQUIRED text is Thai. Test: unit errorMessages.

### Task 1: database check + tests
**Files:** Create `supabase/migrations/20261217110000_superadmin_mfa.sql`, `supabase/rollbacks/20261217110000_superadmin_mfa_down.sql`, `supabase/tests/superadmin_mfa.sql`, `scripts/run-superadmin-mfa-sql-tests.sh` (default: migration + tests; `applied`: tests only; `down`: migration + down + check).
**Produces:** `public.mfa_satisfied() returns boolean`, `public.mfa_pre_request() returns void`, policy `super admins need two-step sign-in` (storage.objects, restrictive, all, authenticated), authenticator `pgrst.db_pre_request = public.mfa_pre_request`.
- [ ] Tests (marker SUPERADMIN_MFA_TESTS): M1 SUPER_ADMIN aal1 → mfa_satisfied false and pre_request raises 42501 MFA_REQUIRED; M2 aal2 → true, no error; M3 ADMIN aal1, USER, anon → no error; M4 SUPER_ADMIN aal1 with request.path /rpc/record_login_attempt → no error; M5 storage: SUPER_ADMIN aal1 sees 0 objects, aal2 sees the same count as postgres for shop-products; M6 policy is restrictive/ALL/authenticated; M7 authenticator rolconfig has the setting; M8 grants (anon, authenticated execute).
- [ ] Run against live without the migration → RED (functions missing). With it → all pass. Down file → setting/policy/functions gone.
- [ ] Commit.

### Task 2: Edge Functions
**Files:** Create `supabase/functions/_shared/aal.ts` (`jwtAal(jwt: string): string | null`), test `tests/unit/aal.test.ts`; modify customer-admin/index.ts, line-dispatch/index.ts, tg-dispatch/index.ts.
- [ ] Unit: aal2 token → 'aal2'; aal1 → 'aal1'; garbage / missing claim → null. RED then GREEN.
- [ ] customer-admin: SUPER_ADMIN and jwtAal ≠ 'aal2' → 403 {code:'mfa_required'}. dispatchers' isSuperAdmin → false unless aal2.
- [ ] `deno check` if available, else tsc not covering Deno: careful review. Commit.

### Task 3: app gate
**Files:** Create `src/auth/mfa.ts` (`isMfaRequired(err): boolean`), `src/pages/auth/MfaScreen.tsx`; modify `src/auth/AuthProvider.tsx` (state `mfa: 'ok' | 'verify' | 'enroll'`, `mfaDone()`), `src/auth/guards.tsx` (RequireAuth renders MfaScreen), `src/lib/errorMessages.db.ts`; tests `tests/unit/mfa.test.ts`, `tests/shop-e2e/superadmin-mfa.spec.ts`, helper `tests/shop-e2e/fakeMfa.ts`.
- [ ] Unit: isMfaRequired true for {code:'42501', message:'MFA_REQUIRED…'}, false for other 42501 / null; errorMessages maps MFA_REQUIRED to Thai.
- [ ] e2e (RED first): enroll — QR + key shown, wrong code → Thai error, right code → back office opens and profile loaded; verify — 6-digit field only, code → opens; ADMIN never sees the screen; unverified factor is removed before enroll; sign-out button returns to /login; axe clean.
- [ ] Implement; GREEN; unit + tsc + affected suites; commit.

### Task 4: docs + full checks
- [ ] docs/security or docs/mfa.md: how it works, lost phone, rollback order (role setting first). Full unit, main e2e, shop e2e. Commit.
