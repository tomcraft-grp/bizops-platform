# Multi-channel customer app, round 1 (entry, e-mail accounts, approval, attribution) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** People without LINE can sign up with e-mail + password and buy through the same customer app; every new member waits for staff approval; each customer, visit and order records the channel it came from.

**Architecture:** One migration adds a per-person shop access state (enforced inside `shop_visible_categories()`, which every product path already uses), attribution tables and staff/customer functions. Two Edge Functions (`customer-signup`, `customer-admin`) use the admin API with their logic in `_shared/` for unit tests. The front end gets a channel library, a customer entry page `#/shop`, a waiting screen and a members page that lists every customer.

**Tech Stack:** Postgres (Supabase), Deno Edge Functions, React + TypeScript + Vite, vitest, Playwright with the fake backend (`playwright.shop.config.ts`).

**Spec:** `docs/superpowers/specs/2026-12-14-multichannel-storefront-design.md` (sections 5.1–5.4, 5.6 first part, 5.7, plus the staff password reset of 5.5 because e-mail customers need it from day one).

## Global Constraints

- Migration `supabase/migrations/20261214100000_multichannel_access.sql`, rollback `supabase/rollbacks/20261214100000_multichannel_access_down.sql`. Additive; no change to `shop_place_order`, orders, finance or points tables.
- Existing profiles become `shop_access = 'approved'`; the column default afterwards is `'pending'` (O6, O7). Only a role `USER` whose access is not `approved` is blocked.
- Approve / refuse: ADMIN or SUPER_ADMIN (O8). Editing tags of an approved member stays SUPER_ADMIN (`shop_member_set_categories` unchanged).
- New tables: RLS on, no client grants. New functions revoked from `public, anon`, granted per function; only `shop_note_landing` is granted to `anon`. `security_access.sql` must still pass.
- Source vocabulary: `line | facebook | messenger | instagram | fb_page | website | direct` or another `[a-z0-9_-]{1,24}` word; campaign `[a-z0-9_-]{1,40}`; values lower-cased, anything else dropped.
- Link parameters: `src`, `cmp`, `p` (SKU), `c` (category code). Visit expires after 30 minutes away.
- Password: min 8 characters, not equal to the e-mail (case-insensitive), not equal to the part before `@`. Note text under the field (Thai): `กรุณาตั้งรหัสผ่านที่ไม่ซ้ำกับรหัสผ่านอีเมลของคุณ และเป็นรหัสที่คุณจำได้` / English: `Please use a password that is different from your e-mail password, but one you will remember.`
- Phone: `^0[0-9]{8,9}$` after removing non-digits (same rule as `shop_orders.contact_phone`). E-mail: refuse `*.invalid`, max 254.
- Sign-up caps: 5 per hour per IP hash, 3 per day per e-mail hash. Landing caps: 1 row per visitor key per 30 minutes, 2000 rows per hour in total.
- Thai is the default customer language; every new string has Thai and English.
- Nothing is applied to the live database, no Edge Function is deployed and nothing is published without the owner's OK. SQL tests run only through `scripts/run-sql-tests.sh` (forced rollback).

## Review Focus

1. A brand-new LINE member (profile created by `line-auth`) must land on the member form, then the waiting screen, never on an empty shop. → Task 5 e2e `new LINE member waits`.
2. A waiting member opening an old product link or an "order again" cart must get nothing priced or orderable. → Task 1 SQL `W3 quote/place refused for pending`, Task 5 e2e `deep link while waiting`.
3. Signing up with an e-mail that already exists must not reveal more than "sign in instead" and must not create a second account. → Task 2 unit `existing e-mail`, Task 4 e2e `signup existing email`.
4. An old app (before this release) against the new database, and the new app against the old database (no `shop_access` column, no functions) must both keep working. → Task 5/6 e2e `old database fallback` (fake without the migration = everyone approved, no channel column).
5. Facebook / Instagram in-app browser with no referrer and odd user agents must still produce a valid source (`direct` at worst) and never crash. → Task 3 unit `parseEntry` cases.

---

### Task 1: Migration, rollback, SQL tests, down proof

