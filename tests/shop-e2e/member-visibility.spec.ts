// Which product groups a member sees: the staff screen (LINE members → เลือกสินค้าที่เห็น) and what a limited customer gets. Against the fake backend, which mirrors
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

  test('the table shows what each member sees', async ({ page }) => {
    await open(page, shop());
    await expect(row(page, 'ออย ทดสอบ')).toContainText('POD / บุหรี่ไฟฟ้า'); await expect(row(page, 'ออย ทดสอบ')).toContainText('น้ำกระท่อม');
    await expect(row(page, 'Bosston Test')).toContainText('ทั้งหมด');
    await page.screenshot({ path: `${shots}/member-visibility-table.png` });
  });

  test('limit a member to one group, then give everything back', async ({ page }) => {
    const fake = shop(); await open(page, fake);
    await row(page, 'Bosston Test').getByTestId('choose-products').click();
    await expect(dialog(page)).toContainText('สินค้าที่ Bosston Test เห็น');
    await expect(page.getByTestId('visibility-save')).toBeDisabled();                       // nothing changed yet
    await dialog(page).getByLabel('เห็นเฉพาะกลุ่มที่เลือก').check();
    await expect(page.getByTestId('visibility-save')).toBeDisabled();                       // a limit needs at least one group
    await dialog(page).getByLabel('น้ำกระท่อม (3)').check();
    await expect(dialog(page)).toContainText('จะเห็น 3 จาก 9 สินค้า');
    await page.screenshot({ path: `${shots}/member-visibility-dialog.png` });
    await page.getByTestId('visibility-save').click();
    await expect(row(page, 'Bosston Test')).toContainText('น้ำกระท่อม');
    expect(fake.visibilityCalls).toEqual([{ p_profile: 'm-2', p_categories: ['drink'] }]);
    await row(page, 'Bosston Test').getByTestId('choose-products').click();
    await dialog(page).getByLabel('เห็นสินค้าทั้งหมด (9)').check();
    await page.getByTestId('visibility-save').click();
    await expect(row(page, 'Bosston Test')).toContainText('ทั้งหมด');
    expect(fake.visibilityCalls[1]).toEqual({ p_profile: 'm-2', p_categories: [] });
  });

  test('a whole group covers its categories; an empty choice warns; cancel saves nothing', async ({ page }) => {
    const fake = shop(); await open(page, fake);
    await row(page, 'ลูกค้า ทั่วไป').getByTestId('choose-products').click();
    const d = dialog(page);
    await d.getByLabel('เห็นเฉพาะกลุ่มที่เลือก').check();
    await d.getByLabel('Puff (5)').check();
    await d.getByLabel('POD / บุหรี่ไฟฟ้า (5)').check();
    await expect(d.getByLabel('Puff (5)')).toBeChecked(); await expect(d.getByLabel('Puff (5)')).toBeDisabled(); await expect(d.getByLabel('Coil (0)')).toBeChecked();
    await expect(d).toContainText('จะเห็น 5 จาก 9');
    await d.getByLabel('POD / บุหรี่ไฟฟ้า (5)').uncheck();
    await d.getByLabel('หมวดว่าง (0)').check();
    await expect(d).toContainText('หน้าร้านของคนนี้จะว่าง');
    await d.getByRole('button', { name: 'ยกเลิก' }).click();
    await expect(d).toHaveCount(0); expect(fake.visibilityCalls).toEqual([]);
  });

  test('a member with back-office access: the dialog says the back office is not limited', async ({ page }) => {
    await open(page, shop());
    await row(page, 'ออย ทดสอบ').getByTestId('choose-products').click();
    await expect(dialog(page).getByLabel('POD / บุหรี่ไฟฟ้า (5)')).toBeChecked(); await expect(dialog(page)).toContainText('ในหลังบ้านยังเห็นสินค้าทุกตัว');
  });

  test('an ADMIN sees the column but no button', async ({ page }) => {
    await open(page, shop('ADMIN'));
    await expect(row(page, 'ออย ทดสอบ')).toContainText('น้ำกระท่อม'); await expect(page.getByTestId('choose-products')).toHaveCount(0);
  });
  test('a database without the migration: the page works as before, without an error', async ({ page }) => {
    const fake = shop(); fake.visibility = null; await open(page, fake);
    await expect(page.getByRole('columnheader', { name: 'สินค้าที่เห็น' })).toHaveCount(0); await expect(page.getByTestId('choose-products')).toHaveCount(0);
    await expect(row(page, 'ลูกค้า ทั่วไป').getByTestId('grant-access')).toBeVisible(); await expect(page.locator('.toast')).toHaveCount(0);
  });
  test('the dialog has no serious accessibility problem', async ({ page }) => {
    await open(page, shop()); await row(page, 'ออย ทดสอบ').getByTestId('choose-products').click(); await expect(dialog(page)).toBeVisible();
    const r = await new AxeBuilder({ page }).include('div[role="dialog"]').analyze();
    expect(r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical')).toEqual([]);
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
