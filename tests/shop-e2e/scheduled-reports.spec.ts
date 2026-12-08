// Reports → Scheduled reports (phase 3, owner 2026-12-08): the owner adds, changes, previews, test-sends and switches off a report sent by itself to the
// LINE / Telegram admin group; a manager only reads; Thai; light and dark. Against the fake backend (tests/shop-e2e/fakeReports.ts mirrors the
// report_* functions; the real ones, the schedule and the message are tested by supabase/tests/report_schedules.sql).
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { FakeShop } from './fakeBackend';

test.use({ viewport: { width: 1440, height: 900 }, locale: 'en-US' });

async function open(page: Page, opts: { role?: 'SUPER_ADMIN' | 'ADMIN'; lang?: 'en' | 'th'; installed?: boolean; seed?: boolean } = {}) {
  const fake = new FakeShop(); fake.profile.role = opts.role ?? 'SUPER_ADMIN'; fake.profile.display_name = 'Staff';
  fake.rep.installed = opts.installed ?? true;
  if (opts.seed) {
    const now = new Date().toISOString();
    fake.rep.schedules.push({ id: 'sch-a', name: 'Morning summary', frequency: 'daily', covers: 'previous', hour: 8, weekday: null, month_day: null, sections: ['sales', 'payments'], send_line: true, send_telegram: false, active: true, created_at: now, updated_at: now });
  }
  await fake.install(page);
  await page.addInitScript((l) => { try { localStorage.setItem('bizops.lang', l); } catch { /* ignore */ } }, opts.lang ?? 'en');
  await page.goto('/#/reports?tab=scheduled');
  return fake;
}
const rows = (page: Page) => page.getByTestId('sched-row');

test('the owner adds a weekly report: checked before saving, saved as chosen, shown with its time in words', async ({ page }) => {
  const fake = await open(page);
  await expect(page.getByRole('tab', { name: 'Scheduled reports' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByText('No scheduled report yet.')).toBeVisible();
  await page.getByTestId('sched-add').click();
  const form = page.getByTestId('sched-form');
  // no name: said in the form, nothing sent
  await page.getByTestId('sched-save').click();
  await expect(form).toContainText('Give the report a name.');
  expect(fake.rep.schedules).toHaveLength(0);
  await page.getByTestId('sched-name').fill('Weekly money');
  await form.getByRole('tab', { name: 'Every week' }).click();
  await page.getByTestId('sched-weekday').selectOption({ label: 'Monday' });
  await page.getByTestId('sched-hour').selectOption('9');
  await expect(form.getByRole('tab', { name: 'Last week (Monday to Sunday)' })).toHaveAttribute('aria-selected', 'true');
  await form.getByLabel('Online shop').uncheck();
  await form.getByLabel('Activity').check();
  await form.getByLabel('Telegram').check();
  await page.getByTestId('sched-save').click();
  await expect(rows(page)).toHaveCount(1);
  expect(fake.rep.schedules[0]).toMatchObject({ name: 'Weekly money', frequency: 'weekly', weekday: 1, month_day: null, hour: 9, covers: 'previous', send_line: true, send_telegram: true, sections: ['payments', 'expenses', 'bank', 'activity'] });
  await expect(rows(page).first()).toContainText('ทุกวันจันทร์ เวลา 09:00 น.');
  await expect(rows(page).first()).toContainText('LINE + Telegram');
});

test('preview shows the exact message; send now records the period and each channel; a channel not ready is said', async ({ page }) => {
  const fake = await open(page, { seed: true });
  await expect(page.getByTestId('sched-channels')).toContainText('Telegram is not ready');
  await rows(page).first().getByTestId('sched-preview').click();
  await expect(page.getByTestId('sched-text')).toContainText('📊 Morning summary');
  await expect(page.getByTestId('sched-text')).toContainText('16,346.00');
  await page.getByRole('dialog').getByText('Close', { exact: true }).click();
  await rows(page).first().getByTestId('sched-send').click();
  await expect(page.getByText('Sent to the queue')).toBeVisible();
  await expect(page.getByTestId('sched-run')).toHaveCount(1);
  const run = page.getByTestId('sched-run').first();
  await expect(run).toContainText('Morning summary'); await expect(run).toContainText('test'); await expect(run).toContainText('8 ธ.ค. 2569');
  await expect(run).toContainText('Waiting to send');
  expect(fake.rep.runs[0]).toMatchObject({ trigger: 'manual', status: 'queued' });
  await expect(rows(page).first()).toContainText('Last sent');
});

test('the owner edits a report and switches it off; its history stays', async ({ page }) => {
  const fake = await open(page, { seed: true });
  await rows(page).first().getByTestId('sched-edit').click();
  await page.getByRole('dialog').getByRole('tab', { name: 'Every month' }).click();
  await page.getByTestId('sched-monthday').selectOption('5');
  await page.getByTestId('sched-save').click();
  await expect(rows(page).first()).toContainText('ทุกวันที่ 5 ของเดือน เวลา 08:00 น.');
  expect(fake.rep.schedules[0]).toMatchObject({ frequency: 'monthly', month_day: 5, weekday: null });
  await rows(page).first().getByRole('switch').click();
  await expect(rows(page).first()).toContainText('Off');
  expect(fake.rep.schedules[0].active).toBe(false);
});

test('a manager (ADMIN) sees the reports and the history but cannot change or send', async ({ page }) => {
  await open(page, { role: 'ADMIN', seed: true });
  await expect(rows(page)).toHaveCount(1);
  await expect(page.getByText('Only the owner (Super Admin) can change them.')).toBeVisible();
  await expect(page.getByTestId('sched-add')).toHaveCount(0);
  await expect(page.getByTestId('sched-send')).toHaveCount(0);
  await expect(page.getByTestId('sched-edit')).toHaveCount(0);
  await expect(page.getByRole('switch')).toHaveCount(0);
  await expect(page.getByTestId('sched-preview')).toBeVisible();
});

test('a database without the scheduled reports part says so', async ({ page }) => {
  await open(page, { installed: false });
  await expect(page.getByText('The scheduled reports part of the database is not installed yet.')).toBeVisible();
});

test('in Thai, light and dark: words in Thai; axe finds nothing serious', async ({ page }) => {
  await open(page, { lang: 'th', seed: true });
  await expect(page.getByRole('tab', { name: 'รายงานอัตโนมัติ' })).toBeVisible();
  await expect(rows(page).first()).toContainText('เมื่อวาน (ทั้งวัน)');
  await expect(rows(page).first()).toContainText('ร้านค้าออนไลน์');
  await expect(page.getByRole('button', { name: 'ส่งทันที' })).toBeVisible();
  await rows(page).first().getByTestId('sched-send').click();
  await expect(page.getByTestId('sched-run')).toHaveCount(1);
  await expect(page.getByTestId('sched-run').first()).toContainText('รอส่ง');
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    const r = await new AxeBuilder({ page }).include('.content').analyze();
    expect(r.violations.filter((v) => v.impact === 'critical' || v.impact === 'serious'), scheme).toEqual([]);
  }
  await page.getByTestId('sched-edit').click();
  await expect(page.getByRole('dialog')).toContainText('ความถี่');
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    const r = await new AxeBuilder({ page }).include('[role=dialog]').analyze();
    expect(r.violations.filter((v) => v.impact === 'critical' || v.impact === 'serious'), `dialog ${scheme}`).toEqual([]);
  }
});
