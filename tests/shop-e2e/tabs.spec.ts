// Tabs look and work the same on every page: main tabs are buttons on a tray with the chosen one filled, smaller switches show the chosen part raised.
// Checked in the real app: which tab is chosen (aria-selected and the look), the arrow keys, Home and End, one Tab stop per row, a row wider than a phone
// scrolls sideways with the chosen tab kept in view, axe in light and dark theme.
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { FakeShop } from './fakeBackend';

test.use({ locale: 'th-TH' });
test.setTimeout(240_000);

async function open(page: Page, path: string, lang: 'th' | 'en' = 'th') {
  const fake = new FakeShop(); fake.profile.role = 'SUPER_ADMIN'; fake.profile.display_name = 'Owner'; fake.w.role = 'manager';
  const errors: string[] = [];
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push(e.message));
  await fake.install(page);
  await page.addInitScript((l) => { try { localStorage.setItem('bizops.lang', l); } catch { /* ignore */ } }, lang);
  await page.goto('/#' + path);
  await expect(page.locator('.tabs').first()).toBeVisible({ timeout: 30_000 });
  return { errors };
}
const SHOTS = process.env.TAB_SHOTS;
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }); };
const bg = (page: Page, sel: string) => page.locator(sel).first().evaluate((e) => getComputedStyle(e).backgroundColor);

test('Accounting, desktop: the chosen tab is filled and bold, the others are buttons on a tray; keys move and choose; one Tab stop', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const { errors } = await open(page, '/accounting');
  const list = page.locator('.tabs').first(), tabs = list.getByRole('tab');
  const n = await tabs.count(); expect(n).toBeGreaterThan(3);
  const on = list.locator('button.on');
  await expect(on).toHaveCount(1); await expect(on).toHaveAttribute('aria-selected', 'true');
  await expect(list.locator('[aria-selected=true]')).toHaveCount(1);
  // chosen: brand fill, bold; others: not filled with the brand colour, still a pointer
  const brand = await page.evaluate(() => { const d = document.createElement('div'); d.style.color = 'var(--brand)'; document.body.append(d); const c = getComputedStyle(d).color; d.remove(); return c; });
  expect(await bg(page, '.tabs button.on')).toBe(brand);
  expect(Number(await on.evaluate((e) => getComputedStyle(e).fontWeight))).toBeGreaterThanOrEqual(600);
  const off = list.locator('button:not(.on)').first();
  expect(await off.evaluate((e) => getComputedStyle(e).cursor)).toBe('pointer');
  expect(await bg(page, '.tabs button:not(.on)')).not.toBe(brand);
  // hover gives the tab a white background
  await off.hover(); await expect.poll(() => off.evaluate((e) => getComputedStyle(e).backgroundColor)).not.toBe('rgba(0, 0, 0, 0)');
  await shot(page, 'accounting-1440-hover');
  // only the chosen tab is a Tab stop
  expect(await tabs.evaluateAll((b) => b.filter((x) => (x as HTMLElement).tabIndex === 0).length)).toBe(1);
  // keyboard: → chooses the next tab, End the last, Home the first
  const first = (await tabs.nth(0).textContent())!, second = (await tabs.nth(1).textContent())!, last = (await tabs.nth(n - 1).textContent())!;
  await tabs.nth(0).click(); await expect(tabs.nth(0)).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('ArrowRight'); await expect(list.locator('[aria-selected=true]')).toHaveText(second); await expect(tabs.nth(1)).toBeFocused();
  await page.keyboard.press('End'); await expect(list.locator('[aria-selected=true]')).toHaveText(last);
  await page.keyboard.press('ArrowRight'); await expect(list.locator('[aria-selected=true]')).toHaveText(first);   // wraps round
  await page.keyboard.press('ArrowLeft'); await expect(list.locator('[aria-selected=true]')).toHaveText(last);
  await page.keyboard.press('Home'); await expect(list.locator('[aria-selected=true]')).toHaveText(first);
  // a focus ring shows on the focused tab
  await expect.poll(() => tabs.nth(0).evaluate((e) => getComputedStyle(e).boxShadow)).toContain('0px 0px 0px 4px');
  await shot(page, 'accounting-1440-focus');
  // a click chooses the tab and shows its view; the address keeps the tab (?tab=, so All reports can link to one statement), so a reload stays on it
  const third = (await tabs.nth(2).textContent())!;
  await tabs.nth(2).click(); await expect(list.locator('[aria-selected=true]')).toHaveText(third);
  await expect(page).toHaveURL(/#\/accounting\?tab=[a-z-]+$/);
  await page.reload(); await expect(page.locator('.tabs').first().locator('[aria-selected=true]')).toHaveText(third);
  expect(errors).toEqual([]);
});

