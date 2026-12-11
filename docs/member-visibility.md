# Which products a member sees

**Status (2026-12-11): LIVE.** Migration `20261210100000_member_visibility` is applied and the app is published. No member has a tag yet, so everybody sees everything.

## Why

The owner plans to show some customers only some product groups. Example: ออย = [POD, drinks] sees both groups, Bosston = [drinks] sees the drinks only. Until now a category could only be
hidden from everybody (`shop_categories.visible`).

## How to use it

The groups are **tags on the person**, in two places that share one component: *Back office → LINE members* (`#/members`), column **สินค้าที่เห็น**, and *Customers* → the customer's
details (only a customer who has signed in to the shop has an account to put a tag on).

* **No tag** = **เห็นทั้งหมด**: the default, and what every member has until a tag is added.
* **+ แปะแท็ก** adds a group or a category (the number is how many of its products are on sale). With a tag the person sees and orders only the tagged groups. A group covers all of its
  categories, also the ones added to it later, and takes the place of their tags.
* **✕** takes a tag off. Taking the *last* tag off shows everything again, so it asks first.
* A person whose tags have nothing on sale gets a warning (their shop is empty).

Only a SUPER_ADMIN can change tags; an ADMIN sees them. Every change is saved at once and is in the activity log (source: access) with who, whom, from and to.

Groups and categories are the ones of *Products → Categories*. Today "drinks" is the category `Kratom drink`; `Finished goods` is in neither group, so a limited member does not see its
products unless that category is tagged too.

## Rules (all in the database; the screens only mirror them)

* No row in `shop_member_categories` for a person = everything. An empty shop is never turned into the whole shop: a choice without products on sale shows nothing.
* The filter is in every way a customer reaches a product: home (featured, newest, best sellers), catalogue, search, category and brand filters, a direct link, options and related products,
  the price check, the checkout QR, placing an order, and the DEV APP data source `db:sku_catalog`. A product outside the choice is "not found", its name and price are not given away.
* Orders already placed keep their products and stay visible to the customer.
* The limit follows the person: a member who is an ADMIN is limited in the shop screens, never in the back office.
* Only a SUPER_ADMIN can set it; an ADMIN can read it.
* An app that is open shows the change when the customer comes back to it or within about 2 minutes; ordering is refused at once.
* Not filtered: the Get Reward catalogue, promotion boards (they are not the product list).

## Parts

| What | Where |
|---|---|
| Table `shop_member_categories`, `shop_visible_categories()` (internal), `shop_member_visibility()`, `shop_member_set_categories()` | `supabase/migrations/20261210100000_member_visibility.sql` |
| Screen | `src/ui/VisibilityTags.tsx` (in `src/pages/LineMembers.tsx` and `src/pages/Customers.tsx`), `src/lib/memberVisibility.ts` |
| The customer app forgets cached products when another person signs in | `src/auth/AuthProvider.tsx` |

The app works before and after the migration: without it the tags are left out.

## Tests

* `bash scripts/run-member-visibility-sql-tests.sh`: the migration and 48 checks on the real data, always rolled back. After it is applied: the same with `applied`.
* `bash scripts/run-member-visibility-down-proof.sh` (+ `control`): the rollback restores the public schema exactly (9 of 9). The DEV APP view was checked the same way by hand.
* `tests/unit/memberVisibility.test.ts`, `tests/shop-e2e/member-visibility.spec.ts` (9 browser tests against the fake backend).

## Rollback

`supabase/rollbacks/20261210100000_member_visibility_down.sql`, then delete version `20261210100000` from `supabase_migrations.schema_migrations`. Everybody sees everything again and the
choices are lost. To undo it for one member only, take all tags off that member.
