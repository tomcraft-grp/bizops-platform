// Money map through the screens, in a real Chrome against the fake backend, in the owner's situation of 2026-12-01: two bank accounts (SCB, BBL) that are NOT linked to
// the chart of accounts (both fall back to 1110), no cash wallet. The rules are proven in tests/unit/moneyMap.test.ts and tests/unit/purchasing.test.ts; THIS file proves
// the screens: "Set it up" gives each bank its own ledger account (on this device and on the record), a product shows where its money goes, a goods receipt paid at once
// is paid from the account picked (the supplier's usual one by default) and credits THAT ledger account, and the dashboard shows every account.
import { expect, test, type Page, type Route } from '@playwright/test';
import { FakeShop } from './fakeBackend';

test.use({ viewport: { width: 1440, height: 900 }, locale: 'en-US' });
test.setTimeout(180_000);
const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*', 'access-control-expose-headers': '*' };
const sku = (code: string, name: string, o: Record<string, unknown> = {}) => ({ sku_code: code, legacy_sku_code: null, sku_category: code.split('-')[0], origin: 'app', name_full: name, brand: 'BRAND', product_type: 'Puff', domain: 'POD / vape (Ref POD)', pack_qty: null, unit_en: null, unit_th: null, barcode: null,
  status: 'active', cost_price: 10, retail_price: 200, selling_price: 200, friend_price: null, wholesale_price: null, ecommerce_price: null, needs_review: false, review_notes: null, updated_at: '2026-11-25T00:00:00Z', category_id: null, category_code: null, category_name: null, ...o });
const FEED = [sku('FG-000002', 'Pod Grape', { cost_price: 100 }), sku('FG-000003', 'Coil Mesh', { cost_price: 80 })];
interface Db {
  products: { id: string; name: string }[]; accounts: { code: string; nameTh: string; fsLine: string; parent?: string }[];
  journals: { no: string; memo: string; dim?: { supplierId?: string }; lines: { account: string; debit: number; credit: number }[] }[];
  purchaseOrders: { no: string }[]; suppliers: { id: string; name: string; payFrom?: { kind: string; id: string } }[];
  supplierPayments: { amount: number; payFrom?: { code: string; label: string } }[];
}
const read = (page: Page) => page.evaluate(() => new Promise<Db>((ok, bad) => { const r = indexedDB.open('bizops-platform', 1); r.onerror = bad; r.onsuccess = () => { const g = r.result.transaction('kv').objectStore('kv').get('db'); g.onsuccess = () => ok(g.result); g.onerror = bad; }; }));
const modal = (page: Page) => page.locator('.modal').last();

async function open(page: Page, fake: FakeShop, path: string, lang: 'en' | 'th' = 'en') {
  const errors: string[] = [];
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push(e.message));
  await fake.install(page);
  const json = (r: Route, body: unknown, status = 200) => r.fulfill({ status, headers: cors, contentType: 'application/json', body: JSON.stringify(body) });
  await page.route('**/rest/v1/rpc/sku_*', async (r: Route) => {
    if (r.request().method() === 'OPTIONS') return r.fallback();
    const fn = new URL(r.request().url()).pathname.split('/').pop();
    if (fn === 'sku_changes_since') return json(r, { cursor: 1, full: r.request().postDataJSON()?.p_cursor == null, rows: FEED });
    return r.fallback();
  });
  await page.route('**/rest/v1/rpc/product_categories_list', (r) => (r.request().method() === 'OPTIONS' ? r.fallback() : json(r, { code: 'PGRST202', message: 'Could not find the function public.product_categories_list in the schema cache' }, 404)));
  // the bank book overview (the expense-posting migration): SCB and BBL with the live balances of 2026-12-01, no opening balance yet
  await page.route('**/rest/v1/rpc/finance_bank_overview', (r) => (r.request().method() === 'OPTIONS' ? r.fallback() : json(r, fake.w.banks.map((b) => ({ id: b.id, code: b.code, bank_name_th: b.bank_name_th, bank_name_en: b.bank_name_en, account_name: b.account_name,
    last4: b.account_no.slice(-4), active: b.active, balance: b.code === 'SCB' ? -209 : -420, updated_at: null, has_opening: false, txns: 1, expense_out: b.code === 'SCB' ? 209 : 420 })))));
  await page.addInitScript((l) => { try { localStorage.setItem('bizops.lang', l); } catch { /* ignore */ } }, lang);
  await page.goto('/#/purchasing');
  await expect.poll(async () => (await read(page))?.products?.length ?? 0, { timeout: 30_000 }).toBe(FEED.length);
  if (path !== '/purchasing') await page.goto(`/#${path}`);
  return { errors };
}
const owner = () => { const f = new FakeShop(); f.profile.role = 'SUPER_ADMIN'; f.profile.display_name = 'Owner'; f.w.role = 'manager'; return f; };

