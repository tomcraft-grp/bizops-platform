// Which product groups a member sees: the staff screen (LINE members and Customers: tags) and what a limited customer gets. Against the fake backend, which mirrors
// supabase/migrations/20261210100000_member_visibility.sql (tested for real by supabase/tests/member_visibility.sql): this proves the SCREENS, not the database.
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { tr, type K } from '../../src/shop/i18n';
import { FakeShop } from './fakeBackend';

const choice = (id: string, name_th: string, on_sale: number, parent_id: string | null = null, is_group = false) => ({ id, code: id, name_th, name_en: null, is_group, parent_id, on_sale });
const t = (k: K) => tr('th', k);
const shots = process.env.SHOP_SHOTS ?? 'test-results/shop';
const row = (page: Page, name: string) => page.getByRole('row', { name: new RegExp(name) });
const dialog = (page: Page) => page.locator('div[role="dialog"]');

test.describe('staff', () => {
  test.use({ viewport: { width: 1440, height: 900 }, locale: 'th-TH' });
  function shop(role: 'SUPER_ADMIN' | 'ADMIN' = 'SUPER_ADMIN') {
    const f = new FakeShop(); f.profile.role = role; f.profile.display_name = 'Owner';
    const m = (id: string, display_name: string, r: 'USER' | 'ADMIN' = 'USER') => ({ id, display_name, phone: '0812345678', status: 'active' as const, created_at: '2026-11-20T03:00:00Z', pdpa_consent_at: '2026-11-20T03:01:00Z', role: r });
    f.members = [m('m-1', 'ออย ทดสอบ', 'ADMIN'), m('m-2', 'Bosston Test'), m('m-3', 'ลูกค้า ทั่วไป')];
    f.visibility = { total: 9, choices: [choice('pod', 'POD / บุหรี่ไฟฟ้า', 5, null, true), choice('puff', 'Puff', 5, 'pod'), choice('coil', 'Coil', 0, 'pod'), choice('drink', 'Kratom drink', 3), choice('empty', 'หมวดว่าง', 0)], members: { 'm-1': ['pod', 'drink'] } };
    return f;
  }
  async function open(page: Page, fake: FakeShop) {
    await fake.install(page);
    await page.addInitScript(() => { try { localStorage.setItem('bizops.lang', 'th'); } catch { /* ignore */ } });
    await page.goto('/#/members');
    await expect(row(page, 'ลูกค้า ทั่วไป')).toBeVisible();
  }

  const tags = (page: Page, name: string) => row(page, name).getByTestId('visibility-tags');

  test('the table shows the tags of each member', async ({ page }) => {
    await open(page, shop());
    await expect(tags(page, 'ออย ทดสอบ')).toContainText('POD / บุหรี่ไฟฟ้า'); await expect(tags(page, 'ออย ทดสอบ')).toContainText('น้ำกระท่อม');
    await expect(tags(page, 'Bosston Test')).toContainText('เห็นทั้งหมด');
    await page.screenshot({ path: `${shots}/member-visibility-table.png` });
  });

  test('put a tag on a member, add a second one, take one off', async ({ page }) => {
    const fake = shop(); await open(page, fake);
    await tags(page, 'Bosston Test').getByTestId('add-tag').click();
    await expect(dialog(page)).toContainText('แปะแท็กให้ Bosston Test');
    await page.screenshot({ path: `${shots}/member-visibility-dialog.png` });
    await dialog(page).getByRole('button', { name: 'น้ำกระท่อม (3)' }).click();
    await expect(dialog(page)).toHaveCount(0);
    await expect(tags(page, 'Bosston Test')).toContainText('น้ำกระท่อม'); await expect(tags(page, 'Bosston Test')).not.toContainText('เห็นทั้งหมด');
    await tags(page, 'Bosston Test').getByTestId('add-tag').click();
    await expect(dialog(page).getByRole('button', { name: 'น้ำกระท่อม (3)' })).toBeDisabled();       // already on the member
    await dialog(page).getByRole('button', { name: 'POD / บุหรี่ไฟฟ้า (5)' }).click();
    await expect(tags(page, 'Bosston Test')).toContainText('POD / บุหรี่ไฟฟ้า');
    await page.getByRole('button', { name: 'เอาแท็ก น้ำกระท่อม ของ Bosston Test ออก' }).click();
    await expect(tags(page, 'Bosston Test')).not.toContainText('น้ำกระท่อม');
    expect(fake.visibilityCalls).toEqual([{ p_profile: 'm-2', p_categories: ['drink'] }, { p_profile: 'm-2', p_categories: ['drink', 'pod'] }, { p_profile: 'm-2', p_categories: ['pod'] }]);
  });

  test('taking the last tag off shows everything again, so it asks first', async ({ page }) => {
    const fake = shop(); fake.visibility!.members['m-2'] = ['drink']; await open(page, fake);
    const x = page.getByRole('button', { name: 'เอาแท็ก น้ำกระท่อม ของ Bosston Test ออก' });
    await x.click(); await expect(dialog(page)).toContainText('จะกลับมาเห็นสินค้าทั้งหมด');
    await dialog(page).getByRole('button', { name: 'ยกเลิก' }).click();
    expect(fake.visibilityCalls).toEqual([]); await expect(tags(page, 'Bosston Test')).toContainText('น้ำกระท่อม');
    await x.click(); await dialog(page).getByRole('button', { name: 'เอาออก ให้เห็นทั้งหมด' }).click();
    await expect(tags(page, 'Bosston Test')).toContainText('เห็นทั้งหมด');
    expect(fake.visibilityCalls).toEqual([{ p_profile: 'm-2', p_categories: [] }]);
  });

  test('a group takes the place of its categories; a tag without products on sale warns', async ({ page }) => {
    const fake = shop(); fake.visibility!.members['m-2'] = ['puff']; await open(page, fake);
    await tags(page, 'Bosston Test').getByTestId('add-tag').click();
    await dialog(page).getByRole('button', { name: 'POD / บุหรี่ไฟฟ้า (5)' }).click();
    await expect(tags(page, 'Bosston Test')).not.toContainText('Puff');
    expect(fake.visibilityCalls).toEqual([{ p_profile: 'm-2', p_categories: ['pod'] }]);
    await tags(page, 'ลูกค้า ทั่วไป').getByTestId('add-tag').click();
    await dialog(page).getByRole('button', { name: 'หมวดว่าง (0)' }).click();
    await expect(tags(page, 'ลูกค้า ทั่วไป')).toContainText('หน้าร้านจะว่าง');
  });

  test('the same tags in the customer\'s details (Customers page)', async ({ page }) => {
    const fake = shop(); await fake.install(page);
    await page.addInitScript(() => { try { localStorage.setItem('bizops.lang', 'th'); } catch { /* ignore */ } });
    await page.goto('/#/app'); await expect(page.locator('.phone-nav')).toBeVisible();          // opening the shop makes the customer record of this account
    await page.waitForTimeout(1000); await page.goto('/#/customers');
    await page.getByRole('row', { name: /Owner/ }).click();
    const t1 = page.locator('.drawer').getByTestId('visibility-tags');
    await expect(t1).toContainText('เห็นทั้งหมด');
    await t1.getByTestId('add-tag').click();
    await dialog(page).filter({ hasText: 'แปะแท็กให้' }).getByRole('button', { name: 'น้ำกระท่อม (3)' }).click();
    await expect(t1).toContainText('น้ำกระท่อม');
    expect(fake.visibilityCalls).toEqual([{ p_profile: fake.profile.id, p_categories: ['drink'] }]);
    await page.screenshot({ path: `${shots}/member-visibility-customer-drawer.png` });
  });

  test('an ADMIN sees the tags but cannot change them', async ({ page }) => {
    await open(page, shop('ADMIN'));
    await expect(tags(page, 'ออย ทดสอบ')).toContainText('น้ำกระท่อม'); await expect(page.getByTestId('add-tag')).toHaveCount(0); await expect(page.locator('.tag-x')).toHaveCount(0);
  });
  test('a database without the migration: the page works as before, without an error', async ({ page }) => {
    const fake = shop(); fake.visibility = null; await open(page, fake);
    await expect(page.getByTestId('visibility-tags')).toHaveCount(0);
    await expect(row(page, 'ลูกค้า ทั่วไป').getByTestId('grant-access')).toBeVisible(); await expect(page.locator('.toast')).toHaveCount(0);
  });
  test('no serious accessibility problem in the tags and the picker', async ({ page }) => {
    await open(page, shop()); await tags(page, 'ออย ทดสอบ').getByTestId('add-tag').click(); await expect(dialog(page)).toBeVisible();
    const r = await new AxeBuilder({ page }).analyze();
    expect(r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => v.id + ': ' + v.nodes.map((n) => n.target).join(' | '))).toEqual([]);
  });
});

