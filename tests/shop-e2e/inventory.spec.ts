// Inventory, the easy version, through the screens in a real Chrome against a fake backend. The catalogue is the owner's situation: products
// from the SKU feed, no stock yet. What is checked is what the app really keeps (its IndexedDB) and shows, and that the books stay balanced.
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Locator, type Page, type Route } from '@playwright/test';
import { FakeShop, IMG } from './fakeBackend';

test.use({ viewport: { width: 1440, height: 900 }, locale: 'en-US' });
test.setTimeout(180_000);
const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*', 'access-control-expose-headers': '*' };
const fg = (n: number) => `FG-${String(n).padStart(6, '0')}`;
const sku = (code: string, name: string, o: Record<string, unknown> = {}) => ({ sku_code: code, legacy_sku_code: null, sku_category: code.split('-')[0], origin: 'app', name_full: name, brand: 'BRAND', product_type: 'Puff', domain: 'POD', pack_qty: null, unit_en: 'pcs', unit_th: 'ชิ้น', barcode: null,
  status: 'active', cost_price: 10, retail_price: 200, selling_price: 200, friend_price: null, wholesale_price: null, ecommerce_price: null, needs_review: false, review_notes: null, updated_at: '2026-11-25T00:00:00Z', category_id: null, category_code: null, category_name_en: null, category_name_th: null, ...o });
const FEED = [
  sku(fg(1), 'Gift box', { cost_price: 50 }), sku(fg(2), 'Pod Grape', { cost_price: 100, barcode: '8850001112223' }), sku(fg(3), 'Coil Mesh', { cost_price: 80 }), sku(fg(4), 'Sleeve', { cost_price: 2 }),
  sku('RM-000001', 'Leaf RM', { cost_price: 5, product_type: 'Leaf' }),
  ...Array.from({ length: 20 }, (_, i) => sku(fg(100 + i), `Puff old ${String(i + 1).padStart(3, '0')}`, { status: 'inactive' })),
];
const ACTIVE = FEED.filter((f) => f.status === 'active').length;
interface Line { account: string; debit: number; credit: number }
interface Db {
  products: { id: string; name: string }[]; balances: Record<string, { qty: number; value: number }>; movements: { type: string; qty: number; productId: string; warehouseId: string; note?: string }[];
  journals: { no: string; lines: Line[] }[]; accounts: { code: string; control?: string }[]; transfers: { status: string }[]; counts: { status: string; lines: { productId: string; countedQty: number | null }[] }[];
}
const read = (page: Page) => page.evaluate(() => new Promise<Db>((ok, bad) => { const r = indexedDB.open('bizops-platform', 1); r.onerror = bad; r.onsuccess = () => { const g = r.result.transaction('kv').objectStore('kv').get('db'); g.onsuccess = () => { r.result.close(); ok(g.result); }; g.onerror = bad; }; }));
const r2 = (n: number) => Math.round(n * 100) / 100;
const gl = (db: Db, account: string) => r2(db.journals.flatMap((j) => j.lines).filter((l) => l.account === account).reduce((s, l) => s + l.debit - l.credit, 0));
const glOf = (db: Db, control: string) => r2(db.accounts.filter((a) => a.control === control).reduce((s, a) => s + gl(db, a.code), 0));
const pidOf = (db: Db, name: string) => db.products.find((p) => p.name === name)!.id;
const qty = (db: Db, name: string, wh = 'W3') => db.balances[`${wh}|${pidOf(db, name)}`]?.qty ?? 0;
/** Every entry balanced and the stock value equals the inventory accounts (transit included). */
async function sound(page: Page): Promise<Db> {
  const db = await read(page);
  for (const j of db.journals) expect(r2(j.lines.reduce((s, l) => s + l.debit - l.credit, 0)), j.no).toBe(0);
  expect(r2(Object.values(db.balances).reduce((s, b) => s + b.value, 0))).toBe(r2(glOf(db, 'inventory') - gl(db, '1250')));
  return db;
}

