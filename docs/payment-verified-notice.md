# Telling the customer that their payment is confirmed

When staff approve a payment slip, the customer gets one LINE message and a notice in the customer app. Nothing else sends it.

## When
The first time a slip **sent by a customer** goes from "waiting" to "confirmed" or "posted", whichever way staff do it: Confirm, Confirm & Post, the one-step verify, or quick approve in LINE / Telegram. One database trigger (`finance_evidence_notice`) covers them all.

Nothing is sent when a slip is uploaded, opened, rejected or sent back, when a confirmed payment is posted later, or for a payment typed in by staff. Wallet top-up slips are not part of it.

## Once
`finance_payment_notices` has one row per slip (primary key) and `line_outbox` one `payment_verified` row per slip (unique index). Pressing twice, two people at the same moment, and a retry all end in the same single message. The outbox id is LINE's retry key, so LINE does not deliver a retried message twice either.

## How it travels
`finance_payment_evidence` → trigger → `finance_payment_notices` + `line_outbox` → Edge Function `line-dispatch` → LINE. This is the queue the order cards already use: retries after 1, 2, 5, 15 and 60 minutes, then "not delivered".

Before sending, the dispatcher asks LINE whether the customer is a friend of the account. LINE answers "accepted" to a message for somebody who blocked the account, so without this question such a message would be recorded as sent.

A problem here never touches the payment: the approval, the receipt and the ledger do not wait for it.

| What staff see in Payment review | Meaning |
|---|---|
| Customer told on LINE | LINE accepted the message for a customer who is a friend |
| LINE message waiting / failed, trying again | in the queue |
| LINE message not delivered | gave up, or the customer is not a friend; "Send on LINE again" is offered |
| No LINE account / LINE is off / this message is off | told in the app only |
| Withdrawn | the approval was taken back before the message went out |

If a confirmed slip is rejected **after** the message was sent, staff are warned to contact the customer: no correction is sent by itself.

## Audit
`finance_payment_notices_for` returns, per payment: payment id, customer, order, invoice, receipt, status, who approved it and when, the LINE status, tries, time sent, the last error, and when the customer read it in the app. "Send again" is in the payment's activity (`evidence.notice_resend`). Notices are never deleted by the app.

## Switch
Settings → LINE notifications → "Tell the customer on LINE when their payment is confirmed" (on by default). Each message counts against the LINE Official Account's monthly quota. The app notice does not depend on the switch.

## Release
1. `supabase functions deploy line-dispatch --no-verify-jwt --project-ref <ref>` (first: an older dispatcher does not know the message)
2. migration `20261212100000_payment_verified_notice.sql`
3. the app (it also works against a database without the migration)

Rollback: `supabase/rollbacks/20261212100000_payment_verified_notice_down.sql`. It deletes the notices; export them first when that history matters. Payments are not touched.

## Tests
- `scripts/run-payment-notice-sql-tests.sh [applied]`, `scripts/run-payment-notice-down-proof.sh` (always rolled back)
- `tests/unit/lineDispatch.test.ts`, `tests/unit/paymentNotice.test.ts`
- `tests/shop-e2e/payment-notice.spec.ts`
