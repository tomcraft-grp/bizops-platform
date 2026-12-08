// Activity log → All activity (phase 2, owner 2026-12-08): the server's histories in one list, with filters, pages, CSV, Thai; sign-outs are recorded.
// Against the fake backend (tests/shop-e2e/fakeActivity.ts mirrors activity_feed / activity_note; the real ones are tested by supabase/tests/activity_log.sql).
import AxeBuilder from '@axe-core/playwright';
import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { FakeShop } from './fakeBackend';
import type { FActivity } from './fakeActivity';

test.use({ viewport: { width: 1440, height: 900 }, locale: 'en-US' });

const ago = (min: number) => new Date(Date.now() - min * 60e3).toISOString();
const SEED: FActivity[] = [
  { src: 'settings', id: 3, at: ago(5), actor: 'p-ake', who: 'AKE', entity: 'shop_settings', entity_id: null, action: 'settings.update', detail: { changes: { shipping_fee: { old: 0, new: 40 }, shop_open: { old: true, new: false } } } },
  { src: 'products', id: 9, at: ago(30), actor: 'p-ake', who: 'AKE', entity: 'sku', entity_id: 'FG-000147', action: 'product.change', detail: { changes: { selling_price: { old: 280, new: 300 } } } },
  { src: 'orders', id: 41, at: ago(60), actor: 'p-oil', who: 'ท่านออย', entity: 'order', entity_id: 'o-41', ref: 'ORD-000041', action: 'order.status', detail: { from: 'new', to: 'confirmed', note: null } },
  { src: 'access', id: 7, at: ago(90), actor: 'p-oil', who: 'ท่านออย', entity: 'user', entity_id: null, action: 'access.logout', detail: {} },
];

async function open(page: Page, opts: { role?: 'SUPER_ADMIN' | 'ADMIN'; lang?: 'en' | 'th'; items?: FActivity[]; installed?: boolean; hash?: string } = {}) {
  const fake = new FakeShop(); fake.profile.role = opts.role ?? 'SUPER_ADMIN'; fake.profile.display_name = 'Staff';
  fake.act.items = opts.items ?? SEED; fake.act.installed = opts.installed ?? true;
  await fake.install(page);
  await page.addInitScript((l) => { try { localStorage.setItem('bizops.lang', l); } catch { /* ignore */ } }, opts.lang ?? 'en');
  await page.goto('/#' + (opts.hash ?? '/activity'));
  return fake;
}
const rows = (page: Page) => page.getByTestId('act-row');

test('the owner opens Activity log on All activity: who, what, the record and the old → new values, newest first', async ({ page }) => {
  await open(page);
  await expect(page.getByRole('tab', { name: 'All activity' })).toHaveAttribute('aria-selected', 'true');
  await expect(rows(page)).toHaveCount(4);
  const first = rows(page).nth(0);
  await expect(first).toContainText('AKE'); await expect(first).toContainText('Changed settings'); await expect(first).toContainText('Online shop');
  await expect(first).toContainText('Shipping fee'); await expect(first.locator('s').first()).toHaveText('0'); await expect(first).toContainText('40');
  await expect(first).toContainText('Shop open'); await expect(first).toContainText('Off');
  await expect(rows(page).nth(1)).toContainText('Selling price'); await expect(rows(page).nth(1)).toContainText('FG-000147');
  await expect(rows(page).nth(2)).toContainText('ORD-000041'); await expect(rows(page).nth(2)).toContainText('confirmed');
  await expect(rows(page).nth(3)).toContainText('Signed out');
});

