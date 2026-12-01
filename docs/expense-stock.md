# Stock bought as a daily expense arrives in the warehouse

Built 2026-12-02 on the owner's choice ("ซื้อผ่านค่าใช้จ่ายแล้วสต็อกเพิ่ม"). No database migration.

## What happens

A daily expense in a **stock category** (treatment `inventory`), naming a **catalogue product** (SKU) and with a **quantity**
(migration 20261201100000), is received into a warehouse at the moment the accounting device posts its entry
(**Payments & wallet → Accounting ledger → Post to ledger**), in the same step as the journal:

- quantity = the expense's quantity (read from `expense_claims` when the list opens);
- value = what the journal debits to inventory (the amount, net of claimable VAT), so the stock value and the inventory account move together;
- warehouse = **Stock bought as an expense arrives in** on that page (kept on this device in `org.expenseWarehouseId`; default the central warehouse);
- the movement is a `receipt` with `refType 'expense'` and the queue row as reference; posting the same entry again receives nothing twice.

When the expense is **reversed**, its reversal entry takes the same quantity out at the same value (`return_out`, `outValue`), even if part of
it was used since.

Each waiting expense entry says what posting it will do: "Posting also receives 4 kg Leaf RM into Central warehouse (฿1,000.00)", or why
nothing will be received:

| Situation | What happens |
|---|---|
| No quantity on the expense (older lines, or left empty) | Posts as before; stock is not received (receive it on the Inventory page, or enter the quantity before posting) |
| The product is not on this device yet (SKU sync) | Posts as before; stock is not received |
| The quantity cannot be read (no permission, offline) | Posts as before, says so |
| Quantities are still loading | Stock entries wait (Post and "Post all" skip them until loaded) |
| Not a stock category, or no SKU | Nothing changes |

## Code

- `src/domain/financeLedger.ts`: `expenseStockPlan()`, `postFinanceRow(…, { receive })`, reversal handling, `EXPENSE_STOCK_REF`.
- `src/domain/inventory.ts`: `MoveParams.outValue` (an outflow at an exact value instead of the average cost; without it a reversal would
  take the average cost out and the stock value would no longer equal the ledger).
- `src/expenses/api.ts`: `claimQuantities()`. `src/wallet/PaymentsAdmin.tsx`: warehouse choice, quantities, the line per entry.

## Tests

- Unit `tests/unit/expenseStock.test.ts` (4): receipt at the net value, idempotent, reversal at the same value, the cases that receive nothing, the plan.
- Browser `tests/shop-e2e/expense-stock.spec.ts` (3, fake backend): notes per entry, another warehouse, post, no-quantity entry, reversal; quantity
  cannot be read; Thai + axe.

## คู่มือสั้น ๆ

1. ตอนบันทึกรายจ่ายซื้อสินค้า ให้เลือกสินค้า (รหัส SKU) ใส่ **จำนวน** และ **ราคาต่อหน่วย** และใช้หมวดหมู่ที่เป็นสต็อก
2. ตอนลงบัญชีที่ **การชำระเงินและกระเป๋าเงิน → บัญชีแยกประเภท** เลือก **คลังที่รับสินค้าซึ่งซื้อผ่านรายจ่าย** ครั้งเดียว (เครื่องจะจำไว้)
3. ใต้รายการจะบอกว่า "ลงบัญชีแล้วจะรับ … เข้า …" กด **ลงบัญชี** ของจะเข้าคลังทันที
4. ถ้าขึ้นว่า "รายจ่ายนี้ไม่มีจำนวน" ให้ใส่จำนวนในรายจ่ายก่อน หรือรับเข้าเองที่หน้าคลังสินค้า
5. ถ้ารายจ่ายถูกกลับรายการ ของจะออกจากคลังให้อัตโนมัติเมื่อลงบัญชีรายการกลับ
