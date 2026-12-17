// Two-step sign-in for SUPER_ADMIN (docs/mfa.md). Against the fake backend: the fake refuses a SUPER_ADMIN's API calls until the code is
// entered, as public.mfa_pre_request does on the server (proved by supabase/tests/superadmin_mfa.sql). This proves the SCREENS.
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { FakeShop } from './fakeBackend';
import { FakeMfa, GOOD_CODE } from './fakeMfa';

test.use({ viewport: { width: 1280, height: 900 }, locale: 'en-US' });
const SHOTS = process.env.SHOP_SHOTS ?? 'test-results/shop';

async function open(page: Page, role: 'SUPER_ADMIN' | 'ADMIN', setup?: (m: FakeMfa) => void) {
  const shop = new FakeShop(); shop.profile.role = role; shop.profile.display_name = 'Owner'; shop.profile.email = 'owner@example.test';
  const mfa = new FakeMfa(shop); setup?.(mfa);
  await shop.install(page);
  await mfa.install(page);
  await page.goto('/#/');
  return { shop, mfa };
}
const nav = (page: Page) => page.getByRole('complementary', { name: /Main navigation|เมนูหลัก/ });

test.describe('SUPER_ADMIN two-step sign-in', () => {
  test('first time: the set-up screen shows the QR and the key; a wrong code says so in Thai; the right code opens the back office', async ({ page }) => {
    const { mfa } = await open(page, 'SUPER_ADMIN');
    const screen = page.getByTestId('mfa-screen');
    await expect(screen).toBeVisible();
    await expect(screen).toContainText('ตั้งค่ายืนยันตัวตน 2 ขั้น');
    await expect(screen.getByRole('img', { name: /QR/ })).toBeVisible();
    await expect.poll(() => screen.getByRole('img', { name: /QR/ }).evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth > 0)).toBe(true);   // the picture really draws (an unencoded # breaks it)
    await expect(screen.getByTestId('mfa-secret')).toHaveText('JBSWY3DPEHPK3PXP');
    expect(mfa.enrolls).toHaveLength(1);
    expect(mfa.enrolls[0].issuer).toBe('Tom-Craft Platform');
    await expect(nav(page)).toHaveCount(0);                                     // nothing of the back office before the code
    await page.screenshot({ path: `${SHOTS}/mfa-enroll-1280.png`, fullPage: true });

    const code = screen.getByLabel(/รหัส 6 หลัก/);
    await code.fill('000000');
    await screen.getByRole('button', { name: /ยืนยัน/ }).click();
    await expect(screen.getByRole('alert')).toContainText('รหัสไม่ถูกต้อง');
    await page.setViewportSize({ width: 390, height: 844 });
    await page.screenshot({ path: `${SHOTS}/mfa-wrong-390.png`, fullPage: true });
    await expect(code).toHaveValue('');                                           // ready for the next code

    await code.fill('123 456');                                                   // pasted with a space
    await screen.getByRole('button', { name: /ยืนยัน/ }).click();
    await expect(screen).toHaveCount(0);
    await expect(nav(page)).toBeVisible();
    expect(mfa.codes).toEqual(['000000', GOOD_CODE]);
    expect(mfa.enrolls).toHaveLength(1);                                          // one set-up, not one per attempt
  });

  test('a set-up left half-way is cleared before a new one starts', async ({ page }) => {
    const { mfa } = await open(page, 'SUPER_ADMIN', (m) => m.withUnverifiedFactor());
    await expect(page.getByTestId('mfa-secret')).toBeVisible();
    expect(mfa.removed).toEqual(['f-old']);
    expect(mfa.enrolls).toHaveLength(1);
  });

  test('already set up: only the 6-digit code is asked, then the back office opens', async ({ page }) => {
    const { mfa } = await open(page, 'SUPER_ADMIN', (m) => m.withVerifiedFactor());
    const screen = page.getByTestId('mfa-screen');
    await expect(screen).toContainText('ใส่รหัส 6 หลัก');
    await expect(screen.getByTestId('mfa-secret')).toHaveCount(0);
    expect(mfa.enrolls).toHaveLength(0);
    await screen.getByLabel(/รหัส 6 หลัก/).fill(GOOD_CODE);
    await screen.getByLabel(/รหัส 6 หลัก/).press('Enter');
    await expect(nav(page)).toBeVisible();
  });

  test('from the sign-in page: the password, then the code screen, then the page that was asked for', async ({ page }) => {
    const shop = new FakeShop(); shop.profile.role = 'SUPER_ADMIN'; shop.signedIn = false;
    shop.acc.add('owner@example.test', 'pass-1234');
    const mfa = new FakeMfa(shop).withVerifiedFactor();
    await shop.install(page);
    await mfa.install(page);
    await page.goto('/#/members');
    await expect(page).toHaveURL(/#\/login/);
    await page.getByLabel('Email').fill('owner@example.test');
    await page.getByLabel('Password', { exact: true }).fill('pass-1234');
    await page.getByRole('button', { name: 'Sign in' }).click();
    const code = page.getByTestId('mfa-screen').getByLabel(/รหัส 6 หลัก/);
    await expect(code).toBeVisible();
    await code.fill(GOOD_CODE);
    await code.press('Enter');
    await expect(nav(page)).toBeVisible();
    await expect(page).toHaveURL(/#\/members$/);
    expect(mfa.refused).toContain('/rest/v1/profiles');                     // the server refused before the code, the screen followed from that
  });

  test('sign out from the code screen goes back to the sign-in page', async ({ page }) => {
    await open(page, 'SUPER_ADMIN', (m) => m.withVerifiedFactor());
    await page.getByTestId('mfa-screen').getByRole('button', { name: /ออกจากระบบ/ }).click();
    await expect(page).toHaveURL(/#\/login/);
  });

  test('an ADMIN is never asked', async ({ page }) => {
    const { mfa } = await open(page, 'ADMIN');
    await expect(nav(page)).toBeVisible();
    await expect(page.getByTestId('mfa-screen')).toHaveCount(0);
    expect(mfa.enrolls).toHaveLength(0);
  });

  test('the code screen passes the accessibility check', async ({ page }) => {
    await open(page, 'SUPER_ADMIN');
    await expect(page.getByTestId('mfa-secret')).toBeVisible();
    const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze();
    expect(r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`)).toEqual([]);
  });
});
