# Multi-channel customer app (LINE + Facebook + Instagram + web): design

Date: 2026-12-14. Status: approved by the owner 2026-12-14 (with O8). Brief: owner's pasted "Multi-Platform Customer Commerce Frontend Integration".

## 1. Intent

Today the customer app (`#/app`) can only be entered with a LINE account. The shop wants to sell to people who arrive from
Facebook, Messenger, Instagram or a plain browser and have no LINE, through the **same** app, cart, orders, payments and points,
and wants to know which channel each customer, visit and order came from.

One customer app. One order engine. One customer record per person. Many ways in.

## 2. Decisions made by the owner (2026-12-14)

| # | Decision |
|---|---|
| O1 | Customers without LINE sign up with **e-mail + password**; the phone number is collected as information. **No SMS, no paid service, no verification e-mail.** |
| O2 | Products and the cart are seen **only after signing in** (no guest browsing). What a person sees is decided by the category tags staff give them. |
| O3 | Orders belong to the account the customer registered. |
| O4 | Under the password field: "please use a password that is not the same as your e-mail password, but one you will remember". |
| O5 | Signing in is always remembered on that device. |
| O6 | **Every new member waits for staff approval** before seeing any product, e-mail **and new LINE members alike**. |
| O7 | Existing LINE members keep working exactly as today (they are not put back into "waiting"). LINE sign-in itself is unchanged. |
| O8 | **ADMIN may approve too**, not only SUPER_ADMIN. |

## 3. What exists (audit, main d626cd1)

* **One customer id already**: `profiles.id` (= the Supabase auth user). Orders (`shop_orders`), invoices/receipts (`finance_*`),
  wallet, points (`rw_points_ledger`), rewards, deposits all reference it (`on delete restrict`). No new customer table is needed.
* **LINE sign-in**: LIFF → Edge Function `line-auth` verifies the LINE ID token and finds-or-creates a user with the synthetic
  address `line_<id>@line.invalid`; `profiles.line_user_id` is set by the service role only. After the first sign-in the member
  form asks name + phone + PDPA consent (`profiles.phone`, `pdpa_consent_at`).
* **Gate**: `#/app` is behind `RequireAuth`, which sends a stranger to the **staff** login page. Every `shop_*` function starts with
  `shop_require_user()`, so a guest reads nothing. Public self sign-up does not exist (`#/register` → login).
* **Who sees what**: `shop_member_categories` + `shop_visible_categories()` (null = everything). No tags = every product.
  Applied by every way to a product (catalogue, search, product page, home, quote, checkout, DEV APP data source). Set by SUPER_ADMIN
  on the LINE members page (`shop_member_set_categories`), audited in `auth_audit_logs`.
