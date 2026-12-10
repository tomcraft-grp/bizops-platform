// The look of the customer app: every bottom tab on small and large phones, a tablet and a desktop. Nothing wider than the screen, the bottom menu always in view and never
// on top of the content, targets big enough for a thumb, readable colours in both themes. With SHOP_SHOTS set, every screen is also saved as a picture.
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { tr, type K } from '../../src/shop/i18n';
import { FakeShop, IMG } from './fakeBackend';

const t = (k: K, v?: Record<string, string | number>) => tr('th', k, v);
const SHOTS = process.env.SHOP_SHOTS ?? 'test-results/shop';
const tab = (page: Page, k: K) => page.locator('.phone-nav').getByRole('button', { name: t(k) });
const body = (page: Page) => page.locator('.phone-body');

/** a shop in daily use: pictures, a wallet, points, orders to pay and orders that are done */
function busyShop(): FakeShop {
  const fake = new FakeShop(); fake.decorate();
  fake.items.slice(0, 14).forEach((i) => { i.image_urls = [`${IMG}/${i.sku_code}-a.svg`, `${IMG}/${i.sku_code}-b.svg`]; });
  fake.item('FG-000001').badge = 'ขายดี'; fake.item('FG-000002').badge = 'ใหม่';
  fake.w.seedBalance(1250); fake.tr.enable(); fake.gr.enable(420); fake.rw.points = 420; fake.po.enabled = true;
  for (const [n, qty] of [['FG-000001', 2], ['FG-000002', 1], ['FG-000003', 1]] as [string, number][]) {
    fake.rpc('shop_place_order', { p_key: `seed-order-${n}`, p_items: [{ sku_code: n, qty }], p_fulfilment: 'pickup', p_name: 'A', p_phone: '0812345678', p_address: null, p_note: null, p_expected_total: null });
  }
  fake.orders[0].status = 'completed';
  return fake;
}
async function open(page: Page, fake = busyShop()) {
  await fake.install(page);
  const tone = ['#e8eefc', '#fdeee3', '#e6f6ee', '#f6e9f7', '#fff6d9', '#e6f3f8'], ink = ['#4667c9', '#d98245', '#3a9a6d', '#a25fb0', '#cf9f1f', '#3f8fae'];
  await page.route(`${IMG}/**`, (r) => {                                                        // a different drawing for each product, so that the pictures read as products
    const n = Number(/(\d+)-[ab]\.svg/.exec(r.request().url())?.[1] ?? 0) % tone.length;
    return r.fulfill({ status: 200, contentType: 'image/svg+xml', headers: { 'access-control-allow-origin': '*' }, body: `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="600"><rect width="600" height="600" fill="${tone[n]}"/><rect x="220" y="120" width="160" height="360" rx="44" fill="${ink[n]}"/><rect x="262" y="76" width="76" height="60" rx="16" fill="${ink[n]}" opacity=".6"/><rect x="244" y="250" width="112" height="120" rx="12" fill="#fff" opacity=".85"/></svg>` });
  });
  await page.goto('/#/app');
  await expect(page.locator('.phone-nav')).toBeVisible();
  await expect(page.locator('.sp-card[data-sku]').first()).toBeVisible();
  return fake;
}
async function fits(page: Page, where: string) {
  const bad = await page.evaluate(() => {
    const b = document.querySelector('.phone-body') as HTMLElement, out: string[] = [];
    if (document.documentElement.scrollWidth > innerWidth + 1) out.push(`page ${document.documentElement.scrollWidth} > ${innerWidth}`);
    if (b.scrollWidth > b.clientWidth + 1) out.push(`content ${b.scrollWidth} > ${b.clientWidth}`);
    return out;
  });
  expect(bad, where).toEqual([]);
}
/** the bottom menu is on the screen, at the bottom, and the content ends above it */
async function navInView(page: Page, where: string) {
  const nav = (await page.locator('.phone-nav').boundingBox())!, b = (await body(page).boundingBox())!, vh = page.viewportSize()!.height;
  expect(nav.y + nav.height, where).toBeLessThanOrEqual(vh + 1);
  expect(b.y + b.height, where).toBeLessThanOrEqual(nav.y + 1);
  expect(await page.locator('.sp-nav-l').evaluateAll((l) => l.filter((x) => x.scrollWidth > x.clientWidth + 1).map((x) => x.textContent)), `${where}: a label is cut off`).toEqual([]);
}
const whole = async (page: Page) => page.evaluate(() => { const b = document.querySelector('.phone-body') as HTMLElement; return b.scrollHeight - b.clientHeight; });
/** one tall picture of a screen: the frame grows to its content */
async function shot(page: Page, name: string) {
  if (!process.env.SHOP_SHOTS) return;
  const vp = page.viewportSize()!;
  await page.waitForTimeout(250);
  await page.screenshot({ path: `${SHOTS}/${name}.png` });
  const extra = await whole(page);
  if (extra > 20) { await page.setViewportSize({ width: vp.width, height: Math.min(vp.height + extra, 4200) }); await page.waitForTimeout(350); await page.screenshot({ path: `${SHOTS}/${name}-full.png` }); await page.setViewportSize(vp); }
}

