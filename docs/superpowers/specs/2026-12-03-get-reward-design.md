# Get Reward: reward catalogue and points redemption (design)

Owner brief: 2026-12-03 ("Feature: Get Reward – Rewards Management & Customer Points Redemption"). The owner delegated every technical decision; applying the migration and publishing the app still need the owner's go.

## Intent

Staff create any reward (a drink, merchandise, a gift set, a coupon) with a points price, stock and dates. Customers spend the loyalty points they already have on it from the customer app, without staff help. Staff then follow each redemption to the hand-over.

Success = a customer with enough points redeems in three taps, the points and the stock move once and only once, staff see it at once, and a cancellation gives everything back exactly once.

Anti-goals: a second points balance; any change to how points are earned; anything that can make a point disappear or appear twice; a redemption that can be bought with points a pending transfer is holding.

## What exists (checked on the live project, read-only, 2026-12-03)

* **Points** = `rw_points_ledger` (append-only, balance = SUM per profile), migration `20261121100000_rewards_core`. Live: rewards ON, 8 rows, 6 points, 4 customers. Points are earned by paid online orders (1 point per 100 baht rule).
* `rw_settle_profile` rewrites every ledger source that is not exactly `'adjust'` to what the paid bills say; a row with any other `source_key` would be reversed by the next settle.
* **Transfers** (`20261127120000`, ON): a pending transfer reserves points; `rw_points_available(profile)` = balance - reserved is "THE number to spend from". Every points mover takes the advisory lock `hashtextextended('rw:'||profile, 0)`.
* **Customer identity** = `profiles` (LINE login), checked by `shop_require_user()`. Staff = ADMIN / SUPER_ADMIN (`rw_require_staff`, `rw_require_super`).
* **Audit** = `rw_events_log` via `rw_log`.
* **Pictures**: the public bucket `shop-products` (staff may upload anywhere in it), `uploadPublic` in `src/shop/api.ts` shrinks to WebP.
* **Customer notices**: only the transfer notices (`rw_transfer_notices`, a foreign key to a transfer). No customer LINE push exists (the LINE login channel is not the messaging channel).
* The back-office **Loyalty** page is the old per-device system (IndexedDB) and cannot reach online customers; it is left as it is.
* The shop has **no discount engine** (`shop_quote_internal` returns discount 0).

## Approaches considered

1. **Redemption on the existing ledger (chosen).** New reward tables; a redemption writes one ledger row (`kind 'redeem'`, negative) in the same transaction as the stock and the redemption record; a refund writes a `kind 'refund'` row. Both use `source_key 'adjust'` so settle never touches them. One balance, every movement in the history the customer already sees.
2. A separate reward wallet / voucher balance. Rejected: the brief forbids a second balance, and transfers already depend on `rw_points_available`.
3. Reserve points first and deduct on staff approval (like transfers). Rejected: the brief says deduct on confirmation; a reservation would also leave stock "held" without a record. A rejection refunds instead.

## Decisions

### Database (one migration, `20261204100000_get_reward.sql`, plus a rollback file)

| Table | Purpose |
|---|---|
| `rw_redeem_settings` | single row, `enabled` default **false** (ships dark; also needs the rewards master switch) |
| `rw_reward_categories` | code, Thai and English name, sort, active. The seven brief categories are inserted as starting configuration (not demo data); staff add their own |
| `rw_reward_items` | the reward: code `RW-0001` (sequence), name, description, image path, category, type (physical product, free product, merchandise/gift, discount coupon, special promotion, custom), points, `stock_total` (null = unlimited), `stock_used` (committed), max per customer, start, end, status `draft / active / inactive`, instructions, optional SKU (informational) |
| `rw_reward_stock_moves` | append-only: set total, redeem (+1 used), restore (-1 used), with reason, actor, after-values |
| `rw_redemptions` | `RD-000001`, customer, reward, points, snapshot of the reward (name, type, picture, instructions), a random 8-character **claim code** (shown at pickup / used as the coupon code), status, idempotency key, the redeem and refund ledger row ids, balance before |
| `rw_redemption_events` | append-only status timeline |
| `rw_redemption_notices` | in-app notices per (redemption, kind), read flag |

