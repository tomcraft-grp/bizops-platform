// Faults found while going through the customer app by hand (2026-12-11). Each test is one of them: it failed before the fix.
import { expect, test, type Page } from '@playwright/test';
import { tr, type K } from '../../src/shop/i18n';
import { FakeShop } from './fakeBackend';
import { openMethods } from './methods';
import { fillSlipTime } from './slipTime';

const t = (k: K, v?: Record<string, string | number>) => tr('th', k, v);
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const tab = (page: Page, k: K) => page.locator('.phone-nav').getByRole('button', { name: t(k) });
const body = (page: Page) => page.locator('.phone-body');
const card = (page: Page, sku: string) => page.locator(`.sp-card[data-sku="${sku}"]`).first();
const top = (page: Page) => body(page).evaluate((b) => b.scrollTop);
const scrollTo = (page: Page, y: number) => body(page).evaluate((b, v) => { b.scrollTop = v; }, y);
async function open(page: Page, fake: FakeShop) {
  await fake.install(page);
  await page.goto('/#/app');
  await expect(page.locator('.phone-nav')).toBeVisible();
  await expect(page.locator('.sp-card[data-sku]').first()).toBeVisible();
}
/** the customer leaves the app (for the bank app, a chat) and comes back */
const comeBack = (page: Page) => page.evaluate(() => { document.dispatchEvent(new Event('visibilitychange')); });
function order(fake: FakeShop, key: string, sku = 'FG-000001', qty = 1) {
  return (fake.rpc('shop_place_order', { p_key: key, p_items: [{ sku_code: sku, qty }], p_fulfilment: 'pickup', p_name: 'สมชาย', p_phone: '0812345678', p_address: null, p_note: null }) as { order: { id: string; order_no: string; total: number } }).order;
}

test.describe('where a screen opens', () => {
  test('another tab, a product and an order open at their top, not where the last screen was scrolled to', async ({ page }) => {
    const fake = new FakeShop(); fake.decorate(); for (let i = 1; i <= 12; i++) order(fake, `seed-order-${i}`); await open(page, fake);
    await scrollTo(page, 900); expect(await top(page)).toBeGreaterThan(400);
    await tab(page, 'nav.shop').click(); await expect(card(page, 'FG-000001')).toBeVisible();
    await expect.poll(() => top(page)).toBeLessThan(5);
    await scrollTo(page, 1200); await page.locator('.sp-card[data-sku] .sp-name').nth(9).click();
    await expect(page.locator('.sp-detail .sp-title')).toBeVisible(); await expect.poll(() => top(page)).toBeLessThan(5);
    await tab(page, 'nav.orders').click(); await expect(page.locator('.sp-order').first()).toBeVisible(); await scrollTo(page, 1000);
    await page.locator('.sp-order').nth(8).click();
    await expect(page.locator('.sp-order-detail')).toBeVisible(); await expect.poll(() => top(page)).toBeLessThan(5);
  });

  test('back from a product: the same list, as long as it was, at the same place', async ({ page }) => {
    const fake = new FakeShop(); await open(page, fake);
    await tab(page, 'nav.shop').click(); await expect(card(page, 'FG-000001')).toBeVisible();
    await page.getByRole('button', { name: t('common.loadMore') }).click();
    await expect.poll(() => page.locator('.sp-card[data-sku]').count()).toBeGreaterThan(24);
    const n = await page.locator('.sp-card[data-sku]').count();
    const late = page.locator('.sp-card[data-sku]').nth(26); await late.scrollIntoViewIfNeeded(); const at = await top(page); expect(at).toBeGreaterThan(1000);
    const sku = await late.getAttribute('data-sku');
    await late.locator('.sp-name').click(); await expect(page.locator('.sp-detail .sp-title')).toBeVisible();
    await page.getByRole('button', { name: t('common.back') }).click();
    await expect(page.locator('.sp-card[data-sku]')).toHaveCount(n);
    await expect(card(page, sku!)).toBeInViewport(); expect(Math.abs(await top(page) - at)).toBeLessThan(120);
  });

  test('on a product page: the search button in the header and the Products tab lead back to the list', async ({ page }) => {
    await open(page, new FakeShop());
    await tab(page, 'nav.shop').click(); await card(page, 'FG-000001').locator('.sp-name').click(); await expect(page.locator('.sp-detail')).toBeVisible();
    await page.locator('.phone-top').getByRole('button', { name: t('hdr.search') }).click();
    await expect(page.getByRole('searchbox')).toBeFocused(); await expect(page.locator('.sp-detail')).toHaveCount(0);
    await card(page, 'FG-000001').locator('.sp-name').click(); await expect(page.locator('.sp-detail')).toBeVisible();
    await tab(page, 'nav.shop').click();
    await expect(page.locator('.sp-detail')).toHaveCount(0); await expect(page.locator('.sp-catalog')).toBeVisible();
  });

  test('on an order: the Orders tab leads back to the list; the list keeps the chosen filter after looking at an order', async ({ page }) => {
    const fake = new FakeShop(); order(fake, 'seed-order-1'); await open(page, fake);
    await tab(page, 'nav.orders').click(); await page.getByRole('tab', { name: t('ord.f.unpaid') }).click();
    await page.locator('.sp-order').first().click(); await expect(page.locator('.sp-order-detail')).toBeVisible();
    await tab(page, 'nav.orders').click(); await expect(page.locator('.sp-order-detail')).toHaveCount(0);
    await expect(page.getByRole('tab', { name: t('ord.f.unpaid') })).toHaveAttribute('aria-selected', 'true');
  });
});

