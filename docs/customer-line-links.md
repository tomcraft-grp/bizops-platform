# Customers and LINE members: the relationship

Owner's request 2026-12-13. A **customer** (Customers page) is a business record. A **LINE member** (LINE members page) is a sign-in and chat identity.
They may be tied together, one to one, but neither needs the other: a customer without LINE buys, pays, owes and earns points exactly as before.

## Where it is kept

- The Customers page keeps its cards in the browser (IndexedDB, one copy per device, see `local-db-safety.md`). The server knows a card by
  **device id + local customer id**, the same key the central receivables use (`src/finance/centralAr.ts` `deviceId`).
- Table `customer_line_links` (migration `20261213100000_customer_line_links.sql`): one row per relationship, **never deleted**.
  - `linked`: the card is tied to a member. `pending`: waiting for the customer to add the shop's LINE. `ended`: unlinked or changed (who, when, why kept).
  - At most one current row per card, at most one `linked` row per member (unique indexes; the database refuses a second one).
  - Name, code and phone of the card are copied there, so the LINE members page can show the customer on any device.
- **Not** `finance_customers.profile_id`: that is what the online shop bills (orders, invoices, slips, payment policy). Moving it to tag a customer would move the
  member's bills. This feature never writes to orders, invoices, receipts, payments, points, `customers`, `finance_customers` or `profiles` (checked by test X1).
- Each card also keeps the member's LINE id locally (`Customer.lineUserId`), as before, because the POS lookup and the product tags read it.
  It follows the server: set when linked, removed when unlinked (also when unlinked from another device), `mirrorChanges` in `src/lib/customerLine.ts`.

## Rules (decided by the database, `supabase/tests/customer_line_links.sql`)

| Situation | What happens |
|---|---|
| Link a card to a free, active LINE member | Linked. Audit row `customer_line_link`. |
| Member already linked to another card (any device) | Refused `MEMBER_TAKEN` naming that customer, unless the staff confirms a move (`p_move`); the other card's row then ends. |
| Card already linked to another member | Refused `CUSTOMER_HAS_MEMBER` unless confirmed (the "change" button). |
| Card waiting for LINE, then linked | The waiting row ends ("LINE connected"); no confirmation needed. |
| Member switched off / account not from LINE / unknown | Refused (`MEMBER_DISABLED`, `NOT_A_LINE_MEMBER`, `MEMBER_NOT_FOUND`). |
| Unlink | Only the relationship ends. Both records and all history stay. Audit row `customer_line_unlink`. |
| Member removed from the system | The row stays and reads "member removed"; staff can end it. |
| A card that already carried a LINE id on its device before this feature (POS pick, customer app) | Recorded as linked the first time the page syncs (`source = device`), only if that card never had a row and the member is free. |

Who: ADMIN and SUPER_ADMIN (the people who see the LINE members page). Members and anon reach nothing. Every change is in the Activity log under "access".

## Screens

- **Customers**: a LINE column (เชื่อม LINE แล้ว / ไม่มี LINE / รอเชื่อม LINE) and a filter; the New customer form asks "บัญชี LINE ของลูกค้า"
  (none / waiting / link now: the member picker opens after saving); the customer details have "บัญชี LINE ที่เชื่อม" (connect, change, unlink, wait, history,
  open the member).
- **LINE members**: a "ลูกค้าที่เชื่อม" column, a filter (linked / not linked), a link button per member, and a drawer per member (details, the customer, change,
  unlink, history). "สร้างลูกค้าใหม่แล้วเชื่อม" opens the normal customer form filled from LINE; a customer with the same phone is pointed out and the form refuses a
  second customer with that phone.
- Search of members: LINE name, phone, LINE user id or member id (first 8 characters of the account id). The LINE id is shown shortened.
- Not available: the LINE profile picture (the system has never stored it): a coloured initial is shown.

## Files

`supabase/migrations/20261213100000_customer_line_links.sql`, rollback `supabase/rollbacks/20261213100000_customer_line_links_down.sql`,
`src/lib/customerLine.ts`, `src/ui/CustomerLine.tsx`, `src/pages/Customers.tsx`, `src/pages/LineMembers.tsx`, `src/domain/master.ts` (`setCustomerLineIds`).

## Tests

- `scripts/run-customer-line-sql-tests.sh` (63) on the live project in a transaction that always rolls back; `scripts/run-customer-line-down-proof.sh` (9, + control).
- `tests/unit/customerLine.test.ts` (17).
- `tests/shop-e2e/customer-line.spec.ts` (14) against the fake backend `tests/shop-e2e/fakeCustomerLine.ts`.

## Rollback

Run `supabase/rollbacks/20261213100000_customer_line_links_down.sql`, then delete version `20261213100000` from `supabase_migrations.schema_migrations`.
All relationships and their history are lost (copy the table first). The app keeps working: cards show LINE from the id kept on each device, and the pages show
"ยังไม่ได้ติดตั้ง" instead of the link buttons.
