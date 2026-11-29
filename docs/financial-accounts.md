# Financial accounts (bank accounts, QR payment methods, cash wallets)

Where: **Payments & wallet → Financial accounts** (`/#/payments`, tab "Financial accounts" / "บัญชีการเงิน"). Replaces the old
"Bank accounts" table on that tab; the bank balances (Bank books) and the wallet limits stay below it. Expenses → Bank accounts
(balances) is unchanged.

## What it does

| | Bank account | QR payment method | Cash wallet |
|---|---|---|---|
| Table | `finance_bank_accounts` (existing, same ids) | `finance_payment_accounts` (existing) | `finance_cash_wallets` (new) |
| Ledger account | its own code, else the ledger's bank role (shown as "default bank account (not linked)") | the ledger account of the bank account it pays into | its own code, required |
| Customer app | per-account switch `show_to_customers` (and must be active) | the checkout QR = the active default QR | never |
| How many | any | any (one is the checkout QR) | any |
| Remove | switch off (never deleted) | "Stop using" | switch off (never deleted) |

- The page shows summary cards (active accounts, banks, QR, cash, shown to customers), a type badge per row, the masked number,
  the ledger account code and name, the customer switch, the active switch, display order (up / down) and details / edit.
- The add flow asks the type first; each form explains what to pick. The chart-of-accounts picker is searchable, shows code, name
  and group, recommends the ledger's own posting role (bank → 1110, cash → 1100 in the default chart) and grades every account:
  **suits** (Cash & bank asset), **check** (another asset, or the swapped cash/bank role), **not suitable** (income, expense,
  liability, equity, heading, switched off, not in the chart). "Not suitable" blocks saving. Nothing is created in the chart.
- Warnings on the page: a QR not linked to a bank account; two accounts sharing one ledger account.

## Database (migration `20261130100000_financial_accounts.sql`)

- `finance_bank_accounts`: new `show_to_customers` (existing rows = `active`, so customers see exactly what they saw before; new
  rows default to hidden), `display_name`, `description`, `account_type` (savings / current / fixed / other).
- `finance_payment_methods()` (checkout + wallet top-up) and the table's read policy now require `active and show_to_customers`.
- New `finance_cash_wallets` (code, name unique ignoring case, description, `gl_account_code` required, sort order, active).
  Readable by finance staff only; customers and anon cannot read it.
- New functions (finance `manage` only, every change written to `finance_events` with before/after):
  `finance_bank_account_save(jsonb)`, `finance_bank_account_set(id, active, show, sort)`, `finance_cash_wallet_save(jsonb)`,
  `finance_cash_wallet_set(id, active, sort)`. A bank account with payments, slips, deposits, bank movements or expenses cannot
  change its number, holder or code. Codes are unique across banks and wallets. The old `finance_save_bank_account(...)` stays
  for app builds already open.
- Not changed: checkout and order placing, slip checks, expense posting, bank ledger, GL queue, QR table.

Tests: `bash scripts/run-financial-accounts-sql-tests.sh` (live project, one transaction, always rolled back): 46/46 on 2026-11-30.
Rollback: `supabase/rollbacks/20261130100000_financial_accounts_down.sql` (refuses while a cash wallet exists unless
`set local finance.force_down = '1'`; lists active-but-hidden banks that become visible again), then delete version
`20261130100000` from `supabase_migrations.schema_migrations`.

## Go-live order

1. Owner OK. 2. Apply the migration (`scripts/apply-migrations.sh`). 3. Check: `select code, active, show_to_customers from
finance_bank_accounts` = both true for SCB/BBL. 4. Publish the app. 5. On the page: link SCB and BBL to their ledger accounts,
link the KASIKORN QR to the bank that receives it, add the cash wallets.

## Cash wallet balances (migration `20261130110000_cash_wallet_ledger.sql`)

