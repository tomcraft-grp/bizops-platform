// Get Reward on the screens: the Account entry, the catalogue cards, the detail sheet, the confirmation (nothing deducted before it), success with the claim code,
// refusals (not enough points, sold out meanwhile, a changed price), a double tap, history and notices; and the staff page (create with a picture, publish,
// stock with a reason, statuses, cancel with refund, categories, the switch). Against the fake backend (fakeBackend.ts + fakeGetReward.ts): this proves the
// SCREENS and what the browser sends. The rules themselves (one transaction, locks, refunds once, concurrency) are tested on the real database in
// supabase/tests/get_reward.sql and scripts/local-pg/get-reward-concurrency.mjs.
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { tr, type K } from '../../src/shop/i18n';
import { FakeShop } from './fakeBackend';

const t = (k: K, v?: Record<string, string | number>) => tr('th', k, v);
const en = (k: K, v?: Record<string, string | number>) => tr('en', k, v);

async function open(page: Page, fake: FakeShop, lang: 'th' | 'en' = 'th') {
  if (lang === 'en') await page.addInitScript(() => { try { localStorage.setItem('tc.shop.lang', 'en'); } catch { /* ignore */ } });
  await fake.install(page);
  await page.goto('/#/app');
  await expect(page.locator('.phone-nav')).toBeVisible();
}
const tab = (page: Page, label: string) => page.locator('.phone-nav').getByRole('button', { name: label });
/** a customer with Get Reward on, `points` points and the brief's example rewards */
function shopOn(points = 500) {
  const fake = new FakeShop(); fake.decorate(); fake.gr.enable(points);
  fake.gr.add({ name: 'Free Tom-Craft Drink', points: 100, stock_total: 20, category: 'product', type: 'free_product', description: 'เครื่องดื่มฟรี 1 แก้ว', instructions: 'แสดงรหัสที่เคาน์เตอร์' });
  fake.gr.add({ name: 'Tom-Craft Merchandise', points: 300, category: 'merchandise', type: 'merchandise_gift' });
  fake.gr.add({ name: 'Special Gift Set', points: 500, stock_total: 3, category: 'gift', type: 'merchandise_gift', max_per_customer: 1 });
  fake.gr.add({ name: 'Exclusive Premium Reward', points: 1000, stock_total: 1, category: 'special', type: 'special_promotion' });
  return fake;
}
async function openGetReward(page: Page, lang: 'th' | 'en' = 'th') {
  await tab(page, (lang === 'th' ? t : en)('nav.account')).click();
  await page.getByTestId('getreward-row').click();
  await expect(page.getByTestId('gr-available')).toBeVisible();
}
const card = (page: Page, name: string) => page.getByTestId('gr-card').filter({ hasText: name });
const redeems = (fake: FakeShop) => fake.calls.filter((c) => c.fn === 'rw_reward_redeem');
const noOverflow = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1 && document.body.scrollWidth <= window.innerWidth + 1)).toBe(true);

test.describe('entry points', () => {
  test('ships dark: no row on Account and nothing sent', async ({ page }) => {
    const fake = new FakeShop(); fake.decorate(); fake.rw.enable(); fake.gr.add({ name: 'X', points: 1 });
    await open(page, fake);
    await tab(page, t('nav.account')).click();
    await expect(page.getByTestId('rewards-row')).toBeVisible();
    await expect.poll(() => fake.calls.some((c) => c.fn === 'rw_reward_catalog')).toBe(true);
    await expect(page.getByTestId('getreward-row')).toHaveCount(0);
    expect(redeems(fake)).toHaveLength(0);
  });

  test('on: the Account row, and a button on the Rewards screen that opens it', async ({ page }) => {
    const fake = shopOn(500);
    await open(page, fake);
    await tab(page, t('nav.account')).click();
    await expect(page.getByTestId('getreward-row')).toContainText(t('gr.title'));
    await page.getByTestId('rewards-row').click();
    await page.getByTestId('rw-getreward').click();
    await expect(page.getByTestId('gr-available')).toHaveText('500');
  });
});