* **Phone numbers of LINE members are typed, never verified**, and e-mails will not be verified either (O1). Neither may ever be
  used to join two accounts automatically (that would let anyone take over an account by typing someone's phone).
* **E-mail**: no custom SMTP. The built-in mailer only reaches team-member addresses, 2 e-mails/hour. Customers therefore receive no
  e-mail from us (no confirmation, no reset link).
* **Hosting**: GitHub Pages + `HashRouter`, `base: './'`. Deep links are query strings on the site root (`?p=SKU&src=instagram`),
  rewritten to a hash route in `main.tsx` (as `?entry=liff` already is). `/store/product/{id}` paths are not possible on Pages.
* **Instagram** has no consumer login API any more (Basic Display API ended 2024-12); Facebook Login would need a Meta app. Neither
  is used: Facebook / Instagram customers sign up with e-mail.

## 4. Approaches considered

1. **Chosen: one account per person in Supabase Auth, a second way in (e-mail + password) next to LINE, a per-person shop access
   state, attribution tables beside the existing ones.** Reuses `profiles.id` everywhere; no change to orders, finance, points.
2. Separate "customer" table with identities mapped to it, profiles only for staff. Rejected: every order, invoice, ledger row and
   RLS policy keys on `profiles.id`; moving that is a rewrite of the money path with no gain.
3. Anonymous Supabase sessions for guests, upgraded at checkout. Rejected by O2 (no guest browsing) and it would fill `profiles`
   with throw-away rows.

## 5. Design

### 5.1 Entry links and attribution (front end)

Link format (any channel, any campaign), all optional:

```
https://tomcraft-grp.github.io/<site>/?src=instagram&cmp=summer2026&p=TC-000123
   src  = line | facebook | messenger | instagram | fb_page | website | direct | <other short word>
   cmp  = campaign code (a-z 0-9 - _ , max 40)
   p    = open this product after sign-in;  c = open this category
```

* `main.tsx` reads `src/cmp/p/c` before the router starts, stores them, and routes to the new customer entry `#/shop`
  (the staff root `#/` is untouched).
* No `src`: derived from `document.referrer` host (`l.facebook.com`/`m.facebook.com` → facebook, `lm.facebook.com`/messenger →
  messenger, `l.instagram.com` → instagram, inside LIFF → line, other host → website, none → direct). User agent is only a last hint
  (`FBAN`/`FBAV`/`Instagram`/`Line/`), never the only rule.
* Stored on the device: **first touch** (kept forever, for the acquisition source) and **this visit** (replaced when a new link with
  `src`/`cmp` is opened, or after 30 minutes away). Values are sanitised (lower case, allowed characters, length caps).
* Product/category deep links survive the sign-in and the approval wait (`returnTo` already keeps the query).

### 5.2 Customer entry page `#/shop` (new)

Signed in and approved → `#/app` (opening `p`/`c` if given). Otherwise one customer-styled page (brand look, Thai default,
mobile first), not the staff login:

* **Continue with LINE** (the existing LIFF flow; outside LINE it goes through LINE's web login as today).
* **Sign in with e-mail** (e-mail + password, show-password toggle).
* **Create an account**: name, e-mail, phone (Thai format, required, information only), password (min 8, not equal to the e-mail,
  show-password toggle, the O4 note under it), PDPA consent tick with the existing consent text. Source/campaign travel with it.
* Inside Facebook/Instagram's in-app browser: a small "open in your browser" hint (in-app browsers may forget sign-ins; O5 holds in
  a normal browser).
* Forgot password: "contact the shop" with the shop's contact from settings; staff set a temporary password (5.5).

`RequireAuth` on `#/app` sends a signed-out customer to `#/shop` instead of the staff login.

### 5.3 Accounts (server)

* **Edge Function `customer-signup`** (`verify_jwt = false`, same CORS list as `line-auth`): validates input, refuses
  `*.invalid` addresses, rate-limits (per IP hash and per e-mail hash in a new table, e.g. 5 per hour per IP, 3 per day per e-mail),
  creates the user with `email_confirm: true` and metadata `{provider:'email', display_name}`, writes phone + `pdpa_consent_at` +
  attribution to the profile with the service role. Answers with a neutral message when the e-mail already exists ("sign in
  instead"); the client then signs in with `signInWithPassword`. Public `auth.signUp` stays unused; the project's "allow sign-ups"
  setting is checked and left as it is.
* **Sign-in**: `supabase.auth.signInWithPassword`, with the existing per-e-mail lockout (`recent_login_failures` /
  `record_login_attempt`, 5 failures → 15 minutes). Sessions persist in local storage with refresh-token rotation (O5: already
  the supabase-js default; nothing expires them except sign-out, a staff disable, or a password reset).
* Role is always USER (`handle_new_user` is unchanged; roles are only given by `line_member_set_access`).

### 5.4 Shop access: waiting for approval (O6, O7)

* `profiles.shop_access text not null check in ('pending','approved','refused')`. Migration: existing rows → `approved` (O7),
  then column default `pending` (every new profile: e-mail sign-up, new LINE member, new staff user).
  Not in the client `update` grant: only functions change it.
* `shop_visible_categories()` gains one rule: a **USER** whose `shop_access <> 'approved'` sees **nothing** (`'{}'`). Staff roles are
  never blocked by it. Because every way to a product already goes through this function, a waiting member cannot browse, quote,
  order, pre-order or reach a product by link. Other money functions (wallet, points transfer, rewards) are unaffected; a waiting
  member owns nothing yet.
* Customer app for a waiting member: after the member form, a "waiting for the shop to approve your account" screen (with the
  shop contact) instead of the shop tabs; Account (own details, sign out) stays reachable. Refused: "please contact the shop".
* **Approval** on the members page (5.6): *Approve: everything* or *Approve: only these groups* (the existing tag picker, saved with
  `shop_member_set_categories` in the same call), or *Refuse* with a reason. New function `shop_member_set_access(p_profile,
  p_access, p_categories, p_reason)`, ADMIN or SUPER_ADMIN (O8); the groups chosen at approval are saved by it. Changing the
  tags of an already approved member afterwards stays SUPER_ADMIN only (unchanged rule; builder's call). Every change written to `auth_audit_logs`
  (`shop_access_change`) and shown in the activity log.
* Staff are told: a "waiting" count on the members menu item, and a Telegram message per new waiting member through the existing
  Telegram outbox (if the outbox can take a new kind without a redeploy of `tg-dispatch`; otherwise the count only).

### 5.5 Identity and linking

* **Identity record**: `customer_identities(profile_id, kind 'line'|'email', value_hash/visible value, linked_at, unlinked_at,
  by, reason)` filled for every existing LINE member (backfill from `profiles.line_user_id`) and every e-mail sign-up, so staff see
  how a person signs in and the history of links. History rows are never deleted.
* **Add an e-mail login to a LINE account** (prevents duplicates going forward): in Account, a LINE member can add e-mail +
  password, then sign in on the web with them into the **same** account. Proven by being signed in with LINE. Done by an Edge
  Function (`customer-add-login`) with the admin API. `line-auth` is changed to find the user by `profiles.line_user_id` first and
  only then by the synthetic address, so changing the account's e-mail never breaks LINE sign-in. (Tested against both kinds of
  account before release; O7.)
* **Duplicates** (same person signed up twice): staff see candidates on the members page (same phone, or same e-mail, shown as a
  hint only, never acted on automatically; names are never used). *Merge* is staff-only and allowed in the first release only
  when the duplicate has no orders, invoices, wallet movements or points: the duplicate's identities move to the main account, it
  is disabled with `merged_into`, and the move is written to the identity history. Duplicates **with** history are listed but not
  merged (financial rows are immutable by design); merging those is a later step.
* **Staff password reset** (no e-mail available): SUPER_ADMIN/ADMIN set a temporary password through an Edge Function; the
  customer must choose a new one on the next sign-in (flag in `app_metadata`, the change happens in a fresh session so the
  re-authentication rule is satisfied). Audited.

### 5.6 Back office

* The **LINE members** page becomes **Members**: every customer account (role USER), LINE and e-mail, with filters
  *waiting / approved / refused* and *LINE / e-mail*, the acquisition source and campaign on each row, the approval actions,
  linked identities, duplicate hints, and the existing tags / back-office access / customer-card link features unchanged.
* **Order detail** (Online shop → Orders): order source + campaign.
* **Reports hub → "Sales by channel"**: per source (and per campaign) for a date range: landings, new sign-ups, approved members,
  orders, revenue (from orders that are not cancelled), conversion (orders / sign-ups, sign-ups / landings), average order value,
  returning customers (customers with a second order). Uses the existing report page and CSV/print.

### 5.7 Attribution data (server)

Three values that never overwrite each other:

| What | Where | Written |
|---|---|---|
| Acquisition source | `customer_attribution(profile_id pk, source, campaign, referrer_host, landing, first_seen_at, signed_up_via)` | once, at sign-up (`customer-signup`) or on a LINE member's first app open; never updated. Existing members: `source='line'`, `campaign null`, marked as backfilled. |
| Session source | `shop_visits(id, profile_id null, visitor_key, source, campaign, referrer_host, landing, started_at)` | at every visit start (5.1). Signed-in: `shop_note_visit(...)`. Before sign-in: an anon-callable `shop_note_landing(...)` with no personal data (random device key), strict caps (per key per hour and a global hourly cap), used only for the landing / conversion numbers. |
| Order source | `shop_order_attribution(order_id pk, source, campaign, visit_id)` | by an `AFTER INSERT` trigger on `shop_orders` from the caller's latest visit (last 7 days), else `direct`. `shop_place_order` is not changed. |

Reads: staff only (RLS + functions). A customer never sees attribution.

## 6. Security and privacy

* All authorisation stays in the database (RLS + `SECURITY DEFINER` functions re-checking `auth.uid()` and role); the front-end
  gate is cosmetic. New tables: RLS on, no client grants except what a function needs; new functions revoked from `public/anon`
  except `shop_note_landing`. The security test suite (`security_access.sql` G3/M1/D5) must keep passing.
* Sign-up and sign-in are rate-limited; error text does not reveal whether a password or an e-mail was wrong at sign-in.
* Waiting / refused members cannot reach products, prices of hidden products, or ordering (one rule in one function).
* Customers cannot read other customers' orders (unchanged RLS); attribution is staff-only.
* PDPA: consent tick with the existing text and time stamp at sign-up; the data kept is name, e-mail, phone, and the channel
  information; landings before sign-in hold no personal data.
* Not available on the Free plan / without paid services, stated as limits: no CAPTCHA (Turnstile needs a Cloudflare account),
  no leaked-password check, no e-mail or SMS verification.

## 7. Non-goals

SMS/OTP; e-mail confirmation or reset links; Facebook or Instagram login; guest browsing or guest cart; a second cart or order
engine; automatic merging; merging accounts that have orders or money; native apps.

## 8. Delivery (each step: migration rehearsed in rollback mode on the live project, rollback file, tests; applying and publishing
only with the owner's OK)

1. **Entry + accounts + approval**: 5.1, 5.2, 5.3, 5.4, attribution tables and acquisition/session/order recording (5.7),
   members page filters and approval (5.6 first part), order source on the order page.
2. **Identity and linking**: 5.5 (identity history, add e-mail login to LINE, `line-auth` lookup change, empty-duplicate merge,
   staff password reset).
3. **Sales by channel report**: 5.6 report.

## 9. Left to the builder

Exact table/column names, copy text (Thai/English), the caps' exact numbers, how the waiting screen looks inside the existing
layout system, test file layout. Must keep: the existing e2e suites (main 49, shop), the SQL suites, `tsc`, unit tests green; LINE
sign-in verified unchanged for an existing member and a brand-new LINE member (waiting).
