// "The shop confirmed your payment" (migration 20261212100000) on the screens, against the fake backend: the customer's notice, badge and payment history; the back office's
// delivery status, "send again" and warning; the LINE switch. What is sent, once per slip, is proved in the database (supabase/tests/payment_verified_notice.sql) and in the
// dispatcher (tests/unit/lineDispatch.test.ts).   NOTICE_SHOTS=<folder> also saves pictures.
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { tr, type K } from '../../src/shop/i18n';
import { FakeShop } from './fakeBackend';
import type { FRole } from './fakeWallet';

const th = (k: K, v?: Record<string, string | number>) => tr('th', k, v);
const shot = async (page: Page, name: string) => { if (process.env.NOTICE_SHOTS) await page.screenshot({ path: `${process.env.NOTICE_SHOTS}/${name}.png` }); };
const axeBad = async (page: Page) => {
  const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze();
  expect(r.violations.filter((v) => v.impact === 'critical' || v.impact === 'serious').map((v) => `${v.id}: ${v.nodes.slice(0, 3).map((n) => n.target.join(' ')).join(' | ')}`)).toEqual([]);
};

test.describe('the customer app', () => {
  test.use({ viewport: { width: 390, height: 844 } });
  const open = async (page: Page, fake: FakeShop) => { await fake.install(page); await page.goto('/#/app'); await expect(page.locator('.phone-nav')).toBeVisible(); };
  const notice = (page: Page) => page.getByTestId('payment-notice');
  const tab = (page: Page, label: string) => page.locator('.phone-nav').getByRole('button', { name: label });
  const detail = (page: Page) => page.locator('.sp-order-detail');
  const openOrder = async (page: Page, no: string) => { await tab(page, th('nav.orders')).click(); await page.locator('.sp-order').filter({ hasText: no }).click(); await expect(detail(page)).toBeVisible(); };

  test('a confirmed payment: a notice with amount, order and time; "view details" opens the order, which says verified and when; the notice does not come back', async ({ page }) => {
    const fake = new FakeShop(); fake.decorate();
    const o = fake.seedOrder(); fake.addEvidence(o.order_no, 'submitted', { claimed_amount: 320 }); fake.confirmSlip(o.order_no, 320);
    await open(page, fake);
    await expect(notice(page)).toContainText('ได้รับการยืนยันการชำระเงินเรียบร้อยแล้ว');
    await expect(notice(page)).toContainText('ทางร้านได้ตรวจสอบหลักฐานการชำระเงินของคุณเรียบร้อยแล้ว ขอบคุณที่ใช้บริการค่ะ/ครับ');
    await expect(notice(page)).toContainText('฿320'); await expect(notice(page)).toContainText(o.order_no); await expect(notice(page)).toContainText('ยืนยันเมื่อ');
    await expect(page.getByTestId('home-topay')).toHaveCount(0);                                    // the home page does not ask for money the shop has confirmed
    await axeBad(page); await shot(page, 'customer-notice');
    await notice(page).getByRole('button', { name: th('pn.open') }).click();
    await expect(detail(page)).toContainText(o.order_no); await expect(notice(page)).toHaveCount(0);
    await expect(detail(page).locator('.sp-pay')).toHaveText(th('pay.verified'));
    await expect(page.getByTestId('pay-verified-at')).toContainText('ยืนยันการชำระเงินเมื่อ');
    await expect(page.getByTestId('pay-history-slip')).toContainText('ยืนยันแล้ว');
    expect(await detail(page).innerText()).not.toContain('รอตรวจสอบ');                          // the customer is not told two things at once
    await expect(detail(page).getByRole('button', { name: /Pay this invoice|ชำระเงิน$/ })).toHaveCount(0);   // nothing left to pay
    await axeBad(page); await shot(page, 'customer-order-verified');
    expect(fake.count('finance_my_payment_notice_seen')).toBe(1);
    await page.reload(); await expect(page.locator('.phone-nav')).toBeVisible(); await page.waitForTimeout(600); await expect(notice(page)).toHaveCount(0);
  });

  test('a waiting slip and a rejected slip: no notice, and each status has its own words', async ({ page }) => {
    const fake = new FakeShop(); fake.decorate();
    const a = fake.seedOrder(), b = fake.seedOrder();
    fake.addEvidence(a.order_no, 'submitted', { claimed_amount: 320 }); fake.addEvidence(b.order_no, 'submitted', { claimed_amount: 320 }); fake.rejectSlip(b.order_no, 'ยอดเงินไม่ตรง');
    await open(page, fake); await page.waitForTimeout(500);
    await expect(notice(page)).toHaveCount(0);
    await openOrder(page, a.order_no);
    await expect(detail(page).locator('.sp-pay')).toHaveText(th('pay.pending')); await expect(page.getByTestId('pay-history-slip')).toContainText('รอตรวจสอบ'); await expect(page.getByTestId('pay-verified-at')).toHaveCount(0);
    await shot(page, 'customer-order-waiting');
    await detail(page).locator('.sp-back').click(); await openOrder(page, b.order_no);
    await expect(detail(page).locator('.sp-pay')).toHaveText(th('pay.rejected')); await expect(page.getByTestId('pay-history-slip')).toContainText('ถูกปฏิเสธ'); await expect(page.getByTestId('pay-history-slip')).toContainText('ยอดเงินไม่ตรง');
    await shot(page, 'customer-order-rejected');
  });

  test('a part payment that is confirmed is never called verified for the whole order', async ({ page }) => {
    const fake = new FakeShop(); fake.decorate();
    const o = fake.seedOrder(350); fake.addEvidence(o.order_no, 'submitted', { claimed_amount: 100 }); fake.confirmSlip(o.order_no, 100);
    await open(page, fake); await expect(notice(page)).toContainText('฿100');
    await openOrder(page, o.order_no);
    await expect(detail(page).locator('.sp-pay')).toHaveText(th('pay.pending')); await expect(page.getByTestId('pay-confirmed')).toContainText('฿100');
  });

  test('several notices come one after the other; closing one closes only that one; an older database shows none and the app works', async ({ page }) => {
    const fake = new FakeShop(); fake.decorate();
    for (let i = 0; i < 2; i++) { const o = fake.seedOrder(); fake.addEvidence(o.order_no, 'submitted', { claimed_amount: 320 }); fake.confirmSlip(o.order_no, 320); }
    await open(page, fake);
    await expect(notice(page)).toContainText(th('pn.more', { n: 1 }));
    const first = await notice(page).innerText();
    await notice(page).getByRole('button', { name: th('common.close') }).click();
    await expect(notice(page)).not.toContainText(th('pn.more', { n: 1 })); expect(await notice(page).innerText()).not.toBe(first);
    expect(fake.paymentNotices).toHaveLength(1);
    fake.paymentNotices = null; await page.reload(); await expect(page.locator('.phone-nav')).toBeVisible(); await page.waitForTimeout(500);
    await expect(notice(page)).toHaveCount(0); await tab(page, th('nav.orders')).click(); await expect(page.locator('.sp-order').first()).toBeVisible();
  });
});

