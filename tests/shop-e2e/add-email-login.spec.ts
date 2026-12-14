// A LINE member adds an e-mail login to the SAME account (round 2, docs/multichannel.md). Against the fake backend (fakeAccounts.ts mirrors the customer-account
// Edge Function; the database part is tested by supabase/tests/customer_identities.sql): this proves the SCREENS only.
import { expect, test, type Page } from '@playwright/test';
import { FakeShop } from './fakeBackend';

async function open(page: Page, fake: FakeShop) {
  await fake.install(page);
  await page.goto('/#/app');
  await page.locator('.phone-nav').getByRole('button', { name: 'บัญชี' }).click();
}
function lineMember() {
  const f = new FakeShop(); f.profile.line_user_id = 'U1line'; f.userMeta = { line_user_id: 'U1line', display_name: 'สมชาย ใจดี' }; return f;
}
const panel = (page: Page) => page.getByTestId('add-email-login');
async function fill(page: Page, email: string, pw: string, again = pw) {
  await panel(page).getByRole('button', { name: 'เพิ่มการเข้าระบบด้วยอีเมล' }).click();
  await panel(page).getByLabel('อีเมล', { exact: true }).fill(email);
  await panel(page).getByLabel('รหัสผ่าน', { exact: true }).fill(pw);
  await panel(page).getByLabel('ยืนยันรหัสผ่าน', { exact: true }).fill(again);
  await panel(page).getByRole('button', { name: 'บันทึก' }).click();
}

test('a LINE member adds an e-mail login; the Account tab then offers a password change instead', async ({ page }) => {
  const fake = lineMember(); await open(page, fake);
  await expect(panel(page)).toContainText('เข้าระบบจากเว็บด้วยอีเมล');
  await expect(page.getByRole('button', { name: 'เปลี่ยนรหัสผ่าน' })).toHaveCount(0);
  await panel(page).getByRole('button', { name: 'เพิ่มการเข้าระบบด้วยอีเมล' }).click();
  await expect(panel(page)).toContainText('กรุณาตั้งรหัสผ่านที่ไม่ซ้ำกับรหัสผ่านอีเมลของคุณ');
  await panel(page).getByRole('button', { name: 'เพิ่มการเข้าระบบด้วยอีเมล' }).click();       // closes again
  await fill(page, ' Somchai@Mail.test ', 'longenough1');
  await expect(page.getByText('เข้าระบบจากเว็บด้วย somchai@mail.test ได้แล้ว')).toBeVisible();
  expect(fake.acc.addLoginCalls).toEqual([{ action: 'add_login', email: 'somchai@mail.test', password: 'longenough1' }]);
  await expect(panel(page)).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'เปลี่ยนรหัสผ่าน' })).toBeVisible();
});

test('the address of another account is refused with "contact the shop"', async ({ page }) => {
  const fake = lineMember(); fake.acc.addLoginMode = 'exists'; await open(page, fake);
  await fill(page, 'taken@mail.test', 'longenough1');
  await expect(panel(page)).toContainText('อีเมลนี้มีบัญชีอยู่แล้ว กรุณาติดต่อร้านเพื่อรวมบัญชี');
  await expect(page.getByRole('button', { name: 'เปลี่ยนรหัสผ่าน' })).toHaveCount(0);
});

test('a short password or two different passwords are refused before anything is sent', async ({ page }) => {
  const fake = lineMember(); await open(page, fake);
  await fill(page, 'a@mail.test', 'short');
  await expect(panel(page)).toContainText('รหัสผ่านต้องมีอย่างน้อย 8 ตัวอักษร');
  await panel(page).getByLabel('รหัสผ่าน', { exact: true }).fill('longenough1');
  await panel(page).getByLabel('ยืนยันรหัสผ่าน', { exact: true }).fill('longenough2');
  await panel(page).getByRole('button', { name: 'บันทึก' }).click();
  await expect(panel(page)).toContainText('รหัสผ่านทั้งสองช่องไม่ตรงกัน');
  expect(fake.acc.addLoginCalls).toEqual([]);
});

test('an e-mail member never sees it', async ({ page }) => {
  const fake = new FakeShop(); fake.profile.email = 'manee@mail.test'; await open(page, fake);
  await expect(page.getByRole('button', { name: 'เปลี่ยนรหัสผ่าน' })).toBeVisible();
  await expect(panel(page)).toHaveCount(0);
});

test('a LINE member who already added one sees the password change, not the form', async ({ page }) => {
  const fake = lineMember(); fake.acc.loginEmail = 'somchai@mail.test'; await open(page, fake);
  await expect(page.getByRole('button', { name: 'เปลี่ยนรหัสผ่าน' })).toBeVisible();
  await expect(panel(page)).toHaveCount(0);
});

test('before the function is deployed it says it is not available yet, and nothing else changes', async ({ page }) => {
  const fake = lineMember(); fake.acc.addLoginMode = 'gone'; await open(page, fake);
  await fill(page, 'a@mail.test', 'longenough1');
  await expect(panel(page)).toContainText('ยังใช้ไม่ได้ในขณะนี้');
  await expect(page.getByRole('heading', { name: 'ข้อมูลของฉัน' })).toBeVisible();
});
