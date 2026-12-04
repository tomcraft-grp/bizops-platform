// Goods deposits ("ฝากสินค้า"): staff record what a customer left with the shop and how much (back office → Goods deposits), the customer sees it on
// the orders tab, and either side ends it. Against the fake backend (fakeBackend.ts + fakeDeposits.ts): this proves the SCREENS; the rules (only staff record
// and list, a customer ends only their own, ending twice is refused) are proved in the database by supabase/tests/goods_deposits.sql.
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { tr, type K } from '../../src/shop/i18n';
import { FakeShop } from './fakeBackend';

const t = (k: K, v?: Record<string, string | number>) => tr('th', k, v);
const dlg = (page: Page) => page.locator('div[role="dialog"]');

test.describe('back office: the Goods deposits page', () => {
  test.use({ viewport: { width: 1440, height: 900 }, locale: 'en-US' });
  function staff(): FakeShop {
    const f = new FakeShop(); f.profile.role = 'SUPER_ADMIN'; f.profile.display_name = 'Staff';
    f.members.push({ id: 'cust-0001', display_name: 'Somsri Customer', phone: '0899999999', status: 'active', created_at: '2026-01-01T00:00:00Z', pdpa_consent_at: null, role: 'USER' });
    return f;
  }
  async function openPage(page: Page, fake: FakeShop, lang: 'en' | 'th' = 'en') {
    await fake.install(page);
    await page.addInitScript((l) => { try { localStorage.setItem('bizops.lang', l); } catch { /* ignore */ } }, lang);
    await page.goto('/#/deposits');
    await expect(page.getByTestId('deposits-page')).toBeVisible();
  }

  test('record a deposit: the form says what is missing, then saves what and how much; the list shows it as kept', async ({ page }) => {
    const fake = staff(); await openPage(page, fake);
    await expect(page.getByText('Nothing is kept for a customer now')).toBeVisible();
    await page.getByTestId('deposit-new').click();
    await page.getByTestId('deposit-save').click();
    await expect(page.getByTestId('deposit-problem')).toContainText('Choose the customer.');
    await page.getByTestId('deposit-customer').selectOption('cust-0001');
    await page.getByTestId('deposit-save').click();
    await expect(page.getByTestId('deposit-problem')).toContainText('Add at least one item.');
    // row 1: a catalogue product; row 2: a typed name (the waiting empty row appears by itself)
    await page.getByLabel('Product row 1').selectOption('FG-000001');
    await page.getByLabel('Quantity row 1').fill('12');
    await page.getByLabel('Item name row 2').fill('Drinking water 600 ml');
    await page.getByLabel('Quantity row 2').fill('0');
    await page.getByTestId('deposit-save').click();
    await expect(page.getByTestId('deposit-problem')).toContainText('Enter a quantity above 0 on row 2.');
    await page.getByLabel('Quantity row 2').fill('24');
    await page.getByLabel('Unit row 2').fill('bottle');
    await page.getByTestId('deposit-save').click();
    await expect(page.getByText('Deposit GD-000001 recorded')).toBeVisible();
    expect(fake.count('gd_create')).toBe(1);
    const sent = fake.calls.find((c) => c.fn === 'gd_create')!.args;
    expect(sent.p_profile).toBe('cust-0001');
    expect(sent.p_lines).toEqual([expect.objectContaining({ sku_code: 'FG-000001', qty: 12 }), expect.objectContaining({ item_name: 'Drinking water 600 ml', qty: 24, unit: 'bottle' })]);
    const row = page.locator('tr', { hasText: 'GD-000001' });
    await expect(row).toContainText('Somsri Customer');
    await expect(row.getByTestId('deposit-items')).toContainText('Drinking water 600 ml × 24 bottle');
    await expect(row).toContainText('Kept');
  });

  test('end a deposit with a note: asked first, recorded once, moves to Ended with who and when', async ({ page }) => {
    const fake = staff(); fake.gd.seed({ profile_id: 'cust-0001', customer_name: 'Somsri Customer', lines: [{ item_name: 'Drinking water 600 ml', qty: 12, unit: 'pack' }] });
    await openPage(page, fake);
    await page.locator('tr', { hasText: 'GD-000001' }).getByTestId('deposit-end').click();
    await expect(dlg(page)).toContainText('End deposit GD-000001?');
    await expect(dlg(page)).toContainText('Do this when Somsri Customer has received all of it.');
    await dlg(page).getByRole('button', { name: 'Cancel' }).click();
    expect(fake.count('gd_close')).toBe(0);
    await page.locator('tr', { hasText: 'GD-000001' }).click();
    await expect(page.getByTestId('deposit-detail')).toContainText('Drinking water 600 ml');
    await page.getByTestId('deposit-end-drawer').click();
    await dlg(page).getByRole('textbox').fill('picked up at the shop');
    await dlg(page).getByRole('button', { name: 'End deposit' }).click();
    await expect(page.getByText('Deposit GD-000001 ended')).toBeVisible();
    expect(fake.count('gd_close')).toBe(1);
    await expect(page.getByText('Nothing is kept for a customer now')).toBeVisible();
    await page.getByRole('tab', { name: /Ended/ }).click();
    await page.locator('tr', { hasText: 'GD-000001' }).click();
    await expect(page.getByTestId('deposit-ended-info')).toContainText('by Staff');
    await expect(page.getByTestId('deposit-ended-info')).toContainText('picked up at the shop');
    await expect(page.getByTestId('deposit-end-drawer')).toHaveCount(0);
  });

  test('search finds by number, customer or item', async ({ page }) => {
    const fake = staff();
    fake.gd.seed({ profile_id: 'cust-0001', customer_name: 'Somsri Customer', lines: [{ item_name: 'Ice', qty: 2, unit: 'bag' }] });
    fake.gd.seed({ customer_name: 'Other Person', lines: [{ item_name: 'Drinking water', qty: 6, unit: 'pack' }] });
    await openPage(page, fake);
    await expect(page.locator('tbody tr')).toHaveCount(2);
    await page.getByLabel('Search number, customer or item').fill('water');
    await expect(page.locator('tbody tr')).toHaveCount(1);
    await expect(page.locator('tbody tr')).toContainText('Other Person');
  });

  test('in Thai: the menu, the page and the badges; no accessibility violations', async ({ page }) => {
    const fake = staff(); fake.gd.seed({ profile_id: 'cust-0001', customer_name: 'Somsri Customer' }); await openPage(page, fake, 'th');
    await expect(page.getByRole('heading', { name: 'ฝากสินค้า' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'ฝากสินค้า' })).toBeVisible();
    await expect(page.locator('tr', { hasText: 'GD-000001' })).toContainText('ฝากอยู่');
    await expect(page.getByRole('button', { name: 'บันทึกการฝากใหม่' })).toBeVisible();
    const r = await new AxeBuilder({ page }).include('[data-testid="deposits-page"]').analyze();
    expect(r.violations.filter((v) => v.impact === 'critical' || v.impact === 'serious')).toEqual([]);
  });
});

