# Money map: products, bank accounts and the chart of accounts

Built 2026-12-01 on the owner's request ("see every bank and cash account on the dashboard; which ledger account do purchases and sales go to; I have
several bank accounts; let me pick the account I pay a supplier from, and post per supplier"). No database migration: everything uses tables and
functions that are already live.

## What changed

| Where | What |
|---|---|
| Dashboard (`#/`) | Card **Money in every account / เงินในทุกบัญชี**: every active bank account and cash wallet, its bank/cash book balance (Supabase), its ledger code and that code's balance on this device, totals. Hidden for people without bank access (`finance_bank_can_view`). |
| Products → a product → tab **Accounts / บัญชี** | Where the product's money goes, step by step (buy, pay the supplier, sell, cost of sale), with today's accounts from the posting roles, and the bank accounts / wallets the money moves through. Problems (unmapped, switched off) are shown. |
| Products → New product | One line: bought into / sold to / cost to, for the chosen kind. |
| Payments & wallet → Financial accounts | **Recommended: give each account its own ledger account**: one click creates the sub-accounts on this device's chart and links the records (SCB → 1111, BBL → 1112, wallets 1101…). On another device it only adds the missing accounts. Plus the owner guideline. |
| Purchasing → Receive goods (paid now), Payables → Pay supplier | **Pay from**: the bank account or cash wallet the money leaves from (+ transfer / card / other for a bank; cash for a wallet). The credit goes to that account's own ledger code. The supplier's usual account is picked by default. A preview shows every leg of the entry. |
| Purchasing → Supplier | **Usually paid from / บัญชีที่ใช้จ่ายประจำ**. |
| Journals | Goods receipts and supplier payments carry `dim.supplierId` (the payable per supplier). Supplier payments keep `payFrom` (which account, which code). |

`?tab=banks` on `#/payments` and `?tab=mapping` on `#/accounting/setup` open those tabs directly.

## Rules (src/finance/moneyMap.ts, src/domain/purchasing.ts)

- The product side is the same for every bank account: posting roles by product kind (resale/finished → 1210, material/packaging → 1200; sales 4010,
  output VAT 2200, COGS 5010). No per-product override (on purpose: one place to change, with the accountant).
- The money side: a customer transfer already carries the bank account the customer chose (`finance_gl_queue` BANK_RECEIPT plan line `bank_account_id`),
  so once each bank has its own `gl_account_code`, it posts there. Unlinked banks all fall back to the ledger's 1110.
- `subAccountPlan`: only splits accounts that SHARE a ledger code; never takes a code that is in the chart or used by a record; sub-accounts are
  effective from 2020-01-01 so receipts dated before today still post.
- `paySupplier` with `payFrom`: the code must exist on this device, be a Cash & bank asset; a wallet is paid in cash, a bank never in cash. Without
  `payFrom` (no finance role, nothing set up) it behaves exactly as before (role bank / cash).

## Known limits

- The chart of accounts lives in each browser: every device that posts must press "Set it up" once (the button says so, and an account whose code is
  missing is shown as "cannot be used" in the pay-from list).
- The bank book in Supabase (`finance_bank_transactions`) still only holds opening balances, posted expenses and adjustments. Supplier payments made on
  this device and customer transfers show in the ledger column of the dashboard, not in the bank book. Feeding them into the bank book needs a migration.
- POS transfers (`createReceipt`) do not say which bank: they still post to 1110.

## Tests

- `tests/unit/moneyMap.test.ts` (14): product map per kind, mapping changes, problems, shared codes, the plan (live case SCB/BBL → 1111/1112, other device, taken codes, wallets), a BANK_RECEIPT into BBL posting to 1112.
- `tests/unit/purchasing.test.ts` (+2): pay from a chosen bank (credit on its code, supplier dim, reversal), refusals.
- `tests/shop-e2e/money-map.spec.ts` (3): the screens end to end against the fake backend.

## คู่มือเจ้าของร้าน (สั้น ๆ)

1. เปิด **การชำระเงินและกระเป๋าเงิน → บัญชีการเงิน** กด **ตั้งค่าให้** ระบบจะสร้างผังบัญชี 1111 (SCB) และ 1112 (BBL) แล้วผูกให้ ทำครั้งเดียวต่อเครื่องที่ใช้ลงบัญชี
2. ในหน้า **การจัดซื้อ → ซัพพลายเออร์** ตั้ง **บัญชีที่ใช้จ่ายประจำ** ให้แต่ละราย
3. เวลารับสินค้าและติ๊ก "จ่ายเงินทันที" หรือกด "จ่ายเงินผู้ขาย" ให้เลือก **จ่ายจากบัญชี** (ระบบเลือกบัญชีประจำให้ก่อน) ดูตาราง "การลงบัญชีของรายการนี้" ก่อนกดบันทึก
4. ดูยอดเงินทุกบัญชีได้ที่หน้าแรก (แดชบอร์ด) การ์ด **เงินในทุกบัญชี**
5. ยังไม่ได้ใส่ยอดยกมาของ SCB/BBL: ใส่ได้ที่ ค่าใช้จ่าย → ธนาคารและเงินสด
