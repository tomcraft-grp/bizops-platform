// Back office → Members: the table columns stay readable. A phone number never breaks over two lines, and "Signed up" is a short date (dd/mm/yyyy).
// Against the fake backend: this proves the SCREEN only.
import { expect, test, type Page } from '@playwright/test';
import { FakeShop } from './fakeBackend';

const SHOTS = process.env.SHOP_SHOTS ?? 'test-results/shop';
const member = (id: string, name: string, access: 'pending' | 'approved', line: boolean) =>
  ({ id, display_name: name, phone: '0812345678', status: 'active' as const, created_at: '2026-12-15T14:16:27Z', pdpa_consent_at: '2026-12-15T14:17:00Z', role: 'USER' as const,
     shop_access: access, line_user_id: line ? `U${id}` : null, email: line ? `line_u${id}@line.invalid` : `${id}@mail.test` });

async function open(page: Page) {
  const f = new FakeShop(); f.profile.role = 'SUPER_ADMIN'; f.profile.display_name = 'Staff';
  f.members = [member('new-line', 'น้องใหม่ LINE', 'pending', true), member('new-mail', 'มานี อีเมลยาวมากกว่าปกติ', 'pending', false), member('old-1', 'สมชาย เก่า', 'approved', true)];
  f.acc.channels = { 'new-mail': { source: 'instagram', campaign: 'summer2026', via: 'email', backfilled: false } };
  f.visibility = { total: 20, choices: [{ id: 'g-pod', code: 'POD', name_th: 'พอด', name_en: 'POD', is_group: true, parent_id: null, on_sale: 12 }], members: {} };
  await f.install(page);
  await page.addInitScript(() => { try { localStorage.setItem('bizops.lang', 'th'); } catch { /* ignore */ } });
  await page.goto('/#/members');
  await expect(page.getByRole('heading', { name: 'สมาชิก', exact: true })).toBeVisible();
  await page.getByTestId('member-access-filter').selectOption('');
  return f;
}

for (const width of [1280, 1440]) {
  test(`at ${width} px the phone stays on one line and "signed up" is a short date`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await open(page);
    const row = page.getByRole('row', { name: /น้องใหม่ LINE/ });
    const phone = row.getByText('081-234-5678', { exact: true });
    await expect(phone).toBeVisible();
    const lineHeight = await phone.evaluate((el) => parseFloat(getComputedStyle(el).lineHeight) || 20);
    expect((await phone.boundingBox())!.height).toBeLessThan(lineHeight * 1.5);
    // 2026-12-15 14:16 UTC = 15/12/2026 in Bangkok; no time of day in the table
    await expect(row).toContainText('15/12/2026');
    await expect(row).not.toContainText('21:16');
    // a short name is not squeezed onto two lines, and the waiting badge, Approve and Refuse sit on one line
    const name = row.getByText('น้องใหม่ LINE', { exact: true });
    expect((await name.boundingBox())!.height).toBeLessThan(lineHeight * 1.5);
    const top = async (t: string) => (await row.getByText(t, { exact: true }).boundingBox())!.y;
    expect(Math.abs((await top('อนุมัติ')) - (await top('รออนุมัติ')))).toBeLessThan(8);
    expect(Math.abs((await top('ปฏิเสธ')) - (await top('อนุมัติ')))).toBeLessThan(8);
    // Approve and Refuse (the main work of this page) are in view without scrolling sideways
    const box = (await page.locator('.table-wrap').first().boundingBox())!;
    for (const b of ['อนุมัติ', 'ปฏิเสธ']) { const r = (await row.getByRole('button', { name: b, exact: true }).boundingBox())!; expect(r.x + r.width).toBeLessThanOrEqual(box.x + box.width); }
    await page.screenshot({ path: `${SHOTS}/members-columns-${width}.png`, fullPage: true });
  });
}
