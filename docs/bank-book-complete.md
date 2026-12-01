# The bank book counts every movement of money

Built 2026-12-02 on the owner's choice ("สมุดธนาคารนับเงินเข้า-ออกครบ"). Migration `20261202100000_bank_book_complete` (needs the owner's OK to apply).

Before: the bank book (`finance_bank_transactions`) held only opening balances, posted expenses and adjustments. Customer transfers,
supplier payments and POS transfers were missing, so SCB / BBL balances did not match the real accounts.

## What changes

| Money | Where it happens | How it reaches the book |
|---|---|---|
| A customer's verified transfer for an invoice, a wallet deposit | central database (queue row with a `bank` line naming the account) | **trigger** on `finance_gl_queue`: Dr bank = `RECEIPT` (in), same transaction |
| A receipt reversal / refund to the customer | central database (queue row, Cr bank) | trigger: `RECEIPT_REVERSAL` (out) |
| A queue row voided by the accountant | central database | trigger: its movements are reversed |
| A supplier paid from a bank account | this device (Purchasing) | the device calls `finance_bank_device_move` (`SUPPLIER_PAYMENT`, out) with a key made once |
| A transfer / QR taken at the POS, into the bank account the cashier picks | this device (POS) | `finance_bank_device_move` (`POS_RECEIPT`, in); the receipt's journal debits that bank's own ledger code |
| A cancelled supplier payment / voided POS receipt | this device | `finance_bank_device_reverse` (`…_REVERSAL`), once |
| Expenses | central database | unchanged (`expense_post_one`, `EXPENSE`) |

- The key ('GLQ:<queue row>:<line>' for the trigger, 'DEV:<key>' for a device) makes a second movement for the same money impossible: a
  device that lost its connection sends again with the same key and gets the same movement back.
- A line the book cannot take never blocks the customer's payment: it is logged (`bank.book_skipped`) and `finance_bank_book_check()`
  lists it. It also lists money that names **no bank account** (`no_bank_account`): the book cannot know where it went.
- On the device, each payment / receipt keeps its state: waiting, written (with the book's movement number), not written yet (with the
  error and **Send again**), taken back. Waiting movements are sent right after paying, when Payables opens, when the app opens, when the tab
  comes back, and every 5 minutes.
- Device movements need finance **verify** or above (the owner as SUPER_ADMIN is manager). Someone without it pays as before; the movement
  waits as "not in the bank book yet".

## Backfill (applied with the migration)

The queue rows already written go into the book, dated their own day, in their order. Live 2026-12-02: 7 verified transfers and 1 wallet
deposit into SCB, **1,910.00** (SCB -209.00 → 1,701.00; BBL unchanged at -420.00). One verified transfer of **430.00 (PAY-000009)** names no
bank account: it is listed by the check, not counted anywhere. Supplier payments and POS transfers made before this were never sent: the
book does not know them (enter an ADJUSTMENT if needed, or the opening balance).

## Not included

- Cash wallets: a supplier paid from a cash wallet does not move the cash book yet (same pattern could follow).
- Card payments at the POS (they go through the card processor, not straight into a bank account).

## Rollback

`supabase/rollbacks/20261202100000_bank_book_complete_down.sql`: removes the trigger and the functions, and appends one balancing ADJUSTMENT
per bank account for the net of everything this migration's code wrote (the book stays append-only; balances are as without it).

## Tests

- SQL on the live project in rollback mode: `scripts/run-bank-book-sql-tests.sh` (26/26: backfill, trigger in/out/void, expenses left alone,
  skipped lines never block, device move/retry/conflict/reverse/permissions, the book adds up); `scripts/run-bank-book-down-proof.sh` (OK).
- Unit: `tests/unit/bankSync.test.ts` (6), `tests/unit/purchasing.test.ts` (bank state on paying and cancelling).
- Browser (fake backend): `tests/shop-e2e/bank-book.spec.ts` (supplier paid from BBL offline, sent again with the same key, cancelled and
  taken back; POS transfer into SCB on SCB's ledger code).

## คู่มือสั้น ๆ

1. ไม่ต้องทำอะไรเพิ่มกับเงินลูกค้า: โอนที่ตรวจแล้วและเติมกระเป๋าเงินเข้าสมุดธนาคารเอง
2. จ่ายซัพพลายเออร์จากบัญชีธนาคาร ระบบส่งเข้าสมุดให้ ดูสถานะได้ที่ **การจัดซื้อ → เจ้าหนี้ → คอลัมน์สมุดธนาคาร** ถ้าขึ้น "ยังไม่เข้าสมุดธนาคาร" กด **ส่งอีกครั้ง**
3. ที่หน้า POS เมื่อรับโอนหรือ QR ให้เลือก **เข้าบัญชีธนาคาร** (เครื่องจะจำบัญชีที่เลือกล่าสุด)
4. รายการโอน 430 บาท (PAY-000009) ไม่มีบัญชีธนาคาร ให้ตรวจว่าเข้าบัญชีไหน แล้วปรับยอดในสมุดธนาคาร