async function open(page: Page, o: { lang?: 'en' | 'th' } = {}) {
  const fake = new FakeShop(); fake.profile.role = 'SUPER_ADMIN'; fake.profile.display_name = 'Owner'; fake.w.role = 'manager';
  fake.item('FG-000002').image_urls = [`${IMG}/pod.svg`];
  const errors: string[] = [];
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push(e.message));
  await fake.install(page);
  const json = (r: Route, body: unknown, status = 200) => r.fulfill({ status, headers: cors, contentType: 'application/json', body: JSON.stringify(body) });
  await page.route('**/rest/v1/rpc/sku_*', async (r: Route) => {
    if (r.request().method() === 'OPTIONS') return r.fallback();
    const fn = new URL(r.request().url()).pathname.split('/').pop();
    if (fn === 'sku_changes_since') return json(r, { cursor: 1, full: r.request().postDataJSON()?.p_cursor == null, rows: r.request().postDataJSON()?.p_cursor == null ? FEED : [] });
    return r.fallback();
  });
  await page.route('**/rest/v1/rpc/product_categories_list', (r) => (r.request().method() === 'OPTIONS' ? r.fallback() : json(r, { code: 'PGRST202', message: 'Could not find the function' }, 404)));
  await page.addInitScript((l) => { try { localStorage.setItem('bizops.lang', l); } catch { /* ignore */ } }, o.lang ?? 'en');
  await page.goto('/#/inventory');
  await expect(page.getByTestId('inv-cards')).toBeVisible({ timeout: 30_000 });
  await expect.poll(async () => (await read(page)).products.length, { timeout: 20_000 }).toBe(FEED.length);
  return { errors };
}
const VIEWS = ['all', 'low', 'out', 'transit', 'expiring'];
const card = (page: Page, id: string) => page.getByTestId('inv-cards').getByRole('button').nth(VIEWS.indexOf(id));
const num = async (page: Page, id: string) => Number(await card(page, id).locator('.val').innerText());
const modal = (page: Page) => page.locator('.modal').last();
async function pick(m: Locator, page: Page, name: string, box = 'Item') {
  await m.getByRole('combobox', { name: box }).fill(name);
  await m.locator('.pp-row').filter({ has: page.locator('b', { hasText: new RegExp(`^${name}$`) }) }).first().click();
}
/** Opening stock the way staff put it in: Adjust stock, Add / remove. */
async function stockIn(page: Page, name: string, n: number, wh = 'W3') {
  await page.getByTestId('act-adjust').click();
  const m = modal(page); await m.getByRole('tab', { name: 'Add / remove' }).click();
  await m.getByRole('combobox', { name: 'Warehouse' }).selectOption(wh);
  await pick(m, page, name);
  await m.getByTestId('adj-qty').fill(String(n)); await m.getByRole('button', { name: 'Opening stock' }).click();
  await m.getByTestId('adj-save').click(); await expect(page.locator('.modal')).toHaveCount(0);
}
const row = (page: Page, name: string) => page.locator('table.t tbody tr').filter({ has: page.locator('[data-testid=inv-item] b', { hasText: new RegExp(`^${name}$`) }) });

