# Two-step sign-in (MFA) for SUPER_ADMIN — design

Owner approved 2026-12-17 ("อนุมัติทั้งข้อ 9"): build and test; going live needs a second OK.

## Why
The 2 SUPER_ADMIN accounts can do everything and sign in with e-mail + password only. A stolen password must not be enough.
Security audit 2026-12 open item. Supabase Free plan: TOTP MFA is free and already allowed (mfa_totp_enroll/verify enabled, 0 factors).

## Goals
- Every SUPER_ADMIN must pass a 6-digit code from an authenticator app (Google / Microsoft Authenticator, TOTP) after the password.
- First sign-in after go-live: a forced set-up screen (QR + key to type, then the first code).
- Enforced by the server, not only the screen: a password-only (aal1) SUPER_ADMIN token is refused by the API (PostgREST incl. RPCs),
  by Storage, and by the Edge Functions that trust a SUPER_ADMIN (customer-admin, line-dispatch, tg-dispatch).

## Non-goals
- ADMIN (LINE sign-in) and customers: unchanged.
- No recovery codes, no self-service reset; no SUPER_ADMIN can remove another's factor. Lost phone = the developer deletes the
  factor (dashboard or `delete from auth.mfa_factors where user_id = …`, owner's OK), then the person sets it up again.
- No "remember this device".

## Approaches considered
1. **Chosen — one central server check:** `public.mfa_satisfied()` (true unless the caller is a SUPER_ADMIN whose JWT `aal` ≠ aal2),
   used by a PostgREST pre-request function (`pgrst.db_pre_request` on role authenticator) and one RESTRICTIVE policy on storage.objects;
   Edge Functions read `aal` from the verified JWT. Small, covers every RPC and table at once.
2. Add the check inside the 36 functions + 4 policies that name SUPER_ADMIN: large, easy to miss one, every future function must remember it.
3. Screen-only gate: no protection against a stolen password. Rejected.

## Design
- DB migration `20261217110000_superadmin_mfa.sql`: `mfa_satisfied()`, `mfa_pre_request()` (raises `MFA_REQUIRED` 42501 → HTTP 403;
  lets `/rpc/record_login_attempt` through so the sign-in is still recorded), restrictive storage policy, `alter role authenticator set
  pgrst.db_pre_request`, `notify pgrst, 'reload config'`. Rollback file resets the role setting first.
- App: AuthProvider loads the profile; when the server answers MFA_REQUIRED it asks GoTrue for the user's factors: a verified TOTP →
  "verify" screen, none → "enroll" screen (stale unverified factors are removed first). RequireAuth shows `MfaScreen` instead of the page.
  After the code is accepted, supabase-js stores the aal2 session, the profile loads, the page opens. Sign-out on the screen.
- Edge Functions: `_shared/aal.ts` `jwtAal(jwt)`; SUPER_ADMIN with aal ≠ aal2 → 403 (`mfa_required`).
- Error text: `MFA_REQUIRED` → Thai "ต้องยืนยันตัวตน 2 ขั้นก่อน กรุณาโหลดหน้าใหม่" (an old open tab after go-live).

## Risks
- A broken pre-request function would refuse every API call: the migration creates and tests the function before wiring it;
  undo is one statement (`alter role authenticator reset pgrst.db_pre_request; notify pgrst, 'reload config'`).
- Old open SUPER_ADMIN tabs: requests fail until the page reloads or the token refreshes (≤ 1 h), then the MFA screen appears.

## Left to the builder
Screen wording/layout, test fixture details.
