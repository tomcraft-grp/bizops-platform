// Back office → Members: LINE and e-mail members, approving / refusing new members (ADMIN or SUPER_ADMIN), the channel each came from, a temporary password
// for an e-mail member, the waiting count in the menu, and the source of an order. Against the fake backend (fakeAccounts.ts mirrors migration
// 20261214100000 and the customer-admin Edge Function, tested for real by supabase/tests/multichannel_access.sql): this proves the SCREENS only.
import { expect, test, type Page } from '@playwright/test';
import { FakeShop } from './fakeBackend';

test.use({ viewport: { width: 1440, height: 900 }, locale: 'th-TH' });

type Access = 'pending' | 'approved' | 'refused';
const member = (id: string, name: string, access: Access, line: boolean, extra: Record<string, unknown> = {}) =>
  ({ id, display_name: name, phone: '0812345678', status: 'active' as const, created_at: '2026-12-14T03:00:00Z', pdpa_consent_at: '2026-12-14T03:01:00Z', role: 'USER' as const,
     shop_access: access, line_user_id: line ? `U${id}` : null, email: line ? `line_u${id}@line.invalid` : `${id}@mail.test`, ...extra });

function shop(role: 'SUPER_ADMIN' | 'ADMIN' = 'ADMIN') {
  const f = new FakeShop(); f.profile.role = role; f.profile.display_name = 'Staff';
  f.members = [member('old-1', 'สมชาย เก่า', 'approved', true), member('new-line', 'น้องใหม่ LINE', 'pending', true), member('new-mail', 'มานี อีเมล', 'pending', false),
    member('no-1', 'ไม่ผ่าน คนหนึ่ง', 'refused', false)];
  f.acc.channels = {
    'old-1': { source: 'line', campaign: null, via: 'line', backfilled: true },
    'new-mail': { source: 'instagram', campaign: 'summer2026', via: 'email', backfilled: false },
  };
  f.visibility = { total: 20, choices: [{ id: 'g-pod', code: 'POD', name_th: 'พอด', name_en: 'POD', is_group: true, parent_id: null, on_sale: 12 }, { id: 'c-k', code: 'Kratom drink', name_th: 'น้ำกระท่อม', name_en: null, is_group: false, parent_id: null, on_sale: 8 }], members: {} };
  return f;
}
async function open(page: Page, fake: FakeShop) {
  await fake.install(page);
  await page.addInitScript(() => { try { localStorage.setItem('bizops.lang', 'th'); } catch { /* ignore */ } });
  await page.goto('/#/members');
  await expect(page.getByRole('heading', { name: 'สมาชิก', exact: true })).toBeVisible();
}
const row = (page: Page, name: string) => page.getByRole('row', { name: new RegExp(name) });
const dialog = (page: Page) => page.locator('div[role="dialog"]').last();

test('waiting members are listed first, with the way in and where they came from', async ({ page }) => {
  const fake = shop(); await open(page, fake);
  await expect(page.getByTestId('member-access-filter')).toHaveValue('pending');
  await expect(row(page, 'น้องใหม่ LINE')).toContainText('รออนุมัติ');
  await expect(row(page, 'มานี อีเมล')).toContainText('อีเมล');
  await expect(row(page, 'มานี อีเมล')).toContainText('new-mail@mail.test');
  await expect(row(page, 'มานี อีเมล')).toContainText('Instagram · summer2026');
  await expect(row(page, 'สมชาย เก่า')).toHaveCount(0);                                   // approved: not in the "waiting" filter
  await page.getByTestId('member-access-filter').selectOption('');
  await expect(row(page, 'สมชาย เก่า')).toContainText('อนุมัติแล้ว');
  await expect(row(page, 'ไม่ผ่าน คนหนึ่ง')).toContainText('ปฏิเสธ');
  await page.getByTestId('member-way-filter').selectOption('email');
  await expect(row(page, 'สมชาย เก่า')).toHaveCount(0);
  await expect(row(page, 'มานี อีเมล')).toBeVisible();
});

test('the menu shows how many members wait', async ({ page }) => {
  const fake = shop(); await open(page, fake);
  await expect(page.locator('a[href="#/members"]')).toContainText('2');
});

test('an ADMIN approves a member to see everything', async ({ page }) => {
  const fake = shop('ADMIN'); await open(page, fake);
  await row(page, 'น้องใหม่ LINE').getByRole('button', { name: 'อนุมัติ' }).click();
  await expect(dialog(page)).toContainText('อนุมัติ น้องใหม่ LINE');
  await dialog(page).getByRole('button', { name: 'อนุมัติ', exact: true }).click();
  await expect(page.getByText('อนุมัติแล้ว: น้องใหม่ LINE')).toBeVisible();
  // the list still shows only waiting members: the approved one leaves it
  await expect(row(page, 'น้องใหม่ LINE')).toHaveCount(0);
  expect(fake.acc.accessCalls).toEqual([{ p_profile: 'new-line', p_access: 'approved', p_categories: null, p_reason: null }]);
});

