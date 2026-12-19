# Customer debtors and credit terms (migration 20261219120000)

## Why the Receivables list was empty
The "Outstanding & aging" tab added up only the orders stored on the device (IndexedDB). On the real back office there are none, so it showed ฿0.
Real customer debt lives in two server ledgers that the tab never read:

| Ledger | Tables | What it holds (live, 2026-12-19) |
|---|---|---|
| Opening balances | `customers`, `ar_import_batches`, `ar_open_items`, `ar_receipts`, `ar_receipt_allocations` | 23 customers, 339 items, 51,820 imported, 50,820 still owed |
| Central ledger | `finance_customers`, `finance_invoices`, `finance_receipts`, `finance_allocations`, `finance_payment_evidence` | 10 customers (LINE members), online-order invoices, 15,482 still owed |

The opening ledger was shown only in the "Opening balances" tab, labelled as separate from the live ledger. The three customer lists
(device, opening, central) had no link between them, and credit permission existed only on device customers (POS).

## What changed
* `ar_debtor_overview()` – one row per debtor: every central customer (with its linked opening customer) and every opening customer not linked yet.
  Outstanding = opening left (imported outstanding − posted opening receipts) + Σ (open invoice − posted allocations). Each document is counted once, in its own ledger;
  nothing is copied between ledgers. Age counts from the document date; "overdue" = invoices past their due date (opening items have no due date).
* `ar_debtor_history(customer, opening)` – statement; Σ(debit − credit) = outstanding. Voided / cancelled / reversed lines are shown with `info`, not counted.
* Credit terms on `finance_customers`: `credit_allowed` (default false), `credit_limit` (NULL = no limit), `credit_days`, `credit_status` (active/suspended), `credit_note`.
  Changed only by `ar_set_credit_terms` (finance manager, reason required, logged as `credit.terms` with before/after in `finance_events`).
* `customers.finance_customer_id` (unique): an opening customer is the same person as one central customer. `ar_link_opening_customer` links, creates a central record
  from the opening customer (no LINE needed), or unlinks (reason required); logged. Documents never move.
* `finance_create_invoice(…, p_credit_override)`: an invoice due after its issue date is a credit sale. Not allowed / suspended / over the limit (opening + open invoices + new)
  is refused; a finance manager may approve it with a reason (≥ 5 characters), logged as `credit.override`. An invoice due on its issue date (pay now) is not checked.
  Online-shop invoices are created by the shop functions and are untouched.

## Not changed (on purpose)
* Online-shop orders still create an invoice that the customer pays by slip / QR; they are not "credit sales" and are not blocked. A LINE member with unpaid online
  orders shows as owing without credit (banner on the list).
* Store credit sales (`finance_issue_order_invoice`) are already gated at the POS by the device customer's own limit and are recorded centrally after the sale;
  the server does not refuse them (refusing would lose a real receivable). They count toward the central limit and show "over the limit" when they pass it.
* Payment recording: the existing `ar_receive_payment` (opening, idempotency key) and `finance_receive_payment` (invoices, request key per part).

## Tests
* `scripts/run-ar-debtors-sql-tests.sh` – 48 checks on the live project in ONE transaction that always rolls back (real data + scenario customers).
* `scripts/run-ar-debtors-down-proof.sh` – the rollback file restores the previous functions and drops the new columns (3 checks).
* `tests/unit/arDebtors.test.ts`, `tests/shop-e2e/debtors.spec.ts`.

## Rollback
App first (older app does not call the new functions), then `supabase/rollbacks/20261219120000_ar_debtors_credit_down.sql` and delete the version row.
Credit terms and links are lost with their columns but every change is in `finance_events`.
