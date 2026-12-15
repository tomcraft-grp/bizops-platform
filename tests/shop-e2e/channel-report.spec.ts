// Multi-channel round 3 (docs/multichannel.md): Reports → Sales by channel. Against the fake backend: the fake answers shop_channel_report with fixed
// numbers (fakeAccounts.ts); the real counting is proved by supabase/tests/channel_report.sql. This proves the SCREEN: rows, rates, campaigns, CSV, Thai.
import AxeBuilder from '@axe-core/playwright';
import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { FakeShop } from './fakeBackend';

test.use({ viewport: { width: 1440, height: 900 }, locale: 'en-US' });

const bkkToday = () => new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 10);
const shift = (day: string, n: number) => new Date(Date.parse(day + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);

async function open(page: Page, hash: string, setup?: (f: FakeShop) => void, lang: 'en' | 'th' = 'en') {
  const fake = new FakeShop(); fake.profile.role = 'SUPER_ADMIN'; fake.profile.display_name = 'Staff';
  setup?.(fake);
  await fake.install(page);
  await page.addInitScript((l) => { try { localStorage.setItem('bizops.lang', l); } catch { /* ignore */ } }, lang);
  await page.goto('/#' + hash);
  return fake;
}

test.describe('Sales by channel', () => {
  test('All reports links to it under Sales, and the tab opens it', async ({ page }) => {
    await open(page, '/reports');
    const link = page.getByTestId('report-hub').getByRole('link', { name: /Sales by channel/ });
    await expect(link).toBeVisible();
    await link.click();
    await expect(page).toHaveURL(/#\/reports\?tab=channels$/);
    await expect(page.getByRole('tab', { name: 'Sales by channel' })).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByTestId('channel-report')).toBeVisible();
  });

  test('one line per channel with its rates, the total last; the last 30 Bangkok days by default', async ({ page }) => {
    const fake = await open(page, '/reports?tab=channels');
    const rows = page.getByTestId('channel-row');
    await expect(rows).toHaveCount(3);
    await expect(rows.nth(0)).toContainText('Instagram');
    for (const v of ['฿2,400', '฿600.00', '37.5%', '133.3%']) await expect(rows.nth(0)).toContainText(v);
    await expect(rows.nth(1)).toContainText('Before channel tracking');
    await expect(rows.nth(2)).toContainText('Facebook');
    await expect(rows.nth(2)).toContainText('—');                          // no orders: no average order, no order rate
    const total = page.getByTestId('channel-total');
    await expect(total).toContainText('All channels');
    await expect(total).toContainText('฿3,000');
    expect(fake.acc.channelCalls[0]).toEqual({ from: shift(bkkToday(), -29), to: bkkToday() });
  });

  test('"By campaign" adds the campaign lines under their channel', async ({ page }) => {
    await open(page, '/reports?tab=channels');
    await page.getByTestId('channel-by-campaign').check();
    const rows = page.getByTestId('channel-row');
    await expect(rows).toHaveCount(5);
    await expect(rows.nth(1)).toHaveAttribute('data-level', 'campaign');
    await expect(rows.nth(1)).toContainText('summer');
    await expect(rows.nth(2)).toContainText('(no campaign)');
    await expect(rows.nth(3)).toHaveAttribute('data-level', 'source');
    // a channel whose only campaign line would be "(no campaign)" shows no second line with the same numbers
    await expect(rows.nth(4)).toHaveAttribute('data-level', 'source');
  });

  test('the period buttons and dates ask the server again; an empty period says so', async ({ page }) => {
    const first = shift(bkkToday(), -29);
    const fake = await open(page, '/reports?tab=channels', (f) => { f.acc.channelEmptyFrom = bkkToday().slice(0, 8) + '01'; });
    await expect(page.getByTestId('channel-row')).toHaveCount(3);
    await page.getByRole('button', { name: 'This month' }).click();
    await expect(page.getByTestId('channel-empty')).toContainText('No visits, sign-ups or orders in this period.');
    await expect(page.getByTestId('report-csv')).toHaveCount(0);
    expect(fake.acc.channelCalls.at(-1)).toEqual({ from: bkkToday().slice(0, 8) + '01', to: bkkToday() });
    await page.getByTestId('channel-from').fill(first);
    await expect(page.getByTestId('channel-row')).toHaveCount(3);
    await page.getByRole('button', { name: 'Last month' }).click();
    await expect.poll(() => fake.acc.channelCalls.at(-1)?.from.slice(8)).toBe('01');
    expect(fake.acc.channelCalls.at(-1)!.to < bkkToday().slice(0, 8) + '01').toBe(true);
  });

  test('CSV: a header and the lines on screen', async ({ page }) => {
    await open(page, '/reports?tab=channels');
    await expect(page.getByTestId('channel-row')).toHaveCount(3);
    const [dl] = await Promise.all([page.waitForEvent('download'), page.getByTestId('report-csv').click()]);
    expect(dl.suggestedFilename()).toMatch(/^sales-by-channel-\d{4}-\d{2}-\d{2}\.csv$/);
    const lines = readFileSync((await dl.path())!, 'utf8').replace(/^﻿/, '').trim().split(/\r?\n/);
    expect(lines).toHaveLength(5);
    expect(lines[0]).toContain('Channel,Campaign,Landings,Sign-ups,Approved,Orders,Revenue');
    expect(lines[1]).toContain('Instagram');
    expect(lines[4]).toContain('All channels');
  });

  test('Thai', async ({ page }) => {
    await open(page, '/reports?tab=channels', undefined, 'th');
    await expect(page.getByRole('tab', { name: 'ยอดขายตามช่องทาง' })).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByTestId('channel-total')).toContainText('ทุกช่องทาง');
    await expect(page.getByTestId('channel-row').nth(1)).toContainText('ก่อนเริ่มเก็บช่องทาง');
    await expect(page.getByTestId('channel-report').locator('th').first()).toHaveText('ช่องทาง');
    await expect(page.getByRole('button', { name: 'เดือนนี้' })).toBeVisible();
  });

  test('a database without the update shows a note, not an error', async ({ page }) => {
    await open(page, '/reports?tab=channels', (f) => { f.acc.channelReportInstalled = false; });
    await expect(page.getByTestId('channel-report')).toContainText('needs a database update');
    await expect(page.getByTestId('channel-row')).toHaveCount(0);
  });

  test('no serious accessibility problems', async ({ page }) => {
    await open(page, '/reports?tab=channels');
    await page.getByTestId('channel-by-campaign').check();
    await expect(page.getByTestId('channel-row')).toHaveCount(5);
    const r = await new AxeBuilder({ page }).include('.content').analyze();
    expect(r.violations.filter((v) => v.impact === 'critical' || v.impact === 'serious')).toEqual([]);
  });
});
