// Phase 1 of separating Reports / Activity log / Settings (owner 2026-12-08): Reports opens on "All reports" (links to every report where it lives),
// reports print and export to CSV, the delivery logs left Settings and the device audit log left Team & access for the new Activity log page.
// Against the fake backend: no database change in this phase.
import AxeBuilder from '@axe-core/playwright';
import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { FakeShop } from './fakeBackend';

test.use({ viewport: { width: 1440, height: 900 }, locale: 'en-US' });

async function open(page: Page, hash: string, role: 'SUPER_ADMIN' | 'ADMIN' = 'SUPER_ADMIN', lang: 'en' | 'th' = 'en') {
  const fake = new FakeShop(); fake.profile.role = role; fake.profile.display_name = 'Staff';
  await fake.install(page);
  await page.addInitScript((l) => {
    try { localStorage.setItem('bizops.lang', l); } catch { /* ignore */ }
    (window as unknown as { __printed: number }).__printed = 0;
    window.print = () => { (window as unknown as { __printed: number }).__printed++; };
  }, lang);
  await page.goto('/#' + hash);
  return fake;
}
const csvOf = async (page: Page, click: () => Promise<void>) => {
  const [dl] = await Promise.all([page.waitForEvent('download'), click()]);
  return { name: dl.suggestedFilename(), text: readFileSync((await dl.path())!, 'utf8') };
};
const nav = (page: Page) => page.locator('.sidebar');