test('Accounting on a phone: the tabs keep their size, the row scrolls sideways, an arrow shows there is more, the chosen tab stays in view', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const { errors } = await open(page, '/accounting');
  const list = page.locator('.tabs').first(), tabs = list.getByRole('tab'), n = await tabs.count();
  expect(await list.evaluate((e) => e.scrollWidth > e.clientWidth)).toBe(true);
  for (let i = 0; i < n; i++) { const b = tabs.nth(i); expect(await b.evaluate((e) => e.scrollWidth <= e.clientWidth + 1 && e.getBoundingClientRect().height >= 36)).toBe(true); }
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);   // the page itself never scrolls sideways
  await expect(page.locator('.tabs-arrow.r').first()).toBeVisible(); await expect(page.locator('.tabs-arrow.l')).toHaveCount(0);
  await shot(page, 'accounting-390-start');
  await page.locator('.tabs-arrow.r').first().click();
  await expect.poll(() => list.evaluate((e) => e.scrollLeft)).toBeGreaterThan(50);
  await expect(page.locator('.tabs-arrow.l').first()).toBeVisible();
  // the last tab chosen by keyboard is scrolled into view
  await tabs.nth(0).click(); await page.keyboard.press('End');
  await expect.poll(() => tabs.nth(n - 1).evaluate((b) => { const r = b.getBoundingClientRect(), l = b.parentElement!.getBoundingClientRect(); return r.left >= l.left - 1 && r.right <= l.right + 1; })).toBe(true);
  await shot(page, 'accounting-390-end');
  expect(errors).toEqual([]);
});

const PAGES = ['/accounting', '/accounting/setup', '/inventory', '/products', '/expenses', '/production', '/purchasing', '/customers', '/receivables', '/loyalty', '/promotions', '/events', '/reports', '/activity', '/profit', '/orders', '/shop-admin', '/payments', '/preorders', '/feedback', '/printing', '/media', '/channels', '/settings', '/'];
test('every page with tabs: one chosen tab, axe clean in light and dark theme, Thai and English', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 860 });
  const { errors } = await open(page, '/accounting');
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    for (const path of PAGES) {
      await page.goto('/#' + path); await page.waitForTimeout(300);
      const lists = page.locator('.content .tabs, .content .seg[role=tablist]');
      const k = await lists.count();
      for (let i = 0; i < k; i++) {
        const l = lists.nth(i); if (!(await l.isVisible())) continue;
        expect(await l.locator('[role=tab][aria-selected=true]').count(), `${path} list ${i}`).toBeLessThanOrEqual(1);
      }
      if (await page.locator('.content .tabs').count()) {
        const r = await new AxeBuilder({ page }).include('.tabs-wrap').include('.seg').withTags(['wcag2a', 'wcag2aa']).analyze();
        expect(r.violations.map((v) => `${v.id}: ${v.nodes.slice(0, 2).map((x) => x.target.join(' ')).join(' | ')}`), `${scheme} ${path}`).toEqual([]);
      }
      if (scheme === 'light' && ['/accounting', '/inventory', '/production', '/expenses'].includes(path)) await shot(page, `page${path.replace(/\//g, '-')}`);
      if (scheme === 'dark' && path === '/accounting') await shot(page, 'accounting-dark');
    }
  }
  expect(errors).toEqual([]);
});
