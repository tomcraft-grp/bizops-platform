# One customer app for every channel (LINE, Facebook, Instagram, web)

**Status (2026-12-14): LIVE.** Migration `20261214100000_multichannel_access` applied at 21:21, Edge Functions `customer-signup` (v1, verify_jwt off) and
`customer-admin` (v1, verify_jwt on) deployed, app published (main 5f8ca11, gh-pages 6c86838; rollback gh-pages 8517d23, keep `ocr/`). Every existing member was approved by
the migration. No real e-mail sign-up yet. The project's public sign-up stays off (`disable_signup`), so `customer-signup` is the only way in without LINE. Design: `docs/superpowers/specs/2026-12-14-multichannel-storefront-design.md`
(owner decisions O1–O8). This is round 1: entry, accounts, approval, channel attribution. Round 2 (a LINE member adds an e-mail login, merging empty duplicates) and
round 3 (sales by channel report) come later.

## What it does

* The customer app (`#/app`) is no longer LINE-only. People who come from Facebook, Messenger, Instagram, a website or type the address can **sign up with an e-mail and a
  password** and sign in the same way. LINE sign-in works as before.
* Products and the cart are seen **only after signing in** (O2). There is no guest browsing.
* **Every new member waits for approval** (O6), e-mail and new LINE members alike. Members who existed when the migration was applied are approved automatically, so nobody who
  shops today is blocked (O7). An ADMIN or a SUPER_ADMIN approves (O8).
* Approval is also where the product groups are chosen: **everything**, or **only the ticked groups** (the same tags as `docs/member-visibility.md`).
* Every customer, visit and order records its channel, in three values that never overwrite each other:
  * **acquisition**: where the customer first came from (`customer_attribution`, written once);
  * **visit**: where this visit came from (`shop_visits`, one row per 30 minutes);
  * **order**: the channel of the visit the order was placed in (`shop_order_attribution`, written by the database when the order is made).

## Links per channel

The address is the app's address with a few words after `?`. GitHub Pages cannot serve paths such as `/store/product/...`, so the words go in the query:

| Word | Meaning | Example |
|---|---|---|
| `src` | channel: `line`, `facebook`, `messenger`, `instagram`, `fb_page`, `website`, or your own word (letters, digits, `_` `-`, up to 24) | `src=instagram` |
| `cmp` | campaign, up to 40 characters | `cmp=summer2026` |
| `p` | open this product (SKU) after sign-in | `p=KD-001` |
| `c` | open this category after sign-in | `c=Kratom drink` |

Examples (`https://tomcraft-grp.github.io/bizops-platform/`):

* Instagram bio: `…/bizops-platform/?src=instagram`
* Facebook page post for one product: `…/bizops-platform/?src=fb_page&cmp=xmas&p=KD-001`
* Messenger reply: `…/bizops-platform/?src=messenger`
* LINE rich menu: keep the LIFF link; the app knows it is LINE.

Without `src` the app guesses from where the visitor came from (the referring site) and the browser's name; a link opened from nowhere counts as `direct`. Use `src`
whenever you can: in-app browsers often hide where the visitor came from.

The link opens the entry page `#/shop` (sign in with LINE, sign in with e-mail, sign up). After signing in the app opens the product or category of the link.

## Sign-up (e-mail)

Name, e-mail, phone (Thai, 9–10 digits, kept as information), password (8 to 72 characters, not the e-mail or the part before `@`; the note under the field asks for a password
different from the e-mail password and one the customer remembers), and PDPA consent. No e-mail or SMS is sent (no cost, O1). The account is remembered on the device until the
customer signs out (O5).

Limits: 3 sign-ups a day per e-mail and 5 an hour per network address (only a hash of either is stored). Sign-in has the same lockout as the staff sign-in.
In Facebook and Instagram the app shows a note with **คัดลอกลิงก์** to open the link in the phone's browser, because those in-app browsers may forget the sign-in.

**Forgot password:** the customer contacts the shop. On **Members** an ADMIN or SUPER_ADMIN presses **ตั้งรหัสผ่านชั่วคราว**, tells the customer the 10-character password
shown once, and the customer must choose a new password at the next sign-in. Every reset is in the activity log.