test.describe('a price that could not be checked is never shown as the price', () => {
  test('cart: another quantity, the check fails: no old total, no checkout, and a retry', async ({ page }) => {
    const fake = new FakeShop(); await open(page, fake);
    await tab(page, 'nav.shop').click(); await card(page, 'FG-000001').getByRole('button', { name: t('p.add') }).click();
    await tab(page, 'nav.cart').click(); const go = page.getByRole('button', { name: t('cart.checkout') }); await expect(go).toBeEnabled();
    const old = await page.locator('.sp-summary .sp-total').innerText();
    fake.failNext('shop_quote'); await page.locator('.sp-lines').getByRole('button', { name: t('p.plus') }).click();
    await expect(page.locator('.sp-error')).toBeVisible();
    await expect(page.locator('.sp-summary')).not.toContainText(old.split('\n').pop()!); await expect(go).toBeDisabled();
    await page.locator('.sp-error').getByRole('button', { name: t('common.retry') }).click();
    await expect(go).toBeEnabled(); await expect(page.locator('.sp-summary')).toContainText('฿640');
  });

  test('checkout: pick-up instead of delivery, the check fails: the order waits for a retry', async ({ page }) => {
    const fake = new FakeShop(); await open(page, fake);
    await tab(page, 'nav.shop').click(); await card(page, 'FG-000001').getByRole('button', { name: t('p.add') }).click();
    await tab(page, 'nav.cart').click(); await page.getByRole('button', { name: t('cart.checkout') }).click();
    const place = page.getByTestId('checkout-form').locator('button.primary.lg.block').last(); await expect(place).toContainText('฿370');   // 320 + 50 delivery
    fake.failNext('shop_quote'); await page.getByRole('radio', { name: t('co.pickup') }).click();
    await expect(page.locator('.sp-error')).toBeVisible(); await expect(place).toBeDisabled();
    await page.locator('.sp-error').getByRole('button', { name: t('common.retry') }).click();
    await expect(place).toContainText('฿320'); await expect(place).toBeEnabled();
  });
});

test('add to cart says so when the limit per order is reached, instead of "added"', async ({ page }) => {
  const fake = new FakeShop(); fake.item('FG-000001').max_qty = 2; await open(page, fake);
  await tab(page, 'nav.shop').click(); await card(page, 'FG-000001').locator('.sp-name').click();
  const buy = page.locator('.sp-buy'); await buy.getByRole('button', { name: t('p.plus') }).click(); await buy.getByRole('button', { name: t('p.add') }).click();
  await expect(page.getByText(t('p.added'))).toBeVisible(); await expect(page.getByText(t('p.added'))).toHaveCount(0, { timeout: 15_000 });
  await buy.getByRole('button', { name: t('p.add') }).click();
  await expect(page.locator('.toast, [role=status], [role=alert]').filter({ hasText: t('p.maxPer', { n: 2 }) }).first()).toBeVisible();
  await expect(page.getByText(t('p.added'))).toHaveCount(0);
});

