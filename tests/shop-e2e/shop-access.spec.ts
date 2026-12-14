// New members wait for approval; the visit's channel is recorded; a link to a product survives the wait; e-mail members change their password (forced after a
// staff reset). Against the fake backend (fakeAccounts.ts mirrors migration 20261214100000 and the customer-admin Edge Function): this proves the SCREENS only.
import { expect, test, type Page } from '@playwright/test';
import { FakeShop } from './fakeBackend';

async function open(page: Page, fake: FakeShop, path = '/#/app') {
  await fake.install(page);
  await page.goto(path);
}
const nav = (page: Page) => page.locator('.phone-nav');
const waiting = (page: Page) => page.getByRole('heading', { name: 'รอร้านอนุมัติบัญชีของคุณ' });
function emailMember(access: 'pending' | 'approved' | 'refused') {
  const f = new FakeShop(); f.profile.shop_access = access; f.profile.email = 'manee@mail.test'; f.profile.display_name = 'มานี มีนา'; return f;
}
function newLineMember() {
  const f = new FakeShop();
  Object.assign(f.profile, { shop_access: 'pending', line_user_id: 'Unew1', phone: null, pdpa_consent_at: null, display_name: 'LINE ใหม่' });
  f.userMeta = { line_user_id: 'Unew1', display_name: 'LINE ใหม่' };
  return f;
}

test('an existing member sees the shop exactly as before', async ({ page }) => {
  const fake = new FakeShop(); await open(page, fake);
  await expect(nav(page)).toBeVisible();
  await expect(waiting(page)).toHaveCount(0);
});

test('a new LINE member fills in the member form, then waits for the shop', async ({ page }) => {
  const fake = newLineMember(); await open(page, fake);
  await expect(page.getByRole('heading', { name: 'ยินดีต้อนรับสมาชิกใหม่' })).toBeVisible();
  await page.getByRole('textbox', { name: 'ชื่อ' }).fill('LINE ใหม่');
  await page.getByRole('textbox', { name: 'เบอร์โทร' }).fill('0861112222');
  await page.getByRole('checkbox').check();
  await page.getByRole('button', { name: 'สมัครสมาชิก' }).click();
  await expect(waiting(page)).toBeVisible();
  await expect(nav(page)).toHaveCount(0);
});

test('approved while the app is open: "check again" opens the shop', async ({ page }) => {
  const fake = emailMember('pending'); await open(page, fake);
  await expect(waiting(page)).toBeVisible();
  fake.profile.shop_access = 'approved';
  await page.getByRole('button', { name: 'ตรวจสอบอีกครั้ง' }).click();
  await expect(nav(page)).toBeVisible();
});

test('approval is noticed when the customer comes back to the app', async ({ page }) => {
  const fake = emailMember('pending'); await open(page, fake);
  await expect(waiting(page)).toBeVisible();
  fake.profile.shop_access = 'approved';
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(nav(page)).toBeVisible();
});

test('a refused member is asked to contact the shop and can still sign out', async ({ page }) => {
  const fake = emailMember('refused'); await open(page, fake);
  await expect(page.getByText('ร้านยังไม่อนุมัติบัญชีนี้ กรุณาติดต่อร้าน')).toBeVisible();
  await page.getByRole('button', { name: 'ออกจากระบบ' }).click();
  await expect(page).toHaveURL(/#\/shop/);
});

test('a link to a product: the visit is recorded and the product opens once the member is approved', async ({ page }) => {
  const fake = emailMember('pending'); fake.decorate();
  await open(page, fake, '/?src=facebook&cmp=promo1&p=FG-000001');
  await expect(waiting(page)).toBeVisible();
  await expect.poll(() => fake.acc.visits.length).toBeGreaterThan(0);
  expect(fake.acc.visits[0]).toMatchObject({ p_source: 'facebook', p_campaign: 'promo1', p_landing: 'FG-000001', p_first: { source: 'facebook', campaign: 'promo1' } });
  fake.profile.shop_access = 'approved';
  await page.getByRole('button', { name: 'ตรวจสอบอีกครั้ง' }).click();
  await expect(page.locator('.sp-detail')).toBeVisible();
});

test('a link to a category opens the product list of that category', async ({ page }) => {
  const fake = new FakeShop();
  const cat = fake.items[0].category;
  await open(page, fake, `/?src=line&c=${encodeURIComponent(cat)}`);
  await expect(nav(page)).toBeVisible();
  await expect(nav(page).getByRole('button', { name: 'สินค้า' })).toHaveAttribute('aria-current', 'page');
});

test('after a staff reset an e-mail member must choose a new password first', async ({ page }) => {
  const fake = emailMember('approved'); fake.acc.mustChange = true; await open(page, fake);
  await expect(page.getByRole('heading', { name: 'ตั้งรหัสผ่านใหม่' })).toBeVisible();
  await expect(nav(page)).toHaveCount(0);
  await page.getByLabel('รหัสผ่านใหม่', { exact: true }).fill('newpass123');
  await page.getByLabel('ยืนยันรหัสผ่านใหม่', { exact: true }).fill('newpass124');
  await page.getByRole('button', { name: 'บันทึกรหัสผ่าน' }).click();
  await expect(page.getByText('รหัสผ่านทั้งสองช่องไม่ตรงกัน')).toBeVisible();
  await page.getByLabel('ยืนยันรหัสผ่านใหม่', { exact: true }).fill('newpass123');
  await page.getByRole('button', { name: 'บันทึกรหัสผ่าน' }).click();
  await expect(nav(page)).toBeVisible();
  expect(fake.acc.passwordChanges).toEqual(['newpass123']);
  expect(fake.acc.mustChange).toBe(false);
});

test('an e-mail member can change the password on the Account tab; a LINE member has no password', async ({ page }) => {
  const fake = emailMember('approved'); await open(page, fake);
  await nav(page).getByRole('button', { name: 'บัญชี' }).click();
  await page.getByRole('button', { name: 'เปลี่ยนรหัสผ่าน' }).click();
  await page.getByLabel('รหัสผ่านใหม่', { exact: true }).fill('another99');
  await page.getByLabel('ยืนยันรหัสผ่านใหม่', { exact: true }).fill('another99');
  await page.getByRole('button', { name: 'บันทึกรหัสผ่าน' }).click();
  await expect(page.getByText('เปลี่ยนรหัสผ่านแล้ว')).toBeVisible();
  expect(fake.acc.passwordChanges).toEqual(['another99']);

  const line = new FakeShop(); line.profile.line_user_id = 'U1'; line.userMeta = { line_user_id: 'U1' };
  const p2 = await page.context().newPage(); await open(p2, line);
  await nav(p2).getByRole('button', { name: 'บัญชี' }).click();
  await expect(p2.getByRole('heading', { name: 'ข้อมูลของฉัน' })).toBeVisible();
  await expect(p2.getByRole('button', { name: 'เปลี่ยนรหัสผ่าน' })).toHaveCount(0);
});

test('an old database (no approval column, no new functions): the shop works as before', async ({ page }) => {
  const fake = new FakeShop(); delete fake.profile.shop_access; fake.acc.installed = false; await open(page, fake);
  await expect(nav(page)).toBeVisible();
  await expect(waiting(page)).toHaveCount(0);
});