**Files:**
- Create: `supabase/migrations/20261214100000_multichannel_access.sql`
- Create: `supabase/rollbacks/20261214100000_multichannel_access_down.sql`
- Create: `supabase/tests/multichannel_access.sql`, `supabase/tests/multichannel_access_down_post.sql`
- Create: `scripts/run-multichannel-sql-tests.sh`, `scripts/run-multichannel-down-proof.sh` (copy the member-visibility pair; marker `MULTICHANNEL_TESTS` / `MULTICHANNEL_DOWN_PROOF`; "applied" probe = function `shop_member_set_access` exists)

**Interfaces (produces):**
- `profiles.shop_access text not null default 'pending' check (shop_access in ('pending','approved','refused'))`, `profiles.shop_access_at timestamptz` (backfilled rows: null). Not added to the client update grant.
- `shop_visible_categories()`: returns `'{}'` when the caller's profile is role `USER` and `shop_access <> 'approved'`; otherwise unchanged.
- `shop_member_set_access(p_profile uuid, p_access text, p_categories uuid[] default null, p_reason text default null) returns jsonb` `{changed, access, categories}`: ADMIN/SUPER_ADMIN; `p_access in ('approved','refused','pending')`; refuse requires a reason (≤ 300); approving with `p_categories` replaces the member's `shop_member_categories` with those ids (same validation as `shop_member_set_categories`), `null`/empty = everything; writes `auth_audit_logs` action `shop_access_change` with `{target, from, to, categories, reason}`; error text `Only an ADMIN or SUPER_ADMIN can approve members` for others.
- Tables `customer_attribution(profile_id uuid pk → profiles, source text not null, campaign text, referrer_host text, landing text, first_seen_at timestamptz not null, signed_up_via text not null check in ('line','email'), backfilled boolean not null default false)`, `shop_visits(id uuid pk, profile_id uuid null → profiles on delete set null, visitor_key text not null, source text not null, campaign text, referrer_host text, landing text, started_at timestamptz not null default now())`, `shop_order_attribution(order_id uuid pk → shop_orders, source text not null, campaign text, visit_id uuid null)`, `customer_signup_attempts(id bigserial, ip_hash text, email_hash text, at timestamptz default now())`, `customer_password_resets(id uuid pk, profile_id uuid → profiles, set_by uuid, set_at timestamptz default now(), changed_at timestamptz)`.
- Backfill: every existing profile with `line_user_id` gets `customer_attribution(source 'line', signed_up_via 'line', first_seen_at = profiles.created_at, backfilled true)`.
- `shop_note_visit(p_visitor text, p_source text, p_campaign text, p_referrer text, p_landing text, p_first jsonb default null) returns jsonb` (authenticated): sanitises (Global Constraints), inserts a `shop_visits` row unless the caller has one with the same source+campaign in the last 30 minutes (returns that id), and creates `customer_attribution` once from `p_first` (keys `source, campaign, referrer, landing, at`; `at` clamped to ≤ now) with `signed_up_via = case when line_user_id is not null then 'line' else 'email' end`. Returns `{visit_id}`.
- `shop_note_landing(p_visitor text, p_source text, p_campaign text, p_referrer text, p_landing text) returns void` (anon + authenticated): no `profile_id`; silently does nothing over the caps.
- Trigger `shop_order_attribution_ins` AFTER INSERT on `shop_orders`: latest `shop_visits` of `new.profile_id` within 7 days → `(source, campaign, visit_id)`, else `('direct', null, null)`.
- `customer_signup_allowed(p_ip_hash text, p_email_hash text) returns boolean` (service_role only): counts against the caps, records the attempt when allowed.
- `shop_member_channels() returns jsonb` (ADMIN/SUPER_ADMIN): `{ "<profile_id>": {source, campaign, via, first_seen_at, backfilled} }` for every profile with attribution.
- `shop_admin_order_source(p_order uuid) returns jsonb` (ADMIN/SUPER_ADMIN, or the finance/shop staff rule `shop_admin_order` already uses): `{source, campaign}` or null.
- `shop_password_changed() returns void` (authenticated): sets `changed_at = now()` on the caller's open `customer_password_resets` rows. `shop_must_change_password() returns boolean` (authenticated): an open row exists.

