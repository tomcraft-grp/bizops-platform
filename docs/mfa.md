# Two-step sign-in (MFA) for SUPER_ADMIN

Owner decision 2026-12-17 (security audit item 9). Design: `docs/superpowers/specs/2026-12-17-superadmin-mfa-design.md`.

## What a SUPER_ADMIN sees
1. Sign in with e-mail and password as before.
2. **First time:** "ตั้งค่ายืนยันตัวตน 2 ขั้น". Install Google Authenticator or Microsoft Authenticator, press +, scan the QR
   (or type the key under it), then type the 6-digit code the app shows.
3. **Every later sign-in:** "ยืนยันตัวตน 2 ขั้น". Type the current 6-digit code (it changes every 30 seconds).
4. The page the person asked for opens. "ออกจากระบบ" on the code screen signs out.

ADMIN (LINE sign-in), customers and guests see nothing new.

## How it is enforced (server, not only the screen)
| Door | Check |
|---|---|
| API (every table and RPC, PostgREST) | `public.mfa_pre_request()` runs before every request (`pgrst.db_pre_request` on role `authenticator`). A SUPER_ADMIN whose token is not `aal2` gets `MFA_REQUIRED` (42501, HTTP 403). Only `/rpc/record_login_attempt` is let through, so the sign-in is still logged. |
| Storage (files) | Restrictive policy `super admins need two-step sign-in` on `storage.objects`. |
| Edge Functions | `customer-admin` → 403 `mfa_required`; `line-dispatch` / `tg-dispatch` test and setup treat the caller as not a SUPER_ADMIN (`_shared/aal.ts`). |

`public.mfa_satisfied()` is the one rule: false only for a SUPER_ADMIN whose token's `aal` is not `aal2`.
The app learns it must ask for the code from the server's refusal (`src/auth/mfa.ts`, `AuthProvider.mfa`, `RequireAuth` → `MfaScreen`).

## Lost or new phone
Nobody can remove a SUPER_ADMIN's authenticator from inside the app. With the owner's OK, the developer removes it:
- Supabase dashboard → Authentication → Users → the user → remove the MFA factor, or
- SQL: `delete from auth.mfa_factors where user_id = '<user id>';`

At the next sign-in the person sets the app up again (step 2).

## Tests
- `scripts/run-superadmin-mfa-sql-tests.sh` (live, rolled back): no argument = migration + tests; `applied` = tests only; `down` = proves the rollback file.
- `supabase/tests/security_access.sql` lists the two check functions as open to every caller (G3, M1/D5).
- `tests/unit/mfa.test.ts`, `tests/unit/aal.test.ts`, `tests/shop-e2e/superadmin-mfa.spec.ts` (fake backend: `fakeMfa.ts`).

## Go-live order
1. App first: harmless alone, because the code screen only appears when the server refuses.
2. Migration `20261217110000`: from here a SUPER_ADMIN is asked for the code. Their open tabs get refused until they reload.
3. Edge Functions customer-admin, line-dispatch, tg-dispatch. Deploying them before step 2 would block a SUPER_ADMIN who cannot get the code yet.

## Rollback
1. Database: `supabase/rollbacks/20261217110000_superadmin_mfa_down.sql`. It unhooks PostgREST first
   (`alter role authenticator reset pgrst.db_pre_request; notify pgrst, 'reload config'`). That first statement alone switches the API check off at once.
2. Edge Functions: redeploy the previous versions of customer-admin, line-dispatch and tg-dispatch (they only add a check, so leaving them is harmless while SUPER_ADMINs sign in with the code).
3. App: the previous gh-pages commit. The screen only appears when the server refuses, so an app left on this version is harmless after step 1.

Factors that were set up stay in `auth.mfa_factors`. They do nothing once nothing asks for them.