const SIZES = [['phone-320', 320, 568], ['phone-360', 360, 740], ['phone-390', 390, 844], ['phone-430', 430, 932], ['tablet-768', 768, 1024], ['desktop-1280', 1280, 800]] as const;
for (const [name, width, height] of SIZES) {
  test(`every tab fits ${name}`, async ({ page }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width, height });
    await open(page);
    const step = async (s: string) => { await fits(page, s); await navInView(page, s); await shot(page, `${name}-${s}`); };
    await step('1-home');
    await tab(page, 'nav.shop').click(); await expect(page.locator('.sp-card[data-sku]').first()).toBeVisible(); await step('2-shop');
    await page.locator('.sp-card[data-sku="FG-000001"]').getByRole('button', { name: t('p.add') }).click(); await page.locator('.sp-card[data-sku="FG-000002"]').getByRole('button', { name: t('p.add') }).click();
    await page.locator('.sp-card[data-sku="FG-000001"] .sp-name').click(); await expect(page.locator('.sp-detail .sp-title')).toBeVisible(); await page.waitForTimeout(2800); await step('3-product');
    await tab(page, 'nav.cart').click(); await expect(page.locator('.sp-lines > li').first()).toBeVisible(); await expect(page.getByRole('button', { name: t('cart.checkout') })).toBeEnabled(); await step('4-cart');
    await page.getByRole('button', { name: t('cart.checkout') }).click(); await expect(page.getByRole('button', { name: new RegExp(t('co.place')) })).toBeVisible(); await page.waitForTimeout(400); await step('5-checkout');
    await tab(page, 'nav.orders').click(); await expect(page.locator('.sp-order').first()).toBeVisible(); await step('6-orders');
    await page.locator('.sp-order').first().click(); await expect(page.locator('.sp-order-detail')).toBeVisible(); await page.waitForTimeout(500); await step('7-order');
    await tab(page, 'nav.account').click(); await expect(page.locator('.sp-me')).toBeVisible(); await expect(page.getByTestId('wallet-card')).toBeVisible(); await step('8-account');
    await page.getByTestId('wallet-card').click(); await expect(page.getByTestId('wallet-balance')).toContainText('1,250'); await step('9-wallet');
    await page.locator('.sp-back').click(); await page.getByTestId('rewards-row').click(); await expect(page.getByTestId('rewards-screen')).toBeVisible(); await page.waitForTimeout(500); await step('10-rewards');
    await page.locator('.sp-back').click(); await page.getByTestId('getreward-row').click(); await expect(page.locator('.gr-page')).toBeVisible(); await page.waitForTimeout(400); await step('11-getreward');
    await page.locator('.sp-back').click(); await page.getByTestId('transfer-row').click(); await expect(page.locator('.pt-page')).toBeVisible(); await page.waitForTimeout(400); await step('12-transfer');
  });
}