- [ ] **Step 1: Write `supabase/tests/multichannel_access.sql`** in the member_visibility.sql style (real people: S, A, M1..M3 = real LINE members, real on-sale products), with at least:
  - `B1 existing members are approved and see what they saw before` (catalog total for M1 = `shop_sellable` count; untagged).
  - `W1 a new USER profile is pending by default` (insert a profile row through `auth.users` insert as in customer_line_links.sql, or a direct `profiles` insert with security definer helper) and `W2 a pending member sees 0 products` (`shop_catalog`, `shop_facets`, `shop_product(sku)` null, `shop_home` empty).
  - `W3 quote/place refused for pending` (`shop_quote` lines `not_found`; `shop_place_order` raises).
  - `W4 a pending ADMIN is not blocked`.
  - `P1 a member cannot call shop_member_set_access` (`%Only an ADMIN or SUPER_ADMIN%`), `P2 ADMIN approves with everything` → catalog = all, `P3 SUPER_ADMIN approves with POD group only` → only POD categories, `P4 refuse without reason fails`, `P5 refused sees nothing`, `P6 every change audited once; a repeat is changed=false and not audited`, `P7 ADMIN still cannot use shop_member_set_categories`.
  - `V1 note_visit sanitises` (`src='Insta<script>'` → dropped to `direct`), `V2 same source within 30 min reuses the visit`, `V3 attribution created once and never overwritten by a second call with different p_first`, `V4 signed_up_via email for a profile without line_user_id`.
  - `L1 anon can call shop_note_landing and nothing else new`, `L2 landing over the visitor cap adds no row`.
  - `O1 an order placed after a visit gets that source` (place a real order as M1 through `shop_place_order` with the existing test helper pattern from customer_shop tests; payment-policy settings may require a slip: use the wallet or the pattern of `checkout_slip_check.sql`), `O2 no visit → direct`.
  - `S1 customer_signup_allowed: 4th try in the hour from one IP is refused`, `S2 only service_role can execute it`.
  - `R1 must_change after a reset row, false after shop_password_changed`.
  - `G1 new tables closed to anon/authenticated`, `G2 privileges of every new function as listed`.
  - Closing block raising `MULTICHANNEL_TESTS n of m passed`.
- [ ] **Step 2: Run it against the live project without the migration to see it fail**
  Run: `bash scripts/run-sql-tests.sh MULTICHANNEL_TESTS supabase/tests/multichannel_access.sql`
  Expected: error about a missing column/function (the transaction rolls back).
- [ ] **Step 3: Write the migration** (header comment in the style of 20261210100000: what it adds, what it changes, rollback path). Replace `shop_visible_categories()` with `create or replace` (same signature, same privileges).
- [ ] **Step 4: Run** `bash scripts/run-multichannel-sql-tests.sh` → Expected: `MULTICHANNEL_TESTS n of n passed`. Also run `bash scripts/run-sql-tests.sh SECURITY_TESTS supabase/migrations/20261214100000_multichannel_access.sql supabase/tests/security_access.sql` (marker per that file) → all pass; and `scripts/run-member-visibility-sql-tests.sh applied` with the migration prepended (same runner) → all pass.
- [ ] **Step 5: Write the rollback** (drop new functions/tables/trigger/columns, restore the previous `shop_visible_categories()` body verbatim; refuse with an exception when `shop_order_attribution` or `customer_attribution` has non-backfilled rows unless `set local app.multichannel_down_force = 'on'`) and `multichannel_access_down_post.sql` (fingerprint comparison, as member_visibility_down_post.sql).
- [ ] **Step 6: Run** `bash scripts/run-multichannel-down-proof.sh` → `PROVEN`, and `... control` → `CONTROL OK`.
- [ ] **Step 7: Commit** `git add supabase scripts && git commit -m "Shop access waits for approval; channel attribution (migration 20261214100000, not applied)"`

### Task 2: Edge Functions `customer-signup` and `customer-admin`

**Files:**
- Create: `supabase/functions/_shared/customerAccount.ts` (pure: no Deno globals)
- Create: `supabase/functions/customer-signup/index.ts`, `supabase/functions/customer-admin/index.ts`
- Test: `tests/unit/customerAccount.test.ts`

