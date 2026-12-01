# Inventory made easy

Built 2026-12-01 on the owner's request ("#/inventory is still hard to use; make it easy and friendly, fewer steps, and it must really work").
Design: `docs/superpowers/specs/2026-12-01-inventory-easy-design.md`. No database migration: stock lives in each browser's ledger, as before.

## What changed

| Before | Now |
|---|---|
| Technical header, KPIs nobody acts on | Plain header; three buttons: **Adjust stock**, **Move stock**, **Count stock** |
| 11 columns, nothing to click | Picture, name/SKU, warehouse, on hand with a level bar, available, value, status, row buttons **Adjust** / **Move**; clicking the name opens the **item card** (stock per warehouse, latest movements in words, actions) |
| Filter dropdowns always open | Status cards that filter the list (All items · Reorder now · Out of stock · On the way · Expiring), a warehouse switch, search; the other filters fold behind "Filters" |
| Adjust: long dropdown, signed number | Search with pictures; **I counted it** (type what is there, the system posts the difference, preview "90 → 96 (+6)"), **Waste**, **Add / remove**; quick reason chips; **Save and do another** |
| Transfer always W3 → W1, two steps | Starts where the item is; **It has arrived: receive it now** (on by default) does it in one step; untick to keep it On the way |
| Count: every item, no search, typing lost on close | Whole warehouse or one category; search; Not counted / Different filters; Enter goes to the next box; **Save and continue later**; add an item missing from the sheet; post shows how many items change |
| Movement codes ("prod output") | Words (Produced, Moved in, Waste, …) |

Old links keep working (`?tab=movements|transfers|counts|lots|valuation`); `?view=low|out|transit|expiring` opens a card.

## Rules

- `setActualStock` posts the difference as a stock adjustment (same accounts as a correction); refuses a negative count or no change.
- `moveNow` = dispatch + receive in one transaction: nothing stays in the in-transit account.
- `saveCountProgress` keeps typed counts without moving stock; posting saves first, then posts, so a box cleared before posting is not counted.
- "Out of stock" lists items still sold (active) unless the status filter says otherwise; the number on a card is always the length of its list.
- Pictures: the online-shop picture of an FG SKU, else the picture/emoji kept in the browser.

## Tests

- Unit: `tests/unit/inventoryEasy.test.ts` (11), `tests/unit/inventoryThai.test.ts` (4: every text has Thai, placeholders match).
- Browser (fake backend): `tests/shop-e2e/inventory.spec.ts` (4): stock in, I counted it, waste, save and do another, books balanced; moves in one step and On the way; a count saved, continued, item added, posted; Thai, axe, phone widths.
  `tests/shop-e2e/production.spec.ts` now puts stock in through the new window.

## คู่มือสั้น ๆ

1. **ใส่ของเข้า / แก้จำนวน:** กด **ปรับสต็อก** เลือก **เพิ่ม / ลด** แล้วพิมพ์ชื่อหรือ SKU (มีรูปให้ดู) เลือกคลัง ใส่จำนวน กดเหตุผล แล้วกด **บันทึก** ถ้ามีหลายตัว กด **บันทึกแล้วทำรายการต่อ**
2. **นับแล้วไม่ตรง:** กดปุ่ม **ปรับ** ที่แถวสินค้า เลือก **นับแล้วมีจริง** แล้วพิมพ์จำนวนที่เห็นจริง ระบบจะปรับส่วนต่างให้เอง
3. **ของเสีย:** เลือก **ของเสีย / เน่าเสีย** ใส่จำนวนแล้วกดเหตุผล เช่น หมดอายุ หรือเสียหาย
4. **ย้ายคลัง:** กด **ย้าย** ที่แถว หรือกด **ย้ายคลัง** ด้านบน ถ้าของถึงปลายทางแล้วให้ติ๊ก "ของถึงแล้ว" ไว้ (ค่าเริ่มต้น) จะจบในขั้นเดียว
5. **นับทั้งคลัง:** กด **นับสต็อก** เลือกคลัง (หรือเฉพาะหมวด) แล้วกด **เริ่มนับ** พิมพ์จำนวนแล้วกด Enter ไปตัวถัดไป นับไม่จบก็กด **บันทึกไว้ นับต่อทีหลัง** ได้ เสร็จแล้วกด **ลงยอด**
6. **การ์ดด้านบน** กดเพื่อดูเฉพาะรายการที่ต้องสั่งเพิ่ม หมดสต็อก กำลังส่ง หรือใกล้หมดอายุ
