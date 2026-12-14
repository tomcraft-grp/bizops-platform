// The customer entry page (#/shop): links from Facebook / Instagram / anywhere, e-mail sign-up and sign-in next to LINE. Against the fake backend
// (fakeAccounts.ts mirrors the customer-signup Edge Function and migration 20261214100000): this proves the SCREENS, not the server.
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { FakeShop } from './fakeBackend';

function signedOut() { const f = new FakeShop(); f.signedIn = false; return f; }
async function open(page: Page, fake: FakeShop, path = '/#/shop') {
  await fake.install(page);
  await page.goto(path);
}
const signupTab = (page: Page) => page.getByRole('tab', { name: 'สมัครสมาชิก' });
const signinTab = (page: Page) => page.getByRole('tab', { name: 'เข้าสู่ระบบ' });
async function fillSignup(page: Page, v: { name?: string; email?: string; phone?: string; password?: string; consent?: boolean } = {}) {
  await signupTab(page).click();
  await page.getByLabel('ชื่อ', { exact: true }).fill(v.name ?? 'มานี มีนา');
  await page.getByLabel('อีเมล', { exact: true }).fill(v.email ?? 'manee@mail.test');
  await page.getByLabel('เบอร์โทร', { exact: true }).fill(v.phone ?? '0891234567');
  await page.getByLabel('รหัสผ่าน', { exact: true }).fill(v.password ?? 'tomcraft99');
  if (v.consent !== false) await page.getByRole('checkbox').check();
}

