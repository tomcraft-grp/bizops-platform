# Multi-channel round 2: identity and linking — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** One person keeps one account across LINE and the web: a LINE member can add an e-mail login to their own account, every link and unlink is kept as history, and staff can merge an empty duplicate into the main account.

**Architecture:** The database keeps the identity history by a trigger on `profiles` (e-mail and LINE id changes) and decides every rule (who may merge, what counts as empty). Changes to the login e-mail go through two service-role-only database functions called by Edge Functions, because the auth e-mail can only be changed with the admin API. `line-auth` finds a LINE member by `profiles.line_user_id` first, so a LINE account whose login e-mail became a real address still signs in with LINE.

**Tech Stack:** Supabase (Postgres, RLS, SECURITY DEFINER), Deno Edge Functions, React + TypeScript, vitest, Playwright against the fake backend.

**Spec:** `docs/superpowers/specs/2026-12-14-multichannel-storefront-design.md` §5.5 (round 2 = delivery step 2). Round 1 guide: `docs/multichannel.md`.

## Global Constraints

- Migration `supabase/migrations/20261215100000_customer_identities.sql` + `supabase/rollbacks/20261215100000_customer_identities_down.sql`; rehearsed only in rollback mode on the live project; applying, deploying and publishing only with the owner's OK.
- Names are never used to match or merge. E-mail and phone are hints only; nothing merges by itself.
- Merge only when the duplicate is **empty**: no row in any table that references it, except: `customer_attribution`, `shop_visits`, `customer_password_resets`, `shop_member_categories`, `line_bind_codes`, `tg_bind_codes`, `shop_addresses` (moved to the main account), `customer_identities`. The check reads `pg_constraint` at run time so a future table counts automatically.
- Refuse a merge when both accounts have LINE (`both_line`) or both have a real e-mail login (`both_email`); only ADMIN / SUPER_ADMIN (active) may merge; both accounts role USER; the main account active and not merged.
- A real e-mail = an address not ending in `.invalid`. Synthetic addresses: `line_<id>@line.invalid` (LINE), `merged_<profile id>@merged.invalid` (a merged duplicate's freed address).
- History rows are never deleted or updated except to set `unlinked_at/unlinked_by` once.
- `profiles.email` may change only inside the new service-role functions (local setting `app.identity_change = 'on'`); the merge may disable the duplicate the same way (`app.customer_merge = 'on'`). Every other path keeps today's rules (`protect_profile_columns`).
- LINE sign-in must keep working for: an existing LINE member (synthetic e-mail), a LINE member who added an e-mail login, a brand-new LINE member (created, waiting), and a disabled member (403).
- Customer texts in Thai (formal), in `src/shop/i18n.account.ts`; staff texts in Thai on the members page like round 1.

## Review Focus

1. A LINE member adds an e-mail that already belongs to another account → refused with "contact the shop" (`exists`), nothing changes, both accounts keep working.
2. `line-auth` after the change: the profile with that `line_user_id` is disabled → 403, never a new account; the auth user of the profile is missing → 500, never a new account.
3. Merge half-done: the auth change succeeded but the database step failed (or the other way round) → the order of steps leaves no account without a login; the function answers `failed` and the history says what happened.
4. A merged (disabled) duplicate signs in with its old e-mail → refused (disabled + sessions removed); its LINE id now finds the main account.
5. An ADMIN tries to merge an account that has an order, points or a finance customer → refused `not_empty`, listed with the reason.

---

### Task 1: Database — identity history, duplicate hints, merge rules

**Files:**
- Create: `supabase/migrations/20261215100000_customer_identities.sql`, `supabase/rollbacks/20261215100000_customer_identities_down.sql`
- Create: `supabase/tests/customer_identities.sql` (marker `CUSTOMER_IDENTITY_TESTS`), `supabase/tests/customer_identities_down_post.sql` (marker `CUSTOMER_IDENTITY_DOWN_PROOF`), `scripts/run-customer-identity-sql-tests.sh` (`applied` mode), `scripts/run-customer-identity-down-proof.sh` (+ `control`)
- Modify: `supabase/tests/security_access.sql` (allowlists for the new functions)

**Interfaces — Produces:**
- Table `customer_identities(id bigint identity pk, profile_id uuid not null references profiles on delete cascade, kind text check in ('line','email'), value text not null, linked_at timestamptz, linked_by uuid, unlinked_at timestamptz, unlinked_by uuid, reason text not null)`; unique `(kind, value) where unlinked_at is null`; RLS on, no client grants.
- `profiles.merged_into uuid references profiles`, `profiles.merged_at timestamptz`.
- Trigger `profiles_identity_history` AFTER INSERT OR UPDATE OF email, line_user_id: unlink the old value, link the new; e-mails ending `.invalid` are not identities; `reason = coalesce(nullif(current_setting('app.identity_reason', true), ''), 'sign_up' on insert / 'change' on update)`, `by = coalesce(auth.uid(), nullif(current_setting('app.identity_actor', true), '')::uuid)`.
- Backfill: one open `line` row per profile with `line_user_id`, one open `email` row per profile with a real e-mail; `linked_at = profiles.created_at`, reason `backfill`.
- `protect_profile_columns()` replaced: the e-mail check becomes `if new.email is distinct from old.email and coalesce(current_setting('app.identity_change', true), '') <> 'on' then raise ...`; the role/status block is skipped when `current_setting('app.customer_merge', true) = 'on'`. Everything else verbatim (down file restores the old body verbatim).
- `customer_is_empty(p uuid) returns jsonb` (internal, no grants): `{"empty": bool, "found": ["shop_orders", ...]}`.
- `customer_set_login_email(p_profile uuid, p_email text, p_actor uuid, p_reason text) returns void` — service_role only; lowercases; refuses a non-USER profile (`NOT_CUSTOMER`); sets `app.identity_change`, `app.identity_reason`, `app.identity_actor` locally and updates `profiles.email`.
- `customer_merge_check(p_main uuid, p_dup uuid, p_actor uuid) returns jsonb` — service_role only; `FOR UPDATE` on both; raises `NOT_ALLOWED`, `SAME`, `NOT_CUSTOMER`, `MAIN_INACTIVE`, `ALREADY_MERGED`, `NOT_EMPTY: <tables>`, `BOTH_LINE`, `BOTH_EMAIL`, `NOTHING_TO_MOVE`; returns `{dup_email: text|null (real only), dup_line: bool}`.
- `customer_merge_finish(p_main uuid, p_dup uuid, p_actor uuid, p_email text) returns void` — service_role only; repeats the check; moves `line_user_id` (dup → null first, then main), sets `dup.email = 'merged_'||dup.id||'@merged.invalid'` and `main.email = p_email` when `p_email` is given, moves `shop_addresses`, sets dup `status='disabled', merged_into, merged_at`; reason `merge`; one `auth_audit_logs` row `customer_merge` with main, dup, moved.
- Staff RPCs (authenticated, `shop_require_staff`): `shop_member_identities(p_profile uuid) returns jsonb` (rows newest first; LINE value masked to first 4 + `…` + last 4; e-mail shown), `shop_member_duplicates() returns jsonb` (pairs of active USER accounts not merged, same phone digits (≥ 9) or same real e-mail; each side with `id, name, way ('line'|'email'|'both'), empty, found`).

- [ ] **Step 1:** Write `supabase/tests/customer_identities.sql` (pattern of `multichannel_access.sql`: `pg_temp.chk`, helper profiles made by delete+insert, closing `raise exception E'CUSTOMER_IDENTITY_TESTS n of m passed'`). Checks at least: backfill counts equal the live counts of LINE members / real e-mails; a new profile with a real e-mail gets an open e-mail row (reason `sign_up`); a direct `update profiles set email` by a signed-in person is still refused; `customer_set_login_email` as service role changes it, unlinks the synthetic (nothing) and links the new one with reason and actor; `authenticated` cannot execute the service-role functions; `customer_is_empty` true for a fresh profile, false with a `shop_orders` row or an `rw_members` row (lists the table); merge check errors `SAME`, `BOTH_LINE`, `BOTH_EMAIL`, `NOT_EMPTY`, `NOT_ALLOWED` (actor USER); a LINE dup into an e-mail main moves `line_user_id`, disables the dup with `merged_into`, history shows `merge` unlink + link; an e-mail dup into a LINE main frees the dup address to `merged_<id>@merged.invalid` and gives the main the e-mail; addresses move; `shop_member_duplicates` finds a phone pair and never a name-only pair; staff-only errors for a USER; `profile_access_changed` removed the dup's sessions (row count in `auth.sessions` for the dup = 0).
- [ ] **Step 2:** Run `bash scripts/run-customer-identity-sql-tests.sh` with an empty migration file in place → Expected: FAIL (relation `customer_identities` does not exist).
- [ ] **Step 3:** Write the migration and the down file.
- [ ] **Step 4:** Run `bash scripts/run-customer-identity-sql-tests.sh` → Expected: `CUSTOMER_IDENTITY_TESTS n of n passed`. Run security suite with the migration prepended (update `security_access.sql` G3/M1/D5 lists for the new functions) → 75/75 (+ new checks if any). Run `multichannel_access.sql`, `member_visibility.sql`, `customer_line_links.sql` with the migration prepended → all pass.
- [ ] **Step 5:** Down proof `bash scripts/run-customer-identity-down-proof.sh` → PROVEN; `control` → finds the difference.
- [ ] **Step 6:** Commit.

### Task 2: `line-auth` finds the member by LINE id first

**Files:**
- Create: `supabase/functions/_shared/lineAccount.ts`, `tests/unit/lineAccount.test.ts`
- Modify: `supabase/functions/line-auth/index.ts` (steps 2–3 only)

**Interfaces — Produces:** `resolveLineUser(deps: LineDeps, lineUserId: string, meta: Record<string, unknown>): Promise<{ ok: true; userId: string; email: string } | { ok: false; status: 403 | 500; error: string }>` where `LineDeps = { profileByLine(id): Promise<{ id: string; status: string } | null>; authEmail(userId): Promise<string | null>; createUser(email, meta): Promise<{ error?: string; exists?: boolean }> }`. Rules: profile found → disabled → 403; its auth e-mail missing → 500 (never create); else that e-mail. Not found → create `line_<id lowercased>@line.invalid` (exists is fine) → that e-mail. `line-auth` then generates the magic link for the returned e-mail, sets `line_user_id` when missing (unchanged), updates metadata, verifies the OTP (unchanged).

- [ ] **Step 1:** Unit tests: existing member with synthetic e-mail → that e-mail, no create; member who added `a@b.co` → `a@b.co`, no create; new LINE id → creates the synthetic address; create says exists → synthetic address; disabled → 403; profile without auth e-mail → 500 and no create.
- [ ] **Step 2:** `npx vitest run tests/unit/lineAccount.test.ts` → FAIL (module missing).
- [ ] **Step 3:** Implement; wire into `line-auth` (deps from the admin client: `profiles` select by `line_user_id`, `auth.admin.getUserById`, `auth.admin.createUser`).
- [ ] **Step 4:** vitest → PASS; `deno check` of `line-auth` (copy dir + `npx deno@latest check`, as round 1) → clean.
- [ ] **Step 5:** Commit.

### Task 3: Edge Functions — add an e-mail login; merge; reset for LINE + e-mail accounts

**Files:**
- Create: `supabase/functions/customer-account/index.ts` (verify_jwt true)
- Modify: `supabase/functions/customer-admin/index.ts`, `supabase/functions/_shared/customerAccount.ts` (+ `validateLogin(input)`), `tests/unit/customerAccount.test.ts`

**Interfaces — Produces:**
- `customer-account` `POST {action:'add_login', email, password}` with the caller's JWT → `200 {email}` | `400 {code}` (validateLogin codes: `email`, `password`, `password_like_email`) | `401` | `403 {code:'not_line_member'}` (caller not an active USER with `line_user_id`) | `409 {code:'has_login'}` (auth e-mail already real) | `409 {code:'exists'}` | `429 {code:'too_many'}` (`customer_signup_allowed` with the e-mail hash) | `500 {code:'failed'}`. Order: admin `updateUserById(id, {email, password, email_confirm: true})` first; then `customer_set_login_email(id, email, id, 'added_by_customer')`; if that fails, put the old auth e-mail back and answer `failed`. Audit `customer_login_added`.
- `customer-admin` `{action:'merge', main_id, dup_id}` → `200 {moved:{email?, line?}, temp_password?}` | `400 {code}` (the DB error words lower-cased: `same`, `both_line`, `both_email`, `not_empty`, `already_merged`, `main_inactive`, `not_customer`, `nothing_to_move`) | `403`. Order: `customer_merge_check` → if `dup_email`: dup auth e-mail → `merged_<dup>@merged.invalid` and ban (`ban_duration: '876000h'`), then main auth e-mail → dup_email with a temporary password (`makeTempPassword`), `customer_password_resets` row for main; then `customer_merge_finish`. If a later step fails, undo the earlier auth changes in reverse order and answer `failed`.
- `customer-admin` `reset_password` now allowed for any USER whose auth e-mail is real (LINE + e-mail accounts too); refused `not_email_account` otherwise.

- [ ] **Step 1:** Unit tests for `validateLogin` (same e-mail/password rules as sign-up, no name/phone/consent).
- [ ] **Step 2:** vitest → FAIL; implement; vitest → PASS.
- [ ] **Step 3:** Write both functions; `deno check` all three changed functions → clean.
- [ ] **Step 4:** Commit.

### Task 4: Customer app — add an e-mail login to a LINE account

**Files:**
- Create: `src/shop/AddEmailLogin.tsx`
- Modify: `src/pages/CustomerApp.tsx` (`emailAccount` = the signed-in user's auth e-mail is real, staff excluded; LINE members without one see "เพิ่มการเข้าระบบด้วยอีเมล" in Account), `src/shop/i18n.account.ts` (`al.*` texts), `src/lib/customerAuth.ts` (`addEmailLogin(email, password)` → `{ok} | {code}`), `tests/shop-e2e/fakeAccounts.ts` (customer-account function), new `tests/shop-e2e/add-email-login.spec.ts`

**Interfaces — Consumes:** Task 3 `customer-account` answers. **Produces:** `hasEmailLogin(email?: string | null): boolean` in `src/lib/customerAuth.ts`.

- [ ] **Step 1:** e2e (fake backend): a LINE member sees the section with the password note; success shows "เข้าระบบจากเว็บด้วย a@b.co ได้แล้ว" and the section turns into "เปลี่ยนรหัสผ่าน"; `exists` shows "อีเมลนี้มีบัญชีอยู่แล้ว กรุณาติดต่อร้านเพื่อรวมบัญชี"; mismatch / short password refused before sending; an e-mail member never sees the section; an old database (function missing) hides nothing else and shows "ยังใช้ไม่ได้".
- [ ] **Step 2:** Run → FAIL; implement; run → PASS; tsc clean.
- [ ] **Step 3:** Commit.

### Task 5: Back office — identities, duplicate hints, merge

**Files:**
- Create: `src/ui/MergeMembers.tsx`, `src/ui/MemberIdentities.tsx`, `tests/shop-e2e/members-merge.spec.ts`
- Modify: `src/lib/memberAccess.ts` (`identities`, `duplicates`, `mergeMembers(mainId, dupId)`), `src/pages/LineMembers.tsx` (row action "ประวัติการเข้า" opens identities; a "บัญชีที่อาจซ้ำ (n)" panel above the table when any; temporary password button also for LINE + e-mail rows), `tests/shop-e2e/fakeAccounts.ts`

- [ ] **Step 1:** e2e: the panel lists a phone pair, shows which side is empty and why the other is not ("มีออเดอร์"); merge asks which account stays (default: the one with history, else LINE), explains what moves and that it cannot be undone from the screen, sends `{main_id, dup_id}`, shows the temporary password when an e-mail moved; `not_empty` / `both_line` shown in Thai; identities modal lists linked and unlinked rows with reason words (สมัคร, เพิ่มเอง, รวมบัญชี, ย้ายข้อมูลเดิม); old database hides the panel and the action.
- [ ] **Step 2:** Run → FAIL; implement; run → PASS; tsc clean.
- [ ] **Step 3:** Commit.

### Task 6: Docs and full verification

**Files:** Modify `docs/multichannel.md` (round 2 section: add login, merge rules, history, go-live order **line-auth first**, then `customer-account` (verify_jwt on), then `customer-admin`, then app; rollback order), `docs/customer-line-links.md` only if it names the members page rules.

- [ ] **Step 1:** tsc; vitest (all); shop e2e (all, compare failures with main); main e2e 49/49; SQL suites with the migration; down proof + control; build to a scratch folder.
- [ ] **Step 2:** Commit docs; report to the owner in Thai (live-data checks vs fake backend), ask OK to apply / deploy (3 functions) / publish.