test.describe('Reports', () => {
  test('opens on All reports: every report grouped by question, each a link to where it lives', async ({ page }) => {
    await open(page, '/reports');
    const hub = page.getByTestId('report-hub');
    await expect(hub).toBeVisible();
    for (const g of ['Sales', 'Money', 'Who owes what', 'Stock']) await expect(hub.getByRole('heading', { name: g })).toBeVisible();
    await expect(hub.getByTestId('report-link')).toHaveCount(17);
    await expect(page.getByRole('tab', { name: 'All reports' })).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByTestId('report-print')).toHaveCount(0);       // nothing to print on the list itself
    // a report of this page: the tab opens and the address says which
    await hub.getByRole('link', { name: /Receivables aging/ }).click();
    await expect(page).toHaveURL(/#\/reports\?tab=ar$/);
    await expect(page.getByRole('tab', { name: 'Receivables aging' })).toHaveAttribute('aria-selected', 'true');
    // a report of another page: Accounting opens on that statement
    await page.getByRole('tab', { name: 'All reports' }).click();
    await page.getByTestId('report-hub').getByRole('link', { name: /Profit & loss/ }).click();
    await expect(page).toHaveURL(/#\/accounting\?tab=pl$/);
    await expect(page.getByRole('tab', { name: 'Profit & loss' })).toHaveAttribute('aria-selected', 'true');
  });

  test('Print / PDF opens the print dialog; CSV saves what the report shows (statements from the screen, paged tables from their data)', async ({ page }) => {
    await open(page, '/accounting?tab=pl');
    await page.getByTestId('report-print').click();
    expect(await page.evaluate(() => (window as unknown as { __printed: number }).__printed)).toBe(1);
    const pl = await csvOf(page, () => page.getByTestId('report-csv').click());
    expect(pl.name).toMatch(/^profit-loss-\d{4}-\d{2}-\d{2}\.csv$/);
    expect(pl.text.charCodeAt(0)).toBe(0xfeff);                                     // Excel reads Thai right
    expect(pl.text).toContain('Line (by financial-statement line mapping)');
    expect(pl.text).toContain('Net profit');
    await page.goto('/#/accounting?tab=bs');
    const bs = await csvOf(page, () => page.getByTestId('report-csv').click());
    for (const part of ['Assets', 'Liabilities', 'Equity']) expect(bs.text).toContain(part);
    await page.goto('/#/reports?tab=ar');
    const ar = await csvOf(page, () => page.getByTestId('report-csv').click());
    const head = ar.text.split('\r\n')[0];
    expect(head.startsWith('﻿Customer,')).toBe(true); expect(head.endsWith(',Total')).toBe(true);
    expect(ar.text.split('\r\n').at(-1)!.startsWith('Total,')).toBe(true);           // the total row, as on screen
  });

  test('a link to a tab the role may not open falls back to the first tab', async ({ page }) => {
    await open(page, '/reports?tab=nonsense');
    await expect(page.getByTestId('report-hub')).toBeVisible();
  });

  test('in Thai: the list and the buttons; axe finds nothing serious', async ({ page }) => {
    await open(page, '/reports', 'SUPER_ADMIN', 'th');
    await expect(page.getByRole('tab', { name: 'รายงานทั้งหมด' })).toBeVisible();
    await expect(page.getByTestId('report-hub')).toContainText('งบกำไรขาดทุน');
    await expect(page.getByTestId('report-hub')).toContainText('ลูกหนี้และเจ้าหนี้');
    const r = await new AxeBuilder({ page }).include('.content').analyze();
    expect(r.violations.filter((v) => v.impact === 'critical' || v.impact === 'serious')).toEqual([]);
    await page.goto('/#/reports?tab=sales');
    await expect(page.getByTestId('report-print')).toContainText('พิมพ์ / PDF');
  });
});

test.describe('Activity log', () => {
  test('the owner: in the menu under the admin group, the delivery logs and this computer\'s audit trail; Settings and Team & access link to it', async ({ page }) => {
    const fake = await open(page, '/settings');
    fake.ln.outbox = [{ id: 'ob-1', event: 'order_new', order_id: 'o1', order_no: 'ORD-000041', target_type: 'group', status: 'sent', attempts: 1, last_error: null, created_at: '2026-12-07T07:00:00Z', sent_at: '2026-12-07T07:00:05Z', next_attempt_at: '2026-12-07T07:00:00Z' }] as never;
    await expect(page.getByTestId('line-log-link')).toBeVisible();
    await expect(page.getByTestId('tg-log-link')).toBeVisible();
    await expect(page.getByTestId('line-log')).toHaveCount(0);
    await nav(page).getByRole('link', { name: 'Activity log' }).click();
    await expect(page.getByRole('tab', { name: 'All activity' })).toHaveAttribute('aria-selected', 'true');   // phase 2: the server list comes first
    await page.getByRole('tab', { name: 'Notification deliveries' }).click();
    await expect(page.getByTestId('line-log')).toContainText('ORD-000041');
    await page.getByRole('tab', { name: 'Telegram' }).click();
    await expect(page).toHaveURL(/tab=deliveries&ch=telegram/);
    await expect(page.getByTestId('tg-log')).toBeVisible();
    await page.getByRole('tab', { name: 'On this computer' }).click();
    await expect(page.locator('.content table')).toBeVisible();
    // Team & access: the Audit log tab is gone, a link says where it went
    await page.goto('/#/team');
    await expect(page.getByRole('tab', { name: 'Audit log' })).toHaveCount(0);
    await page.getByTestId('team-audit-moved').getByRole('link', { name: 'Open Activity log' }).click();
    await expect(page).toHaveURL(/#\/activity\?tab=device$/);
    await expect(page.getByRole('tab', { name: 'On this computer' })).toHaveAttribute('aria-selected', 'true');
  });

  test('a manager (team:view, no settings:view) sees All activity and this computer\'s log; the delivery logs stay with Settings people', async ({ page }) => {
    await open(page, '/activity?tab=deliveries', 'ADMIN');
    await expect(page.getByTestId('activity-page')).toBeVisible();
    await expect(page.getByRole('tab', { name: 'Notification deliveries' })).toHaveCount(0);
    await expect(page.getByTestId('line-log')).toHaveCount(0);
    await expect(page.getByRole('tab', { name: 'All activity' })).toHaveAttribute('aria-selected', 'true');
    await page.getByRole('tab', { name: 'On this computer' }).click();
    await expect(page.locator('.content table')).toBeVisible();
    await expect(nav(page).getByRole('link', { name: 'Activity log' })).toBeVisible();
    await expect(nav(page).getByRole('link', { name: 'Settings' })).toHaveCount(0);
  });

  test('in Thai, light and dark: axe finds nothing serious', async ({ page }) => {
    await open(page, '/activity', 'SUPER_ADMIN', 'th');
    await expect(page.getByRole('heading', { name: 'บันทึกกิจกรรม' })).toBeVisible();
    await expect(page.getByRole('tab', { name: 'การส่งแจ้งเตือน' })).toBeVisible();
    for (const scheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      const r = await new AxeBuilder({ page }).include('.content').analyze();
      expect(r.violations.filter((v) => v.impact === 'critical' || v.impact === 'serious'), scheme).toEqual([]);
    }
  });
});
