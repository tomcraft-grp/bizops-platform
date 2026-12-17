// Customers <-> LINE members: the tag and the LINE section on the Customers page, the customer column on the LINE members page, linking, changing, unlinking, waiting,
// "create a new customer and link". Against the fake backend (fakeCustomerLine.ts), which mirrors supabase/migrations/20261213100000_customer_line_links.sql (tested for
// real by supabase/tests/customer_line_links.sql): this proves the SCREENS, not the database.
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { FakeShop } from './fakeBackend';
import { FakeCustomerLine } from './fakeCustomerLine';

test.use({ viewport: { width: 1440, height: 900 }, locale: 'th-TH' });
const shots = process.env.SHOP_SHOTS ?? 'test-results/shop';
const dialog = (page: Page, text?: string) => (text ? page.locator('div[role="dialog"]').filter({ hasText: text }) : page.locator('div[role="dialog"]').last());
const row = (page: Page, name: string) => page.getByRole('row', { name: new RegExp(name) });

function shop(role: 'SUPER_ADMIN' | 'ADMIN' = 'SUPER_ADMIN') {
  const f = new FakeShop(); f.profile.role = role; f.profile.display_name = 'Owner';
  const m = (id: string, display_name: string, phone: string, status: 'active' | 'disabled' = 'active') => ({ id, display_name, phone, status, created_at: '2026-11-20T03:00:00Z', pdpa_consent_at: '2026-11-20T03:01:00Z', role: 'USER' as const });
  f.members = [m('m-1', 'สมชาย LINE', '0811111111'), m('m-2', 'มาลี LINE', '0822222222'), m('m-3', 'ปิดอยู่ LINE', '0833333333', 'disabled'), m('m-4', 'ว่าง LINE', '0844444444')];
  return f;
}
async function start(page: Page, fake: FakeShop, path = '/#/customers') {
  await fake.install(page);
  await page.addInitScript(() => { try { localStorage.setItem('bizops.lang', 'th'); } catch { /* ignore */ } });
  await page.goto(path);
}
/** a new customer through the Customers page form; line = the LINE choice of the form */
async function newCustomer(page: Page, name: string, phone: string, line?: 'ไม่มี LINE' | 'รอเชื่อม LINE' | 'เชื่อมสมาชิก LINE เลย') {
  await page.getByRole('button', { name: 'ลูกค้าใหม่' }).click();
  const dlg = dialog(page, 'ลูกค้าใหม่');
  await dlg.getByRole('textbox', { name: 'ชื่อ', exact: true }).fill(name);
  await dlg.getByRole('textbox', { name: 'โทรศัพท์', exact: true }).fill(phone);
  if (line) await dlg.getByRole('tab', { name: line }).click();
  await dlg.getByRole('button', { name: 'บันทึก' }).click();
}
const calls = (fake: FakeShop, fn: string) => fake.cl.calls.filter((c) => c.fn === fn);

test('a customer without LINE: created as before, tagged "ไม่มี LINE", nothing is linked, and the filter finds it', async ({ page }) => {
  const fake = shop(); await start(page, fake);
  await newCustomer(page, 'ร้านป้าแดง', '0891234567');
  await expect(row(page, 'ร้านป้าแดง')).toContainText('ไม่มี LINE');
  expect(calls(fake, 'customer_line_link')).toHaveLength(0);
  expect(fake.cl.rows).toHaveLength(0);
  await page.getByTestId('line-filter').selectOption('linked');
  await expect(row(page, 'ร้านป้าแดง')).toHaveCount(0);
  await page.getByTestId('line-filter').selectOption('none');
  await expect(row(page, 'ร้านป้าแดง')).toBeVisible();
  await row(page, 'ร้านป้าแดง').click();
  await expect(page.getByTestId('customer-line-section')).toContainText('ยังไม่ได้เชื่อมบัญชี LINE');
  await expect(page.getByTestId('line-connect')).toBeVisible();
});

