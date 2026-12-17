// The side menu (owner 2026-12-09: "เป็นหมวดหมู่เดียวกัน ไม่กระจัดกระจาย"): one subject per group, money pages together, a group folds and stays folded
// on this device, and the page on screen never hides in a folded group. Against the fake backend, signed in as the owner.
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { FakeShop } from './fakeBackend';

test.use({ viewport: { width: 1440, height: 900 }, locale: 'en-US' });

async function open(page: Page, lang: 'en' | 'th' = 'en', hash = '/') {
  const fake = new FakeShop(); fake.profile.role = 'SUPER_ADMIN'; fake.profile.display_name = 'Staff';
  await fake.install(page);
  await page.addInitScript((l) => { try { localStorage.setItem('bizops.lang', l); } catch { /* ignore */ } }, lang);
  await page.goto('/#' + hash);
  return fake;
}
const nav = (page: Page) => page.locator('.sidebar nav');
const group = (page: Page, title: string) => nav(page).locator('.nav-group').filter({ has: page.getByRole('button', { name: title, exact: false }) });

test('groups in order, one subject each: money pages together, preparing apart from selling', async ({ page }) => {
  await open(page);
  await expect(nav(page).getByTestId('nav-group').first()).toBeVisible();
  const titles = await nav(page).getByTestId('nav-group').allInnerTexts();
  expect(titles.map((s) => s.trim().toLowerCase())).toEqual(
    ['Overview', 'Sales & orders', 'Prepare & hand over', 'Customers & marketing', 'Products & stock', 'Money', 'Reports & analysis', 'DIME PORT', 'Settings & system', 'Testing & preview'].map((s) => s.toLowerCase()));
  const links = async (title: string) => (await group(page, title).getByRole('link').allInnerTexts()).map((s) => s.trim());
  expect(await links('Money')).toEqual(['Payment review', 'Receivables', 'Payments & wallet', 'Daily expenses', 'Accounting']);
  expect(await links('Customers & marketing')).toEqual(['Customers', 'Members', 'Loyalty & rewards', 'Get Reward', 'Promotions', 'Events', 'Customer app design']);
  expect(await links('Prepare & hand over')).toEqual(['Preorders', 'Pickup prep', 'Goods deposits', 'Kitchen display', 'Printing']);
  expect(await links('Reports & analysis')).toEqual(['Reports', 'Profit engine', 'Activity log']);
  // the Super Admin's own stock portfolio (2026-12-18): its own group, for a Super Admin only (dime-port.spec.ts checks an ADMIN does not see it)
  expect(await links('DIME PORT')).toEqual(['Portfolio overview', 'My stocks', 'Investment transactions', 'Dividend records', 'Portfolio analytics', 'DIME PORT settings']);
});

test('a group folds and stays folded after a reload; opening one of its pages unfolds it', async ({ page }) => {
  await open(page);
  const money = nav(page).getByRole('button', { name: 'Money' });
  await expect(money).toHaveAttribute('aria-expanded', 'true');
  await money.click();
  await expect(money).toHaveAttribute('aria-expanded', 'false');
  await expect(nav(page).getByRole('link', { name: 'Accounting' })).toHaveCount(0);
  await page.reload();
  await expect(nav(page).getByRole('button', { name: 'Money' })).toHaveAttribute('aria-expanded', 'false');
  // opened from the address: its group opens by itself
  await page.goto('/#/accounting');
  await expect(nav(page).getByRole('button', { name: 'Money' })).toHaveAttribute('aria-expanded', 'true');
  await expect(nav(page).getByRole('link', { name: 'Accounting' })).toHaveClass(/active/);
  // and unfolding by hand works too
  await nav(page).getByRole('button', { name: 'Testing & preview' }).click();
  await expect(nav(page).getByRole('link', { name: 'Customer app (LIFF)' })).toHaveCount(0);
  await nav(page).getByRole('button', { name: 'Testing & preview' }).click();
  await expect(nav(page).getByRole('link', { name: 'Customer app (LIFF)' })).toBeVisible();
});

test('in Thai, light and dark: Thai group names; axe finds nothing serious', async ({ page }) => {
  await open(page, 'th');
  for (const name of ['การขายและออเดอร์', 'จัดเตรียมและส่งมอบ', 'ลูกค้าและการตลาด', 'สินค้าและสต็อก', 'การเงิน', 'รายงานและวิเคราะห์', 'ตั้งค่าและระบบ', 'ทดสอบและตัวอย่าง'])
    await expect(nav(page).getByRole('button', { name })).toBeVisible();
  await nav(page).getByRole('button', { name: 'การเงิน' }).click();
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    const r = await new AxeBuilder({ page }).include('.sidebar').analyze();
    expect(r.violations.filter((v) => v.impact === 'critical' || v.impact === 'serious'), scheme).toEqual([]);
  }
});