- **Cash ledger** per wallet, built like the bank ledger: `finance_cash_transactions` (append-only, balance before/after,
  idempotency key) and `finance_cash_balances` (changes only through `finance_cash_apply()`). Types: OPENING (once), ADJUSTMENT
  (cash count, reason ≥ 10 characters), EXPENSE, EXPENSE_REVERSAL.
- **Where**: Payments & wallet → Financial accounts (under the bank books) and Daily expenses → "Bank & cash" ("ธนาคารและเงินสด").
  "Opening balance" and "Cash count adjustment" (type the cash counted; the difference is recorded) are for the finance manager / owner.
  A check shows that every balance equals the sum of its movements.
- **Expenses**: a cash expense can name its wallet (first active wallet pre-selected, "No wallet (cash on hand)" possible). On
  "Approve & post" the confirmation shows each wallet with its balance now and after; posting lowers the wallet once
  (`CASHEXP:<claim>` key) and the journal credits the wallet's own ledger account. Reversing the expense puts the money back with a
  reversal row. A cash expense without a wallet posts exactly as before (cash role, no cash movement). Old app builds keep working
  (13-argument `expense_save` keeps the wallet a claim already has).
- Visibility: finance staff and expense posters (`finance_bank_can_view()`); customers never.
- Tests: `bash scripts/run-cash-wallet-sql-tests.sh` (40/40, rollback mode) and `bash scripts/run-cash-wallet-down-proof.sh` (rollback proven).
  Rollback: `supabase/rollbacks/20261130110000_cash_wallet_ledger_down.sql` (refuses once a cash movement exists unless forced) then
  delete version `20261130110000` from `supabase_migrations.schema_migrations`.

## Limitations (on purpose, for now)

- Cash sales (POS) and cash received at the back office are not posted to a wallet: count the cash and use "Cash count adjustment".
  A cash count adjustment moves only the cash book (like a bank adjustment); the accountant books a shortage / overage in the ledger.
- No transfer between wallets or from a wallet to a bank yet (do it as two adjustments with the same reason).
- Only one QR is offered at checkout (the active default), as before. Several QR choices at checkout would change the checkout flow.
- QR pictures are read from the shop's own QR (Payment review → Payment account); the app makes a fresh QR with the amount for each
  payment, so no static QR image is stored.
- The chart of accounts lives in the accounting device's ledger, not in Supabase: the database checks only the code's shape, the
  app checks that it exists and suits. A code that is later removed from the chart shows "not in chart" on the page.
- A hidden but still active bank account is still accepted if an old customer screen sends it (money still lands in a real shop
  account). It is no longer offered.

---

## คู่มือการตั้งค่าบัญชี (สำหรับเจ้าของร้าน)

**ควรสร้างบัญชีแบบไหน**
- **บัญชีธนาคาร**: เมื่อมีบัญชีจริงที่ธนาคาร (เลขบัญชีจริง ชื่อบัญชีจริง) ที่ร้านใช้รับหรือจ่ายเงิน หนึ่งเลขบัญชี = หนึ่งบัญชีธนาคาร
- **ช่องทาง QR**: เมื่อมี QR พร้อมเพย์หรือ QR ธนาคารที่ลูกค้าสแกนจ่าย QR ไม่ใช่บัญชีเงินแยก มันคือ "ทางเข้า" ของเงินไปยังบัญชีธนาคาร
  ดังนั้นต้องผูก QR กับบัญชีธนาคารที่รับเงินจริงเสมอ (ช่อง "เงินเข้าบัญชี") อย่าสร้างบัญชีธนาคารซ้ำเพื่อ QR
- **กระเป๋าเงินสด**: เมื่อมีเงินสดเก็บแยกกัน เช่น เงินสดหน้าร้าน เงินสดส่งของ เงินสดย่อย เงินสำรอง สร้างได้ไม่จำกัด

**เลือกบัญชีในผังบัญชีอย่างไร**
- บัญชีธนาคารและกระเป๋าเงินสดต้องผูกกับ **บัญชีสินทรัพย์ในหมวดเงินสดและธนาคาร** เท่านั้น
  (ผังบัญชีเริ่มต้น: 1110 เงินฝากธนาคาร – บัญชีดำเนินงาน, 1100 เงินสดในมือ)