test('filters: source, person and text go to the server; the period is checked before asking', async ({ page }) => {
  const fake = await open(page);
  await expect(rows(page)).toHaveCount(4);
  await page.getByTestId('act-source').selectOption('settings');
  await expect(rows(page)).toHaveCount(1);
  expect(fake.act.calls.at(-1)!.p_source).toBe('settings');
  await page.getByTestId('act-source').selectOption('');
  await page.getByTestId('act-person').selectOption({ label: 'ท่านออย' });
  await expect(rows(page)).toHaveCount(2);
  expect(fake.act.calls.at(-1)!.p_actor).toBe('p-oil');
  await page.getByTestId('act-person').selectOption('');
  await page.getByTestId('act-q').fill('ORD-000041');
  await expect(rows(page)).toHaveCount(1);
  expect(fake.act.calls.at(-1)!.p_q).toBe('ORD-000041');
  // more than a year: said on the page, nothing asked
  const n = fake.act.calls.length;
  await page.getByTestId('act-from').fill('2024-01-01');
  await expect(page.getByText('At most one year at a time.')).toBeVisible();
  expect(fake.act.calls.length).toBe(n);
});

test('a long period comes in pages of 100: Show more adds the next page, nothing twice; CSV has every loaded row', async ({ page }) => {
  const many: FActivity[] = Array.from({ length: 130 }, (_, i) => ({ src: 'orders', id: i + 1, at: ago(i + 1), actor: 'p-ake', who: 'AKE', entity: 'order', entity_id: `o-${i + 1}`, ref: `ORD-${String(i + 1).padStart(6, '0')}`, action: 'order.place', detail: {} }));
  await open(page, { items: many });
  await expect(rows(page)).toHaveCount(100);
  await page.getByTestId('act-more').click();
  await expect(rows(page)).toHaveCount(130);
  await expect(page.getByTestId('act-more')).toHaveCount(0);
  const refs = await rows(page).locator('td:nth-child(4)').allTextContents();
  expect(new Set(refs).size).toBe(130);
  const [dl] = await Promise.all([page.waitForEvent('download'), page.getByTestId('report-csv').click()]);
  expect(dl.suggestedFilename()).toMatch(/^activity-log-\d{4}-\d{2}-\d{2}\.csv$/);
  const lines = readFileSync((await dl.path())!, 'utf8').split('\r\n');
  expect(lines[0]).toBe('﻿Time,Who,Source,What,Item,Details');
  expect(lines.length).toBe(131);
});

test('signing out is recorded, and the sign-out still happens', async ({ page }) => {
  const fake = await open(page, { hash: '/reports' });
  await page.locator('.user-chip').click();
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page).toHaveURL(/#\/login/);
  expect(fake.act.notes).toEqual(['logout']);
});

test('signing out works even before the database has the activity log', async ({ page }) => {
  await open(page, { hash: '/reports', installed: false });
  await page.locator('.user-chip').click();
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page).toHaveURL(/#\/login/);
});

test('a database without the migration says so; the other tabs still work', async ({ page }) => {
  await open(page, { installed: false });
  await expect(page.getByText('The activity log part of the database is not installed yet.')).toBeVisible();
  await page.getByRole('tab', { name: 'On this computer' }).click();
  await expect(page.locator('.content table')).toBeVisible();
});

test('a manager (ADMIN) reads All activity too', async ({ page }) => {
  await open(page, { role: 'ADMIN' });
  await expect(page.getByRole('tab', { name: 'All activity' })).toHaveAttribute('aria-selected', 'true');
  await expect(rows(page)).toHaveCount(4);
});

test('in Thai, light and dark: words in Thai, names as written; axe finds nothing serious', async ({ page }) => {
  await open(page, { lang: 'th' });
  await expect(page.getByRole('tab', { name: 'ทั้งระบบ' })).toBeVisible();
  const first = rows(page).nth(0);
  await expect(first).toContainText('เปลี่ยนการตั้งค่า'); await expect(first).toContainText('ค่าส่ง'); await expect(first).toContainText('ปิด');
  await expect(rows(page).nth(2)).toContainText('ท่านออย');
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    const r = await new AxeBuilder({ page }).include('.content').analyze();
    expect(r.violations.filter((v) => v.impact === 'critical' || v.impact === 'serious'), scheme).toEqual([]);
  }
});
