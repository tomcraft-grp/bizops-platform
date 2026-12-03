# Telegram order notifications

Every message the LINE admin group gets also goes to a Telegram admin group, with the same buttons: **รับออเดอร์**, **รับ + อนุมัติเงิน**, **ปฏิเสธ** (with the LINE reject reasons), and links to the order, the slip and the map. Staff can act from LINE, Telegram or the web; the database lets only the first tap win and tells the other chat who did it.
Owner's request: 2026-12-03 ("ทุกอย่างที่ยิงเข้า Line Group ไปที่ Telegram ด้วย", option 1 = the same buttons as LINE).
Migration `supabase/migrations/20261204100000_telegram_notifications.sql`, rollback `supabase/rollbacks/20261204100000_telegram_notifications_down.sql`, Edge Functions `supabase/functions/tg-webhook/` and `supabase/functions/tg-dispatch/` (shared code `supabase/functions/_shared/telegram.ts`), Settings card `src/pages/TelegramSettings.tsx`.

**Status: LIVE but OFF (2026-12-04, owner: "อนุญาต").** Migration `20261204100000` applied (dry run first; after-check: every LINE / shop / finance / preorder function md5 unchanged, `line_settings` identical, orders, slips and the LINE queue unchanged, Telegram off). Edge Functions `tg-webhook` and `tg-dispatch` deployed (no JWT check; smoke test: 503 / 401 / 403 without credentials). App: merge `551b902`, dist `e5cd04d` (main), `gh-pages` `73db3b4` (rollback target `be0ded4`, keep `ocr/`), live page byte-identical. Next (owner): Settings → Telegram: token, Connect, group code `/bind`, link staff, switch on.

## How it works

| | |
|---|---|
| LINE | **Not changed at all.** Telegram has its own settings, links, codes, queue (`tg_outbox`), minute job (`tg-dispatch`) and its own triggers next to LINE's. A Telegram problem is a warning in the log, never a failed order or a missing LINE message. The test suite checks that every LINE, preorder, finance and shop function is byte-identical. |
| What is sent | New order card (preorders, delivery pin and map buttons included), new / replaced slip, order accepted or cancelled in LINE or on the web ("รับแล้วโดย A (ทาง LINE)"), payment problems, preorder alerts for the group, and an employee's own preorder alerts to their linked Telegram. Each kind has its own switch. |
| Not sent | Customer messages (customers sign in with LINE; they stay on LINE). |
| Buttons | The tap is decided by the database (`tg_act`), acting as the staff member linked to that Telegram account, through the same order and finance functions as LINE and the web. Quick approve (switch and maximum) and the reject reasons are the LINE settings: one rule for both chats. A quick approval from Telegram is recorded like one from LINE (badge "อนุมัติด่วนจาก LINE" on the Payment review page; Post at the end of the day as always). |
| After a decision | The tapped card loses its buttons; a follow-up message also takes the buttons off that order's cards in the group. |
| Delivery | Queue with retries after 1, 2, 5, 15, 60 minutes, then "dead" (shown under Failed in the delivery log with **Send again**). Telegram has no idempotency key (LINE has one), so three cases are told apart: **certainly not delivered** (no connection made, 429 too many requests) = sent again as usual; **maybe delivered** (no answer within 15 s, connection cut, 5xx) = recorded `UNCERTAIN` and sent again **with the note "🔁 ส่งอีกครั้ง: ถ้าเห็นข้อความนี้แล้วข้ามได้"**; **refused** (wrong token, bot removed) = never sent again by itself. A repeated card is harmless: the first tap wins, the other card answers "already accepted". |
| Security | The bot token, the webhook secret and the dispatcher secret are in Vault; the token is never shown again. Telegram's calls are accepted only with the webhook secret; taps count only from the bound group or a private chat with the bot, and only from a linked ADMIN / SUPER_ADMIN account. Codes expire after 10 minutes; 5 wrong codes an hour lock that Telegram account out for the hour. |

## Setting up (once)

1. **@BotFather** in Telegram: `/newbot`, a name and a username ending in `bot` → the **token**. Keep it private (never paste it in a chat; `/revoke` gives a new one).
2. A Telegram **group** with the order staff; add the bot to it.
3. Back office → **Settings → Telegram notifications** (SUPER_ADMIN): paste the token → **Save token and connect** (shows `Connected to @…`).
4. **Make a group code** → send `/bind 123456` in the group within 10 minutes → the bot answers "ผูกกลุ่มนี้เรียบร้อย".
5. Every person who will tap cards: **Link my Telegram** → open the link (or send the 6 digits to the bot in a private chat) → "เชื่อมบัญชีเรียบร้อย". Each person should sign in with their own staff account first, so their name is on the orders they accept.
6. Switch **Telegram notifications on**. The next online order appears in both chats.

## Deploy (each step needs the owner's go)

1. `bash scripts/run-telegram-sql-tests.sh` (all passed), then `DRY_RUN=1 bash scripts/apply-migrations.sh 20261204100000:telegram_notifications:supabase/migrations/20261204100000_telegram_notifications.sql`, then without `DRY_RUN`.
2. `export SUPABASE_ACCESS_TOKEN=$(tr -d '\r\n' < ~/.supabase-token)`;
   `npx --yes supabase@latest functions deploy tg-webhook --no-verify-jwt --project-ref hlvravynjalculvplrxc --use-api --yes` and the same for `tg-dispatch`; `rm -rf supabase/.temp`.
3. Publish the app (merge into `main`, rebuild `dist`, push, deploy `gh-pages`, keep `ocr/`).

## Rollback

App: the previous `gh-pages` commit. Database: the rollback file (removes the job, triggers, functions, tables and the Telegram secrets; LINE is not touched), then delete version `20261204100000` from `supabase_migrations.schema_migrations`, delete the two Edge Functions, and call `deleteWebhook` on the bot. Switching Telegram off in Settings is enough to stop everything without a rollback.

## Verification (2026-12-03)

| What | Where | Result |
|---|---|---|
| SQL suite `supabase/tests/telegram_notifications.sql` (dark, LINE byte-identical, token, codes, group, queue, accept / reject / quick approve from Telegram, LINE ↔ Telegram follow-ups, preorder alerts, retries) | live project, real profiles and catalogue, one transaction that always rolls back | 64 / 64 |
| Rollback proof | live project, rolled back | 6 / 6 |
| Edge Function handlers with fakes (cards, callback data, dispatcher incl. uncertain / repeat marking, webhook) | `tests/unit/telegram.test.ts` | 24 / 24 |
| Settings card in the browser | `tests/shop-e2e/telegram-settings.spec.ts` (fake backend) | 9 / 9 |

Not verified: the real Telegram Bot API (the functions are tested with fakes; the first real check is "Save token and connect" and the first real order).
