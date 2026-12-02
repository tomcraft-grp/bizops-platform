# Get Reward (แลกรางวัล)

Staff create rewards (any reward: a product, merchandise, a coupon, a gift; no SKU needed). Customers spend the loyalty points they already have on them from the customer app, without staff help. Staff follow each redemption to the hand-over.
Design: [superpowers/specs/2026-12-03-get-reward-design.md](superpowers/specs/2026-12-03-get-reward-design.md). Migration: `supabase/migrations/20261203120000_get_reward.sql` (rollback `supabase/rollbacks/20261203120000_get_reward_down.sql`).

**Status: LIVE but OFF (2026-12-03, owner: "อนุญาต").** Migration `20261203120000` applied (dry run first, one transaction); read-only after-check: ledger 8 rows / 6 points, orders 27, invoices 27, receipts 10, allocations 9, transfers 2 all unchanged; `rw_redeem_settings.enabled = false`, 7 categories, 0 rewards, 7 tables with RLS and no client grants. App published: merge `95e7259`, dist `4eeb56b` (main), `gh-pages` `be0ded4` (rollback target `3f18b63`, keep `ocr/`); the live page is byte-identical to the build. Customers see nothing until a Super Admin switches it on (Get Reward page).

## How it works

| | |
|---|---|
| Points | The one existing balance: `rw_points_ledger` (earned by paid online orders). No second balance. What can be spent = balance minus points held by pending transfers (`rw_points_available`). |
| Redeem | One database transaction: customer lock, reward row lock, checks (switch, active, dates, stock, limit per customer, the price the customer saw, available points), then a ledger row `kind 'redeem'` (−points), stock +1 used, the redemption `RD-000001` with a random 8-character claim code, its timeline, a notice. Any error = nothing happened. |
| Double tap / retry | Each confirmation carries a key; the same key returns the same redemption (no second deduction). A retry after a lost connection reuses the key. |
| Last item | The reward row is locked: of several customers at the same instant exactly one gets it, the others are told it is sold out. The table itself refuses `used > total`. |
| History | The customer's points history shows "แลกรางวัล" / "คืนแต้มจากการแลกรางวัล" rows with the reward name. The original deduction stays when a refund is added. |
| Settle | Redemption rows use `source_key 'adjust'`, which the earning settle never touches. |
| Statuses | Pending → Approved → Preparing → Ready for pickup → Completed (staff may skip forward). Rejected (only from Pending) and Cancelled (from any open status) need a reason, refund the points once (`kind 'refund'`) and put the item back in stock unless staff untick it. A finished redemption never changes. |
| Notices | In the customer app: a badge on the Account row and on "ประวัติการแลกรางวัล" for redeemed, approved, ready, completed, rejected, cancelled. |
| Pictures | Uploaded from the staff form into the public bucket `shop-products`, folder `rewards/` (shrunk to WebP in the browser). |

## Where

* **Customer**: Account → **แลกรางวัล** (also a button on the Rewards screen). Tabs: รางวัล / ประวัติการแลกรางวัล.
* **Staff**: menu **Get Reward** (`/get-reward`, permission `promotions:view`): switch, six counters, Rewards / Redemptions / Categories tabs. ADMIN and SUPER_ADMIN manage; only SUPER_ADMIN switches it on or off. The database checks every role again.

## Go-live (each step needs the owner's go)

1. Apply the migration (outside opening hours; it waits at most 3 s for the ledger lock, otherwise nothing happens and you retry):
   `DRY_RUN=1 scripts/apply-migrations.sh 20261203120000:get_reward:supabase/migrations/20261203120000_get_reward.sql`, then the same without `DRY_RUN`.
2. Read-only after-check: `rw_redeem_settings.enabled = false`, 7 categories, 0 rewards / redemptions, ledger rows and sum unchanged.
3. Publish the app (merge `feat/get-reward` into `main`, rebuild `dist`, push `main`, deploy `gh-pages`; keep `ocr/`).
4. Staff create rewards (Get Reward → New reward → Publish now). Customers still see nothing.
5. A Super Admin switches **Customers can redeem rewards** on; try one redemption with a test account, then cancel it to see the refund.

## Rollback

App: restore the previous `gh-pages` commit (no force push). Database: `supabase/rollbacks/20261203120000_get_reward_down.sql`, then delete version `20261203120000` from `supabase_migrations.schema_migrations`. It refuses once a redemption or a redeem / refund ledger row exists (that history would be lost); switch the feature off instead.

## Verification (2026-12-03, branch `feat/get-reward`)

| What | Where | Result |
|---|---|---|
| SQL suite `supabase/tests/get_reward.sql` (brief tests T1–T8 + permissions, guards, settle, transfer holds, forced failure) | live project, one transaction that always rolls back (`scripts/run-get-reward-sql-tests.sh`), real profiles | 121 / 121 |
| Rollback proof | live project, rolled back (`scripts/run-get-reward-down-proof.sh`) | 5 / 5 |
| Real concurrency (last item, same key ×10, keys ×10, redeem vs transfer, cancel ×10, redeem vs stock cut, redeem vs settle) | local PostgreSQL 17, separate connections (`scripts/local-pg/get-reward-concurrency.mjs`) | 24 / 24 |
| Unit tests (view helpers, Thai text) | `tests/unit/getReward.test.ts` | 21 / 21 |
| Browser tests, customer + staff (fake backend) | `tests/shop-e2e/getReward.spec.ts` | 30 / 30 |

Not verified: the screens against the real database (they were tested against the fake); a real phone; the picture upload against the real bucket (the policy allows staff uploads anywhere in `shop-products`).

## Limitations

* **Coupons** are claim codes the customer shows; nothing applies a discount automatically at checkout (the shop has no discount engine).
* **No customer LINE message** and no staff LINE alert for a new redemption: notices are in the app; staff see the pending count on the page.
* **Linked SKU** is information only: product stock lives on each device, so redeeming does not move product stock.
* A paid order refunded after its points were spent can leave a negative balance (existing settle behaviour); it blocks new redemptions until points are earned back.
* The back-office **Loyalty** page is the old per-device system and is not connected to this.