test.describe('the catalogue', () => {
  test('T1 the points at the top and attractive cards: picture, name, points, stock left, a clear button', async ({ page }) => {
    const fake = shopOn(500);
    await open(page, fake); await openGetReward(page);
    await expect(page.getByRole('heading', { name: t('gr.title') })).toBeVisible();
    await expect(page.getByText(t('gr.intro'))).toBeVisible();
    await expect(page.getByTestId('gr-card')).toHaveCount(4);
    const drink = card(page, 'Free Tom-Craft Drink');
    await expect(drink).toContainText('100'); await expect(drink).toContainText(t('gr.left', { n: 20 }));
    await expect(drink.getByTestId('gr-card-btn')).toHaveText(t('gr.redeem'));
    await expect(card(page, 'Tom-Craft Merchandise')).not.toContainText(t('gr.left', { n: 0 }));       // unlimited: no "left"
    await expect(card(page, 'Exclusive Premium Reward').getByTestId('gr-card-btn')).toHaveText(t('gr.need', { n: 500 }));
    await expect(card(page, 'Exclusive Premium Reward')).toHaveAttribute('data-state', 'short');
    await noOverflow(page);
  });

  test('category chips filter the cards', async ({ page }) => {
    const fake = shopOn(500);
    await open(page, fake); await openGetReward(page);
    await page.getByTestId('gr-cat').filter({ hasText: 'ของขวัญ' }).click();
    await expect(page.getByTestId('gr-card')).toHaveCount(1);
    await expect(page.getByTestId('gr-card')).toContainText('Special Gift Set');
    await page.getByRole('button', { name: t('gr.allCats') }).click();
    await expect(page.getByTestId('gr-card')).toHaveCount(4);
  });

  test('inactive, draft, expired and not-yet-started rewards are not shown; sold out is shown but cannot be redeemed', async ({ page }) => {
    const fake = shopOn(500);
    fake.gr.add({ name: 'Hidden draft', points: 1, status: 'draft' }); fake.gr.add({ name: 'Hidden off', points: 1, status: 'inactive' });
    fake.gr.add({ name: 'Hidden old', points: 1, ends_at: '2026-01-01T00:00:00Z' }); fake.gr.add({ name: 'Hidden soon', points: 1, starts_at: '2099-01-01T00:00:00Z' });
    fake.gr.add({ name: 'All gone', points: 1, stock_total: 1, stock_used: 1 });
    await open(page, fake); await openGetReward(page);
    await expect(page.getByTestId('gr-card').filter({ hasText: 'Hidden' })).toHaveCount(0);
    const gone = card(page, 'All gone');
    await expect(gone).toHaveAttribute('data-state', 'sold_out');
    await expect(gone.getByTestId('gr-card-btn')).toHaveText(t('gr.soldOut'));
    await gone.getByTestId('gr-card-btn').click();
    await expect(page.getByTestId('gr-detail')).toBeVisible();
    await expect(page.getByTestId('gr-redeem-this')).toHaveCount(0);
    expect(redeems(fake)).toHaveLength(0);
  });

  test('the detail shows the big picture, description, points, the customer\'s points, stock, conditions and instructions', async ({ page }) => {
    const fake = shopOn(500);
    await open(page, fake); await openGetReward(page);
    await card(page, 'Special Gift Set').locator('.gr-card-open').click();
    const sheet = page.getByTestId('gr-detail');
    await expect(sheet.getByRole('heading', { name: 'Special Gift Set' })).toBeVisible();
    await expect(page.getByTestId('gr-detail-mine')).toContainText('500');
    await expect(sheet).toContainText(t('gr.left', { n: 3 }));
    await expect(sheet).toContainText(t('gr.perCustomer', { n: 1, used: 0 }));
    await expect(page.getByTestId('gr-redeem-this')).toHaveText(t('gr.redeemThis'));
  });
});

