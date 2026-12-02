# Bank book check (ตรวจสมุดธนาคาร)

Migration `supabase/migrations/20261203100000_bank_book_place.sql`. Screen: `src/finance/BookCheck.tsx`, shown in the bank books
(Payments & wallet → Bank accounts, and Daily expenses → Bank accounts & cash).

## Why

Since the complete bank book (`docs/bank-book-complete.md`), every customer payment confirmed into a bank account goes into that account's
book. One that names no account cannot go into any book. On 2026-12-02 that was PAY-000009 (430.00, 27 Nov), a slip that staff confirmed
without choosing the account. `finance_bank_book_check()` listed it, but nothing on screen showed it or fixed it. Its ledger queue row
cannot be changed, and it cannot be voided and queued again (one row per document).

## What the owner sees

A card **Not in a bank book (n)** above the account cards. It is hidden when every line is already in a book. Each line shows its day,
document, amount and problem:

| Problem | What can be done |
|---|---|
| No bank account chosen, not yet in the ledger | Choose the account, then **Put in book**. A confirmation follows, with an optional note. The money goes into that book, dated the day of the payment. The receipt names that account from then on, so a later reversal leaves the same book. This cannot be changed afterwards. |
| No bank account chosen, already in the ledger | Nothing here. The ledger posted it to the general bank account, so correct the book with **Adjust to statement**. |
| Could not be written (it names an account, but writing failed) | **Try again**. The error from the first try is shown. |

Only the finance manager (owner) can place a line. Others see the lines and the text "The finance manager chooses the account".

## Database

- `finance_guard_gl_queue()` still refuses every change to a queue row, with one exception. While `finance_bank_book_place()` runs for
  that row, it may fill the bank account of a bank line that has none, if the row is still pending. All other fields and lines stay the
  same, and an account already named is never replaced.
- `finance_bank_book_check()` now also returns `event_date`, `ref_type`, `queue_status`, `side`, and `error` (the last skip logged).
- `finance_bank_book_place(p_queue, p_line, p_bank, p_note)`:
  - Who and what: finance `manage`; an active account only.
  - Calling it twice returns the same movement and moves nothing.
  - Refusals: a row the ledger already took (`BANK_PLACE_POSTED`), and a different account for a line that already names one
    (`BANK_PLACE_HAS_BANK`).
  - Every placing is logged as `bank.book_placed`.

## Also in this release: movement names

The bank and cash book pages knew only 4 movement types. The live SCB book has held customer payments (`RECEIPT`) since 2026-12-02, and
opening the bank accounts page turned the whole app into a white page. The cash book would do the same on its first supplier payment.
`src/finance/bookTypes.ts` now names every type, and an unknown one shows its code. `tests/unit/bookTypes.test.ts` reads the allowed types
from the migrations, so a new type without a name fails the tests.

## Tests

- `scripts/run-bank-place-sql-tests.sh`: 20 checks on the live project with the real PAY-000009 line, in one transaction that always rolls
  back.
- `scripts/run-bank-place-down-proof.sh`: migration, a placing, the rollback, the proof.
- `tests/unit/bookTypes.test.ts`.
- `tests/shop-e2e/bank-book-check.spec.ts` (fake backend).

## Rollback

`supabase/rollbacks/20261203100000_bank_book_place_down.sql` restores the guard and the check exactly as before and removes the function.
Money already placed stays in its book: it is a true movement, and the book is append-only.