test.describe('customer: My deposits on the orders tab', () => {
  async function openOrders(page: Page, fake: FakeShop) {
    await fake.install(page); await page.goto('/#/app'); await expect(page.locator('.phone-nav')).toBeVisible();
    await page.locator('.phone-nav').getByRole('button', { name: t('nav.orders') }).click();
  }

  test('nothing kept: no card at all, the orders tab is as before', async ({ page }) => {
    const fake = new FakeShop(); await openOrders(page, fake);
    await expect(page.getByText(t('ord.empty'))).toBeVisible();
    await expect(page.getByTestId('my-deposits')).toHaveCount(0);
    // read when the tab opens (React's development mode mounts twice), never polled afterwards
    const n = fake.count('gd_my'); expect(n).toBeGreaterThanOrEqual(1); expect(n).toBeLessThanOrEqual(2);
    await page.waitForTimeout(2500); expect(fake.count('gd_my')).toBe(n);
  });

  test('shows what and how much is kept; the customer ends it after confirming, once', async ({ page }) => {
    const fake = new FakeShop();
    fake.gd.seed({ lines: [{ item_name: 'น้ำดื่ม 600 มล.', qty: 12, unit: 'แพ็ก' }, { item_name: 'น้ำแข็ง', qty: 2, unit: 'ถุง' }], note: 'มารับวันเสาร์' });
    fake.gd.seed({ profile_id: 'someone-else', customer_name: 'Other' });
    await openOrders(page, fake);
    const card = page.getByTestId('my-deposit');
    await expect(card).toHaveCount(1);
    await expect(card).toContainText('GD-000001');
    await expect(card).toContainText('น้ำดื่ม 600 มล. × 12 แพ็ก');
    await expect(card).toContainText('น้ำแข็ง × 2 ถุง');
    await expect(card).toContainText('มารับวันเสาร์');
    await expect(card).toContainText(t('gd.kept'));
    await card.getByTestId('my-deposit-end').click();
    const sheet = page.locator('.sp-sheet');
    await expect(sheet).toContainText(t('gd.confirmTitle', { no: 'GD-000001' }));
    await sheet.getByRole('button', { name: t('gd.keep') }).click();
    await expect(sheet).toHaveCount(0); expect(fake.count('gd_close')).toBe(0);
    await card.getByTestId('my-deposit-end').click();
    await sheet.getByRole('button', { name: t('gd.end') }).dblclick();
    await expect(page.getByText(t('gd.ended', { no: 'GD-000001' }))).toBeVisible();
    expect(fake.count('gd_close')).toBe(1);
    await expect(page.getByTestId('my-deposit')).toHaveCount(0);
    await expect(page.getByTestId('my-deposits-none')).toBeVisible();
    await page.getByRole('button', { name: new RegExp(t('gd.endedTitle', { n: 1 }).replace(/[()]/g, '\\$&')) }).click();
    await expect(page.getByTestId('my-deposit-ended')).toContainText(t('gd.byYou'));
    expect(fake.gd.items[1].closed_as).toBe('customer');
  });

  test('ended by the shop meanwhile: the customer is told, nothing breaks, the card shows the truth', async ({ page }) => {
    const fake = new FakeShop(); const d = fake.gd.seed();
    await openOrders(page, fake);
    await page.getByTestId('my-deposit-end').click();
    Object.assign(d, { status: 'closed', closed_at: new Date().toISOString(), closed_as: 'staff', closed_by_name: 'Staff' });
    await page.locator('.sp-sheet').getByRole('button', { name: t('gd.end') }).click();
    await expect(page.getByText(t('gd.err.closed'))).toBeVisible();
    await expect(page.getByTestId('my-deposit')).toHaveCount(0);
    await page.getByRole('button', { name: new RegExp(t('gd.endedTitle', { n: 1 }).replace(/[()]/g, '\\$&')) }).click();
    await expect(page.getByTestId('my-deposit-ended')).toContainText(t('gd.byShop'));
  });

  test('a database without the feature: the orders tab still works and shows no card', async ({ page }) => {
    const fake = new FakeShop(); fake.seedOrder();
    await fake.install(page);
    await page.route('**/rest/v1/rpc/gd_my*', (r) => r.fulfill({ status: 404, contentType: 'application/json', body: JSON.stringify({ code: 'PGRST202', message: 'Could not find the function public.gd_my' }) }));
    await page.goto('/#/app'); await expect(page.locator('.phone-nav')).toBeVisible();
    await page.locator('.phone-nav').getByRole('button', { name: t('nav.orders') }).click();
    await expect(page.locator('.sp-order').first()).toBeVisible();
    await expect(page.getByTestId('my-deposits')).toHaveCount(0);
  });
});