test.describe('redeeming', () => {
  test('T2 500 points, a 100-point reward: confirmation first, then 400 left, stock 19, the claim code and the instructions', async ({ page }) => {
    const fake = shopOn(500);
    await open(page, fake); await openGetReward(page);
    await card(page, 'Free Tom-Craft Drink').getByTestId('gr-card-btn').click();
    const sheet = page.getByTestId('gr-confirm');
    await expect(sheet).toContainText('Free Tom-Craft Drink');
    await expect(page.getByTestId('gr-sum-cost')).toContainText('100');
    await expect(page.getByTestId('gr-sum-mine')).toContainText('500');
    await expect(page.getByTestId('gr-sum-after')).toContainText('400');
    expect(redeems(fake)).toHaveLength(0);                                                  // not deducted before the customer confirms
    expect(fake.gr.points()).toBe(500);
    await page.getByTestId('gr-confirm-ok').click();
    await expect(page.getByTestId('gr-done')).toBeVisible();
    await expect(page.getByText(t('gr.done'))).toBeVisible();
    await expect(page.getByTestId('gr-done-no')).toHaveText('RD-000001');
    await expect(page.getByTestId('gr-claim-code')).toHaveText(/^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
    await expect(page.getByText('แสดงรหัสที่เคาน์เตอร์')).toBeVisible();
    expect(fake.gr.points()).toBe(400);
    expect(fake.gr.byName('Free Tom-Craft Drink').stock_used).toBe(1);
    expect(fake.gr.ledger).toEqual([{ kind: 'redeem', points: -100 }]);
    const args = redeems(fake)[0].args;
    expect(args.p_expected_points).toBe(100); expect(String(args.p_key)).toMatch(/^[A-Za-z0-9_-]{8,80}$/);
    expect(Object.keys(args).sort()).toEqual(['p_expected_points', 'p_key', 'p_reward']);       // never a balance or a stock figure
    await page.getByTestId('gr-see-mine').click();
    await expect(page.getByTestId('gr-redemption')).toHaveCount(1);
    await expect(page.getByTestId('gr-redemption')).toContainText(t('gr.st.pending'));
    await expect(page.getByTestId('gr-available')).toHaveText('400');
  });

  test('cancel on the confirmation sends nothing', async ({ page }) => {
    const fake = shopOn(500);
    await open(page, fake); await openGetReward(page);
    await card(page, 'Free Tom-Craft Drink').getByTestId('gr-card-btn').click();
    await page.getByTestId('gr-confirm-cancel').click();
    await expect(page.getByTestId('gr-confirm')).toHaveCount(0);
    expect(redeems(fake)).toHaveLength(0); expect(fake.gr.points()).toBe(500);
  });

  test('T3 50 points, a 100-point reward: blocked with a friendly sentence, nothing deducted', async ({ page }) => {
    const fake = shopOn(50);
    await open(page, fake); await openGetReward(page);
    const drink = card(page, 'Free Tom-Craft Drink');
    await expect(drink.getByTestId('gr-card-btn')).toHaveText(t('gr.need', { n: 50 }));
    await drink.getByTestId('gr-card-btn').click();
    await expect(page.getByTestId('gr-need-more')).toHaveText(t('gr.needMore', { n: 50 }));
    await expect(page.getByTestId('gr-redeem-this')).toHaveCount(0);
    expect(redeems(fake)).toHaveLength(0); expect(fake.gr.points()).toBe(50); expect(fake.gr.byName('Free Tom-Craft Drink').stock_used).toBe(0);
  });

  test('T4 somebody took the last one while the screen showed it: the server refuses, the screen says so and refreshes', async ({ page }) => {
    const fake = shopOn(5000);
    await open(page, fake); await openGetReward(page);
    await card(page, 'Exclusive Premium Reward').getByTestId('gr-card-btn').click();
    fake.gr.otherRedeems('Exclusive Premium Reward');
    await page.getByTestId('gr-confirm-ok').click();
    await expect(page.getByTestId('gr-msg')).toHaveText(t('gr.err.OUT_OF_STOCK'));
    await expect(card(page, 'Exclusive Premium Reward')).toHaveAttribute('data-state', 'sold_out');
    expect(fake.gr.points()).toBe(5000);
  });

  test('a price changed meanwhile: refused with the new price, nothing deducted', async ({ page }) => {
    const fake = shopOn(500);
    await open(page, fake); await openGetReward(page);
    await card(page, 'Free Tom-Craft Drink').getByTestId('gr-card-btn').click();
    fake.gr.byName('Free Tom-Craft Drink').points = 120;
    await page.getByTestId('gr-confirm-ok').click();
    await expect(page.getByTestId('gr-msg')).toHaveText(t('gr.err.POINTS_CHANGED', { n: 120 }));
    expect(fake.gr.points()).toBe(500);
    await expect(card(page, 'Free Tom-Craft Drink')).toContainText('120');
  });

  test('T5 rapid taps on Confirm: one request, one deduction', async ({ page }) => {
    const fake = shopOn(500);
    await open(page, fake); await openGetReward(page);
    await card(page, 'Free Tom-Craft Drink').getByTestId('gr-card-btn').click();
    const ok = page.getByTestId('gr-confirm-ok');
    await ok.evaluate((b: HTMLButtonElement) => { b.click(); b.click(); b.click(); });
    await expect(page.getByTestId('gr-done')).toBeVisible();
    expect(redeems(fake)).toHaveLength(1);
    expect(fake.gr.ledger).toHaveLength(1); expect(fake.gr.points()).toBe(400);
  });

  test('T5 a dropped answer is retried with the SAME key: the server replays, no second deduction', async ({ page }) => {
    const fake = shopOn(500);
    await open(page, fake); await openGetReward(page);
    let first = true;
    await page.route('**/rest/v1/rpc/rw_reward_redeem', async (route) => {
      if (first) { first = false; const resp = await route.fetch(); void resp; return route.abort('failed'); }   // the server did it, the answer is lost
      return route.fallback();
    });
    await card(page, 'Free Tom-Craft Drink').getByTestId('gr-card-btn').click();
    await page.getByTestId('gr-confirm-ok').click();
    await expect(page.getByTestId('gr-confirm').getByTestId('gr-msg')).toBeVisible();             // the sheet stays open and says it did not work
    await page.getByTestId('gr-confirm-ok').click();
    await expect(page.getByTestId('gr-done')).toBeVisible();
    const keys = redeems(fake).map((c) => c.args.p_key);
    expect(new Set(keys).size).toBe(1);
    expect(fake.gr.ledger).toHaveLength(1); expect(fake.gr.points()).toBe(400);
  });

  test('once per customer: after one, the card says the share is used', async ({ page }) => {
    const fake = shopOn(2000);
    await open(page, fake); await openGetReward(page);
    await card(page, 'Special Gift Set').getByTestId('gr-card-btn').click();
    await page.getByTestId('gr-confirm-ok').click();
    await page.getByRole('button', { name: t('gr.more') }).click();
    await expect(card(page, 'Special Gift Set')).toHaveAttribute('data-state', 'limit');
    await expect(card(page, 'Special Gift Set').getByTestId('gr-card-btn')).toHaveText(t('gr.limitReached'));
  });

  test('points held by a pending transfer are not offered', async ({ page }) => {
    const fake = shopOn(500); fake.tr.enable({ mine: 500, friend: 0 });
    fake.tr.transfers.push({ id: 'tr-x', no: 'PT-000099', sender: 'me', recipient: 'friend', points: 450, key: 'k-held-0001', message: null, status: 'pending', created: Date.now(), expires: Date.now() + 86_400_000, decided: null, reason: null, outLedger: null, inLedger: null });
    await open(page, fake); await openGetReward(page);
    await expect(page.getByTestId('gr-available')).toHaveText('50');
    await expect(page.getByTestId('gr-reserved')).toHaveText(t('gr.held', { n: 450 }));
    await expect(card(page, 'Free Tom-Craft Drink')).toHaveAttribute('data-state', 'short');
  });
});

test.describe('my rewards', () => {
  test('history, status updates as notices, the timeline, and nothing to edit', async ({ page }) => {
    const fake = shopOn(500);
    await open(page, fake); await openGetReward(page);
    await card(page, 'Free Tom-Craft Drink').getByTestId('gr-card-btn').click();
    await page.getByTestId('gr-confirm-ok').click();
    await expect(page.getByTestId('gr-done')).toBeVisible();
    fake.gr.staffSets('RD-000001', 'approved'); fake.gr.staffSets('RD-000001', 'ready', 'at the counter');
    await page.getByRole('button', { name: t('gr.more') }).click();
    await page.getByRole('button', { name: t('common.refresh') }).click();
    await expect(page.getByTestId('gr-unread')).toHaveText('3');                              // redeemed, approved, ready
    await page.getByTestId('gr-tab-mine').click();
    await expect(page.getByTestId('gr-unread')).toHaveCount(0);
    await expect(page.getByTestId('gr-redemption')).toContainText(t('gr.st.ready'));
    await page.getByTestId('gr-redemption').click();
    const d = page.getByTestId('gr-rd-detail');
    await expect(d).toContainText(t('gr.stHint.ready'));
    await expect(page.getByTestId('gr-rd-code')).toHaveText(/^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
    await expect(page.getByTestId('gr-timeline').locator('li')).toHaveCount(3);
    await expect(d.getByRole('textbox')).toHaveCount(0);                                      // the customer cannot change a record
  });

  test('a cancelled redemption shows the reason and the returned points', async ({ page }) => {
    const fake = shopOn(500);
    await open(page, fake); await openGetReward(page);
    await card(page, 'Free Tom-Craft Drink').getByTestId('gr-card-btn').click();
    await page.getByTestId('gr-confirm-ok').click();
    fake.gr.staffSets('RD-000001', 'cancelled', 'สินค้าหมดชั่วคราว');
    await page.getByTestId('gr-see-mine').click();
    await expect(page.getByTestId('gr-redemption')).toContainText(t('gr.refunded'));
    await page.getByTestId('gr-redemption').click();
    await expect(page.getByTestId('gr-rd-detail')).toContainText('สินค้าหมดชั่วคราว');
    await expect(page.getByTestId('gr-available')).toHaveText('500');
  });

  test('empty history says so', async ({ page }) => {
    const fake = shopOn(10);
    await open(page, fake); await openGetReward(page);
    await page.getByTestId('gr-tab-mine').click();
    await expect(page.getByTestId('gr-mine-empty')).toHaveText(t('gr.mineEmpty'));
  });
});

test.describe('quality', () => {
  test('English works too', async ({ page }) => {
    const fake = shopOn(50);
    await open(page, fake, 'en'); await openGetReward(page, 'en');
    await expect(page.getByRole('heading', { name: en('gr.title') })).toBeVisible();
    await expect(card(page, 'Free Tom-Craft Drink').getByTestId('gr-card-btn')).toHaveText(en('gr.need', { n: 50 }));
  });
  test('accessibility: no serious violations on the catalogue, the confirmation and the success screen', async ({ page }) => {
    const fake = shopOn(500);
    await open(page, fake); await openGetReward(page);
    const scan = async () => (await new AxeBuilder({ page }).include('.phone').analyze()).violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => v.id);
    expect(await scan()).toEqual([]);
    await card(page, 'Free Tom-Craft Drink').getByTestId('gr-card-btn').click();
    expect(await scan()).toEqual([]);
    await page.getByTestId('gr-confirm-ok').click(); await expect(page.getByTestId('gr-done')).toBeVisible();
    expect(await scan()).toEqual([]);
  });
});

// ------------------------------------------------------------------------------------------------ staff
test.describe('staff page "Get Reward"', () => {
  test.use({ viewport: { width: 1440, height: 900 }, locale: 'en-US' });
  async function openStaff(page: Page, role: 'SUPER_ADMIN' | 'ADMIN' = 'SUPER_ADMIN', setup?: (fake: FakeShop) => void) {
    const fake = new FakeShop(); fake.profile.role = role; fake.profile.display_name = 'Staff'; fake.rw.enabled = true;
    setup?.(fake);
    await fake.install(page);
    await page.addInitScript(() => { try { localStorage.setItem('bizops.lang', 'en'); } catch { /* ignore */ } });
    await page.goto('/#/get-reward');
    await expect(page.getByTestId('getreward-admin')).toBeVisible();
    return fake;
  }

  test('T1 create "Free Tom-Craft Drink" 100 points, 20 in stock, with a picture, publish: it is live for customers', async ({ page }) => {
    const fake = await openStaff(page);
    await page.getByTestId('gr-new').click();
    await page.getByTestId('gr-f-name').fill('Free Tom-Craft Drink');
    await page.getByTestId('gr-f-points').fill('100');
    await page.getByTestId('gr-f-stock').fill('20');
    await page.getByTestId('gr-f-type').selectOption('free_product');
    await page.getByTestId('gr-f-instr').fill('Show the claim code at the counter');
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
    await page.getByTestId('gr-image-input').setInputFiles({ name: 'drink.png', mimeType: 'image/png', buffer: png });
    await expect.poll(() => [...fake.stored.keys()].some((k) => /^rewards\/[A-Za-z0-9._-]+\.(webp|png|jpg)$/.test(k))).toBe(true);
    await page.getByTestId('gr-publish').click();
    await expect(page.getByTestId('gr-row').filter({ hasText: 'Free Tom-Craft Drink' })).toBeVisible();
    const r = fake.gr.byName('Free Tom-Craft Drink');
    expect(r).toMatchObject({ points: 100, stock_total: 20, status: 'active', type: 'free_product', instructions: 'Show the claim code at the counter' });
    expect(r.image_path).toMatch(/^rewards\//);
    const save = fake.calls.find((c) => c.fn === 'rw_admin_save_reward')!;
    expect(save.args.p_id).toBeNull();
  });

  test('a form with mistakes says what to fix and sends nothing; save as draft keeps it from customers', async ({ page }) => {
    const fake = await openStaff(page);
    await page.getByTestId('gr-new').click();
    await page.getByTestId('gr-f-name').fill('Draft thing');
    await page.getByTestId('gr-publish').click();
    await expect(page.getByRole('alert')).toContainText('Points must be a whole number');
    expect(fake.calls.filter((c) => c.fn === 'rw_admin_save_reward')).toHaveLength(0);
    await page.getByTestId('gr-f-points').fill('10');
    await page.getByTestId('gr-f-stock').fill('5');
    await page.getByTestId('gr-save-draft').click();
    await expect(page.getByTestId('gr-row').filter({ hasText: 'Draft thing' })).toContainText('Draft');
    expect(fake.gr.byName('Draft thing').status).toBe('draft');
  });

  test('stock: below what is already redeemed is refused before sending; a valid change needs a reason', async ({ page }) => {
    const fake = await openStaff(page, 'ADMIN', (f) => { f.gr.add({ name: 'Mug', points: 50, stock_total: 10, stock_used: 4 }); });
    await page.getByTestId('gr-row').filter({ hasText: 'Mug' }).click();
    await page.getByTestId('gr-stock-btn').click();
    await page.getByTestId('gr-stock-total').fill('3');
    await expect(page.getByText('4 have already been redeemed, so the quantity cannot be lower than 4.').first()).toBeVisible();
    await page.getByTestId('gr-stock-reason').fill('recount');
    await page.getByTestId('gr-stock-save').click();
    expect(fake.calls.filter((c) => c.fn === 'rw_admin_set_reward_stock')).toHaveLength(0);
    await page.getByTestId('gr-stock-total').fill('30');
    await page.getByTestId('gr-stock-save').click();
    await expect.poll(() => fake.gr.byName('Mug').stock_total).toBe(30);
    expect(fake.calls.find((c) => c.fn === 'rw_admin_set_reward_stock')!.args).toMatchObject({ p_total: 30, p_reason: 'recount' });
  });

  test('redemptions: list, approve -> ready -> completed, with the timeline', async ({ page }) => {
    const fake = await openStaff(page, 'ADMIN', (f) => {
      f.gr.enable(500); const r = f.gr.add({ name: 'Drink', points: 100, stock_total: 5 });
      void r; f.gr.rpc('rw_reward_redeem', { p_reward: 'rw-1', p_key: 'key-redeem-0001', p_expected_points: 100 });
      f.profile.role = 'ADMIN';
    });
    await page.getByRole('tab', { name: /Redemptions/ }).click();
    const row = page.getByTestId('gr-red-row').filter({ hasText: 'RD-000001' });
    await expect(row).toBeVisible();
    await row.click();
    await expect(page.getByTestId('gr-red-drawer')).toContainText('สมชาย ใจดี');
    await page.getByTestId('gr-step-approved').click();
    await expect.poll(() => fake.gr.redemptions[0].status).toBe('approved');
    await page.getByTestId('gr-step-ready').click();
    await expect.poll(() => fake.gr.redemptions[0].status).toBe('ready');
    await page.getByTestId('gr-step-completed').click();
    await expect.poll(() => fake.gr.redemptions[0].status).toBe('completed');
    await expect(page.getByTestId('gr-red-timeline').locator('li')).toHaveCount(4);
    await expect(page.getByTestId('gr-cancel')).toHaveCount(0);
  });

  test('T7 cancel with a reason: points back once, stock back, then nothing more to do', async ({ page }) => {
    const fake = await openStaff(page, 'ADMIN', (f) => {
      f.gr.enable(500); f.gr.add({ name: 'Drink', points: 100, stock_total: 5 });
      f.gr.rpc('rw_reward_redeem', { p_reward: 'rw-1', p_key: 'key-redeem-0001', p_expected_points: 100 });
    });
    expect(fake.gr.points()).toBe(400);
    await page.getByRole('tab', { name: /Redemptions/ }).click();
    await page.getByTestId('gr-red-row').first().click();
    await page.getByTestId('gr-cancel').click();
    await expect(page.getByTestId('gr-stop-confirm')).toBeDisabled();                         // a reason first
    await page.getByTestId('gr-stop-reason').fill('out of stock today');
    await page.getByTestId('gr-stop-confirm').click();
    await expect.poll(() => fake.gr.redemptions[0].status).toBe('cancelled');
    expect(fake.gr.points()).toBe(500);
    expect(fake.gr.ledger.filter((l) => l.kind === 'refund')).toEqual([{ kind: 'refund', points: 100 }]);
    expect(fake.gr.byName('Drink').stock_used).toBe(0);
    await expect(page.getByTestId('gr-cancel')).toHaveCount(0);
    await expect(page.getByTestId('gr-red-drawer')).toContainText('Points returned');
  });

  test('find a redemption by its claim code', async ({ page }) => {
    const fake = await openStaff(page, 'ADMIN', (f) => {
      f.gr.enable(500); f.gr.add({ name: 'Drink', points: 10 });
      f.gr.rpc('rw_reward_redeem', { p_reward: 'rw-1', p_key: 'key-redeem-0001', p_expected_points: 10 });
      f.gr.rpc('rw_reward_redeem', { p_reward: 'rw-1', p_key: 'key-redeem-0002', p_expected_points: 10 });
    });
    await page.getByRole('tab', { name: /Redemptions/ }).click();
    await expect(page.getByTestId('gr-red-row')).toHaveCount(2);
    const code = fake.gr.redemptions[1].claim;
    await page.getByTestId('gr-red-search').fill(`${code.slice(0, 4)}-${code.slice(4)}`.toLowerCase());
    await expect(page.getByTestId('gr-red-row')).toHaveCount(1);
    await expect(page.getByTestId('gr-red-row')).toHaveText('RD-000002');
  });

  test('the switch: a Super Admin confirms before it goes on; an ADMIN cannot switch', async ({ page }) => {
    const fake = await openStaff(page);
    await page.getByRole('switch', { name: 'Customers can redeem rewards' }).click();
    expect(fake.calls.filter((c) => c.fn === 'rw_admin_save_redeem_settings')).toHaveLength(0);
    await page.getByTestId('gr-switch-on').click();
    await expect.poll(() => fake.gr.enabled).toBe(true);
  });
  test('an ADMIN sees the state but no switch', async ({ page }) => {
    await openStaff(page, 'ADMIN');
    await expect(page.getByText('Only a Super Admin switches this.')).toBeVisible();
    await expect(page.getByRole('switch', { name: 'Customers can redeem rewards' })).toHaveCount(0);
  });

  test('a custom category is added and offered in the form', async ({ page }) => {
    const fake = await openStaff(page);
    await page.getByRole('tab', { name: 'Categories' }).click();
    await page.getByTestId('gr-cat-th').fill('ตามฤดูกาล'); await page.getByTestId('gr-cat-en').fill('Seasonal gifts');
    await page.getByTestId('gr-cat-add').click();
    await expect.poll(() => fake.gr.categories.some((c) => c.code === 'seasonal_gifts')).toBe(true);
    await page.getByTestId('gr-new').click();
    await expect(page.getByTestId('gr-f-category').locator('option', { hasText: 'Seasonal gifts' })).toHaveCount(1);
  });

  test('Thai back office', async ({ page }) => {
    const fake = new FakeShop(); fake.profile.role = 'SUPER_ADMIN'; fake.rw.enabled = true;
    await fake.install(page);
    await page.addInitScript(() => { try { localStorage.setItem('bizops.lang', 'th'); } catch { /* ignore */ } });
    await page.goto('/#/get-reward');
    await expect(page.getByText('เปิดให้ลูกค้าแลกรางวัล')).toBeVisible();
    await expect(page.getByTestId('gr-new')).toContainText('รางวัล');
    await expect(page.getByRole('tab', { name: /การแลกรางวัล/ })).toBeVisible();
  });
});
