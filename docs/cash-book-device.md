# The cash book counts a supplier paid from a cash wallet

Built 2026-12-02 right after the complete bank book (`docs/bank-book-complete.md`), on the owner's word ("ทำงานถัดไปทันที").
Migration `20261202110000_cash_book_device` (needs the owner's OK to apply).

## What changes

- `finance_cash_transactions` gets `SUPPLIER_PAYMENT` (out) and `SUPPLIER_PAYMENT_REVERSAL` (in, reversing one); `ref_type 'device'`.
- `finance_cash_device_move()` / `finance_cash_device_reverse()`: the same as the bank book's device functions, for a cash wallet
  (finance verify+, an active wallet, never a future date, a key made once so a retry never takes the money twice).
- On the device: a supplier paid from a cash wallet keeps `cash` (like `bank` for a bank account): sent right after paying, when Payables
  opens, in the background; a cancelled payment is taken back. The Payables column is now **Bank / cash book**.
- No backfill: live 2026-12-02 there is no cash wallet and no cash movement yet.

## Order to go live

Apply the migration first, then publish (before it, the cash book sends fail and wait as "not in the cash book yet").

## Rollback

`supabase/rollbacks/20261202110000_cash_book_device_down.sql`: removes the two functions and appends one balancing ADJUSTMENT per wallet
for what devices wrote (append-only).

## Tests

- SQL on the live project in rollback mode: `scripts/run-cash-book-sql-tests.sh` (12/12), `scripts/run-cash-book-down-proof.sh` (OK: a wallet
  with a device payment goes back to its opening balance).
- Unit `tests/unit/bankSync.test.ts` (cash book cases). Browser `tests/shop-e2e/bank-book.spec.ts` (paid from a cash wallet, cancelled, taken back).

## คู่มือสั้น ๆ

- เพิ่มกระเป๋าเงินสดได้ที่ **การชำระเงินและกระเป๋าเงิน → บัญชีการเงิน** แล้วใส่ยอดยกมา
- จ่ายซัพพลายเออร์ด้วยกระเป๋าเงินสด ระบบส่งเข้าสมุดเงินสดให้ ดูสถานะได้ที่ **การจัดซื้อ → เจ้าหนี้ → คอลัมน์สมุดธนาคาร / เงินสด**
