# QR slips get the bank account the QR pays into

Migration: `supabase/migrations/20261203110000_qr_slip_bank.sql`. The database is the only thing that changes; the app does not.

## Why

A customer pays an invoice in one of two ways:

- **By transfer**: the customer picks one of the shop's bank accounts, and the slip names that account.
- **With the shop's QR** (PromptPay, payment account "KASIKORN BANK"): the slip named no bank account.

So once a QR payment was confirmed, its money could not go into any bank book. It waited in **Not in a bank book**
(`docs/bank-book-check.md`). Live PAY-000009 (430.00, 27 Nov) is one such payment. On 2026-12-02 the owner said the QR pays into a
Kasikorn account that is not yet set up in the app.

## What changes

`finance_submit_evidence()` changes in one case: a slip that arrives without a bank account (the QR path). It then takes the bank
account the QR is linked to:

1. the QR on the invoice's payment request;
2. if there is none, the default QR.

It only ever uses an active bank account. If the QR is not linked, or the linked account or the QR is switched off, the slip has no
bank account, exactly as before. A slip that names a bank account is unchanged. The submit log records `bank_from_qr`.

Slips already sent are not rewritten. A leftover is placed from the bank book check.

## What the owner does (once)

1. **Financial accounts**: add the Kasikorn account that receives QR money (bank, account number, account name).
2. **Financial accounts**: link the QR "KASIKORN BANK" to that account.

From then on:

- QR slips name the Kasikorn account.
- Once confirmed, their money goes into the Kasikorn bank book on its own.
- Linking the QR also turns on the QR for wallet top-ups (`20261127110000`).

PAY-000009 is not rewritten: place it from **Not in a bank book**, where the Kasikorn account can then be chosen.

## Tests

- `scripts/run-qr-slip-bank-sql-tests.sh`: 10 checks on the live project, in one transaction that always rolls back. They use real open
  invoices, the real QR, SCB and BBL; the QR is linked to BBL only inside the test. Cases: not linked; linked; the customer named a
  bank; linked account closed; QR switched off.
- `scripts/run-qr-slip-bank-down-proof.sh`: after the rollback, the function is byte-for-byte the live one again (body and access).

## Rollback

`supabase/rollbacks/20261203110000_qr_slip_bank_down.sql` puts back the function exactly as it was live on 2026-12-02. Slips sent
meanwhile keep their bank account, which is the account the QR pays into.
