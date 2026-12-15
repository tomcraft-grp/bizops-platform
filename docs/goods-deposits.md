# Goods deposits ("ฝากสินค้า")

A customer leaves goods with the shop, for example 10 bottles of kratom drink to collect over the week. Staff record what is kept and how much. Both sides
see it: staff on the back office **Goods deposits** page (`/deposits`), the customer in the customer app on the orders tab. The deposit is a record for people,
not stock: no stock movement is made.

## Flow

1. **Record** (staff, *New deposit*): customer, items (a catalogue product or a typed name), quantity, unit, note. Number `GD-000001`, …
2. **Pick-up** (staff, drawer → *Record pick-up*): how many of each item the customer takes now, part or all (*Everything left* fills the rest). Each
   pick-up is kept with who, when and an optional note; the deposit shows *deposited / picked up / still kept*. When nothing is left the deposit **ends by
   itself** (closed by staff, the pick-up's note as the closing note).
3. **End by hand** (staff or the customer): ends the deposit with whatever is still kept (for example the customer no longer wants it). It cannot be undone.

The customer cannot record pick-ups: the goods are handed over at the shop, so staff record them.

## Units

The catalogue unit (`unit_th` / `unit_en`) is the unit of the pack **size** ("600 ml", "20000 คำ"), not a counting unit, and the shop shows the size with it.
So a deposit line of a catalogue product counts in **ขวด** when the size is a volume (ml, litre) and in **ชิ้น** otherwise (`gd_count_unit`). Staff can type
another unit. The catalogue itself is not changed.

## Safety

- Every read and write goes through functions (`gd_*`); the tables have RLS on and no grants. Staff = ADMIN / SUPER_ADMIN. A customer sees and ends only
  their own deposits and never sees a staff e-mail address.
- `gd_pickup` takes `p_seen`, the number of pick-ups the screen showed. A double tap, or two people recording at the same time, is refused with
  `GD_CHANGED` instead of taking the goods twice; the screen then reloads and shows what is left now.
- A pick-up of more than is left, of an item not in the deposit, or of the same item twice is refused, and nothing of it is kept.

## Files

| What | Where |
| --- | --- |
| Database | `supabase/migrations/20261204140000_goods_deposits.sql`, `20261217100000_goods_deposit_pickups.sql` (security: `20261211100000_security_hardening.sql` §6) |
| Rollback | `supabase/rollbacks/20261217100000_goods_deposit_pickups_down.sql` (deletes the pick-ups), then `20261204140000_goods_deposits_down.sql` |
| Database tests (live project, always rolled back) | `scripts/run-goods-deposits-sql-tests.sh`, `scripts/run-goods-deposit-pickups-sql-tests.sh` |
| Back office | `src/deposits/DepositsPage.tsx`, `api.ts`, `view.ts` (pure helpers), Thai in `src/lib/i18n.deposits.ts` |
| Customer app | `src/shop/MyDeposits.tsx`, text in `src/shop/i18n.deposits.ts` |
| Tests | `tests/unit/goodsDeposits.test.ts`, `tests/unit/depositsThai.test.ts`, `tests/shop-e2e/deposits.spec.ts` (fake: `fakeDeposits.ts`) |