test('create a customer and link a LINE member at once: search by phone, check, confirm', async ({ page }) => {
  const fake = shop(); await start(page, fake);
  await newCustomer(page, 'คุณสมชาย', '0811111111', 'เชื่อมสมาชิก LINE เลย');
  const pick = dialog(page, 'เชื่อมสมาชิก LINE');
  await expect(pick).toContainText('ลูกค้า: คุณสมชาย');
  await pick.getByPlaceholder(/ค้นหาชื่อ LINE/).fill('081-111');
  await expect(pick.getByTestId('line-member-option')).toHaveCount(1);
  await pick.getByTestId('line-member-option').click();
  await expect(pick).toContainText('ตรวจสอบก่อนยืนยัน'); await expect(pick).toContainText('สมชาย LINE'); await expect(pick).toContainText('รหัสสมาชิก');
  await page.screenshot({ path: `${shots}/customer-line-picker.png` });
  await pick.getByTestId('line-confirm').click();
  await expect.poll(() => calls(fake, 'customer_line_link').length).toBe(1);
  expect(calls(fake, 'customer_line_link')[0].args).toMatchObject({ p_member: 'm-1', p_move: false, p_local_name: 'คุณสมชาย' });
  await expect(row(page, 'คุณสมชาย')).toContainText('เชื่อม LINE แล้ว');
  await row(page, 'คุณสมชาย').click();
  const sec = page.getByTestId('customer-line-section');
  await expect(sec).toContainText('สมชาย LINE'); await expect(sec).toContainText('เชื่อมเมื่อ'); await expect(sec).toContainText(`LINE ID ${FakeCustomerLine.lineId('m-1').slice(0, 7)}…`);
  await page.screenshot({ path: `${shots}/customer-line-drawer.png` });
});

test('a member already linked elsewhere is never taken by accident: warning, then an explicit confirmation moves it', async ({ page }) => {
  const fake = shop();
  fake.cl.seed({ device_id: 'other-device', local_id: 'x1', local_code: 'M-0099', local_name: 'ลูกค้าเครื่องอื่น', profile_id: 'm-2' });
  await start(page, fake);
  await newCustomer(page, 'คุณมาลี', '0822222222');
  await row(page, 'คุณมาลี').click();
  await page.getByTestId('line-connect').click();
  const pick = dialog(page, 'เชื่อมสมาชิก LINE');
  await pick.getByPlaceholder(/ค้นหาชื่อ LINE/).fill('มาลี');
  await expect(pick.getByTestId('line-member-option')).toContainText('เชื่อมกับ ลูกค้าเครื่องอื่น');
  await pick.getByTestId('line-member-option').click();
  await expect(pick).toContainText('ถ้าย้ายมา ลูกค้ารายนั้นจะไม่มี LINE'); await expect(pick).toContainText('บันทึกจากเครื่องอื่น');
  await pick.getByTestId('line-confirm').click();
  const ask = dialog(page, 'ย้าย มาลี LINE มาเชื่อมกับ คุณมาลี');
  await expect(ask).toContainText('ลูกค้าเครื่องอื่น (M-0099)');
  await ask.getByRole('button', { name: 'ยกเลิก' }).click();
  expect(calls(fake, 'customer_line_link')).toHaveLength(0);                                       // cancelled: nothing sent
  await pick.getByTestId('line-confirm').click();
  await dialog(page, 'ย้าย มาลี LINE').locator('textarea').fill('ลูกค้าเปลี่ยนมาใช้สาขานี้');
  await dialog(page, 'ย้าย มาลี LINE').getByRole('button', { name: 'ยืนยันการเปลี่ยน' }).click();
  await expect.poll(() => calls(fake, 'customer_line_link').length).toBe(1);
  expect(calls(fake, 'customer_line_link')[0].args).toMatchObject({ p_member: 'm-2', p_move: true, p_reason: 'ลูกค้าเปลี่ยนมาใช้สาขานี้' });
  await expect(page.getByTestId('customer-line-section')).toContainText('มาลี LINE');
  expect(fake.cl.rows.find((r) => r.local_id === 'x1')!.status).toBe('ended');                       // the other customer keeps its record, only the link ended
});