## What staff do

* The menu **Members** (was *LINE members*) shows a number when members are waiting. The page opens on the waiting members.
* Each row shows the way in (LINE or e-mail) and where the member came from.
* **อนุมัติ** → *เห็นสินค้าทั้งหมด* or *เฉพาะกลุ่มที่เลือก* (tick at least one group). **ปฏิเสธ** needs a reason. Both are in the activity log with who, whom, from, to.
* A waiting or refused member sees a page saying so, can update their name and phone, and is let in as soon as the shop approves (the page checks again every minute and when
  the customer comes back to it). The database returns no products to them in the meantime.
* The order drawer (*Online shop → Orders*) shows **มาจาก: Messenger · xmas** when the order has a channel.

## Limits (round 1)

* E-mails and phones are not verified, so they never join two accounts by themselves.
* A person who signs in with LINE and also signs up with e-mail has two accounts until staff merge them (round 2, below; only when one of them is empty).
* No Telegram message for a new waiting member yet: the menu number is the signal.
* No CAPTCHA (paid plan) and no reset e-mail (the free mailer reaches only team addresses).
* Staff accounts are never blocked by the approval rule.

## Parts

| What | Where |
|---|---|
| Approval, attribution tables, rate limit, password state, staff functions | `supabase/migrations/20261214100000_multichannel_access.sql` |
| Sign-up / temporary password | `supabase/functions/customer-signup`, `supabase/functions/customer-admin`, rules in `supabase/functions/_shared/customerAccount.ts` |
| Link words, channel guess, remembered entry | `src/lib/channel.ts`, `src/main.tsx` |
| Entry page | `src/pages/auth/ShopEntry.tsx`, `src/lib/customerAuth.ts`, texts `src/shop/i18n.entry.ts` |
| Waiting page, new password | `src/shop/Waiting.tsx`, `src/shop/ChangePassword.tsx`, `src/pages/CustomerApp.tsx` |
| Members page, approval, menu number, order source | `src/pages/LineMembers.tsx`, `src/ui/ApproveMember.tsx`, `src/lib/memberAccess.ts`, `src/ui/Shell.tsx`, `src/shop/ShopAdmin.tsx` |

The app works before and after the migration: without it the new parts are left out (e-mail sign-up then fails with "try again", so deploy the functions only after the migration).

## Tests

* `bash scripts/run-multichannel-sql-tests.sh`: the migration plus 55 checks on the real data, always rolled back (`applied` after it is applied).
* `bash scripts/run-multichannel-down-proof.sh` (+ `control`): the rollback restores the public schema exactly.
* `supabase/tests/security_access.sql` now expects the new functions in its lists (it fails G3 on a database without the migration).
* Unit: `tests/unit/customerAccount.test.ts`, `tests/unit/channel.test.ts`.
* Browser (fake backend): `tests/shop-e2e/shop-entry.spec.ts`, `shop-access.spec.ts`, `members-approval.spec.ts`.

## Going live (each step needs the owner's OK)

1. Apply the migration (SQL editor or MCP `apply_migration`). Existing members become approved; new members wait from then on.
2. Deploy the functions from the main worktree:
   `export SUPABASE_ACCESS_TOKEN=$(tr -d '\r\n' < ~/.supabase-token)`
   `npx --yes supabase@latest functions deploy customer-signup --no-verify-jwt --project-ref hlvravynjalculvplrxc --use-api --yes`
   `npx --yes supabase@latest functions deploy customer-admin --project-ref hlvravynjalculvplrxc --use-api --yes` (keeps verify_jwt on)
   then `rm -rf supabase/.temp`. Optional secret `SIGNUP_HASH_SALT`.
3. Publish the app (gh-pages, keep `ocr/`).
4. Try: sign up from a phone browser with `?src=instagram`, see the waiting page, approve on Members, see products, place a test order, check *มาจาก* in the order drawer.

## Rollback