test('a page of products that does not load keeps the ones already on the screen', async ({ page }) => {
  const fake = new FakeShop(); await open(page, fake);
  await tab(page, 'nav.shop').click(); await expect(page.locator('.sp-card[data-sku]')).toHaveCount(24);
  fake.failNext('shop_catalog'); await page.getByRole('button', { name: t('common.loadMore') }).click();
  await expect(page.locator('.sp-error')).toBeVisible(); await expect(page.locator('.sp-card[data-sku]')).toHaveCount(24);
  await page.locator('.sp-error').getByRole('button', { name: t('common.retry') }).click();
  await expect.poll(() => page.locator('.sp-card[data-sku]').count()).toBeGreaterThan(24); await expect(page.locator('.sp-error')).toHaveCount(0);
});

test('Home opened without a connection: one retry brings everything back, the categories and the shop settings too', async ({ page }) => {
  const fake = new FakeShop(); fake.decorate(); await fake.install(page);
  for (const fn of ['shop_home', 'shop_facets', 'shop_settings_public']) fake.failNext(fn, 2);      // the development build asks twice
  await page.goto('/#/app'); await expect(page.locator('.sp-error').first()).toBeVisible();
  await page.locator('.sp-error').first().getByRole('button', { name: t('common.retry') }).click();
  await expect(page.locator('.sp-cat').first()).toBeVisible(); await expect(page.locator('[data-slide="ship"]')).toBeAttached();
});

test.describe('wallet', () => {
  const toDeposit = async (page: Page) => { await tab(page, 'nav.account').click(); await page.getByTestId('wallet-card').click(); await page.getByRole('button', { name: t('w.add') }).click(); await page.locator('[data-bank="SCB"] label').click(); };

  test('an amount with satang can be topped up', async ({ page }) => {
    const fake = new FakeShop(); await open(page, fake); await toDeposit(page);
    for (const v of ['128.20', '1016.10', '250.35']) { await page.getByLabel(t('dep.amount')).fill(v); await expect(page.getByRole('button', { name: t('dep.create') }), v).toBeEnabled(); }
    await page.getByLabel(t('dep.amount')).fill('250.355'); await expect(page.getByRole('button', { name: t('dep.create') })).toBeDisabled();
    await page.getByLabel(t('dep.amount')).fill('128.20'); await page.getByRole('button', { name: t('dep.create') }).click();
    await expect(page.getByTestId('transfer-amount')).toHaveText('฿128.20');
  });

  test('a slip that is refused says why where the customer is looking', async ({ page }) => {
    const fake = new FakeShop(); await open(page, fake); await toDeposit(page);
    await page.getByLabel(t('dep.amount')).fill('500'); await page.getByRole('button', { name: t('dep.create') }).click();
    await page.locator('input[type=file]').setInputFiles({ name: 'slip.png', mimeType: 'image/png', buffer: PNG }); await fillSlipTime(page);
    fake.failNext('finance_deposit_submit_slip'); await page.getByRole('button', { name: t('dep.submit') }).click();
    await expect(page.locator('.banner.bad').first()).toBeInViewport();
  });

  test('the wallet offers the new remaining amount after a part payment, to the satang', async ({ page }) => {
    const fake = new FakeShop(); fake.w.seedBalance(1000); order(fake, 'seed-order-1', 'FG-000001', 2); await open(page, fake);                  // ฿640
    await tab(page, 'nav.orders').click(); await page.locator('.sp-order').first().click(); await openMethods(page); await page.locator('[data-method="wallet"] label').click();
    const amount = page.getByTestId('wallet-amount'); await expect(amount).toHaveValue('640'); await amount.fill('511.83');
    await page.getByTestId('wallet-pay').locator('button.primary').first().click(); await page.locator('.sp-sheet button.primary').click();
    await expect(page.getByTestId('wallet-amount')).toHaveValue('128.17');
    await expect(page.getByTestId('wallet-pay').locator('button.primary').first()).toBeEnabled();
  });
});

test('a slip whose answer was lost keeps its picture: the shop may have received it', async ({ page }) => {
  const fake = new FakeShop(); order(fake, 'seed-order-1'); await open(page, fake);
  const removed: string[] = []; page.on('request', (r) => { if (r.method() === 'DELETE' && r.url().includes('payment-evidence')) removed.push(r.url()); });
  await tab(page, 'nav.orders').click(); await page.locator('.sp-order').first().click(); await openMethods(page); await page.locator('[data-bank="SCB"] label').click();
  await page.locator('input[type=file]').setInputFiles({ name: 'slip.png', mimeType: 'image/png', buffer: PNG }); await fillSlipTime(page);
  fake.dropResponseOnce('finance_submit_evidence'); await page.getByTestId('slip-preview').locator('button.primary').click();
  await expect.poll(() => fake.orders[0].invoice.evidence.length).toBe(1);
  await page.waitForTimeout(800); expect(removed).toEqual([]);
});