test('change, then unlink: only the relationship ends, history shows both', async ({ page }) => {
  const fake = shop(); await start(page, fake);
  await newCustomer(page, 'คุณวิชัย', '0855555555', 'เชื่อมสมาชิก LINE เลย');
  await dialog(page, 'เชื่อมสมาชิก LINE').getByPlaceholder(/ค้นหาชื่อ LINE/).fill('สมชาย');
  await dialog(page, 'เชื่อมสมาชิก LINE').getByTestId('line-member-option').click();
  await dialog(page, 'เชื่อมสมาชิก LINE').getByTestId('line-confirm').click();
  await expect(row(page, 'คุณวิชัย')).toContainText('เชื่อม LINE แล้ว');
  await row(page, 'คุณวิชัย').click();
  await page.getByTestId('line-change').click();
  const pick = dialog(page, 'เปลี่ยนสมาชิก LINE');
  await pick.getByPlaceholder(/ค้นหาชื่อ LINE/).fill('ว่าง');
  await pick.getByTestId('line-member-option').click();
  await pick.getByTestId('line-confirm').click();
  await dialog(page, 'เปลี่ยนสมาชิก LINE ของ คุณวิชัย').getByRole('button', { name: 'ยืนยันการเปลี่ยน' }).click();
  await expect(page.getByTestId('customer-line-section')).toContainText('ว่าง LINE');
  expect(calls(fake, 'customer_line_link')[1].args).toMatchObject({ p_member: 'm-4', p_move: true });
  await page.getByTestId('line-unlink').click();
  const ask = dialog(page, 'ยกเลิกการเชื่อมกับ ว่าง LINE');
  await expect(ask).toContainText('ข้อมูลลูกค้า ออเดอร์ ยอดค้าง แต้ม และบัญชี LINE ของสมาชิกยังอยู่ครบ');
  await ask.getByRole('button', { name: 'ยกเลิกการเชื่อม' }).click();
  await expect(page.getByTestId('customer-line-section')).toContainText('ยังไม่ได้เชื่อมบัญชี LINE');
  await expect(row(page, 'คุณวิชัย')).toContainText('ไม่มี LINE');
  await page.getByRole('button', { name: 'ประวัติ' }).click();
  const h = page.getByTestId('line-history');
  await expect(h).toContainText('ว่าง LINE'); await expect(h).toContainText('สมชาย LINE'); await expect(h).toContainText('unlinked');
  expect(fake.cl.rows.filter((r) => r.local_name === 'คุณวิชัย').map((r) => r.status)).toEqual(['ended', 'ended']);
});

test('waiting for LINE: tag, filter, and linking later ends the waiting by itself', async ({ page }) => {
  const fake = shop(); await start(page, fake);
  await newCustomer(page, 'คุณรอ', '0866666666', 'รอเชื่อม LINE');
  await expect(row(page, 'คุณรอ')).toContainText('รอเชื่อม LINE');
  await page.getByTestId('line-filter').selectOption('pending');
  await expect(row(page, 'คุณรอ')).toBeVisible();
  await row(page, 'คุณรอ').click();
  await expect(page.getByTestId('customer-line-section')).toContainText('รอลูกค้าเพิ่ม LINE ของร้าน');
  await page.getByTestId('line-connect').click();
  await dialog(page, 'เชื่อมสมาชิก LINE').getByPlaceholder(/ค้นหาชื่อ LINE/).fill('มาลี');
  await dialog(page, 'เชื่อมสมาชิก LINE').getByTestId('line-member-option').click();
  await dialog(page, 'เชื่อมสมาชิก LINE').getByTestId('line-confirm').click();               // no "move" question: waiting is not a member
  await expect(page.getByTestId('customer-line-section')).toContainText('มาลี LINE');
  expect(calls(fake, 'customer_line_link')[0].args).toMatchObject({ p_member: 'm-2', p_move: false });
  expect(fake.cl.rows.find((r) => r.local_name === 'คุณรอ' && r.status === 'ended')!.end_reason).toBe('LINE connected');
});

