import { expect } from '@playwright/test';
import type { Page } from '@playwright/test';
import { FakeShop } from '../shop-e2e/fakeBackend';

export const NOW = new Date('2026-11-13T10:30:00+07:00');

/** Open the app with a pinned clock (deterministic seed) and wait until the demo data is ready.
 *  The app needs a signed-in account since login arrived (2026-11-14): the shop suite's fake Supabase signs in an owner (SUPER_ADMIN) and
 *  answers the server calls; the business itself is still the deterministic demo seed (VITE_DEMO_SEED=1) in this browser. */
export async function openApp(page: Page, hash = '/') {
  const fake = new FakeShop(); fake.profile.role = 'SUPER_ADMIN'; fake.profile.display_name = 'Owner';
  await fake.install(page);
  await page.clock.setFixedTime(NOW);
  await page.goto('/#' + hash);
  await page.waitForSelector('.app .content, .standalone', { timeout: 40_000 });
}
export const go = async (page: Page, hash: string) => { await page.evaluate((h) => { location.hash = '#' + h; }, hash); await page.waitForTimeout(250); };
export const heading = (page: Page) => page.locator('.content h1');
export async function switchUser(page: Page, name: string) {
  await page.locator('.user-chip').click();
  await page.locator('.popover .menu-item', { hasText: name }).click();
  await expect(page.locator('.user-chip')).toContainText(name.split(' ')[0]);
}
export const toast = (page: Page, text?: string | RegExp) => (text ? page.locator('.toast', { hasText: text }).first() : page.locator('.toast').first());