test('the order list is read again when the customer comes back to it', async ({ page }) => {
  const fake = new FakeShop(); const o = order(fake, 'seed-order-1'); await open(page, fake);
  await tab(page, 'nav.orders').click(); await expect(page.locator('.sp-order').first()).toContainText(t('st.new'));
  fake.setStatus(o.order_no, 'shipped'); await page.waitForTimeout(1100); await comeBack(page);
  await expect(page.locator('.sp-order').first()).toContainText(t('st.shipped'));
});

test('Escape does not close the question while the order is being placed', async ({ page }) => {
  const fake = new FakeShop(); fake.settings.require_payment_slip = false; await open(page, fake);
  await tab(page, 'nav.shop').click(); await card(page, 'FG-000001').getByRole('button', { name: t('p.add') }).click();
  await tab(page, 'nav.cart').click(); await page.getByRole('button', { name: t('cart.checkout') }).click(); await page.getByRole('radio', { name: t('co.pickup') }).click();
  const place = page.getByTestId('checkout-form').locator('button.primary.lg.block').last(); await expect(place).toContainText('฿320'); await expect(place).toBeEnabled(); await place.click();
  let go: () => void = () => undefined; const gate = new Promise<void>((r) => { go = r; });
  await page.route('**/rest/v1/rpc/shop_place_order', async (r) => { await gate; await r.fallback(); });
  await page.locator('.sp-sheet button.primary').click(); await expect(page.locator('.sp-sheet button.primary')).toBeDisabled();
  await page.keyboard.press('Escape'); await expect(page.locator('.sp-sheet')).toBeVisible();
  go(); await expect(page.locator('.sp-order-detail')).toBeVisible();
});

test('English: the member form on the Account tab is in English too', async ({ page }) => {
  await open(page, new FakeShop());
  await tab(page, 'nav.account').click(); await page.getByRole('button', { name: 'English' }).click();
  await expect(page.getByRole('heading', { name: 'My details' })).toBeVisible(); await expect(page.getByLabel('Phone number')).toBeVisible();
  await page.getByLabel('Phone number').fill('12'); await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.locator('.phone-body form')).toContainText('valid phone number');
});

test('preorder: while the times of another day load, the times of the day before cannot be chosen', async ({ page }) => {
  const fake = new FakeShop(); fake.po.enabled = true; await open(page, fake);
  await tab(page, 'nav.shop').click(); await card(page, 'FG-000001').getByRole('button', { name: t('p.add') }).click();
  await tab(page, 'nav.cart').click(); await page.getByRole('button', { name: t('cart.checkout') }).click(); await page.getByRole('radio', { name: t('co.pickup') }).click();
  await page.getByTestId('mode-preorder').click(); const days = page.locator('.sp-day[data-state="ok"]'); await expect(page.locator('.sp-slot').first()).toBeVisible();
  let go: () => void = () => undefined; const gate = new Promise<void>((r) => { go = r; });
  await page.route('**/rest/v1/rpc/preorder_slots', async (r) => { await gate; await r.fallback(); });
  await days.nth(2).click(); await expect(days.nth(2)).toHaveAttribute('aria-checked', 'true');
  await expect(page.locator('.sp-slot')).toHaveCount(0);
  go(); await expect(page.locator('.sp-slot[data-state="ok"]').first()).toBeVisible();
});

test('the language chosen on the Account tab is the language of "Help & feedback" below it', async ({ page }) => {
  const fake = new FakeShop(); fake.userMeta = { line_user_id: 'Utest' }; await fake.install(page);
  await page.addInitScript(() => { try { if (!localStorage.getItem('bizops.lang')) localStorage.setItem('bizops.lang', 'th'); } catch { /* ignore */ } });   // what the LINE sign-in does
  await page.goto('/#/app'); await tab(page, 'nav.account').click();
  await expect(page.getByTestId('help-center')).not.toContainText('Help & feedback');
  await page.locator('.sp-lang').getByRole('button', { name: 'English' }).click();
  await expect(page.getByTestId('help-center')).toContainText('Help & feedback');
});
