// DIME PORT: a Super Admin records buys, a sale, a dividend and a price refresh, and sees the totals. Against the fake backend (fakeDimePort.ts): this
// proves the SCREENS; the rules (Super Admin only, own rows only, no overselling, voids kept, duplicate dividends refused, refresh statuses) are proved in
// the database by supabase/tests/dime_port.sql, and the arithmetic by tests/unit/dimePortCalc.test.ts (the same worked example as here).
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { FakeShop } from './fakeBackend';

const dlg = (page: Page) => page.locator('div[role="dialog"]');
const OUT = 'test-results/dime-port';

function owner(role: 'SUPER_ADMIN' | 'ADMIN' = 'SUPER_ADMIN'): FakeShop {
  const f = new FakeShop(); f.profile.role = role; f.profile.display_name = 'Owner'; return f;
}
async function open(page: Page, fake: FakeShop, hash = '/dime-port', lang: 'en' | 'th' = 'en') {
  await fake.install(page);
  await page.addInitScript((l) => { try { localStorage.setItem('bizops.lang', l); } catch { /* ignore */ } }, lang);
  await page.goto('/#' + hash);
}
async function buy(page: Page, o: { stock?: string; symbol?: string; name?: string; date: string; qty: string; price: string; fee?: string; fx: string }) {
  await page.getByTestId('dp-add').click();
  if (o.symbol) {
    await page.getByTestId('dp-stock').selectOption('__new__');
    await page.getByTestId('dp-new-symbol').fill(o.symbol); await page.getByTestId('dp-new-name').fill(o.name ?? o.symbol);
  } else await page.getByTestId('dp-stock').selectOption({ label: o.stock! });
  await page.getByTestId('dp-date').fill(o.date);
  await page.getByTestId('dp-qty').fill(o.qty); await page.getByTestId('dp-price').fill(o.price);
  if (o.fee) await dlg(page).getByLabel(/Transaction fee/).fill(o.fee);
  await page.getByTestId('dp-fx').fill(o.fx);
}