test('no stock yet: the cards say so; stock goes in by Add / remove with the picture picker; "I counted it" and waste in a few taps; the books stay balanced', async ({ page }) => {
  const { errors } = await open(page);
  expect(await num(page, 'all')).toBe(0);
  expect(await num(page, 'out')).toBe(ACTIVE);                       // only items still sold, not the 20 switched off
  await card(page, 'out').click(); await expect(page.locator('table.t tbody tr')).toHaveCount(ACTIVE);
  await expect(page).toHaveURL(/view=out/);
  // the picker shows the online-shop picture
  await page.getByTestId('act-adjust').click();
  const m0 = modal(page); await m0.getByRole('combobox', { name: 'Item' }).fill('Pod');
  await expect(m0.locator('.pp-row').first().locator('img')).toHaveAttribute('src', `${IMG}/pod.svg`);
  await m0.getByRole('button', { name: 'Cancel' }).click();
  await stockIn(page, 'Pod Grape', 100);
  await stockIn(page, 'Coil Mesh', 40);
  let db = await sound(page); expect(qty(db, 'Pod Grape')).toBe(100); expect(qty(db, 'Coil Mesh')).toBe(40);
  await card(page, 'all').click(); expect(await num(page, 'all')).toBe(2); await expect(page.locator('table.t tbody tr')).toHaveCount(2);
  await expect(row(page, 'Pod Grape').locator('img')).toHaveAttribute('src', `${IMG}/pod.svg`);
  // I counted it: from the row, item and warehouse already chosen; the preview says what changes
  await row(page, 'Pod Grape').getByRole('button', { name: /Adjust/ }).click();
  let m = modal(page); await expect(m.getByRole('tab', { name: 'I counted it' })).toHaveAttribute('aria-selected', 'true');
  await expect(m.getByRole('combobox', { name: 'Warehouse' })).toHaveValue('W3');
  await m.getByTestId('adj-qty').fill('100'); await expect(m.getByRole('alert')).toContainText('nothing to change'); await expect(m.getByTestId('adj-save')).toBeDisabled();
  await m.getByTestId('adj-qty').fill('97'); await expect(m.getByTestId('adj-preview')).toContainText('100'); await expect(m.getByTestId('adj-preview')).toContainText('97'); await expect(m.getByTestId('adj-preview')).toContainText('-3');
  await m.getByTestId('adj-save').click(); await expect(page.locator('.modal')).toHaveCount(0);
  db = await sound(page); expect(qty(db, 'Pod Grape')).toBe(97);
  expect(db.movements.at(-1)).toMatchObject({ type: 'adjust', qty: -3 }); expect(db.movements.at(-1)!.note).toContain('Counted 97');
  // waste from the item card: more than there is is refused before saving; a reason is needed
  await row(page, 'Pod Grape').getByTestId('inv-item').click();
  await expect(page.getByTestId('item-card')).toContainText('97'); await expect(page.getByTestId('item-card-moves')).toContainText(/Counted 97 \S+ \(system 100\)/);
  await page.getByTestId('item-card').getByRole('button', { name: 'Waste' }).click();
  m = modal(page); await expect(m.getByRole('tab', { name: 'Waste / spoiled' })).toHaveAttribute('aria-selected', 'true');
  await m.getByTestId('adj-qty').fill('200'); await expect(m.getByRole('alert')).toContainText('more than there is'); await expect(m.getByTestId('adj-save')).toBeDisabled();
  await m.getByTestId('adj-qty').fill('2'); await expect(m.getByTestId('adj-save')).toBeDisabled();
  await m.getByRole('button', { name: 'Damaged' }).click(); await m.getByTestId('adj-save').click(); await expect(page.locator('.modal')).toHaveCount(0);
  db = await sound(page); expect(qty(db, 'Pod Grape')).toBe(95); expect(db.movements.at(-1)).toMatchObject({ type: 'waste', qty: -2, note: 'Damaged' });
  // Save and do another keeps the window open for the next item
  await page.getByTestId('act-adjust').click(); m = modal(page); await m.getByRole('tab', { name: 'Add / remove' }).click(); await m.getByRole('combobox', { name: 'Warehouse' }).selectOption('W1');
  await pick(m, page, 'Sleeve'); await m.getByTestId('adj-qty').fill('500'); await m.getByRole('button', { name: 'Opening stock' }).click(); await m.getByTestId('adj-save-next').click();
  await expect(m).toBeVisible(); await expect(m.getByRole('combobox', { name: 'Warehouse' })).toHaveValue('W1');
  await pick(m, page, 'Gift box'); await m.getByTestId('adj-qty').fill('5'); await m.getByTestId('adj-save').click(); await expect(page.locator('.modal')).toHaveCount(0);
  db = await sound(page); expect(qty(db, 'Sleeve', 'W1')).toBe(500); expect(qty(db, 'Gift box', 'W1')).toBe(5);
  // the History tab speaks in words
  await page.getByRole('tab', { name: 'History' }).click(); await expect(page.locator('table.t tbody tr').first()).toContainText('Adjusted');
  await expect(page.locator('table.t tbody')).toContainText('Waste');
  expect(errors).toEqual([]);
});

test('moving stock: in one step when it has arrived, or On the way until received; the cards follow', async ({ page }) => {
  const { errors } = await open(page);
  await stockIn(page, 'Pod Grape', 100);
  await card(page, 'all').click();
  await row(page, 'Pod Grape').getByRole('button', { name: /Move/ }).click();
  let m = modal(page); await expect(m.getByRole('combobox', { name: 'From' })).toHaveValue('W3'); await expect(m.getByRole('combobox', { name: 'To' })).not.toHaveValue('W3');
  await m.getByRole('combobox', { name: 'To' }).selectOption('W1');
  await m.getByRole('spinbutton', { name: 'Quantity of item 1' }).fill('130'); await expect(m.getByRole('alert')).toContainText('more than there is'); await expect(m.getByTestId('move-save')).toBeDisabled();
  await m.getByRole('spinbutton', { name: 'Quantity of item 1' }).fill('30'); await m.getByTestId('move-save').click(); await expect(page.locator('.modal')).toHaveCount(0);
  let db = await sound(page); expect(qty(db, 'Pod Grape')).toBe(70); expect(qty(db, 'Pod Grape', 'W1')).toBe(30); expect(db.transfers.at(-1)!.status).toBe('received');
  // not arrived yet: it waits under On the way
  await page.getByTestId('act-move').click(); m = modal(page);
  await pick(m, page, 'Pod Grape', 'Item 1'); await expect(m.getByRole('combobox', { name: 'From' })).toHaveValue('W3');
  await m.getByRole('combobox', { name: 'To' }).selectOption('W2');
  await m.getByRole('spinbutton', { name: 'Quantity of item 1' }).fill('10'); await m.getByRole('checkbox').uncheck(); await expect(m.getByTestId('move-save')).toHaveText('Send');
  await m.getByTestId('move-save').click(); await expect(page.locator('.modal')).toHaveCount(0);
  db = await sound(page); expect(qty(db, 'Pod Grape')).toBe(60); expect(qty(db, 'Pod Grape', 'W2')).toBe(0);
  expect(await num(page, 'transit')).toBe(1); await card(page, 'transit').click();
  await expect(page.locator('table.t tbody tr')).toHaveCount(1); await expect(page.locator('table.t tbody tr')).toContainText('10');
  await page.getByRole('tab', { name: /^Moves/ }).click(); await page.getByRole('button', { name: 'Receive', exact: true }).click();
  await modal(page).getByRole('button', { name: 'Confirm receipt' }).click(); await expect(page.locator('.modal')).toHaveCount(0);
  db = await sound(page); expect(qty(db, 'Pod Grape', 'W2')).toBe(10);
  await page.getByRole('tab', { name: 'Stock', exact: true }).click(); expect(await num(page, 'transit')).toBe(0);
  expect(errors).toEqual([]);
});

