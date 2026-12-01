# Daily expenses as bills (header + lines)

Built 2026-12-01 on the owner's request ("redesign #/expenses like Excel: columns, a table below, and pull references like Dynamics BC when
entering details by lines; a SKU item should show its product picture"). No database migration.

## What changed

| Before | Now |
|---|---|
| One grid per day, every row with its own "Paid by" | One **bill per receipt**: a **header** in columns (shop / payee, tax ID, receipt / invoice no., paid by, from which bank account or cash wallet) and the **lines** below (item, category, amount, notes) |
| Item box: name only, category icon | Item box finds a product by **name or SKU code**; a catalogue product shows its **online-shop picture** in the list and on the line |
| Vendor, tax ID and reference only in the detailed form | In the bill header; a shop paid before is offered and brings its tax ID |
| – | **Get lines from an earlier bill** (like BC "Copy Document"): pick an earlier bill (search shop, receipt no., item, SKU), its lines come into a new bill with the same shop and way of paying; the receipt number is left empty |

## Rules (src/expenses/sheet.ts, src/expenses/DailySheet.tsx)

- Every line is still one `expense_claims` row saved by `expense_save` (the single writer). The header is written on every line, so approval,
  tax review, bulk posting and reports work as before.
- Bills are put back together from what the lines share: shop, tax ID, receipt number, way of paying and its bank account / wallet (on the same day).
  Two receipts with the same header on the same day show as one bill after a reload.
- How it was paid belongs to the bill: picking an earlier item fills its category, not its way of paying.
- Changing a header changes every editable line of the bill. A bill with a line already sent or posted has a locked header; new lines go to a new bill.
- Header checks are the database checks: shop ≤ 200 characters, tax ID 13 digits when given, receipt number ≤ 100.
- Pictures come from the online shop (staff only, `shop_admin_products`): someone who is not back-office staff sees the category icon instead.

Live data seen read-only 2026-12-01: 11 claims, all posted, none with a shop, tax ID or receipt number; they show as locked bills per day and way of paying.

## Not done (needs a migration)

Quantity × unit price columns: `expense_claims` has no quantity or unit price, so a line has one amount. Adding them is a database change.

## Tests

- Unit: `tests/unit/expenseBills.test.ts` (12) plus the existing sheet tests (40).
- Browser (fake backend): `tests/shop-e2e/dailyExpenses.spec.ts` 29 (24 existing, adapted where "Paid by" moved to the header, plus 5 new: header once
  for all lines + known shop's tax ID + wrong tax ID refused + reload as one bill + header change saved on every line; second bill and locked header;
  copy an earlier bill; SKU code search with picture; Thai, axe, phone widths).

## คู่มือสั้น ๆ

1. เลือกวัน แล้วบันทึก **หนึ่งบิลต่อหนึ่งใบเสร็จ**
2. กรอก **หัวบิล** ครั้งเดียว: ร้าน/ผู้รับเงิน (ร้านที่เคยจ่ายจะขึ้นให้เลือก และเติมเลขผู้เสียภาษีให้) เลขที่ใบเสร็จ วิธีจ่าย และบัญชีหรือกระเป๋าเงินสด
3. ใส่ **รายการ** ทีละบรรทัด พิมพ์ชื่อหรือรหัสสินค้า (เช่น FG-000001) สินค้าจะแสดงรูปและเติมหมวดหมู่ให้ กด Enter เพื่อไปบรรทัดถัดไป
4. ใบเสร็จอีกใบ กด **บิลใหม่**
5. ซื้อของชุดเดิมซ้ำ กด **ดึงรายการจากบิลเก่า** เลือกบิล แล้วแก้จำนวนเงินตามจริง
6. กด **บันทึก** รายการเป็นแบบร่างจนกว่าจะอนุมัติและลงบัญชีเหมือนเดิม
