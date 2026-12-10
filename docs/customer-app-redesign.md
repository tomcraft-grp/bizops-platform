# Customer app redesign (December 2026)

The customer app (`#/app`, opened inside LINE) has a new look, in the spirit of LINE MyShop and LINE Shopping: white page, ink text, large product pictures without boxes, grey fields, thin-line
icons. None of their branding or pictures is used. **No database change, no new dependency, no change to a rule, a price or a payment step.**

## The bottom menu and what each tab does

The five tabs, their order, their names and their functions are the same as before. (A layout published from DEV APP may add *Rewards* and *Events*; that still works.)

| Tab | Functions |
|---|---|
| หน้าหลัก (Home) | search · shop-closed notice · orders waiting for payment · wallet balance · points sent to me · recent orders with pay / view / order again · categories · new, recommended, best-selling products · all products |
| สินค้า (Products) | search · category, brand and sort filters · list with "load more" · product page: pictures, options, quantity, add to cart, buy now, details, related products |
| ตะกร้า (Cart) | change quantity, remove · price check by the server · points preview · checkout: LINE MAN / pick-up, address or map pin, preorder day and time, note, payment method, QR, slip with its check · place the order. Badge: number of pieces |
| คำสั่งซื้อ (Orders) | filter by state · goods left with the shop · order page: progress, payment and slip, items, delivery, preorder changes, cancel, order again · invoices issued by hand |
| บัญชีของฉัน (Account) | name and phone · wallet (top up, history, accounts) · addresses · rewards and number boards · Get Reward · transfer points · language · edit my details · help & feedback. Badge: unread feedback answers |

Header: search, account, cart with its count (as before; the shop name is now in the middle).

## What changed

* **Home**, top to bottom: search (stays in view), banner area, greeting with wallet and points, notices that need an action, quick menu, new products, categories, recommended, recent orders
  (side by side), best sellers, all products.
* **Banner area** (`src/shop/HomeBanners.tsx`): at most five slides, each from something real: the newest product, points for rewards (only when Get Reward is on), the free delivery limit (only when one
  is set), a recommended product, preorders (only when on). There are no invented discounts or countdowns; the shop has no discount engine. The customer moves it; it never moves by itself.
* **Quick menu**: round shortcuts to screens that were only reachable through the Account tab. Each is shown only when that function is switched on.
* **Product card**: picture, category and size, name, price, availability, SKU, *details* and *add to cart* (or the quantity).
* **Product page**: the quantity and the two buy buttons stay at the bottom of the screen while the page is read.
* **Account**: wallet and points side by side; a plain list instead of boxes.
* **Tablet and computer**: the customer's app uses up to 1,080 px (more products in a row, forms no wider than 680 px). Staff still see the phone-sized frame beside the notes.

## Design rules (`src/shop/shop.css`, first block)

| | |
|---|---|
| Colours | page and cards white, text `--text`, secondary `--muted`, fields and chips `--surface-3`; the shop's blue (`--brand`) only for buttons and links. Separate values for dark mode. |
| Corners | 8 px chips and fields · 10 px buttons and pictures · 14 px cards |
| Buttons | 50 px large, 44 px normal, 36 px inside a card |
| Type | 20 px page title, 17 px section, 14–15 px text, 12–13 px secondary; fields 16 px (an iPhone zooms into smaller ones) |
| Selected | chips: dark; tab: dark, bold, light fill |
| States | loading: grey blocks of the same size · empty: round icon, text, one button · error: red box with *try again* · waiting or to do: yellow |

A published DEV APP layout still overrides the colours, the radius and the font (it sets the same variables on the frame).

## Requests to the database

Home now reads the points (one request to `rw_transfer_overview`, which it already made, plus one to `rw_reward_catalog`) once each time it opens. They are **not** part of the two-minute refresh.

## Tests

`tests/shop-e2e/customer-ui.spec.ts`: every screen on 320, 360, 390, 430, 768 and 1280 px (nothing wider than the screen, the menu in view and not on top of the content, no cut-off label), the Home
shortcuts, the banner area, what is hidden when a function is off, the size of everything to press, and contrast and labels in light and dark. Pictures of every screen: set `SHOP_SHOTS` to a folder.

## Faults fixed (2026-12-11)

Found by reading and trying every customer screen. Except where marked, each has a test that failed before the fix (`customer-bugs.spec.ts`, `delivery.spec.ts`).

**Money and orders**
1. Cart: another quantity while the price check failed left the old total on the screen and the order button on.
2. Checkout: the same after changing between delivery and pick-up (the old amount to transfer stayed).
3. Wallet top-up: many amounts with satang (128.20) were refused without a word.
4. Wallet payment: the proposed amount could be one satang short.
5. A slip whose answer was lost (connection dropped) had its picture deleted although the shop may have received the slip. The same for a top-up slip (no test of its own).
6. Preorder: while another day loaded, a time of the day before could be chosen.
7. Delivery map: after dragging the pin, a click sent by the browser could move it to another place (about 90 m in the test).
8. Checkout: a new address fell back to the default one when the address list could not be read again.
9. Escape or a tap outside closed the question while an order was being placed.

**Finding the way**
10. Tabs, products and orders opened scrolled down, where the previous screen had been.
11. Back from a product: the list started again at the top with the first 24 products.
12. The header's search button and the menu of the open tab did nothing on a product or order page.
13. The order list forgot its filter after an order was opened.

**Connection and text**
14. The order list kept old statuses when the customer came back to the app.
15. When the next page of products failed, the products already shown disappeared.
16. Home opened without a connection: *try again* did not bring back the categories and the shop's settings.
17. "Added to cart" also appeared when the limit per order meant that nothing was added.
18. The reason a top-up slip was refused appeared above the visible part of the screen.
19. English: the member form stayed Thai, and *Help & feedback* did not follow the chosen language. A failed save showed the database's own words (no test).
20. Another account on the same phone could see the product groups of the previous one for up to a minute (no test).

## Undo

Only the app changed: publish the previous build again.
