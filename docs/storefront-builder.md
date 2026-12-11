# Customer app design: staff arrange the Home page themselves

**Status (2026-12-12): LIVE.** Migration `20261212120000_storefront_builder` applied with the owner's OK, then the app published. Nothing changes for customers until somebody publishes a page; only SUPER_ADMIN can open the builder until others are given access. After-check on the live database: `scripts/run-storefront-sql-tests.sh applied` 84/84, security suite 75/75.

## Why

The owner wants ordinary employees to decorate the Home page of the customer app (banners, slideshows, cards, products) in a few minutes, without a developer and without getting lost.
The earlier designer (DEV APP) could change every page of the app, but it had five steps from draft to live, was made for technical people, and only a SUPER_ADMIN could open it.

## How to use it

*Back office → Customers & marketing → Customer app design* (ตกแต่งแอปลูกค้า, `#/dev-app`).

| Where | What |
|---|---|
| Left | **Page**: the parts from top to bottom: drag, hide, delete, *Add a part*. **Colours**: the colour and the corners of the whole customer app. **Ready-made**: six pages to start from, and pages the shop saved itself |
| Middle | The page as customers get it, on a phone, a tablet or a computer. Press a part to choose it; headlines are typed straight on the page; the blue handle drags it; `+` adds one at that place |
| Right | The settings of the chosen part: **Content** (what it shows), **Look** (how), **More** (shown or hidden, on which devices, on which days) |
| Top | Undo and redo, *Earlier pages*, *Who may decorate*, *Preview*, *Discard changes*, *Save draft*, *Publish* |

1. Every change is saved as a **draft** by itself. Customers do not see it.
2. **Publish** makes the draft the page of every customer, the next time they open the app or come back to it.
3. **Earlier pages** lists every page that was published, with who and when. *Put it back* makes one live again; *Start from this one* makes it the draft. *The original page* is always there.

The header, the bottom menu, the cart, orders, paying and the account are not part of a page and cannot be changed here.

### The parts

Big banner, banner slideshow, products in a row, products in a grid, products I choose, category buttons, promotion cards, picture cards, campaign (banner + products), notice bar, shop
information, text + picture + button. Parts of the app itself (search box, automatic banners, greeting with wallet and points, shortcuts, recent orders, "see all") fill themselves in: they
can be moved, hidden or deleted, and added again from the library.

* Banners: up to 20 each, with their own picture, words, button, link, days and on/off. Slideshow: by itself or not, 3 / 5 / 7 seconds, dots, arrows, height, width on a phone, one large or
  several side by side on a computer. It stops when the customer touches it, and never runs for people who asked their phone for less motion.
* Links: a product, a category, all products, new arrivals, rewards, points, wallet, cart, orders, account, or a web address (https only).
* **Example** banners and cards (from the library or a ready-made page) are never shown to customers. The first edit makes one real.
* A ready-made page **keeps** the pictures, words and chosen products of staff: they move into the new page; what finds no place stays at the end, hidden. Undo brings the old page back.
* Pictures: JPG, PNG or WebP up to 25 MB, made smaller in the browser (at most 2000 points, WebP), then cut to the shape of the banner or card. The uncut picture is kept, so the frame can be
  adjusted later. A picture that is used on a page, in an earlier version or in a template cannot be deleted.

## Who may do what

The levels are the ones of the DEV APP (`customer_app_staff_roles`); the database decides, the screen only hides buttons.

| Level (on the screen) | May |
|---|---|
| No access | nothing; the page says whom to ask |
| May only look (`viewer`) | see the draft, the page and the history |
| May edit drafts (`designer`, also `approver`) | + change and save the draft, upload pictures, save and delete ready-made pages |
| May edit and publish (`publisher`) | + publish, put an earlier page back |
| May do everything (`admin`) | + give access. A SUPER_ADMIN always has this |

Nobody but a SUPER_ADMIN has a level at the start: the owner gives it under **Who may decorate**.

## How it is made

* **One Home page, not two.** Home is drawn by `StorefrontHome` from a list of blocks. Without a published page that list is `defaultStorefront()`, which is the Home the app had before.
* A page is stored in `customer_app_layouts.config` with `kind: 'storefront'` (`look` + `home`), in the same tables as the old designer: draft → published → superseded, with the same
  deployments log. Saved ready-made pages are in `customer_app_templates`.
* `customer_app_validate_storefront` checks a page before it is published: known parts, unique ids, sizes, safe links and picture addresses, no markup or code. Reading is tolerant (`readStorefront`): a part this
  version of the app does not know is left out, never a blank page. An app older than the builder shows its own Home.
* Publishing is one call, `customer_app_publish(version, message, expected)`: it refuses when somebody changed the draft after it was read (`CHANGED_MEANWHILE`). Saving does the same with
  `updated_at`; the screen then asks whose work to keep.
* The layout seen last is kept on the phone (`tc.layout.v1.*`), so the right Home is on screen at once; a failed read keeps what is there.
* The old designer is at `#/dev-app/advanced` (link at the bottom of the page, for `admin`). It shows only its own layouts, and says so when a page of the builder is live.

| What | Where |
|---|---|
| The page as data, links, days, colours, checks | `src/storefront/model.ts` |
| Library and ready-made pages | `src/storefront/templates.ts` |
| Drawing it (customer app and preview) | `src/storefront/StorefrontHome.tsx`, `Slides.tsx`, `Picture.tsx`, `storefront.css` |
| The builder | `src/storefront/builder/` (`Builder`, `Frame` = the preview, `Panels` = left, `Settings` = right, `draft` = undo and saving, `ImagePicker`, `Dialogs`, `sort` = dragging) |
| Thai | `src/lib/i18n.storefront.ts` |
| Database | `supabase/migrations/20261212120000_storefront_builder.sql`, rollback `supabase/rollbacks/20261212120000_storefront_builder_down.sql` |

## Good to know

* The published page is public, like the app: it is sent to the phone as a whole, **also parts that are hidden or start later**. Do not write secrets into them. (Drafts are not sent.)
* "New arrivals", "Recommended" and "Best sellers" hold at most 8 products (that is what the shop's Home call gives); one category or chosen products can hold 24.
* A customer limited to some product groups sees only those products in every part, also in "products I choose".
* A pictures-only card needs a headline too: it is read aloud to people who cannot see the picture.

## Tests

* `tests/unit/storefront.test.ts`: the data, links, days, colours, templates, undo, crop, and that every word has its Thai.
* `tests/shop-e2e/storefront-builder.spec.ts`: the 14 scenarios of the brief, work that could get lost (two people, no connection, leaving the page), access, five screen sizes, dark theme,
  accessibility. Against `fakeStorefront.ts`.
* `scripts/run-storefront-sql-tests.sh`: the database, on the live project in a transaction that always rolls back (`applied` after the release). `scripts/run-storefront-down-proof.sh`: the
  rollback puts everything back.

## Release

1. `20261212120000_storefront_builder.sql` (nothing changes for customers: no page is published). 2. The app. The old app works with the new database, and the new app without the migration
shows the normal Home; only publishing and deleting pictures then fail.

Taking it back: for the page only, *Earlier pages → The original page*. For everything: publish the app of before, then run the down file (it takes a live builder page off the app first;
drafts and pages stay in the table).