In this order: publish the previous app; delete the two functions (left in place, sign-up fails without the migration and the temporary password has no record table); run
`supabase/rollbacks/20261214100000_multichannel_access_down.sql` and delete version `20261214100000` from `supabase_migrations.schema_migrations`. The down file refuses while
visits, order channels or real acquisition rows exist (set `app.multichannel_down_force = 'on'` in the same transaction to drop them). After it, members who were waiting see
everything (the old rule), so refuse or delete them first. E-mail accounts stay as accounts.

# Round 2: one person, one account

**Status (2026-12-15): LIVE.** Owner OK for all four steps. Migration `20261215100000_customer_identities` applied (data fingerprint unchanged; history backfilled:
12 LINE + 2 e-mail rows; after-apply SQL: identity 49/49, security 75/75, multichannel 55/55, member_visibility 48/48, customer_line 63/63, payment_notice 45/45).
Functions: `line-auth` v4 (was v3 of 2026-11-13, verify_jwt off), `customer-account` v1 (new, verify_jwt on), `customer-admin` v2 (was v1, verify_jwt on).
App: main 11ede82 (merge 6243526), gh-pages 643ccfd (rollback 6c86838, keep `ocr/`). Not yet tried with a real LINE account (step 5 below).
Design §5.5; plan `docs/superpowers/plans/2026-12-14-multichannel-round2.md`.

## What it adds

* **A LINE member adds an e-mail sign-in to the same account.** Account tab → *เข้าระบบจากเว็บด้วยอีเมล* → e-mail, password (same rules and note as sign-up), confirm.
  Afterwards they can sign in from a browser, Facebook or Instagram with the e-mail, into the same account (same points, orders, approval). Being signed in with LINE is
  the proof; no e-mail is sent. If another account already has the address: "contact the shop to join the two accounts". The Account tab then offers *เปลี่ยนรหัสผ่าน*.
* **LINE sign-in finds the member by the LINE id first** (`line-auth`), so a LINE account whose sign-in e-mail became a real address still opens with LINE. A LINE id
  that no profile has makes a new account as before; a disabled profile is refused; it never makes a second account for a LINE id a profile already has.
* **Sign-in history** (`customer_identities`): every LINE id and real e-mail an account uses, when it was linked or unlinked, by whom and why (สมัคร, ข้อมูลเดิม,
  เพิ่มเอง, รวมบัญชี). Written by a trigger on `profiles`, so every path records it the same way. Existing members got their current LINE id / e-mail as `backfill`.
  Members page → *ประวัติการเข้า* on a row. LINE ids are shown shortened.
* **Accounts that may be the same person**: Members page → *บัญชีที่อาจซ้ำ (n)*: active customer accounts with the same phone (9+ digits) or the same e-mail. Names
  are never compared. Nothing merges by itself.
* **Merge an empty duplicate** (ADMIN or SUPER_ADMIN): choose which account stays. Allowed only when the account that is closed has nothing in it: no orders, points or
  loyalty card, finance customer, deposits, customer link, feedback or anything else that points at it (the database reads the list of tables at run time; visits,
  channel rows, product tags, bind codes and addresses do not count, addresses move). Refused when both have LINE or both have an e-mail sign-in. The duplicate's LINE id
  or e-mail moves to the main account, the duplicate is disabled (signed out everywhere, `merged_into` set) and the auth user is banned. When an e-mail moves, the main
  account gets a temporary password shown once; the customer must choose a new one at the next sign-in. Written to the history and the activity log
  (`customer_merge`). It cannot be undone from the screen.
* *ตั้งรหัสผ่านชั่วคราว* now also works for a LINE member who added an e-mail sign-in.

## Rules in the database (migration 20261215100000)

* `profiles.email` changes only inside `customer_set_login_email` and `customer_merge_finish` (service role only, through the Edge Functions); the merge may disable the
  duplicate. Everything else keeps the old `protect_profile_columns` rules.
* `customer_merge_check(main, dup, actor)`: the actor is an active ADMIN / SUPER_ADMIN, both are customers, the main account is active, the duplicate is not merged and
  is empty, not both LINE, not both e-mail, something to move. `customer_merge_finish` checks again and moves.
* Staff read through `shop_member_identities(profile)` and `shop_member_duplicates()`; the history table itself is closed to everyone signed in.

