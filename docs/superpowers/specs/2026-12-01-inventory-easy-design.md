# Inventory made easy (design, 2026-12-01)

Owner's words: "#/inventory is still hard to use; make it easy and friendly, a new look that is easy to understand, fewer steps, and it must
really work." The owner delegated design choices (standing policy 2026-11-27), so the calls below are mine.

## What is hard today

- Technical copy at the top ("immutable movement", "projection must reconcile"); KPIs nobody acts on ("Movements recorded").
- The list has 11 columns; nothing happens when you click an item.
- Adjust / transfer pick the item from a long dropdown without search or pictures; the transfer starts from a fixed W3 → W1.
- A transfer inside the shop takes two steps (dispatch, then receive) even when the goods are already there.
- A stock count lists every item of the warehouse with no search; closing the window loses what was typed; an item missing from
  the sheet cannot be added; "I counted 9 of this one item" needs a whole count sheet.
- Movement types show as codes ("prod output", "transfer in").

## The new page

1. **Plain header** and three big actions: **Adjust stock** (count one item / waste / add or remove), **Move stock**, **Count stock**.
   A small link "Goods from a supplier are received in Purchasing".
2. **Status cards that filter the list** (the number equals the list): All items · Reorder now · Out of stock · On the way · Expiring
   (lots expired or within 7 days). Stock value card for people with cost access. A red banner only if the ledger check finds differences.
3. **Warehouse switch** (All / each warehouse) above the list; search and the existing filters stay (folded).
4. **List**: picture, name + SKU, warehouse, on hand (with a level bar against min/max), available, status, and two row buttons
   (Adjust, Move). Clicking the item opens its **item card**: stock per warehouse (on hand, reserved, available, on the way, min/max,
   value), the last movements in words, and the same actions.
5. **Adjust stock** (one window): searchable picker with pictures, warehouse (defaults to where the item is), three modes:
   - *I counted it*: type what is really there; the system shows "12 → 9 (−3)" and posts the difference (stock adjustment).
   - *Waste / spoiled*: quantity out, cannot exceed what is there.
   - *Add / remove*: signed correction.
   Quick reason chips (expired, damaged, lost, used in the shop, counted wrong) plus free text. One Save button.
6. **Move stock**: from/to default to where the item is and the other warehouse; lines with the picture picker; a tick
   **"It has arrived: receive it now"** (on by default) dispatches and receives in one step; untick for goods still travelling.
7. **Count stock**: start for a warehouse (all items, or only a category); the sheet has search, "not counted / different" filters,
   pictures, Enter jumps to the next box, a progress line, **Save and continue later**, **Add an item**, and Post with a summary.
8. Tabs keep their addresses; labels become plain (History, Moves, Counts, Lots & expiry, Value & check). Movement types in words.

## Rules

- No database migration; all of this is the browser ledger (DB.movements / balances / journals), same accounting as before:
  adjust and count → inventory adjustments, waste → waste, moves → in-transit account and back.
- New domain functions in src/domain/inventory.ts: `setActualStock`, `moveNow`, `saveCountProgress`, `addCountLine`,
  `startCount(..., {category})`. Permissions unchanged (create for adjust/move, edit to start/save a count, approve to post).
- Pictures: the online-shop picture of an FG SKU (`useShopThumbs`), else the picture/emoji kept in this browser.

## Not in scope

Receiving from suppliers (Purchasing), barcode-scanner hardware, the Supabase side (stock is per device today).