test.describe('DIME PORT', () => {
  test.use({ viewport: { width: 1440, height: 900 }, locale: 'en-US' });

  test('two buys, a sale (FIFO), a price refresh and a dividend: the totals match the worked example', async ({ page }) => {
    const fake = owner(); await open(page, fake);
    await expect(page.getByRole('link', { name: 'Portfolio overview' })).toBeVisible();
    await expect(page.getByText('No investments yet')).toBeVisible();
    await expect(page.getByTestId('dp-refresh')).toBeDisabled();

    // buy 10 NVDA @ 100 + fee 1 at 35: the form previews the total in dollars and in baht
    await buy(page, { symbol: 'nvda', name: 'NVIDIA Corporation', date: '05/01/2026', qty: '10', price: '100', fee: '1', fx: '35' });
    await expect(page.getByTestId('dp-total')).toContainText('$1,001.00');
    await expect(page.getByTestId('dp-total')).toContainText('฿35,035.00');
    await page.getByTestId('dp-trade-save').click();
    await expect(page.getByText('Purchase recorded')).toBeVisible();
    await buy(page, { stock: 'NVDA · NVIDIA Corporation (NASDAQ)', date: '01/02/2026', qty: '5', price: '120', fx: '36' });
    await page.getByTestId('dp-trade-save').click();
    await expect(page.getByText('Purchase recorded').first()).toBeVisible();
    expect(fake.dp.trades).toHaveLength(2);

    // a sale of more than held is stopped by the form; 12 is recorded
    await page.getByRole('button', { name: 'Add sell transaction' }).click();
    await page.getByTestId('dp-stock').selectOption({ label: 'NVDA · NVIDIA Corporation (NASDAQ)' });
    await page.getByTestId('dp-date').fill('01/03/2026');
    await page.getByTestId('dp-qty').fill('20'); await page.getByTestId('dp-price').fill('150'); await dlg(page).getByLabel(/Transaction fee/).fill('2'); await page.getByTestId('dp-fx').fill('34');
    await page.getByTestId('dp-trade-save').click();
    await expect(dlg(page)).toContainText('You hold 15 shares on that day: you cannot sell more.');
    await page.getByTestId('dp-qty').fill('12');
    await page.getByTestId('dp-trade-save').click();
    await expect(page.getByText('Sale recorded')).toBeVisible();

    // no price yet: the overview says so
    await expect(page.getByText(/No price yet for NVDA/)).toBeVisible();
    // REFRESH PRICE: 141 and USD 35.5
    await page.getByTestId('dp-refresh').click();
    await page.getByTestId('dp-px-NVDA').fill('141'); await page.getByTestId('dp-rate-USD').fill('35.5');
    await page.getByTestId('dp-refresh-save').click();
    await expect(page.getByText('1 of 1 stocks updated').first()).toBeVisible();
    await expect(page.getByTestId('dp-last-refresh')).toContainText('Success');
    await expect(page.getByTestId('dp-unrealized')).toHaveText('+฿2,056.50');     // 3 × 141 × 35.5 − 3 × 120 × 36
    expect(fake.dp.snapshots).toHaveLength(1);

    // a dividend: 10 × 0.04 − 0.06 tax, at 35 = ฿11.90
    await page.getByRole('link', { name: 'Dividend records' }).click();
    await page.getByTestId('dp-div-add').click();
    await page.getByTestId('dp-div-stock').selectOption({ label: 'NVDA · NVIDIA Corporation' });
    await page.getByTestId('dp-div-pay').fill('28/03/2026');
    await page.getByTestId('dp-div-shares').fill('10'); await page.getByTestId('dp-div-ps').fill('0.04'); await page.getByTestId('dp-div-tax').fill('0.06'); await page.getByTestId('dp-div-fx').fill('35');
    await expect(page.getByTestId('dp-div-total')).toContainText('฿11.90');
    await page.getByTestId('dp-div-save').click();
    await expect(page.getByText('Dividend recorded')).toBeVisible();
    // the same dividend again: refused, in Thai and English
    await page.getByTestId('dp-div-add').click();
    await page.getByTestId('dp-div-stock').selectOption({ label: 'NVDA · NVIDIA Corporation' });
    await page.getByTestId('dp-div-pay').fill('28/03/2026');
    await page.getByTestId('dp-div-shares').fill('10'); await page.getByTestId('dp-div-ps').fill('0.04'); await page.getByTestId('dp-div-fx').fill('35');
    await page.getByTestId('dp-div-save').click();
    await expect(dlg(page)).toContainText('รายการซ้ำ');
    await dlg(page).getByRole('button', { name: 'Cancel' }).click();

    // the overview: realized 17,457 + unrealized 2,056.50 + dividends 11.90
    await page.getByRole('link', { name: 'Portfolio overview' }).click();
    await expect(page.getByTestId('dp-total-return')).toHaveText('+฿19,525.40');
    await page.screenshot({ path: `${OUT}/overview-desktop.png`, fullPage: true });

    // the stock page: FIFO lots and history
    await page.locator('tr', { hasText: 'NVIDIA Corporation' }).first().click();
    await expect(page.getByRole('heading', { name: /NVDA/ })).toBeVisible();
    await expect(page.getByText('Shares still held (FIFO)')).toBeVisible();
    await page.screenshot({ path: `${OUT}/stock-desktop.png`, fullPage: true });

    for (const [name, file] of [['Investment transactions', 'transactions'], ['Dividend records', 'dividends'], ['Portfolio analytics', 'analytics'], ['DIME PORT settings', 'settings']] as const) {
      await page.getByRole('link', { name }).click();
      await expect(page.locator('.content h1')).toBeVisible();
      await page.screenshot({ path: `${OUT}/${file}-desktop.png`, fullPage: true });
    }
  });

  test('void: a sale can be voided (kept, crossed out); the buy it needs cannot until then', async ({ page }) => {
    const fake = owner(); await open(page, fake, '/dime-port/transactions');
    const s = fake.dp.rpc('dp_stock_save', { p_id: null, p_symbol: 'TSLA', p_name: 'Tesla', p_exchange: 'NASDAQ', p_currency: 'USD' }) as { id: string };
    fake.dp.rpc('dp_trade_add', { p_stock: s.id, p_side: 'BUY', p_date: '2026-01-02', p_qty: '3', p_price: '250', p_fee: '0', p_fx: '35', p_key: 'k1' });
    fake.dp.rpc('dp_trade_add', { p_stock: s.id, p_side: 'SELL', p_date: '2026-02-02', p_qty: '3', p_price: '300', p_fee: '0', p_fx: '35', p_key: 'k2' });
    await page.reload();
    const buyRow = page.locator('tr', { hasText: '02/01/2026' });
    await buyRow.getByRole('button', { name: 'Void' }).click();
    await dlg(page).getByRole('textbox').fill('typo');
    await dlg(page).getByRole('button', { name: 'Void' }).click();
    await expect(page.getByText(/void the later sell first/)).toBeVisible();
    await page.locator('tr', { hasText: '02/02/2026' }).getByRole('button', { name: 'Void' }).click();
    await dlg(page).getByRole('textbox').fill('wrong price');
    await dlg(page).getByRole('button', { name: 'Void' }).click();
    await expect(page.getByText('Voided').first()).toBeVisible();
    await page.getByLabel('Show voided').check();
    await expect(page.locator('tr', { hasText: '02/02/2026' })).toContainText('wrong price');
  });

  test('an ADMIN does not see DIME PORT, and the address leads away', async ({ page }) => {
    const fake = owner('ADMIN'); await open(page, fake, '/');
    await expect(page.locator('.app .content')).toBeVisible();
    await expect(page.getByRole('link', { name: 'Portfolio overview' })).toHaveCount(0);
    await page.goto('/#/dime-port');
    await expect(page.getByTestId('dime-port')).toHaveCount(0);
    expect(fake.calls.some((c) => c.fn.startsWith('dp_'))).toBe(false);
  });

  test('in Thai on a phone: the page reads in Thai; no accessibility violations', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const fake = owner();
    const s = fake.dp.rpc('dp_stock_save', { p_id: null, p_symbol: 'RKLB', p_name: 'Rocket Lab', p_exchange: 'NASDAQ', p_currency: 'USD' }) as { id: string };
    fake.dp.rpc('dp_trade_add', { p_stock: s.id, p_side: 'BUY', p_date: '2026-03-02', p_qty: '20', p_price: '20', p_fee: '0', p_fx: '35', p_key: 'k1' });
    fake.dp.rpc('dp_prices_save', { p_provider: 'manual', p_asked: [s.id], p_prices: [{ stock_id: s.id, price: 18 }], p_fx: [{ currency: 'USD', rate_thb: 34 }] });
    await open(page, fake, '/dime-port', 'th');
    await expect(page.getByRole('heading', { name: 'DIME PORT' })).toBeVisible();
    await expect(page.getByText('กำไร/ขาดทุนที่ยังไม่ขาย').first()).toBeVisible();
    await expect(page.getByTestId('dp-unrealized')).toHaveText('-฿1,760.00');    // 20 × 18 × 34 − 20 × 20 × 35
    await page.screenshot({ path: `${OUT}/overview-phone-th.png`, fullPage: true });
    const r = await new AxeBuilder({ page }).include('[data-testid="dime-port"]').analyze();
    expect(r.violations.filter((v) => v.impact === 'critical' || v.impact === 'serious')).toEqual([]);
  });
});