**Interfaces (produces):**
- `validateSignup(input: unknown): { ok: true; value: { email: string; password: string; name: string; phone: string; consent: true } } | { ok: false; code: 'email' | 'password' | 'password_like_email' | 'name' | 'phone' | 'consent' }`
- `sha256Hex(text: string): Promise<string>` (Web Crypto, works in Node 20 and Deno)
- `customer-signup` POST `{email, password, name, phone, consent}` → `200 {created: true}` | `409 {code:'exists'}` | `400 {code}` | `429 {code:'too_many'}`. Steps: CORS (same list as `line-auth`), validate, `customer_signup_allowed(ip_hash, email_hash)` (IP from `x-forwarded-for` first entry), `admin.auth.admin.createUser({email, password, email_confirm: true, user_metadata: {provider:'email', display_name: name}})`, then service-role update of `profiles` (`display_name, phone, pdpa_consent_at = now()`). "already registered" → 409.
- `customer-admin` POST with the caller's JWT (`verify_jwt` true) `{action:'reset_password', profile_id}` → `200 {temp_password}`: caller must be ADMIN/SUPER_ADMIN (read `profiles.role` with service role for `auth.getUser(jwt)`); target must be role USER without `line_user_id`; generates a 10-character password from an unambiguous alphabet (`crypto.getRandomValues`), `admin.updateUserById(id, {password})`, inserts `customer_password_resets`, writes `auth_audit_logs` action `customer_password_reset`. `makeTempPassword(): string` lives in `_shared/customerAccount.ts`.

- [ ] **Step 1: Write the failing unit tests**: `validateSignup` accepts `{email:'A@Mail.com ', password:'goodpass1', name:' Somchai ', phone:'081-234-5678', consent:true}` → email `a@mail.com`, phone `0812345678`, name `Somchai`; rejects `x@line.invalid` (`email`), `'short'` (`password`), password `a@mail.com` and `A` for email `a@mail.com` (`password_like_email`), phone `12345` (`phone`), `consent:false` (`consent`), name of 101 chars (`name`); `makeTempPassword()` length 10, only `[A-HJ-NP-Za-km-z2-9]`, 50 calls all distinct; `sha256Hex('a')` = `ca978112ca1bbdcafac231b39a23dc4da786eff8147c4e72b9807785afee48bb`.
- [ ] **Step 2: Run** `npx vitest run tests/unit/customerAccount.test.ts` → FAIL (module missing).
- [ ] **Step 3: Implement** `_shared/customerAccount.ts`, then the two `index.ts` files (pattern of `line-auth/index.ts`).
- [ ] **Step 4: Run** the test → PASS; `npx tsc --noEmit -p .` unaffected (functions are outside `src`).
- [ ] **Step 5: Commit**.

### Task 3: Channel library and entry routing

**Files:**
- Create: `src/lib/channel.ts`
- Modify: `src/main.tsx` (before the router starts)
- Test: `tests/unit/channel.test.ts`

**Interfaces (produces):**
- `type Entry = { source: string; campaign: string | null; referrer: string | null; landing: string | null; at: string }`
- `parseEntry(search: string, referrer: string, userAgent: string, inLiff: boolean): { entry: Entry; product: string | null; category: string | null; explicit: boolean }`
- `rememberEntry(e: Entry, explicit: boolean, now?: number): { first: Entry; visit: Entry; isNewVisit: boolean }` (localStorage keys `tc.entry.first`, `tc.entry.visit`, `tc.entry.seen`; visit replaced when `explicit` or more than 30 min since `seen`)
- `currentEntry(): { first: Entry | null; visit: Entry | null }`, `visitorKey(): string` (random 16-byte hex in `tc.visitor`)
- `pendingTarget(): { product: string | null; category: string | null }` and `takePendingTarget()` (sessionStorage `tc.entry.target`, read once)
- `main.tsx`: when `src|cmp|p|c` is in the query and the hash is not a staff route, store via `rememberEntry`, store the target, then `location.hash = '#/shop'` and drop those params with `history.replaceState`. `?entry=liff` keeps priority (LIFF → source `line`).

- [ ] **Step 1: Failing unit tests**: `?src=Instagram&cmp=Summer2026&p=TC-1` → source `instagram`, campaign `summer2026`, product `TC-1`, explicit; no query + referrer `https://l.facebook.com/` → `facebook`; `https://lm.facebook.com/l.php` → `messenger`; `https://l.instagram.com/` → `instagram`; inLiff → `line`; referrer `https://example.org/x` → `website`, referrer host stored `example.org`; nothing → `direct`; UA `... Instagram 300.0 ...` with no referrer → `instagram`; `src=<b>` → `direct`; campaign of 41 chars → null. `rememberEntry`: first never replaced; visit replaced when explicit; replaced after 31 min; kept after 10 min.
- [ ] **Step 2: Run** `npx vitest run tests/unit/channel.test.ts` → FAIL.
- [ ] **Step 3: Implement**.
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit**.