test.describe('the customer', () => {
  test('sees only their groups; a product from before in the cart can no longer be ordered, the rest can', async ({ page }) => {
    const fake = new FakeShop(); fake.sees = ['Kratom drink'];
    const puff = fake.items.find((i) => i.category === 'Puff')!; const drink = fake.items.find((i) => i.category === 'Kratom drink')!;
    await fake.install(page);
    await page.addInitScript(([uid, a, b]) => localStorage.setItem(`tc.cart.v1:${uid}`, JSON.stringify([a, b].map((sku) => ({ sku, qty: 1, name: sku, price: 1, image: null, max: null })))), [fake.profile.id, puff.sku_code, drink.sku_code]);
    await page.goto('/#/app');
    const tab = (k: K) => page.locator('.phone-nav').getByRole('button', { name: t(k) });
    const cards = page.locator('.sp-card[data-sku]');
    await tab('nav.shop').click();
    await expect(cards).toHaveCount(fake.items.filter((i) => i.category === 'Kratom drink').length);
    await expect(page.getByRole('tab')).toHaveCount(2);                                      // "all" and the one category
    await page.screenshot({ path: `${shots}/member-visibility-customer.png` });
    await page.locator('.sp-search input').fill(puff.sku_code);
    await expect(page.getByText(t('cat.none'))).toBeVisible();
    await tab('nav.cart').click();
    await expect(page.getByText(t('cart.line.not_found'))).toBeVisible();
    await expect(page.getByRole('button', { name: t('cart.checkout') })).toBeDisabled();
    await page.getByRole('button', { name: t('cart.removeBad') }).click();
    await expect(page.locator('.sp-lines > li')).toHaveCount(1);
    await expect(page.getByRole('button', { name: t('cart.checkout') })).toBeEnabled();
  });
});