test('a switched-off member cannot be chosen', async ({ page }) => {
  const fake = shop(); await start(page, fake);
  await newCustomer(page, 'คุณปิด', '0877777777', 'เชื่อมสมาชิก LINE เลย');
  const pick = dialog(page, 'เชื่อมสมาชิก LINE');
  await pick.getByPlaceholder(/ค้นหาชื่อ LINE/).fill('ปิดอยู่');
  await expect(pick.getByTestId('line-member-option')).toBeDisabled();
  await expect(pick.getByTestId('line-member-option')).toContainText('ปิดบัญชี');
});

test.describe('LINE members page', () => {
  test('shows the customer of each member (also from another device), filters, and links a member to an existing customer', async ({ page }) => {
    const fake = shop();
    fake.cl.seed({ device_id: 'other-device', local_id: 'x1', local_code: 'M-0099', local_name: 'ลูกค้าเครื่องอื่น', profile_id: 'm-2' });
    await start(page, fake);
    await newCustomer(page, 'คุณสมชาย ร้านค้า', '0899000001');
    await page.goto('/#/members');
    await expect(row(page, 'มาลี LINE').getByTestId('member-customer')).toContainText('ลูกค้าเครื่องอื่น');
    await expect(row(page, 'มาลี LINE')).toContainText('บันทึกจากเครื่องอื่น');
    // not linked yet: the row offers the link button (the separate "not linked" badge only shows when the button cannot)
    await expect(row(page, 'สมชาย LINE').getByTestId('member-link')).toBeVisible();
    await expect(page.getByText(/เชื่อมกับลูกค้าแล้ว 1/)).toBeVisible();
    await page.getByTestId('member-link-filter').selectOption('unlinked');
    await expect(row(page, 'มาลี LINE')).toHaveCount(0);
    await page.screenshot({ path: `${shots}/customer-line-members.png` });
    await row(page, 'สมชาย LINE').getByTestId('member-link').click();
    const pick = dialog(page, 'เชื่อมกับลูกค้า');
    await pick.getByPlaceholder(/ค้นหาชื่อลูกค้า/).fill('สมชาย ร้าน');
    await pick.getByTestId('customer-option').click();
    await expect.poll(() => calls(fake, 'customer_line_link').length).toBe(1);
    expect(calls(fake, 'customer_line_link')[0].args).toMatchObject({ p_member: 'm-1', p_move: false, p_local_name: 'คุณสมชาย ร้านค้า' });
    await page.getByTestId('member-link-filter').selectOption('');
    await expect(row(page, 'สมชาย LINE').getByTestId('member-customer')).toContainText('คุณสมชาย ร้านค้า');
    await page.goto('/#/customers');
    await expect(row(page, 'คุณสมชาย ร้านค้า')).toContainText('เชื่อม LINE แล้ว');                 // the same relationship on the other page
  });

  test('create a new customer from the member and link it; the form is filled from LINE', async ({ page }) => {
    const fake = shop(); await start(page, fake, '/#/members');
    await row(page, 'ว่าง LINE').getByTestId('member-link').click();
    await dialog(page, 'เชื่อมกับลูกค้า').getByTestId('create-and-link').click();
    const form = dialog(page, 'ลูกค้าใหม่');
    await expect(form.getByRole('textbox', { name: 'ชื่อ', exact: true })).toHaveValue('ว่าง LINE');
    await expect(form.getByRole('textbox', { name: 'โทรศัพท์', exact: true })).toHaveValue('0844444444');
    await expect(form.getByRole('tablist', { name: 'บัญชี LINE ของลูกค้า' })).toHaveCount(0);          // linking is what this form is for
    await form.getByRole('textbox', { name: 'ชื่อ', exact: true }).fill('คุณว่าง ใจดี');
    await form.getByRole('button', { name: 'บันทึก' }).click();
    await expect.poll(() => calls(fake, 'customer_line_link').length).toBe(1);
    expect(calls(fake, 'customer_line_link')[0].args).toMatchObject({ p_member: 'm-4', p_local_name: 'คุณว่าง ใจดี', p_local_phone: '0844444444' });
    await expect(row(page, 'ว่าง LINE').getByTestId('member-customer')).toContainText('คุณว่าง ใจดี');
  });

  test('no duplicate customer: the same phone is pointed out, and creating it again is refused', async ({ page }) => {
    const fake = shop(); await start(page, fake);
    await newCustomer(page, 'สมชาย เดิม', '0811111111');
    await page.goto('/#/members');
    await row(page, 'สมชาย LINE').getByTestId('member-link').click();
    const pick = dialog(page, 'เชื่อมกับลูกค้า');
    await expect(pick).toContainText('พบลูกค้าที่ใช้เบอร์เดียวกับสมาชิกคนนี้');
    await expect(pick.getByTestId('customer-option')).toContainText('สมชาย เดิม');              // the search starts with the member's phone
    await pick.getByTestId('create-and-link').click();
    await dialog(page, 'ลูกค้าใหม่').getByRole('button', { name: 'บันทึก' }).click();
    await expect(page.locator('.toast').filter({ hasText: /phone|เบอร์/ })).toBeVisible();
    expect(calls(fake, 'customer_line_link')).toHaveLength(0);
  });

  test('the member drawer: details, the customer, unlink with a confirmation, history', async ({ page }) => {
    const fake = shop(); await start(page, fake);
    await newCustomer(page, 'คุณมาลี ร้าน', '0899000002', 'เชื่อมสมาชิก LINE เลย');
    await dialog(page, 'เชื่อมสมาชิก LINE').getByPlaceholder(/ค้นหาชื่อ LINE/).fill('มาลี');
    await dialog(page, 'เชื่อมสมาชิก LINE').getByTestId('line-member-option').click();
    await dialog(page, 'เชื่อมสมาชิก LINE').getByTestId('line-confirm').click();
    await row(page, 'คุณมาลี ร้าน').click();
    await page.getByRole('link', { name: 'ดูหน้าสมาชิก' }).click();
    const d = page.getByTestId('member-drawer');
    await expect(d).toContainText('มาลี LINE'); await expect(d).toContainText('คุณมาลี ร้าน'); await expect(d).toContainText('รหัสสมาชิก');
    await page.screenshot({ path: `${shots}/customer-line-member-drawer.png` });
    await d.getByTestId('drawer-unlink').click();
    await dialog(page, 'ยกเลิกการเชื่อม มาลี LINE').getByRole('button', { name: 'ยกเลิกการเชื่อม' }).click();
    await expect(d).toContainText('ยังไม่ได้เชื่อมกับลูกค้า');
    await d.getByRole('button', { name: 'ประวัติ' }).click();
    await expect(d.getByTestId('line-history')).toContainText('คุณมาลี ร้าน');
    await page.goto('/#/customers');
    await expect(row(page, 'คุณมาลี ร้าน')).toContainText('ไม่มี LINE');                            // the other page follows, and the LINE id kept on the card is gone
  });

  test('a disabled member offers no link button; access buttons are unchanged', async ({ page }) => {
    const fake = shop(); await start(page, fake, '/#/members');
    await expect(row(page, 'ปิดอยู่ LINE').getByTestId('member-link')).toHaveCount(0);
    await expect(row(page, 'สมชาย LINE').getByTestId('grant-access')).toBeVisible();
  });

  test('no serious accessibility problem in the pickers', async ({ page }) => {
    const fake = shop(); await start(page, fake, '/#/members');
    await row(page, 'สมชาย LINE').getByTestId('member-link').click(); await expect(dialog(page, 'เชื่อมกับลูกค้า')).toBeVisible();
    let r = await new AxeBuilder({ page }).analyze();
    expect(r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => v.id + ': ' + v.nodes.map((n) => n.target).join(' | '))).toEqual([]);
    await page.goto('/#/customers');
    await newCustomer(page, 'คุณแอกซ์', '0899000003', 'เชื่อมสมาชิก LINE เลย');
    await dialog(page, 'เชื่อมสมาชิก LINE').getByTestId('line-member-option').first().click();
    r = await new AxeBuilder({ page }).analyze();                                          // the whole page: the table behind it too (tier colours, fixed 2026-12-14)
    expect(r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => v.id + ': ' + v.nodes.map((n) => n.target).join(' | '))).toEqual([]);
  });
});