test.describe('home', () => {
  test('the card and the quick menu open the real screens, and the bottom menu keeps its five tabs', async ({ page }) => {
    const fake = busyShop(); fake.profile.line_user_id = 'U123'; (fake.profile as Record<string, unknown>).pdpa_consent_at = '2026-01-01T00:00:00Z'; fake.userMeta = { line_user_id: 'U123', display_name: 'สมชาย ใจดี' }; await open(page, fake);
    await expect(page.locator('.phone-nav button')).toHaveText([t('nav.home'), t('nav.shop'), t('nav.cart'), t('nav.orders'), t('nav.account')]);
    await expect(page.getByTestId('home-wallet')).toContainText('฿1,250'); await expect(page.getByTestId('home-points')).toContainText('420');
    await expect(page.getByTestId('home-topay')).toContainText(t('home.toPay', { n: 3 }));
    const go = async (what: () => Promise<void>, seen: () => Promise<void>) => { await what(); await seen(); await tab(page, 'nav.home').click(); await expect(page.locator('.sp-home')).toBeVisible(); };
    const q = (id: string) => page.locator(`[data-quick="${id}"]`).click();
    await go(() => page.getByTestId('home-wallet').click(), () => expect(page.getByTestId('wallet-balance')).toContainText('1,250'));
    await go(() => page.getByTestId('home-points').click(), () => expect(page.getByTestId('rewards-screen')).toBeVisible());
    await go(() => page.getByTestId('home-topay').click(), () => expect(page.getByRole('heading', { name: t('ord.title') })).toBeVisible());
    await go(() => q('orders'), () => expect(page.getByRole('heading', { name: t('ord.title') })).toBeVisible());
    await go(() => q('rewards'), () => expect(page.getByTestId('rewards-screen')).toBeVisible());
    await go(() => q('getreward'), () => expect(page.locator('.gr-page')).toBeVisible());
    await go(() => q('transfer'), () => expect(page.locator('.pt-page')).toBeVisible());
    await go(() => q('help'), () => expect(page.getByTestId('help-center')).toBeInViewport());
    await tab(page, 'nav.account').click(); await expect(page.locator('.sp-me')).toBeVisible();            // the shortcut is used up: the tab itself opens the account page
  });
  test('the banner area shows only what is real, and follows the finger', async ({ page }) => {
    await open(page);
    await expect(page.locator('[data-slide]')).toHaveCount(5);
    const count = page.locator('.hb-count'); await expect(count).toHaveText('1 / 5');
    await expect(page.locator('[data-slide]').first()).toBeInViewport({ ratio: 0.9 });                    // opens on the first one, whatever order the answers came in
    await page.locator('.hb-track').evaluate((el) => el.scrollTo({ left: el.scrollWidth })); await expect(count).toHaveText('5 / 5');
    await page.locator('[data-slide="rewards"]').click(); await expect(page.locator('.gr-page')).toBeVisible();
  });
  test('with points, rewards, preorders and the wallet switched off nothing is promised', async ({ page }) => {
    const fake = new FakeShop(); fake.decorate(); fake.w.enabled = false; fake.settings.free_shipping_min = null as never; await open(page, fake);
    await expect(page.locator('[data-slide="new"]')).toBeVisible();
    for (const id of ['rewards', 'ship', 'preorder']) await expect(page.locator(`[data-slide="${id}"]`)).toHaveCount(0);
    for (const id of ['rewards', 'getreward', 'transfer', 'help']) await expect(page.locator(`[data-quick="${id}"]`)).toHaveCount(0);
    await expect(page.locator('.hm-tiles')).toHaveCount(0); await expect(page.getByTestId('home-topay')).toHaveCount(0);
  });
});

test('everything to press on the main screens is big enough for a thumb', async ({ page }) => {
  await open(page);
  const small = () => page.evaluate(() => [...document.querySelectorAll('.phone button, .phone select')].filter((e) => e.clientWidth > 0).map((e) => { const r = e.getBoundingClientRect(); return { r, n: (e.getAttribute('aria-label') || e.textContent || '').trim().slice(0, 30), c: e.className }; })
    .filter(({ r, c }) => (r.height < 32 || r.width < 32) && !/sp-name/.test(String(c))).map(({ r, n }) => `${n} ${Math.round(r.width)}x${Math.round(r.height)}`));
  expect(await small(), 'home').toEqual([]);
  expect(await page.locator('.phone-nav button').evaluateAll((b) => b.every((x) => x.getBoundingClientRect().height >= 48 && x.getBoundingClientRect().width >= 48))).toBe(true);
  for (const k of ['nav.shop', 'nav.orders', 'nav.account'] as K[]) { await tab(page, k).click(); await page.waitForTimeout(500); expect(await small(), k).toEqual([]); }
});

for (const scheme of ['light', 'dark'] as const) {
  test(`readable and labelled in ${scheme}`, async ({ page }) => {
    test.setTimeout(120_000);
    await page.emulateMedia({ colorScheme: scheme });
    await open(page);
    const check = async (where: string) => {
      await page.waitForTimeout(400); await shot(page, `${scheme}-${where}`);
      const r = await new AxeBuilder({ page }).include('.phone').withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
      expect(r.violations.map((v) => `${v.id}: ${v.nodes.slice(0, 4).map((n) => `${n.target} ${n.failureSummary?.split('\n')[1] ?? ''}`).join(' | ')}`), where).toEqual([]);
    };
    await check('home');
    await tab(page, 'nav.shop').click(); await expect(page.locator('.sp-card[data-sku]').first()).toBeVisible(); await check('shop');
    await page.locator('.sp-card[data-sku="FG-000001"] .sp-name').click(); await expect(page.locator('.sp-detail .sp-title')).toBeVisible(); await check('product');
    await page.locator('.sp-buy').getByRole('button', { name: t('p.add') }).click(); await page.waitForTimeout(2600); await tab(page, 'nav.cart').click(); await expect(page.locator('.sp-lines > li').first()).toBeVisible(); await check('cart');
    await tab(page, 'nav.orders').click(); await expect(page.locator('.sp-order').first()).toBeVisible(); await check('orders');
    await tab(page, 'nav.account').click(); await expect(page.getByTestId('wallet-card')).toBeVisible(); await check('account');
    await page.getByTestId('wallet-card').click(); await expect(page.getByTestId('wallet-balance')).toContainText('1,250'); await check('wallet');
  });
}