## Tests (round 2)

* `bash scripts/run-customer-identity-sql-tests.sh`: the migration and 48 checks on the real data, always rolled back (`applied` after it is applied).
* `bash scripts/run-customer-identity-down-proof.sh` (+ `control`): the rollback restores the schema exactly.
* Unit: `tests/unit/lineAccount.test.ts` (which account a LINE sign-in opens), `tests/unit/customerAccount.test.ts` (`validateLogin`).
* Browser (fake backend): `tests/shop-e2e/add-email-login.spec.ts`, `tests/shop-e2e/members-merge.spec.ts`.

## Going live (round 2; each step needs the owner's OK) — the order matters

1. Apply the migration (`scripts/apply-migrations.sh 20261215100000:customer_identities:supabase/migrations/20261215100000_customer_identities.sql`).
2. Deploy **`line-auth` first** (`--no-verify-jwt`, as before). It must be live before any LINE account gets a real sign-in e-mail.
3. Deploy `customer-account` (verify_jwt on) and `customer-admin` (verify_jwt on).
4. Publish the app (keep `ocr/`).
5. Try with a test LINE account: add an e-mail on the Account tab, sign out, sign in on the web with it (same account), open the app in LINE again (same account).

## Rollback (round 2)

Publish the previous app, then delete `customer-account` and put the previous `customer-admin` back. **Keep the new `line-auth`** once any LINE member added an e-mail
sign-in or was merged: the old one would make a new, empty account for them. Then `supabase/rollbacks/20261215100000_customer_identities_down.sql` (refuses while such
members or merged accounts exist unless `app.identity_down_force = 'on'`), and delete version `20261215100000` from `supabase_migrations.schema_migrations`.

# Round 3: Sales by channel

**Status (2026-12-15): LIVE.** Owner OK for both steps. Migration `20261216100000_channel_report` applied (profiles 14, shop_orders 35, finance_invoices 35
unchanged; version recorded); after-apply SQL on the live DB: channel_report 19/19, multichannel 55/55, security_access 75/75, report_schedules 43/43. App: merge
e2f0709, main f715b5c (dist), gh-pages 5d0053d byte-identical, stamp 0.1.0+e2f0709 (rollback gh-pages 643ccfd, keep `ocr/`). No Edge Function changed. Design §5.6; plan
`docs/superpowers/plans/2026-12-15-multichannel-round3.md`.

## What it adds

Reports → **Sales by channel** (tab `?tab=channels`, also under *Sales* in All reports; anyone with `reports:view` sees the tab, the database answers only ADMIN /
SUPER_ADMIN). For a period of Bangkok days (default the last 30 days; *This month*, *Last month*; at most one year) one line per channel, and with *By campaign* the
campaign lines under their channel, the all-channels total last. CSV and Print / PDF as every report.

| Column | Counted |
|---|---|
| Landings | devices (`shop_visits.visitor_key`) that started a visit in the period, signed in or not |
| Sign-ups | customer accounts (USER, not merged away) created in the period; channel = their acquisition source, none = *Unknown* |
| Approved | of those sign-ups, the ones approved now |
| Orders, Revenue | orders created in the period that are not cancelled, and their total; channel = the order's source, none = *Before channel tracking* (orders placed before round 1, 14 Dec 2026) |
| Average order, Sign-ups per landing, Orders per sign-up | worked out by the app; "—" when there is nothing to divide by |
| Customers, Returning | the people who placed those orders; returning = 2 or more orders that are not cancelled up to the end of the period (any channel) |

Every order before 14 Dec 2026 shows as *Before channel tracking*: the shop did not record channels then, and the report does not guess.

## Parts

* `supabase/migrations/20261216100000_channel_report.sql`: `shop_channel_report(p_from date, p_to date)` (read-only, staff only, no table, no trigger).
  Errors `CHANNEL_BAD_PERIOD`, `CHANNEL_PERIOD_TOO_LONG` (Thai in `errorMessages.db.ts`).
