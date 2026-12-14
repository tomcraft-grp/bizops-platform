// Back office → Members, round 2: how each member signs in (history), accounts that may be the same person, merging an EMPTY duplicate, and the temporary
// password for a LINE member who added an e-mail login. Against the fake backend (fakeAccounts.ts mirrors migration 20261215100000 and customer-admin;
// the real rules are tested by supabase/tests/customer_identities.sql): this proves the SCREENS only.
import { expect, test, type Page } from '@playwright/test';
import { FakeShop } from './fakeBackend';

test.use({ viewport: { width: 1440, height: 900 }, locale: 'th-TH' });

const member = (id: string, name: string, line: boolean, mail: string | null) =>
  ({ id, display_name: name, phone: '0899990001', status: 'active' as const, created_at: '2026-12-14T03:00:00Z', pdpa_consent_at: '2026-12-14T03:01:00Z', role: 'USER' as const,
     shop_access: 'approved' as const, line_user_id: line ? `U${id}` : null, email: mail ?? `line_u${id}@line.invalid` });
const side = (id: string, name: string, way: string, empty: boolean, found: string[] = []) => ({ id, name, way, empty, found, created_at: '2026-12-14T03:00:00Z' });

function shop() {
  const f = new FakeShop(); f.profile.role = 'ADMIN'; f.profile.display_name = 'Staff';
  f.members = [member('line-a', 'สมชาย LINE', true, null), member('mail-a', 'สมชาย อีเมล', false, 'somchai@mail.test'),
    member('both-a', 'มานะ สองทาง', true, 'mana@mail.test'), member('buyer', 'ลูกค้า ประจำ', true, null), member('mail-b', 'ลูกค้า อีเมลใหม่', false, 'buyer@mail.test')];
  f.acc.duplicates = [
    { why: 'phone', a: side('line-a', 'สมชาย LINE', 'line', true), b: side('mail-a', 'สมชาย อีเมล', 'email', true) },
    { why: 'phone', a: side('buyer', 'ลูกค้า ประจำ', 'line', false, ['shop_orders', 'rw_points_ledger']), b: side('mail-b', 'ลูกค้า อีเมลใหม่', 'email', true) },
  ];
  f.acc.identities = { 'both-a': [
    { kind: 'email', value: 'mana@mail.test', linked_at: '2026-12-15T02:00:00Z', linked_by: 'มานะ สองทาง', reason: 'added_by_customer', unlinked_at: null, unlinked_by: null, unlink_reason: null },
    { kind: 'line', value: 'Uboth…th-a', linked_at: '2026-11-01T02:00:00Z', linked_by: null, reason: 'backfill', unlinked_at: null, unlinked_by: null, unlink_reason: null },
  ] };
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
const dups = (page: Page) => page.getByTestId('member-duplicates');
const pair = (page: Page, name: string) => dups(page).getByTestId('dup-pair').filter({ hasText: name });

test('accounts that may be the same person are listed with the reason and what is in each', async ({ page }) => {
  await open(page, shop());
  await expect(dups(page)).toContainText('บัญชีที่อาจซ้ำ (2)');
  await expect(pair(page, 'สมชาย LINE')).toContainText('เบอร์โทรเดียวกัน');
  await expect(pair(page, 'สมชาย LINE')).toContainText('ยังไม่มีข้อมูล');
  await expect(pair(page, 'ลูกค้า ประจำ')).toContainText('มีออเดอร์');
  await expect(pair(page, 'ลูกค้า ประจำ')).toContainText('มีแต้ม');
});

test('merging an e-mail duplicate into the LINE account: the LINE account stays, the e-mail moves, the temporary password is shown', async ({ page }) => {
  const fake = shop(); await open(page, fake);
  await pair(page, 'สมชาย LINE').getByRole('button', { name: 'รวมบัญชี' }).click();
  await expect(dialog(page)).toContainText('ทำย้อนกลับจากหน้าจอไม่ได้');
  await expect(dialog(page).getByLabel(/เก็บ สมชาย LINE/)).toBeChecked();             // default: the LINE account stays when neither has history
  await dialog(page).getByRole('button', { name: 'รวมบัญชี', exact: true }).click();
  await expect(dialog(page)).toContainText('Mrg5Tp8Kx2');
  expect(fake.acc.mergeCalls).toEqual([{ action: 'merge', main_id: 'line-a', dup_id: 'mail-a' }]);
  await dialog(page).locator('.modal-f').getByRole('button', { name: 'ปิด' }).click();
  await expect(pair(page, 'สมชาย LINE')).toHaveCount(0);
});

test('the account with history always stays; the other side is the one closed', async ({ page }) => {
  const fake = shop(); await open(page, fake);
  await pair(page, 'ลูกค้า ประจำ').getByRole('button', { name: 'รวมบัญชี' }).click();
  await expect(dialog(page).getByLabel(/เก็บ ลูกค้า ประจำ/)).toBeChecked();
  await expect(dialog(page).getByLabel(/เก็บ ลูกค้า อีเมลใหม่/)).toBeDisabled();
  await dialog(page).getByRole('button', { name: 'รวมบัญชี', exact: true }).click();
  expect(fake.acc.mergeCalls).toEqual([{ action: 'merge', main_id: 'buyer', dup_id: 'mail-b' }]);
});

test('a refusal from the server is shown in Thai and nothing else happens', async ({ page }) => {
  const fake = shop(); fake.acc.mergeMode = 'both_line'; await open(page, fake);
  await pair(page, 'สมชาย LINE').getByRole('button', { name: 'รวมบัญชี' }).click();
  await dialog(page).getByRole('button', { name: 'รวมบัญชี', exact: true }).click();
  await expect(dialog(page)).toContainText('ทั้งสองบัญชีมี LINE');
  await expect(pair(page, 'สมชาย LINE')).toBeVisible();
});

test('the sign-in history of a member: e-mail added by the member, LINE from before', async ({ page }) => {
  await open(page, shop());
  await row(page, 'มานะ สองทาง').getByRole('button', { name: 'ประวัติการเข้า' }).click();
  await expect(dialog(page)).toContainText('mana@mail.test');
  await expect(dialog(page)).toContainText('เพิ่มเอง');
  await expect(dialog(page)).toContainText('ข้อมูลเดิม');
  await expect(dialog(page)).toContainText('Uboth…th-a');
});

test('a LINE member who added an e-mail sign-in can get a temporary password; a LINE-only member cannot', async ({ page }) => {
  const fake = shop(); await open(page, fake);
  await expect(row(page, 'สมชาย LINE').getByRole('button', { name: 'ตั้งรหัสผ่านชั่วคราว' })).toHaveCount(0);
  await row(page, 'มานะ สองทาง').getByRole('button', { name: 'ตั้งรหัสผ่านชั่วคราว' }).click();
  await dialog(page).getByRole('button', { name: 'ตั้งรหัสผ่านชั่วคราว' }).click();
  await expect(dialog(page)).toContainText('Tmp4Ab7Cd9');
  expect(fake.acc.resetCalls).toEqual([{ action: 'reset_password', profile_id: 'both-a' }]);
});

test('an old database (before round 2): no duplicate panel and no history button, the page works as before', async ({ page }) => {
  const fake = shop(); fake.acc.identitiesInstalled = false; await open(page, fake);
  await expect(row(page, 'สมชาย LINE')).toBeVisible();
  await expect(dups(page)).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'ประวัติการเข้า' })).toHaveCount(0);
});
