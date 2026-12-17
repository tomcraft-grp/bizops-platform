# Opening AR: receiving account, cash accounts ออย / เอก, and DD/MM/YYYY dates

Branch `feat/ar-receiving-account-dates`, 2026-12-17. Migration `20261218100000_ar_receipt_account.sql`.

## 1. "รับเงิน" on Receivables → Opening balances

The button on each customer used the shared word `Receive`, which is `รับสินค้า` (goods received) in purchasing. The page now uses its
own key `Receive money` → `รับเงิน`. The shared `Receive` → `รับสินค้า` is untouched, so purchasing and production keep their wording.
The whole page is now in Thai (`src/lib/i18n.openingAr.ts`). No amount or calculation changed.

## 2. Receiving account (บัญชีรับเงิน)

| Method | Accounts offered | Required |
|---|---|---|
| เงินสด (cash) | active cash accounts (`finance_cash_wallets`) | yes |
| โอนเงินผ่านธนาคาร (transfer) | active bank accounts (`finance_bank_accounts`) | yes |
| พร้อมเพย์ QR | active bank accounts (a QR pays into a bank account) | yes |
| อื่น ๆ (other) | both, grouped | no: without one, no book moves |

Database (`20261218100000`):

- `ar_receipts.bank_account_id` / `cash_wallet_id` (never both; part of the fixed fields: a posted receipt cannot move to another account).
- `ar_receive_payment(... , p_bank_account, p_cash_wallet)` checks the account suits the method and is active, then in the SAME transaction
  writes the receipt, its allocations and the book movement: bank `AR_RECEIPT` (in) via `finance_bank_apply`, or cash `AR_RECEIPT` (in) via
  `finance_cash_apply`. Key `ARRC:<receipt id>`: one movement per receipt, a retry (same request key) moves nothing more.
- `ar_void_receipt` writes `AR_RECEIPT_REVERSAL` (out) against that movement (key `ARRCV:<receipt id>`). Receipts are never edited:
  a wrong account or amount is corrected by voiding and posting again (the existing rule).
- The old 8-argument `ar_receive_payment` stays for app pages already open; it passes no account, so cash / transfer / QR from an old page
  is refused with `AR_ACCOUNT_REQUIRED` (reload) instead of being saved without its account.
- `ar_receipt_accounts()` lists accounts for the dialog (staff only; names and last 4 digits, never balances).
- Movements show in Payments → Financial accounts (bank books / cash books) as "รับชำระลูกหนี้ยกมา", with the receipt number and customer.
- Receipts posted before have no account and moved no book; they stay as they are (live: 0 receipts on 2026-12-17).
- Not changed: the general ledger journal. Opening AR receipts were never posted to the journal (finance_gl_queue) and still are not;
  the bank and cash books are the record of where the money went.

New cash accounts (created by the migration only if no wallet has that name or code; ledger account 1100 Cash on hand; zero balance):
`CASH_OY` บัญชีเงินสดออย, `CASH_EK` บัญชีเงินสดเอก.

Tests: `scripts/run-ar-account-sql-tests.sh` (36/36, live data, rolled back), `scripts/run-ar-account-down-proof.sh` (6/6),
`tests/shop-e2e/openingReceivables.spec.ts`, `tests/unit/dates.test.ts`.
Rollback: `supabase/rollbacks/20261218100000_ar_receipt_account_down.sql` (balancing ADJUSTMENT per account, functions back to 8 arguments,
the two wallets removed if never used, switched off otherwise), then delete version `20261218100000`.

## 3. One date format: DD/MM/YYYY

- `src/lib/dates.ts`: `fmtDate` 17/12/2026, `fmtDateTime` 17/12/2026 10:30, `fmtDayMonth` 17/12, `parseDate` / `parseDateTime` (day first,
  also accepts ISO), `maskDate` (slashes while typing). A `yyyy-mm-dd` day is formatted from its digits, never through a time zone.
- `dateFmt`, `dateTimeFmt` (now with the year), `shortDay` in `src/lib/util.ts` use it, so every table that used them changed at once.
- `DateInput` / `DateTimeInput` (`src/ui/DateInput.tsx`, exported from the kit) replace every native date field (51 in 33 files): a text
  field in DD/MM/YYYY with a calendar button that opens the browser's own picker. The value given to the screens is unchanged (`yyyy-mm-dd`,
  `yyyy-mm-ddTHH:mm`, `''` while incomplete), so saving, filtering and sorting use real dates as before.
- Also: activity log, LINE / Telegram settings, scheduled reports, preorders, slip review, customer app (orders, slips, pickup times),
  report headers, CSV exports (orders, daily sales, general ledger, VAT, bank report; table exports take the shown text).
- Not changed: stored values, API formats, file names (`report-2026-12-17.csv` stays sortable), LINE / Telegram message texts made
  by the Edge Functions on the server.

## คู่มือสำหรับเจ้าของร้าน

1. หน้า ลูกหนี้ → ยอดยกมา ปุ่มของลูกค้าแต่ละรายเปลี่ยนเป็น **รับเงิน**
2. ในหน้าต่างรับชำระ เลือก **วิธีชำระ** แล้วเลือก **บัญชีรับเงิน**
   - เงินสด → เลือก บัญชีเงินสดออย หรือ บัญชีเงินสดเอก
   - โอนเงิน / พร้อมเพย์ → เลือกบัญชีธนาคาร (SCB, BBL)
   - ถ้ายังไม่เลือกบัญชี ปุ่มบันทึกจะกดไม่ได้ และมีข้อความแจ้ง
   - ครั้งต่อไประบบจะเลือกบัญชีที่ใช้ล่าสุดของวิธีนั้นไว้ให้ (เปลี่ยนได้)
3. เมื่อบันทึก ยอดเงินจะเข้ายอดคงเหลือของบัญชีที่เลือกทันที ดูได้ที่ การชำระเงินและกระเป๋าเงิน → บัญชีการเงิน
4. ถ้าบันทึกผิด (ผิดบัญชีหรือผิดยอด) ให้ **ยกเลิกใบเสร็จ** ในแท็บใบเสร็จรับเงิน เงินจะถูกหักออกจากบัญชีนั้น แล้วบันทึกใหม่
5. วันที่ทุกหน้าแสดงเป็น วัน/เดือน/ปี ค.ศ. เช่น 17/12/2026 พิมพ์ได้เลย เช่น 17122026 ระบบจะใส่ / ให้เอง หรือกดไอคอนปฏิทิน
6. ถ้าบัญชีเงินสดออย/เอกมีเงินอยู่แล้วก่อนเริ่มใช้ ให้ใส่ยอดยกมาที่ บัญชีการเงิน → สมุดเงินสด