test('a stock count: start, Enter goes to the next box, save and finish later, add an item missing from the sheet, post only what was counted', async ({ page }) => {
  const { errors } = await open(page);
  await stockIn(page, 'Pod Grape', 100); await stockIn(page, 'Coil Mesh', 50);
  await page.getByTestId('act-count').click(); await expect(page).toHaveURL(/tab=counts/);
  await page.getByTestId('count-start').getByRole('combobox', { name: 'Warehouse' }).selectOption('W3');
  await page.getByRole('button', { name: 'Start counting' }).click();
  let sheet = page.getByTestId('count-sheet'); await expect(sheet.locator('tbody tr')).toHaveCount(2);
  const box = (name: string) => sheet.getByRole('spinbutton', { name: `Counted ${name}` });
  const inputs = sheet.locator('input[data-count]');
  await inputs.nth(0).click(); await inputs.nth(0).press('Enter'); await expect(inputs.nth(1)).toBeFocused();   // Enter goes to the next box
  await box('Coil Mesh').fill('50'); await box('Pod Grape').fill('98');
  await page.getByTestId('count-save').click(); await page.getByRole('button', { name: 'Close', exact: true }).last().click(); await expect(page.locator('.modal')).toHaveCount(0);
  let db = await read(page); expect(qty(db, 'Pod Grape')).toBe(100); expect(db.counts.at(-1)!.lines.filter((l) => l.countedQty != null)).toHaveLength(2);
  // later: continue, the numbers are still there; an item on the shelf but not on the sheet is added
  await page.getByRole('button', { name: 'Continue counting' }).click(); sheet = page.getByTestId('count-sheet');
  await expect(box('Pod Grape')).toHaveValue('98');
  await pick(page.getByTestId('count-add'), page, 'Sleeve', 'Add an item that is not on the sheet');
  await expect(sheet.locator('tbody tr')).toHaveCount(3); await box('Sleeve').fill('20');
  await sheet.getByRole('tab', { name: /Different/ }).click(); await expect(sheet.locator('tbody tr')).toHaveCount(2);
  await sheet.getByRole('tab', { name: /Not counted/ }).click(); await expect(sheet.locator('tbody tr')).toHaveCount(0);
  await page.getByTestId('count-post').click();
  await page.getByRole('dialog').last().getByRole('button', { name: 'Post count' }).click();
  await expect(page.locator('.modal')).toHaveCount(0);
  db = await sound(page); expect(qty(db, 'Pod Grape')).toBe(98); expect(qty(db, 'Coil Mesh')).toBe(50); expect(qty(db, 'Sleeve')).toBe(20);
  expect(db.counts.at(-1)!.status).toBe('posted');
  await expect(page.locator('table.t tbody tr').first()).toContainText('Posted');
  expect(errors).toEqual([]);
});

test('Thai, accessibility, and no sideways scrolling from phone to desktop', async ({ page }) => {
  const { errors } = await open(page, { lang: 'th' });
  await expect(page.getByTestId('act-adjust')).toHaveText(/ปรับสต็อก/); await expect(page.getByTestId('act-move')).toHaveText(/ย้ายคลัง/);
  await expect(card(page, 'low')).toContainText('ต้องสั่งเพิ่ม');
  const axe = async () => { const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze(); expect(r.violations.filter((v) => v.impact === 'critical' || v.impact === 'serious').map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(' ')}`)).toEqual([]); };
  await axe();
  await page.getByTestId('act-adjust').click(); await expect(modal(page)).toContainText('นับแล้วมีจริง'); await axe(); await page.keyboard.press('Escape');
  await page.getByTestId('act-move').click(); await expect(modal(page)).toContainText('ของถึงแล้ว'); await axe(); await page.keyboard.press('Escape');
  for (const [w, h] of [[1440, 900], [390, 844], [320, 640]]) {
    await page.setViewportSize({ width: w, height: h });
    for (const t of ['', '?tab=counts', '?tab=transfers']) { await page.goto(`/#/inventory${t}`); await expect(page.locator('.tabs')).toBeVisible(); expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), `${w}${t}`).toBeLessThanOrEqual(0); }
  }
  expect(errors).toEqual([]);
});