test.describe('the back office', () => {
  test.use({ viewport: { width: 1440, height: 900 }, locale: 'en-US' });
  async function review(page: Page, fake: FakeShop, role: FRole = 'manager', lang: 'en' | 'th' = 'en') {
    fake.profile.role = 'SUPER_ADMIN'; fake.profile.display_name = 'Staff'; fake.w.role = role; fake.rv.seed();
    await fake.install(page); await page.clock.install({ time: new Date(fake.rv.clockIso) });
    await page.addInitScript((l) => { try { localStorage.setItem('bizops.lang', l); } catch { /* ignore */ } }, lang);
    await page.goto('/#/payment-review'); await expect(page.locator('table.t tbody tr').first()).toBeVisible();
  }
  const row = (page: Page, no: string) => page.locator('table.t tbody tr', { hasText: no });
  const dlg = (page: Page) => page.locator('.modal').last();
  const confirm = async (page: Page, no: string) => {
    await row(page, no).getByRole('button', { name: /^(Review|ตรวจ.*)$/ }).first().click();
    await dlg(page).getByRole('button', { name: /^(Confirm|ยืนยัน)$/ }).click(); await dlg(page).getByRole('button', { name: /^(Confirm|ยืนยัน)$/ }).click();
    await expect(page.locator('.modal')).toHaveCount(0);
  };

  test('confirming a slip: the list says the message waits, then that the customer was told; the detail has the audit facts and no "send again"', async ({ page }) => {
    const fake = new FakeShop(); await review(page, fake);
    await expect(page.locator('[data-notice]')).toHaveCount(0);                                             // nothing for waiting slips or for those confirmed before
    await confirm(page, 'INV-000101');
    await expect(row(page, 'INV-000101').locator('[data-notice]')).toContainText('LINE message waiting to be sent');
    await page.clock.runFor(5_500);
    await expect(row(page, 'INV-000101').locator('[data-notice]')).toContainText('Customer told on LINE');
    await shot(page, 'backoffice-list');
    await row(page, 'INV-000101').getByRole('button', { name: 'Review' }).click();
    const c = page.getByTestId('customer-notice');
    for (const x of ['Customer told on LINE', 'Anan Srisuk', 'ORD-000101', 'INV-000101', '฿350.00', 'Confirmed by', 'Staff', '19 Nov 2026', 'Not yet']) await expect(c).toContainText(x);
    await expect(c.getByRole('button', { name: 'Send on LINE again' })).toHaveCount(0);
    await axeBad(page); await shot(page, 'backoffice-detail');
    await dlg(page).getByRole('button', { name: 'Reject' }).click();                                         // taking it back after the customer was told: say so
    await expect(dlg(page)).toContainText('The customer was already told on LINE');
  });

  test('LINE could not deliver it: the reason is in words, the payment stays confirmed, and "send again" queues it', async ({ page }) => {
    const fake = new FakeShop(); fake.rv.lineEnds = { line_status: 'dead', last_error: 'LINE_NOT_FRIEND', attempts: 1 };
    await review(page, fake, 'verifier'); await confirm(page, 'INV-000101'); await page.clock.runFor(5_500);
    await expect(row(page, 'INV-000101').locator('[data-notice]')).toContainText('LINE message not delivered'); await expect(row(page, 'INV-000101')).toContainText('Payment Confirmed');
    await row(page, 'INV-000101').getByRole('button', { name: 'Review' }).click();
    const c = page.getByTestId('customer-notice');
    await expect(c.locator('[data-note="notice-error"]')).toContainText('has not added the shop’s LINE account as a friend');
    await shot(page, 'backoffice-not-delivered');
    fake.rv.lineEnds = { line_status: 'sent', last_error: null, attempts: 1 };
    await c.getByRole('button', { name: 'Send on LINE again' }).click();
    await expect(c).toContainText('LINE message waiting to be sent'); await page.clock.runFor(5_500); await expect(c).toContainText('Customer told on LINE');
    expect(fake.count('finance_notice_resend')).toBe(1);
  });

  test('a customer without LINE is said so; a viewer sees the status but cannot send', async ({ page }) => {
    const fake = new FakeShop(); fake.rv.lineEnds = { line_status: 'none', line_note: 'NO_LINE' };
    await review(page, fake); await confirm(page, 'INV-000101');
    await expect(row(page, 'INV-000101').locator('[data-notice]')).toContainText('No LINE account: told in the app only');
    fake.w.role = 'viewer'; await page.reload(); await row(page, 'INV-000101').getByRole('button', { name: 'View' }).click();
    await expect(page.getByTestId('customer-notice')).toContainText('No LINE account'); await expect(page.getByTestId('customer-notice').getByRole('button')).toHaveCount(0);
  });

  test('rejecting a slip tells the customer nothing is confirmed; a database without the notices works as before', async ({ page }) => {
    const fake = new FakeShop(); await review(page, fake);
    await row(page, 'INV-000102').getByRole('button', { name: 'Review' }).click(); await dlg(page).getByRole('button', { name: 'Reject' }).click();
    await expect(dlg(page)).not.toContainText('already told on LINE');
    await dlg(page).getByLabel(/Reason/).fill('Wrong amount'); await dlg(page).getByRole('button', { name: 'Reject' }).click(); await expect(page.locator('.modal')).toHaveCount(0);
    expect(fake.rv.notices).toEqual([]);
    fake.rv.notices = null; await page.reload(); await confirm(page, 'INV-000101');
    await expect(row(page, 'INV-000101')).toContainText('Payment Confirmed'); await expect(page.locator('[data-notice]')).toHaveCount(0);
  });

  test('in Thai', async ({ page }) => {
    const fake = new FakeShop(); await review(page, fake, 'manager', 'th'); await confirm(page, 'INV-000101'); await page.clock.runFor(5_500);
    await expect(row(page, 'INV-000101').locator('[data-notice]')).toContainText('แจ้งลูกค้าทาง LINE แล้ว'); await shot(page, 'backoffice-list-th');
    await row(page, 'INV-000101').getByRole('button').first().click();
    const c = page.getByTestId('customer-notice'); for (const x of ['การแจ้งลูกค้า', 'ยืนยันโดย', 'ยอดที่ยืนยัน', 'ส่งข้อความ LINE เมื่อ', 'ลูกค้าเปิดดูในแอป']) await expect(c).toContainText(x);
    await c.scrollIntoViewIfNeeded(); await shot(page, 'backoffice-detail-th');
  });
});