* `rw_points_ledger.kind` gains `'redeem'` (points < 0) and `'refund'` (points > 0). No earning rule, settle, bill or payment changes.
* Guards: redemptions, events, moves and notices are never deleted; a finished redemption (completed / rejected / cancelled) never changes; the customer, reward, points and key never change. `stock_used <= stock_total` is a table check, so stock can never go negative even if a function were wrong.
* RLS on, no grants: clients only call SECURITY DEFINER functions that check the caller again.

### Redeeming (`rw_reward_redeem(reward, key, expected_points)`)

Order inside one transaction: customer lock (`rw:`+uid, the same lock as settle, transfers and adjustments), replay check by key, reward row `FOR UPDATE`, then checks: switch on, active, inside its dates, stock left, per-customer limit, the price the customer saw still equals the price now (`POINTS_CHANGED`, the server never deducts what the browser sends), `rw_points_available >= points` (`INSUFFICIENT_POINTS` with the shortfall). Then: ledger row, `stock_used + 1` with a move, the redemption (`pending`), the first timeline row, the notice (exception-safe: a notice failure never changes points), the audit row. The same key again returns the same redemption (`replay`); the same key for another reward is refused.

Two customers on the last item: the second waits for the first's row lock, then sees no stock left. One customer double-tapping: the same key is a replay; two different keys are serialised by the customer lock and the second one is checked against the new balance and the per-customer limit.

### Staff status changes (`rw_admin_set_redemption_status`)

`pending → approved → preparing → ready → completed`, staff may skip forward. `rejected` only from pending; `cancelled` from any open status. Reject and cancel need a reason and in the same transaction write one `refund` ledger row and give the stock back (staff can untick "put back in stock" for an item that was already handed over or damaged). Setting the status the redemption already has is a replay: no second refund is possible (and the refund ledger id column makes a second one visible anyway). Lock order: redemption row, customer lock, reward row (customer lock before reward row everywhere, so no deadlock with a redemption).

ADMIN and SUPER_ADMIN can manage rewards, stock and redemptions; only SUPER_ADMIN switches the feature on or off.

### Stock

`stock_total` null = unlimited. Staff change it with a reason through `rw_admin_set_reward_stock`; a total below what is already committed is refused (`STOCK_BELOW_COMMITTED`, the screen says how many are committed). Linking a SKU does **not** move product stock: product stock lives per device, not on the server.

### Customer app (Thai first)

* Account → **แลกรางวัล** row (badge = unread notices), and a "ใช้แต้มแลกรางวัล" button on the existing Rewards screen.
* Screen: available points at the top, category chips, two-column cards (picture, name, points, "เหลือ N" when limited). Shown: active rewards inside their dates; sold-out ones stay visible but cannot be redeemed. A reward the customer cannot afford says "ต้องการอีก N แต้ม".
* Detail sheet → confirmation (reward, points, your points, after) → success with the redemption number, the claim code and the instructions.
* Tab **ประวัติการแลกรางวัล**: own redemptions with status, open one for the timeline. Read only.

### Back office

New menu **Get Reward** (`/get-reward`, permission `promotions:view`): KPI cards (total, active, inactive, redemptions, pending, completed), Rewards tab (filters all / active / inactive / draft / out of stock / expired, search name or code, editor with picture upload and preview, stock dialog with history), Redemptions tab (filters status, reward, customer search, date range; detail drawer with timeline and status buttons; search by claim code), Categories tab, and the switch (Super Admin).

### Notifications

In-app notices for: redeemed, approved, ready, completed, rejected, cancelled (preparing gets a timeline row but no notice). A separate table next to the transfer notices rather than changing a live table that has a foreign key to transfers. Customer LINE push is not possible with the current LINE setup (stated as a limitation).

## Left to the builder

Exact wording, layout details, test structure. Tests: SQL suite in rollback mode on the live project (real profiles, points given inside the rolled-back transaction), real two-connection concurrency on the local PostgreSQL harness, unit tests for the view helpers, browser tests against the fake backend for both screens.

## Known limitations (to repeat in the guide)

* Coupons are codes the customer shows; nothing applies a discount automatically at checkout.
* No customer LINE push; no staff LINE alert for a new redemption (the page shows the pending count).
* A paid order refunded after its points were spent can leave a negative balance (existing settle behaviour); it blocks new redemptions until points are earned back.