for (const theme of ['light', 'dark'] as const) {
  test(`the tier is readable in the ${theme} theme (Customers table, customer details, Loyalty tiers)`, async ({ page }) => {
    await page.addInitScript((th) => { try { localStorage.setItem('bizops.theme', th); } catch { /* ignore */ } }, theme);
    await start(page, shop());
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
    await newCustomer(page, 'คุณระดับ', '0899000006');
    await expect(row(page, 'คุณระดับ').getByTestId('tier-chip')).toBeVisible();
    const serious = async () => (await new AxeBuilder({ page }).withRules(['color-contrast']).analyze()).violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => v.id + ': ' + v.nodes.map((n) => n.target).join(' | '));
    expect(await serious(), 'customers table').toEqual([]);
    await row(page, 'คุณระดับ').click();
    await expect(page.locator('.drawer').getByTestId('tier-chip')).toBeVisible();
    expect(await serious(), 'customer details').toEqual([]);
    await page.screenshot({ path: `${shots}/tier-chip-customer-${theme}.png` });
    await page.goto('/#/loyalty');
    await page.getByRole('tab', { name: 'กฎการได้แต้ม' }).click();
    await expect(page.getByTestId('tier-chip')).toHaveCount(3);
    expect(await serious(), 'loyalty tiers').toEqual([]);
    await page.screenshot({ path: `${shots}/tier-chip-loyalty-${theme}.png` });
  });
}