* `src/lib/channelReport.ts` (fetch, rates, row names, CSV lines), `src/reports/ChannelReport.tsx` (the tab), `src/pages/Reports.tsx`, `src/reports/ReportHub.tsx`,
  Thai in `src/lib/i18n.reports.ts`.

## Tests (round 3)

* `bash scripts/run-channel-report-sql-tests.sh` (`applied` after it is applied): the migration plus 19 checks, always rolled back. Made-up people, visits and orders
  dated March 2001 prove each count, the Bangkok day edge, cancelled orders left out, the row order and the staff check; C13 checks the real last year against the
  orders table.
* Unit: `tests/unit/channelReport.test.ts`, `tests/unit/reportsActivityThai.test.ts` (Thai of the new texts).
* Browser (fake backend): `tests/shop-e2e/channel-report.spec.ts`.

## Going live (round 3; each step needs the owner's OK)

1. Apply the migration (`scripts/apply-migrations.sh 20261216100000:channel_report:supabase/migrations/20261216100000_channel_report.sql`), then
   `bash scripts/run-channel-report-sql-tests.sh applied`.
2. Publish the app (keep `ocr/`). No Edge Function changes.

Before step 1 the new tab says the database update is not installed; nothing else depends on it.

## Rollback (round 3)

Publish the previous app, then `supabase/rollbacks/20261216100000_channel_report_down.sql` (drops the one function) and delete version `20261216100000` from
`supabase_migrations.schema_migrations`. No data is lost: the function only reads.

## Round 3 follow-up: report fixes

**Status (2026-12-15): LIVE.** Owner OK for both steps. Migration `20261216110000_channel_report_no_staff` applied after Supabase maintenance (profiles 15,
shop_orders 35, finance_invoices 35, shop_visits 7 unchanged; version recorded; 4 of the 5 visiting devices were staff devices). After-apply SQL on the live DB:
channel_report 20/20, security_access 75/75, activity_log 39/39; multichannel_access 53/55: its two B1 backfill checks (every profile approved, every LINE
member backfilled) no longer hold because a real new LINE member joined at 21:16 and is waiting, as designed. App: merge e179630, main 409cb05, gh-pages
15df25a byte-identical, stamp 0.1.0+e179630 (rollback gh-pages 5d0053d, keep `ocr/`). Before publishing: shop e2e 936/937 (the one failure was a full disk
while saving a screenshot; that file alone 7/7), main e2e 49/49.

Four small points found after round 3 went live.

| Point | Change | Where |
|---|---|---|
| Staff trying the shop counted as visitors | a device that a staff member (role other than USER) ever signed in on is not a landing, before or after the sign-in | migration `20261216110000_channel_report_no_staff` (same function, one filter; read-only) |
| "(no campaign)" line repeating its channel with "By campaign" on | left out when it is the channel's only campaign line (table and CSV) | `src/lib/channelReport.ts` `shownRows` |
| Refusal for someone who may not see the report was the generic Thai line | now "คุณไม่มีสิทธิ์ดูยอดขายตามช่องทาง" | `src/lib/errorMessages.db.ts` |
| `activity_log.sql` X4 expected 13 watched tables, live has 14 since report_schedules (2026-12-09) | checks the 13 tables of that migration by name | `supabase/tests/activity_log.sql` |

On 2026-12-15 the live database had no shop visits yet, so the first point changes no number today.

Tests: `scripts/run-channel-report-sql-tests.sh` (now sends 20261216110000 with the tests) 20/20 with the new C14, RED 16/20 against the live function first;
rollback file checked both ways (filter present after the migration, gone after the down file; grants kept); security_access 75/75, multichannel_access 55/55,
activity_log 39/39 (test only); unit 2179/2179, `tsc -b` clean; shop e2e channel-report 8/8 (row count with "By campaign" 7 → 5), reports-activity 7/7.

Going live (owner's OK): `scripts/apply-migrations.sh 20261216110000:channel_report_no_staff:supabase/migrations/20261216110000_channel_report_no_staff.sql`,
then `scripts/run-channel-report-sql-tests.sh applied`, then publish the app. Rollback: `supabase/rollbacks/20261216110000_channel_report_no_staff_down.sql` and
delete version `20261216110000`; the app needs no change for either order.