test('a link from Instagram opens the entry page, keeps where it came from and drops the parameters', async ({ page }) => {
  const fake = signedOut(); await open(page, fake, '/?src=instagram&cmp=summer2026&p=FG-000001');
  await expect(page).toHaveURL(/#\/shop$/);
  expect(page.url()).not.toContain('src=');
  await expect(page.getByRole('button', { name: 'เข้าสู่ระบบด้วย LINE' })).toBeVisible();
  const first = await page.evaluate(() => JSON.parse(localStorage.getItem('tc.entry.first') ?? 'null'));
  expect(first).toMatchObject({ source: 'instagram', campaign: 'summer2026', landing: 'FG-000001' });
  await expect.poll(() => fake.acc.landings.length).toBe(1);
  expect(fake.acc.landings[0]).toMatchObject({ p_source: 'instagram', p_campaign: 'summer2026', p_landing: 'FG-000001' });
});

test('signing up makes the account, signs in and opens the customer app; the password note is shown', async ({ page }) => {
  const fake = signedOut(); await open(page, fake);
  await signupTab(page).click();
  await expect(page.getByText('กรุณาตั้งรหัสผ่านที่ไม่ซ้ำกับรหัสผ่านอีเมลของคุณ และเป็นรหัสที่คุณจำได้')).toBeVisible();
  await fillSignup(page);
  await page.getByRole('button', { name: 'สร้างบัญชี' }).click();
  await expect(page).toHaveURL(/#\/app/);
  const sent = fake.invokes.find((i) => i.name === 'customer-signup')!.body;
  expect(sent).toEqual({ name: 'มานี มีนา', email: 'manee@mail.test', phone: '0891234567', password: 'tomcraft99', consent: true });
  await expect.poll(() => fake.acc.attempts).toContainEqual({ email: 'manee@mail.test', success: true });          // recorded without waiting for it
});

test('an e-mail that already has an account goes to signing in, with the e-mail filled in', async ({ page }) => {
  const fake = signedOut(); fake.acc.add('manee@mail.test', 'oldpass123'); await open(page, fake);
  await fillSignup(page);
  await page.getByRole('button', { name: 'สร้างบัญชี' }).click();
  await expect(page.getByText('อีเมลนี้สมัครแล้ว กรุณาเข้าสู่ระบบ')).toBeVisible();
  await expect(signinTab(page)).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByLabel('อีเมล', { exact: true })).toHaveValue('manee@mail.test');
});

test('a short password, a password like the e-mail, a bad phone and no consent are refused before anything is sent', async ({ page }) => {
  const fake = signedOut(); await open(page, fake);
  await fillSignup(page, { password: 'short' });
  await page.getByRole('button', { name: 'สร้างบัญชี' }).click();
  await expect(page.getByText('รหัสผ่านต้องมีอย่างน้อย 8 ตัวอักษร')).toBeVisible();
  await page.getByLabel('รหัสผ่าน', { exact: true }).fill('manee@mail.test');
  await page.getByRole('button', { name: 'สร้างบัญชี' }).click();
  await expect(page.getByText('รหัสผ่านต้องไม่เหมือนอีเมล')).toBeVisible();
  await page.getByLabel('รหัสผ่าน', { exact: true }).fill('tomcraft99');
  await page.getByLabel('เบอร์โทร', { exact: true }).fill('12345');
  await page.getByRole('button', { name: 'สร้างบัญชี' }).click();
  await expect(page.getByText('กรุณากรอกเบอร์โทรให้ถูกต้อง เช่น 0812345678')).toBeVisible();
  await page.getByLabel('เบอร์โทร', { exact: true }).fill('0891234567');
  await page.getByRole('checkbox').uncheck();
  await page.getByRole('button', { name: 'สร้างบัญชี' }).click();
  await expect(page.getByText('กรุณายอมรับนโยบายข้อมูลส่วนบุคคล')).toBeVisible();
  expect(fake.invokes.filter((i) => i.name === 'customer-signup')).toHaveLength(0);
});

test('the show-password button shows what was typed', async ({ page }) => {
  const fake = signedOut(); await open(page, fake);
  const pw = page.getByLabel('รหัสผ่าน', { exact: true });
  await expect(pw).toHaveAttribute('type', 'password');
  await page.getByRole('button', { name: 'แสดงรหัสผ่าน' }).click();
  await expect(pw).toHaveAttribute('type', 'text');
});

test('signing in: a wrong password gives one plain message, the right one opens the app', async ({ page }) => {
  const fake = signedOut(); fake.acc.add('manee@mail.test', 'tomcraft99'); await open(page, fake);
  await page.getByLabel('อีเมล', { exact: true }).fill('manee@mail.test');
  await page.getByLabel('รหัสผ่าน', { exact: true }).fill('wrongpass1');
  await page.getByRole('button', { name: 'เข้าสู่ระบบ', exact: true }).click();
  await expect(page.getByText('อีเมลหรือรหัสผ่านไม่ถูกต้อง')).toBeVisible();
  await page.getByLabel('รหัสผ่าน', { exact: true }).fill('tomcraft99');
  await page.getByRole('button', { name: 'เข้าสู่ระบบ', exact: true }).click();
  await expect(page).toHaveURL(/#\/app/);
  await expect.poll(() => fake.acc.attempts).toEqual([{ email: 'manee@mail.test', success: false }, { email: 'manee@mail.test', success: true }]);
});

test('after 5 wrong passwords the e-mail waits 15 minutes', async ({ page }) => {
  const fake = signedOut(); fake.acc.add('manee@mail.test', 'tomcraft99');
  for (let i = 0; i < 5; i++) fake.acc.attempts.push({ email: 'manee@mail.test', success: false });
  await open(page, fake);
  await page.getByLabel('อีเมล', { exact: true }).fill('manee@mail.test');
  await page.getByLabel('รหัสผ่าน', { exact: true }).fill('tomcraft99');
  await page.getByRole('button', { name: 'เข้าสู่ระบบ', exact: true }).click();
  await expect(page.getByText('ลองผิดหลายครั้งเกินไป กรุณารอ 15 นาทีแล้วลองใหม่')).toBeVisible();
  await expect(page).toHaveURL(/#\/shop/);
});

test('forgot password tells the customer to contact the shop', async ({ page }) => {
  const fake = signedOut(); await open(page, fake);
  await page.getByRole('button', { name: 'ลืมรหัสผ่าน?' }).click();
  await expect(page.getByText(/ติดต่อร้าน/)).toBeVisible();
});

test('the LINE button starts the LINE sign-in', async ({ page }) => {
  const fake = signedOut(); await open(page, fake);
  await page.getByRole('button', { name: 'เข้าสู่ระบบด้วย LINE' }).click();
  await expect(page).toHaveURL(/#\/liff/);
});

test('a signed-out customer who opens the app is sent to the entry page, not the staff sign-in', async ({ page }) => {
  const fake = signedOut(); await open(page, fake, '/#/app');
  await expect(page).toHaveURL(/#\/shop/);
  await expect(signupTab(page)).toBeVisible();
});

test('a signed-in customer on the entry page goes straight to the app', async ({ page }) => {
  const fake = new FakeShop(); await open(page, fake);
  await expect(page).toHaveURL(/#\/app/);
});

test('the staff sign-in page is unchanged (no customer sign-up there)', async ({ page }) => {
  const fake = signedOut(); await open(page, fake, '/#/login');
  await expect(page.getByRole('tab', { name: 'สมัครสมาชิก' })).toHaveCount(0);
});

test('a phone width has no sideways scroll and no serious accessibility problem', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 760 });
  const fake = signedOut(); await open(page, fake);
  await signupTab(page).click();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  const r = await new AxeBuilder({ page }).analyze();
  expect(r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => v.id)).toEqual([]);
});

test.describe('inside the Instagram app', () => {
  test.use({ userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Instagram 300.0.0.0' });
  test('the page suggests opening the link in the phone browser', async ({ page }) => {
    const fake = signedOut(); await open(page, fake, '/?src=instagram');
    await expect(page.getByText('เปิดในเบราว์เซอร์ของโทรศัพท์ เพื่อให้ระบบจำการเข้าสู่ระบบ')).toBeVisible();
    await expect(page.getByRole('button', { name: 'คัดลอกลิงก์' })).toBeVisible();
  });
});