test('one click gives SCB and BBL their own ledger accounts (1111, 1112) on this device and on the records; a goods receipt paid from BBL credits 1112, tagged with the supplier', async ({ page }) => {
  const fake = owner();
  const { errors } = await open(page, fake, '/payments?tab=banks');
  const fa = page.getByTestId('financial-accounts');
  await expect(fa).toBeVisible();                                                                          // ?tab=banks opens the Financial accounts tab directly
  const setup = page.getByTestId('sub-accounts');
  await expect(setup).toContainText('SCB ••6251'); await expect(setup).toContainText('1111');
  await expect(setup).toContainText('BBL ••9542'); await expect(setup).toContainText('1112');
  await page.getByTestId('sub-accounts-go').click();
  await expect(page.getByTestId('sub-accounts-ok')).toBeVisible();
  expect(fake.w.banks.map((b) => [b.code, b.gl_account_code])).toEqual([['SCB', '1111'], ['BBL', '1112']]);
  let db = await read(page);
  expect(db.accounts.find((a) => a.code === '1112')).toMatchObject({ nameTh: 'เงินฝากธนาคาร – BBL ••9542', fsLine: 'cash', parent: '1010' });
  await expect(fa.getByTestId('fa-row-bank-BBL')).toContainText('1112');
  await expect(fa).not.toContainText('share ledger account 1110');

  // a supplier usually paid from BBL
  await page.goto('/#/purchasing?tab=suppliers');
  await page.getByRole('button', { name: 'New supplier' }).click();
  await modal(page).getByRole('textbox', { name: 'Name' }).fill('Alpha Supplies');
  await modal(page).getByTestId('supplier-pay-from').selectOption({ label: 'Bank · BBL ••9542 · 1112' });
  await modal(page).getByRole('button', { name: 'Save' }).click(); await expect(page.locator('.modal')).toHaveCount(0);
  db = await read(page);
  expect(db.suppliers[0].payFrom).toEqual({ kind: 'bank', id: 'bank-bbl' });

  // order, receive, paid at once: BBL is picked for us, the preview shows each leg
  await page.getByRole('tab', { name: /Purchase orders/ }).click();
  await page.getByRole('button', { name: 'New purchase order' }).first().click();
  const row = page.getByTestId('po-line').first();
  await row.getByRole('combobox', { name: 'Item' }).selectOption({ label: 'Pod Grape' });
  await row.getByLabel('Qty').fill('10'); await row.getByLabel('Unit cost').fill('100');
  await modal(page).getByRole('button', { name: 'Approve & send' }).click(); await expect(page.locator('.modal')).toHaveCount(0);
  db = await read(page);
  await page.locator('table.t tbody tr', { hasText: db.purchaseOrders[0].no }).getByRole('button', { name: 'Receive' }).click();
  const rm = modal(page);
  await rm.getByLabel('Paid now (the invoice of this receipt is paid at once)').check();
  const picker = rm.getByTestId('grn-pay-from-account');
  await expect(picker).toHaveValue('bank:bank-bbl');
  await expect(rm.getByTestId('grn-pay-from')).toContainText('Cr 1112');
  await expect(picker.locator('option')).toHaveText(['SCB ••6251 · 1111', 'BBL ••9542 · 1112']);
  await rm.getByTestId('posting-preview').locator('summary').click();
  const preview = rm.getByTestId('posting-preview');
  await expect(preview).toContainText('1210'); await expect(preview).toContainText('1300'); await expect(preview).toContainText('2100'); await expect(preview).toContainText('1112');
  await expect(preview).toContainText('฿1,070.00');
  await rm.getByRole('button', { name: 'Post receipt' }).click(); await expect(page.locator('.modal')).toHaveCount(0);
  db = await read(page);
  expect(db.supplierPayments[0]).toMatchObject({ amount: 1070, payFrom: { code: '1112', label: 'BBL ••9542' } });
  const pay = db.journals.find((j) => j.memo.startsWith('Supplier payment'))!;
  expect(pay.lines.find((l) => l.credit > 0)).toMatchObject({ account: '1112', credit: 1070 });
  expect(pay.dim?.supplierId).toBe(db.suppliers[0].id);
  expect(db.journals.flatMap((j) => j.lines).filter((l) => l.account === '1110')).toEqual([]);          // the ledger's main bank account is not used
  expect(errors).toEqual([]);
});

