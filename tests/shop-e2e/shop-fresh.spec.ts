// A customer app left open (in LINE it can stay in the background for hours) must not keep showing a product staff switched off meanwhile
// (owner, 2026-12-04: four RELX flavours switched off at 23:08 were still on customers' screens). The server already hides them (shop_sellable: status
// 'active' only); these tests prove the SCREENS read again when the customer comes back after 30 seconds, and every 2 minutes while open.
import { expect, test, type Page } from '@playwright/test';
import { tr, type K } from '../../src/shop/i18n';
import { FakeShop } from './fakeBackend';

const t = (k: K, v?: Record<string, string | number>) => tr('th', k, v);
const tab = (page: Page, label: string) => page.locator('.phone-nav').getByRole('button', { name: label });

async function open(page: Page, fake: FakeShop) {
  await page.clock.install();                                                        // Date.now and the timers are ours to move
  await fake.install(page);
  await page.goto('/#/app');
  await expect(page.locator('.phone-nav')).toBeVisible();
}
/** staff switch a product off: the server stops returning it (shop_sellable) */
const switchOff = (fake: FakeShop, sku: string) => { fake.items = fake.items.filter((i) => i.sku_code !== sku); };
const comeBack = (page: Page) => page.evaluate(() => { document.dispatchEvent(new Event('visibilitychange')); window.dispatchEvent(new Event('focus')); });

test('catalogue: a product switched off disappears when the customer comes back after 30 seconds', async ({ page }) => {
  const fake = new FakeShop(); fake.decorate();
  await open(page, fake);
  await tab(page, t('nav.shop')).click();
  const sku = await page.locator('.sp-card[data-sku]').first().getAttribute('data-sku');
  await expect(page.locator(`.sp-card[data-sku="${sku}"]`)).toBeVisible();
  switchOff(fake, sku!);
  await comeBack(page);                                                              // back within 30 s: nothing is read again
  await expect(page.locator(`.sp-card[data-sku="${sku}"]`)).toBeVisible();
  await page.clock.fastForward(31_000);
  await comeBack(page);
  await expect(page.locator(`.sp-card[data-sku="${sku}"]`)).toHaveCount(0);
  await expect(page.locator('.sp-card[data-sku]').first()).toBeVisible();          // the rest of the list stays (no empty flash)
});

test('catalogue: while the app stays open and visible it reads again every 2 minutes', async ({ page }) => {
  const fake = new FakeShop(); fake.decorate();
  await open(page, fake);
  await tab(page, t('nav.shop')).click();
  const sku = await page.locator('.sp-card[data-sku]').first().getAttribute('data-sku');
  switchOff(fake, sku!);
  await page.clock.fastForward(121_000);
  await expect(page.locator(`.sp-card[data-sku="${sku}"]`)).toHaveCount(0);
});

test('home: the rails are read again when the customer comes back', async ({ page }) => {
  const fake = new FakeShop(); fake.decorate();                                    // FG-000001 is featured
  await open(page, fake);
  await expect(page.locator('.sp-home .sp-card[data-sku="FG-000001"]').first()).toBeVisible();
  switchOff(fake, 'FG-000001');
  await page.clock.fastForward(31_000);
  await comeBack(page);
  await expect(page.locator('.sp-home .sp-card[data-sku="FG-000001"]')).toHaveCount(0);
});

test('an open product page says it is no longer available after the product was switched off', async ({ page }) => {
  const fake = new FakeShop(); fake.decorate();
  await open(page, fake);
  await tab(page, t('nav.shop')).click();
  const card = page.locator('.sp-card[data-sku]').first();
  const sku = await card.getAttribute('data-sku');
  await card.locator('a, button').first().click();
  await expect(page.locator('.sp-back')).toBeVisible();
  switchOff(fake, sku!);
  await page.clock.fastForward(31_000);
  await comeBack(page);
  await expect(page.getByText(t('p.gone'))).toBeVisible();
});