- ถ้าอยากเห็นยอดแต่ละบัญชีแยกกันในงบ ให้ผู้ทำบัญชีเพิ่มบัญชีย่อยในผังบัญชีก่อน เช่น "เงินฝากออมทรัพย์ SCB", "เงินสดย่อย"
  แล้วค่อยกลับมาเลือก (ระบบไม่สร้างบัญชีในผังบัญชีให้เอง)
- ห้ามเลือกบัญชีรายได้ ค่าใช้จ่าย หนี้สิน หรือส่วนของเจ้าของ (ระบบไม่ให้บันทึก)
- ป้าย "เหมาะสม" = ใช้ได้, "ตรวจสอบ" = ใช้ได้ถ้าผู้ทำบัญชียืนยัน, "ไม่เหมาะสม" = บันทึกไม่ได้
- หลายบัญชีใช้รหัสเดียวกันได้ แต่ยอดจะรวมกันในบัญชีนั้น ระบบจะเตือนให้เห็น

**บัญชีไหนให้ลูกค้าเห็น**
- เปิด "แสดงในแอปลูกค้า" เฉพาะบัญชีธนาคารที่อยากให้ลูกค้าโอนเข้า (ชื่อบัญชีต้องตรงกับที่ธนาคารแสดง เพื่อให้ตรวจสลิปได้)
- QR ที่ใช้ตอนชำระเงินคือ QR ที่ "ใช้งานอยู่" หนึ่งอัน
- กระเป๋าเงินสดไม่แสดงต่อลูกค้าเลย (เป็นบัญชีภายใน)
- บัญชีสำหรับจ่ายค่าใช้จ่ายอย่างเดียว เงินเก็บ หรือฝากประจำ: ปิดการแสดงต่อลูกค้า

**สิ่งที่ควรหลีกเลี่ยง**
- อย่าแก้เลขบัญชีของบัญชีที่เคยรับเงินแล้ว (ระบบไม่ให้แก้): ให้เพิ่มบัญชีใหม่แล้วปิดบัญชีเดิม
- อย่าลบหรือปิดบัญชีที่ QR ยังผูกอยู่ โดยไม่ย้าย QR ไปบัญชีใหม่ก่อน
- อย่าสร้างบัญชีธนาคารซ้ำเลขเดิม หรือสร้างบัญชีธนาคารแทน QR
- อย่าใช้การซ่อนแทนการปิด: ซ่อน = ลูกค้าไม่เห็นแต่พนักงานยังใช้ได้, ปิด = ไม่ใช้กับรายการใหม่เลย (ประวัติยังอยู่ครบทั้งสองแบบ)

**ยอดคงเหลือกระเป๋าเงินสด (ใช้งานอย่างไร)**
1. ใส่ **ยอดยกมา** ของแต่ละกระเป๋าครั้งเดียว (นับเงินจริงในวันที่เริ่มใช้) ที่ การชำระเงินและกระเป๋าเงิน → บัญชีการเงิน หรือ รายจ่ายประจำวัน → ธนาคารและเงินสด
2. ตอนบันทึกรายจ่ายที่จ่ายเงินสด ให้เลือก **กระเป๋าเงินสด** ที่จ่ายออกไป ยอดกระเป๋าจะลดลงเมื่อรายจ่ายนั้น "อนุมัติและลงบัญชี" แล้วเท่านั้น
3. นับเงินสดเป็นประจำ แล้วใช้ **ปรับยอดตามเงินที่นับได้** พิมพ์ยอดที่นับได้ ระบบคำนวณส่วนขาด/เกินให้ (ต้องใส่เหตุผล)
4. เงินสดจากการขายหน้าร้านยังไม่ถูกบันทึกเข้ากระเป๋าอัตโนมัติ ให้ใช้การปรับยอดตามเงินที่นับได้ไปก่อน