### Task 4: Customer entry page `#/shop`

**Files:**
- Create: `src/pages/auth/ShopEntry.tsx`, `src/lib/i18n.entry.ts`, `src/lib/customerAuth.ts`
- Modify: `src/App.tsx` (route `/shop`, public), `src/auth/guards.tsx` (`RequireAuth` gets `to?: string`; `/app` uses `to="/shop"`)
- Test: `tests/shop-e2e/shop-entry.spec.ts`, fake: `tests/shop-e2e/fakeAccounts.ts` (+ hook into `fakeBackend.ts` routing for `functions/v1/customer-signup`, `auth/v1/token?grant_type=password`, `rpc/shop_note_landing`)

**Interfaces:**
- Consumes: Task 2 function contract, Task 3 `currentEntry`, `visitorKey`, `pendingTarget`.
- Produces: `signUpCustomer(v: {email; password; name; phone; consent}): Promise<{ ok: true } | { ok: false; code: string }>` (calls the function, then `signInWithPassword`), `signInCustomer(email, password): Promise<{ error: string | null }>` (with the existing lockout RPCs), in `src/lib/customerAuth.ts`.

Page (customer look, Thai default, max-width phone column): brand header; "เข้าด้วย LINE" button → `#/liff`; tabs "เข้าสู่ระบบ" / "สมัครสมาชิก"; sign-up fields in the order name, e-mail, phone, password (+ show toggle + the Global note), PDPA consent tick (reuse the text of `MemberForm`); errors mapped per code (`exists` → "อีเมลนี้สมัครแล้ว กรุณาเข้าสู่ระบบ" and switches to the sign-in tab with the e-mail filled); forgot password → shop contact text from `shop_settings_public()` pickup info or a fixed "ติดต่อร้าน" line; in-app browser (UA `FBAN|FBAV|Instagram`) → hint "เปิดในเบราว์เซอร์เพื่อให้จำการเข้าสู่ระบบ" with a copy-link button. On mount: `shop_note_landing` once per visit (ignore errors). Signed in → `navigate('/app')`.

- [ ] **Step 1: Failing e2e** (`shop-entry.spec.ts`): `link ?src=instagram&p=SKU opens the entry page`; `signup creates account and lands in app (waiting)`; `signup existing email switches to sign-in`; `weak password / password = email shows the error`; `sign in with wrong password shows a generic error`; `LINE button goes to #/liff`; `staff login page is unchanged at #/login`; `axe: no serious violations`; `375px width: no horizontal scroll`.
- [ ] **Step 2: Run** `npx playwright test -c playwright.shop.config.ts tests/shop-e2e/shop-entry.spec.ts` → FAIL.
- [ ] **Step 3: Implement**.
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit**.

### Task 5: Customer app: waiting screen, visit recording, deep link, password change

**Files:**
- Modify: `src/auth/AuthProvider.tsx` (`Profile.shop_access?: 'pending'|'approved'|'refused'`), `src/pages/CustomerApp.tsx`
- Create: `src/shop/Waiting.tsx`, `src/shop/ChangePassword.tsx`
- Modify: `src/shop/i18n.account.ts` (strings)
- Test: `tests/shop-e2e/shop-access.spec.ts` (fake members get `shop_access`; fake `shop_*` honour it like the SQL)

**Interfaces:**
- Consumes: Task 1 `shop_note_visit`, `shop_must_change_password`, `shop_password_changed`; Task 3 `currentEntry`, `visitorKey`, `takePendingTarget`.
- Produces: `accessOf(p: Profile | null): 'pending'|'approved'|'refused'` (missing column → `'approved'`; staff roles → `'approved'`) exported from `src/shop/Waiting.tsx`.