test('Pay supplier: choose SCB instead of the default, or a cash wallet (paid in cash); without a code on this device the account cannot be picked', async ({ page }) => {
  const fake = owner();
  fake.w.banks[0].gl_account_code = '1111';                                                              // linked on another device: this device does not have 1111
  fake.w.cashWallets.push({ id: 'cash-shop', code: 'SHOP', name: 'Shop cash', description: null, gl_account_code: '1100', sort_order: 10, active: true, created_at: '', updated_at: '' });
  const { errors } = await open(page, fake, '/purchasing?tab=payables');
  await page.getByRole('tab', { name: /Suppliers/ }).click();
  await page.getByRole('button', { name: 'New supplier' }).click();
  await modal(page).getByRole('textbox', { name: 'Name' }).fill('Beta');
  await modal(page).getByRole('button', { name: 'Save' }).click(); await expect(page.locator('.modal')).toHaveCount(0);
  await page.getByRole('tab', { name: /Payables/ }).click();
  await page.getByRole('button', { name: /Pay supplier/ }).first().click();
  const m = modal(page);
  const acct = m.getByTestId('pay-from-account');
  await expect(acct.locator('option', { hasText: 'SCB' })).toBeDisabled();                               // 1111 is missing from this device's chart
  await expect(m.getByTestId('pay-from')).toContainText('cannot be used');
  await expect(acct).toHaveValue('bank:bank-bbl');                                                       // the first usable bank account
  await acct.selectOption('cash:cash-shop');
  await expect(m.getByTestId('pay-from')).toContainText('Cr 1100');
  await m.getByLabel('Amount').fill('50');
  await m.getByRole('button', { name: /^Pay ฿/ }).click(); await expect(page.locator('.modal')).toHaveCount(0);
  const db = await read(page);
  expect(db.supplierPayments[0]).toMatchObject({ amount: 50, payFrom: { code: '1100', label: 'Shop cash' } });
  expect(db.journals.at(-1)!.lines.find((l) => l.credit > 0)).toMatchObject({ account: '1100', credit: 50 });
  expect(errors).toEqual([]);
});

test('a product shows where its money goes; the new-product form says it in one line; the dashboard lists every bank account', async ({ page }) => {
  const fake = owner();
  const { errors } = await open(page, fake, '/products', 'th');
  await page.locator('table.t tbody tr', { hasText: 'Pod Grape' }).first().click();
  await page.getByRole('tab', { name: 'บัญชี' }).click();
  const pa = page.getByTestId('product-accounts');
  await expect(pa.getByTestId('mm-buy')).toContainText('1210'); await expect(pa.getByTestId('mm-buy')).toContainText('2100');
  await expect(pa.getByTestId('mm-sell')).toContainText('4010'); await expect(pa.getByTestId('mm-sell')).toContainText('2200');
  await expect(pa.getByTestId('mm-sell')).toContainText('SCB ••6251'); await expect(pa.getByTestId('mm-sell')).toContainText('BBL ••9542');
  await expect(pa.getByTestId('mm-cost')).toContainText('5010');
  await expect(pa).toContainText('ตั้งครั้งเดียว ใช้เหมือนกันทุกบัญชีธนาคาร');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'สินค้าใหม่' }).first().click();
  await expect(modal(page).getByTestId('product-codes-hint')).toContainText('1210');
  await modal(page).getByRole('combobox').first().selectOption('RM');
  await expect(modal(page).getByTestId('product-codes-hint')).toContainText('1200');
  await page.keyboard.press('Escape');

  await page.goto('/#/');
  const tiles = page.getByTestId('money-tile');
  await expect(tiles).toHaveCount(2);
  await expect(tiles.first()).toContainText('SCB ••6251'); await expect(tiles.first()).toContainText('฿-209.00'); await expect(tiles.first()).toContainText('ยังไม่ได้ใส่ยอดยกมา');
  await expect(tiles.first()).toContainText('1110'); await expect(tiles.first()).toContainText('รวมกับ BBL ••9542');
  await expect(page.getByTestId('money-totals')).toContainText('฿-629');
  expect(errors).toEqual([]);
});
