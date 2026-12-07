// Settings → Telegram notifications against the fake backend (fakeBackend.ts + fakeTelegram.ts). Who may change what is enforced and tested for real by
// supabase/tests/telegram_notifications.sql; these tests prove a SUPER_ADMIN can set Telegram up on the screen, the token never comes back, an ADMIN sees it read-only.
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { FakeShop } from './fakeBackend';

test.use({ viewport: { width: 1440, height: 900 }, locale: 'en-US' });
const TOKEN = '123456789:AAHtest_token-0123456789abcdefghijklmn';

async function openSettings(page: Page, fake: FakeShop, role: 'SUPER_ADMIN' | 'ADMIN' = 'SUPER_ADMIN', lang: 'en' | 'th' = 'en') {
  fake.profile.role = role; fake.profile.display_name = 'Staff';
  await fake.install(page);
  await page.addInitScript((l) => { try { localStorage.setItem('bizops.lang', l); } catch { /* ignore */ } }, lang);
  await page.goto('/#/settings');
  await expect(page.getByRole('heading', { name: lang === 'en' ? 'Telegram notifications' : 'แจ้งเตือนผ่าน Telegram' })).toBeVisible();
}
const card = (page: Page) => page.locator('[data-tg-settings]');

test('a SUPER_ADMIN saves the token and connects: the box is cleared, only "Configured" and the bot name are shown', async ({ page }) => {
  const fake = new FakeShop(); await openSettings(page, fake);
  await card(page).getByTestId('tg-token').fill(TOKEN);
  await card(page).getByTestId('tg-save-token').click();
  await expect(card(page).getByTestId('tg-check')).toHaveText('Connected to @tom_orders_bot');
  expect(fake.tg.token).toBe(TOKEN); expect(fake.tg.ops).toEqual(['setup']);
  await expect(card(page).getByTestId('tg-token')).toHaveValue('');
  await expect(card(page).locator('[data-tg-token]')).toContainText('Configured');
  await expect(card(page)).toContainText('@tom_orders_bot');
  await expect(card(page)).not.toContainText('AAHtest');
});

test('a wrong token is refused before anything is sent', async ({ page }) => {
  const fake = new FakeShop(); await openSettings(page, fake);
  await card(page).getByTestId('tg-token').fill('my bot');
  await card(page).getByTestId('tg-save-token').click();
  await expect(page.locator('.toast').last()).toContainText('does not look like a bot token');
  expect(fake.tg.token).toBeNull();
});

test('switching on before a group is bound is refused with a sentence', async ({ page }) => {
  const fake = new FakeShop(); fake.tg.s.token_set_at = '2026-12-03T07:00:00Z'; fake.tg.token = TOKEN; await openSettings(page, fake);
  await card(page).getByRole('switch', { name: 'Telegram notifications on' }).click();
  await expect(page.locator('.toast').last()).toContainText('bind the admin group before switching Telegram on');
  expect(fake.tg.s.enabled).toBe(false);
});

test('the group code is shown as the /bind message to send in the group', async ({ page }) => {
  const fake = new FakeShop(); fake.tg.s.token_set_at = '2026-12-03T07:00:00Z'; fake.tg.token = TOKEN; await openSettings(page, fake);
  await card(page).getByTestId('tg-group-code').click();
  await expect(card(page).getByTestId('tg-group-banner')).toContainText('/bind 654321');
});

test('Link my Telegram: a code and a link that opens the bot with it', async ({ page }) => {
  const fake = new FakeShop(); fake.tg.s.bot_username = 'tom_orders_bot'; await openSettings(page, fake);
  await card(page).getByTestId('tg-my-code').click();
  await expect(card(page).getByTestId('tg-my-banner')).toContainText('123456');
  await expect(card(page).getByTestId('tg-my-link')).toHaveAttribute('href', 'https://t.me/tom_orders_bot?start=123456');
});

test('switch on with a token and a group, choose events, see the log and send a failed message again', async ({ page }) => {
  const fake = new FakeShop(); fake.tg.token = TOKEN;
  Object.assign(fake.tg.s, { token_set_at: '2026-12-03T07:00:00Z', group: { name: 'Shop admins', bound_at: '2026-12-03T07:01:00Z' } });
  fake.tg.outbox = [{ id: 'o1', event: 'order_new', order_id: 'x', order_no: 'ORD-000031', target_type: 'group', status: 'dead', attempts: 6, last_error: 'HTTP 403: bot was kicked', created_at: '2026-12-03T07:02:00Z', sent_at: null }];
  await openSettings(page, fake);
  await expect(card(page).getByTestId('tg-group')).toContainText('Shop admins');
  await card(page).getByRole('switch', { name: 'Telegram notifications on' }).click();
  await expect.poll(() => fake.tg.s.enabled).toBe(true);
  await card(page).getByText('Preorder alerts for the group').click();
  await card(page).getByTestId('tg-save-events').click();
  await expect.poll(() => fake.tg.s.events.preorder).toBe(false);
  // the log is in Activity log now; Settings links to it
  await card(page).getByTestId('tg-log-link').getByRole('link', { name: 'Open the delivery log' }).click();
  await expect(page.getByRole('tab', { name: 'Telegram' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByTestId('tg-log')).toContainText('ORD-000031');
  await page.getByTestId('tg-log').getByRole('button', { name: 'Send again' }).click();
  await expect.poll(() => fake.tg.outbox[0].status).toBe('queued');
});

test('someone who may not change it (can_edit false) sees it read-only and can link their own Telegram', async ({ page }) => {
  const fake = new FakeShop(); fake.tg.readOnly = true; await openSettings(page, fake);
  await expect(card(page).getByTestId('tg-token')).toBeDisabled();
  await expect(card(page).getByRole('switch', { name: 'Telegram notifications on' })).toHaveCount(0);
  await expect(card(page).getByTestId('tg-group-code')).toHaveCount(0);
  await card(page).getByTestId('tg-my-code').click();
  await expect(card(page).getByTestId('tg-my-banner')).toContainText('123456');
});

test('a database without the Telegram migration says so; the LINE card is unaffected', async ({ page }) => {
  const fake = new FakeShop(); fake.tg.installed = false; await openSettings(page, fake);
  await expect(card(page)).toContainText('not installed yet');
  await expect(page.locator('[data-line-settings]')).toBeVisible();
});

test('Thai, and no serious accessibility problems', async ({ page }) => {
  const fake = new FakeShop(); await openSettings(page, fake, 'SUPER_ADMIN', 'th');
  await expect(card(page)).toContainText('บันทึก token และเชื่อมต่อ');
  const v = (await new AxeBuilder({ page }).include('[data-tg-settings]').analyze()).violations.filter((x) => x.impact === 'serious' || x.impact === 'critical').map((x) => x.id);
  expect(v).toEqual([]);
});