test('a database without the migration: both pages work as before, a quiet notice, no customer column', async ({ page }) => {
  const fake = shop(); fake.cl.installed = false; await start(page, fake);
  await newCustomer(page, 'คุณเดิม', '0899000004');
  await expect(row(page, 'คุณเดิม')).toContainText('ไม่มี LINE');
  await row(page, 'คุณเดิม').click();
  await expect(page.getByTestId('customer-line-section')).toContainText('ยังไม่ได้ติดตั้ง');
  await expect(page.getByTestId('line-connect')).toHaveCount(0);
  await page.goto('/#/members');
  await expect(page.getByText('ส่วนเชื่อมลูกค้ากับ LINE ยังไม่ได้ติดตั้งบนฐานข้อมูล')).toBeVisible();
  await expect(page.getByTestId('member-link')).toHaveCount(0);
  await expect(row(page, 'สมชาย LINE').getByTestId('grant-access')).toBeVisible();
});

test.describe('phone size', () => {
  test.use({ viewport: { width: 390, height: 844 } });
  test('the LINE section and the picker fit a phone screen', async ({ page }) => {
    const fake = shop(); await start(page, fake);
    await newCustomer(page, 'คุณมือถือ', '0899000005', 'เชื่อมสมาชิก LINE เลย');
    const pick = dialog(page, 'เชื่อมสมาชิก LINE');
    await pick.getByTestId('line-member-option').first().click();
    await expect(pick.getByTestId('line-confirm')).toBeInViewport();
    const w = await page.evaluate(() => document.documentElement.scrollWidth);
    expect(w).toBeLessThanOrEqual(392);
    await page.screenshot({ path: `${shots}/customer-line-phone.png` });
  });
});