test('approving with only some product groups sends those groups', async ({ page }) => {
  const fake = shop(); await open(page, fake);
  await row(page, 'มานี อีเมล').getByRole('button', { name: 'อนุมัติ' }).click();
  await dialog(page).getByRole('radio', { name: 'เฉพาะกลุ่มที่เลือก' }).check();
  await dialog(page).getByRole('checkbox', { name: /พอด/ }).check();
  await dialog(page).getByRole('button', { name: 'อนุมัติ', exact: true }).click();
  await expect.poll(() => fake.acc.accessCalls.length).toBe(1);
  expect(fake.acc.accessCalls[0]).toEqual({ p_profile: 'new-mail', p_access: 'approved', p_categories: ['g-pod'], p_reason: null });
});

test('choosing "only some groups" without a group is not sent', async ({ page }) => {
  const fake = shop(); await open(page, fake);
  await row(page, 'มานี อีเมล').getByRole('button', { name: 'อนุมัติ' }).click();
  await dialog(page).getByRole('radio', { name: 'เฉพาะกลุ่มที่เลือก' }).check();
  await dialog(page).getByRole('button', { name: 'อนุมัติ', exact: true }).click();
  await expect(dialog(page)).toContainText('เลือกอย่างน้อย 1 กลุ่ม');
  expect(fake.acc.accessCalls).toHaveLength(0);
});

test('refusing needs a reason', async ({ page }) => {
  const fake = shop(); await open(page, fake);
  await row(page, 'มานี อีเมล').getByRole('button', { name: 'ปฏิเสธ' }).click();
  await dialog(page).getByRole('button', { name: 'ปฏิเสธ', exact: true }).click();
  await expect(dialog(page)).toContainText('กรุณาระบุเหตุผล');
  await dialog(page).locator('textarea').fill('ไม่ใช่ลูกค้าของร้าน');
  await dialog(page).getByRole('button', { name: 'ปฏิเสธ', exact: true }).click();
  await expect.poll(() => fake.acc.accessCalls.length).toBe(1);
  expect(fake.acc.accessCalls[0]).toEqual({ p_profile: 'new-mail', p_access: 'refused', p_categories: null, p_reason: 'ไม่ใช่ลูกค้าของร้าน' });
});

test('a temporary password for an e-mail member is shown once; LINE members have no such button', async ({ page }) => {
  const fake = shop(); await open(page, fake);
  await page.getByTestId('member-access-filter').selectOption('');
  await expect(row(page, 'สมชาย เก่า').getByRole('button', { name: 'ตั้งรหัสผ่านชั่วคราว' })).toHaveCount(0);
  await row(page, 'มานี อีเมล').getByRole('button', { name: 'ตั้งรหัสผ่านชั่วคราว' }).click();
  await dialog(page).getByRole('button', { name: 'ตั้งรหัสผ่านชั่วคราว' }).click();
  await expect(dialog(page)).toContainText('Tmp4Ab7Cd9');
  await expect(dialog(page)).toContainText('แจ้งรหัสนี้กับลูกค้า ลูกค้าจะต้องตั้งรหัสใหม่เมื่อเข้าสู่ระบบ');
  expect(fake.invokes.filter((i) => i.name === 'customer-admin').map((i) => i.body)).toEqual([{ action: 'reset_password', profile_id: 'new-mail' }]);
});

test('the order page shows where the order came from', async ({ page }) => {
  const fake = shop(); fake.decorate();
  const o = fake.seedOrder();
  fake.acc.orderSources[o.id] = { source: 'messenger', campaign: 'xmas' };
  await fake.install(page);
  await page.addInitScript(() => { try { localStorage.setItem('bizops.lang', 'th'); } catch { /* ignore */ } });
  await page.goto(`/#/shop-admin?order=${o.id}`);
  await expect(page.getByTestId('order-source')).toContainText('Messenger · xmas');
});

test('an old database (no approval, no channels): the page works as before, without the new columns', async ({ page }) => {
  const fake = shop(); fake.acc.installed = false; fake.members = fake.members.map(({ shop_access: _a, ...m }) => m) as typeof fake.members;
  await fake.install(page);
  await page.addInitScript(() => { try { localStorage.setItem('bizops.lang', 'th'); } catch { /* ignore */ } });
  await page.goto('/#/members');
  await expect(row(page, 'สมชาย เก่า')).toBeVisible();
  await expect(page.getByTestId('member-access-filter')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'อนุมัติ' })).toHaveCount(0);
});