Rules: after the existing member form, `accessOf(profile) !== 'approved'` → `<Waiting>` (message, shop contact, "ตรวจสอบอีกครั้ง" button = `refreshProfile`, sign out; Account tab reachable; no shop tabs). Profile is re-read when the app regains focus (existing refresh-on-return hook) so approval shows without a reload. On first render per visit: `shop_note_visit(visitorKey(), visit…, first)`; failures ignored (old database). When approved and a pending target exists: open that product (`ProductDetail`) or the catalogue filtered to the category. E-mail accounts (no `line_user_id`): Account gets "เปลี่ยนรหัสผ่าน" (`supabase.auth.updateUser({password})`, same password rules, then `shop_password_changed`); when `shop_must_change_password()` is true the app shows `<ChangePassword forced>` before anything else.

- [ ] **Step 1: Failing e2e**: `existing member sees the shop as before`; `new LINE member waits` (member form → waiting); `approval while open shows the shop after "check again"`; `refused member sees contact text`; `deep link while waiting opens the product after approval`; `email member forced password change after staff reset`; `old database fallback` (no `shop_access`, `shop_note_visit` 404 → shop works).
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4: Run** → PASS, plus the existing customer specs (`customer-ui`, `customer-bugs`, `checkout-ux`, `delivery`, `member-visibility`, `customer-line`) → PASS.
- [ ] **Step 5: Commit**.

### Task 6: Back office: Members page, menu badge, order source

**Files:**
- Modify: `src/pages/LineMembers.tsx` (title "สมาชิก / Members"; query every profile with role `USER` or with `line_user_id`; columns way-in (LINE/อีเมล), e-mail for e-mail accounts, source + campaign, access badge; filters `รออนุมัติ / อนุมัติแล้ว / ปฏิเสธ / ทั้งหมด` and `LINE / อีเมล`, default filter = waiting when any are waiting)
- Create: `src/ui/ApproveMember.tsx` (dialog: everything / only these groups via the existing `VisibilityTags` picker / refuse with reason), `src/lib/memberAccess.ts` (`setAccess(profileId, access, categories, reason)`, `memberChannels()`, `resetCustomerPassword(profileId)`, `waitingCount()`)
- Modify: `src/ui/Shell.tsx:69` (label "Members", badge with `waitingCount()`, refreshed on focus), `src/shop/ShopAdmin.tsx` order detail (source + campaign line via `shop_admin_order_source`)
- Test: `tests/shop-e2e/members-approval.spec.ts`

**Interfaces:**
- Consumes: Task 1 `shop_member_set_access`, `shop_member_channels`, `shop_admin_order_source`; Task 2 `customer-admin`.

Temp password: shown once in a dialog with a copy button and the text "แจ้งรหัสนี้กับลูกค้า ลูกค้าจะต้องตั้งรหัสใหม่เมื่อเข้าสู่ระบบ"; the button appears only for e-mail accounts.

- [ ] **Step 1: Failing e2e**: `waiting members listed first with the badge count`; `ADMIN approves with everything`; `approve with POD only saves the categories`; `refuse needs a reason`; `e-mail member shows e-mail and source instagram/summer2026`; `reset password shows the temp password once`; `order page shows source`; `old database fallback` (no channel function → columns hidden, page works); existing `line-members`, `member-visibility`, `customer-line`, `backoffice-access` specs still pass.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4: Run** → PASS.
- [ ] **Step 5: Commit**.

### Task 7: Docs and full verification

**Files:**
- Create: `docs/multichannel.md` (how links work with examples per channel, sign-up, approval, what staff do daily, limits, go-live steps: apply migration, deploy the two functions with the recipe, publish; rollback order: app first, then functions, then DB down file)
- Modify: `docs/customer-shop.md` (one paragraph + link)

- [ ] **Step 1:** `npx tsc --noEmit` → clean. `npx vitest run` → all pass.
- [ ] **Step 2:** `npx playwright test -c playwright.shop.config.ts` → all pass except failures that also fail on unchanged main (re-run those on main d626cd1 to prove it). Main e2e suite (`npx playwright test`) → 49/49.
- [ ] **Step 3:** SQL: `scripts/run-multichannel-sql-tests.sh`, down proof + control, security suite with the migration, member-visibility and customer-shop suites with the migration prepended → all pass.
- [ ] **Step 4:** `npm run build` → succeeds (dist not committed until release).
- [ ] **Step 5:** Commit docs; report to the owner in Thai what ran on live data (rollback-mode SQL) and what on the fake backend, and ask for the OK to apply / deploy / publish.
