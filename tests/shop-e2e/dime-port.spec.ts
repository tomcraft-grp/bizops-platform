// DIME PORT: the ledger (owner brief 2026-12-19, tests A–G): buys, sells and dividends typed in one Excel-like table on the page, saved together, kept after
// a reload, edited from the history, deleted (archived). Against the fake backend (fakeDimePort.ts): this proves the SCREENS; the same rules are proved in the
// database by supabase/tests/dime_port_ledger.sql + dime_port.sql, and the arithmetic (exact decimals, weighted average cost) by tests/unit/dimePortLedger.test.ts
// and dimePortCalc.test.ts.
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { FakeShop } from './fakeBackend';

const dlg = (page: Page) => page.locator('div[role="dialog"]');
// the table: row n (1 = first); each row has the same cells (testids); the last row is the empty one waiting
const row = (page: Page, n = 1) => page.getByTestId('dp-row').nth(n - 1);
const histRow = (page: Page, text: string) => page.locator('tr', { has: page.getByTestId('dp-edit') }).filter({ hasText: text });
const OUT = 'test-results/dime-port';

function owner(role: 'SUPER_ADMIN' | 'ADMIN' = 'SUPER_ADMIN'): FakeShop {
  const f = new FakeShop(); f.profile.role = role; f.profile.display_name = 'Owner'; return f;
}
async function open(page: Page, fake: FakeShop, hash = '/dime-port/stocks', lang: 'en' | 'th' = 'en') {
  await fake.install(page);
  await page.addInitScript((l) => { try { localStorage.setItem('bizops.lang', l); } catch { /* ignore */ } }, lang);
  await page.goto('/#' + hash);
}
type R = { date: string; kind?: 'BUY' | 'SELL' | 'DIVIDEND'; symbol?: string; name?: string; currency?: 'THB' | 'USD'; qty: string; price?: string; amount?: string; fee?: string; vat?: '0' | '7'; wht?: string; fx?: string; note?: string };
async function type(page: Page, n: number, o: R) {
  const r = row(page, n);
  if (o.kind) await r.getByTestId('dp-kind').selectOption(o.kind);
  if (o.symbol) await r.getByTestId('dp-symbol').fill(o.symbol);
  if (o.name) await r.getByTestId('dp-name').fill(o.name);
  if (o.currency) await r.getByTestId('dp-currency').selectOption(o.currency);
  await r.getByTestId('dp-date').fill(o.date);
  await r.getByTestId('dp-qty').fill(o.qty);
  if (o.price) await r.getByTestId('dp-price').fill(o.price);
  if (o.amount) await r.getByTestId('dp-amount').fill(o.amount);
  if (o.fee) await r.getByTestId('dp-fee').fill(o.fee);
  if (o.vat) await r.getByTestId('dp-vat').selectOption(o.vat);
  if (o.wht) await r.getByTestId('dp-wht').fill(o.wht);
  if (o.fx) await r.getByTestId('dp-fx').fill(o.fx);
  if (o.note) await r.getByTestId('dp-note').fill(o.note);
}

test.describe('DIME PORT ledger', () => {
  test.use({ viewport: { width: 1440, height: 900 }, locale: 'en-US' });

  test('A–E, G, F: five rows saved at once and kept after a reload; an old price edited; a partial sale; a dividend', async ({ page }) => {
    const fake = owner(); await open(page, fake);
    await expect(page.getByRole('heading', { name: 'My stocks' })).toBeVisible();
    await expect(page.getByTestId('dp-row')).toHaveCount(1);                     // only the empty row waiting
    await expect(page.getByTestId('dp-save-all')).toBeDisabled();

    // Test A: THB, 10 × 100, no VAT = ฿1,000
    await type(page, 1, { symbol: 'aot', name: 'Airports of Thailand', currency: 'THB', date: '05/01/2026', qty: '10', price: '100' });
    await expect(row(page, 1).getByTestId('dp-total-thb')).toHaveText('฿1,000.00');
    await expect(page.getByTestId('dp-row')).toHaveCount(2);                     // a new empty row waits under it
    // Test B: USD, 10 NVDA × 180 at 32.50 = $1,800 = ฿58,500
    await type(page, 2, { symbol: 'NVDA', name: 'NVIDIA Corporation', currency: 'USD', date: '06/01/2026', qty: '10', price: '180', fx: '32.50' });
    await expect(row(page, 2).getByTestId('dp-amount')).toHaveAttribute('placeholder', '1800.00');
    await expect(row(page, 2).getByTestId('dp-total')).toHaveText('$1,800.00');
    await expect(row(page, 2).getByTestId('dp-total-thb')).toHaveText('฿58,500.00');
    // Test C: a fee of ฿1,000 with 7% VAT on top: VAT ฿70, fee + VAT ฿1,070 (the shares themselves carry no VAT)
    await type(page, 3, { symbol: 'CPALL', name: 'CP ALL', currency: 'THB', date: '07/01/2026', qty: '100', price: '50', fee: '1000', vat: '7' });
    await expect(row(page, 3).getByTestId('dp-vat-amount')).toHaveAttribute('placeholder', '70.00');
    await expect(row(page, 3).getByTestId('dp-total-thb')).toHaveText('฿6,070.00');   // 5,000 + 1,000 + 70
    // the owner's screenshot case: shares and the amount paid, no price: the price is worked out
    await type(page, 4, { symbol: 'RKLB', name: 'Rocket Lab', currency: 'USD', date: '08/01/2026', qty: '1.0685807', amount: '200', fee: '8.92', fx: '34.07' });
    await expect(row(page, 4).getByTestId('dp-price')).toHaveAttribute('placeholder', '187.164151');
    await expect(row(page, 4).getByTestId('dp-total-thb')).toHaveText('฿7,117.90');   // 208.92 × 34.07
    await type(page, 5, { symbol: 'TSLA', name: 'Tesla', currency: 'USD', date: '09/01/2026', qty: '3', price: '250', fx: '33' });
    await expect(page.getByTestId('dp-unsaved')).toHaveText('5 rows not saved yet');
    await expect(page.getByTestId('dp-grid-sum')).toHaveText('฿97,437.90');
    await page.screenshot({ path: `${OUT}/ledger-typed-desktop.png`, fullPage: true });

    // Test D: one save for all five, then a reload: all five still there
    await expect(page.getByTestId('dp-save-all')).toHaveText(/Save all \(5\)/);
    await page.getByTestId('dp-save-all').click();
    await expect(page.getByText('5 rows saved')).toBeVisible();
    expect(fake.calls.filter((c) => c.fn === 'dp_ledger_save')).toHaveLength(1);
    expect(fake.dp.trades).toHaveLength(5);
    expect(fake.dp.trades.find((x) => x.price === 187.164151)).toMatchObject({ amount: 200, fee: 8.92, total: 208.92 });
    expect(fake.dp.trades.find((x) => x.fee === 1000)).toMatchObject({ vat_rate: 7, vat_mode: 'excl', vat_amount: 70, total: 6070 });
    await page.reload();
    await expect(page.getByTestId('dp-edit')).toHaveCount(5);
    for (const s of ['AOT', 'NVDA', 'CPALL', 'RKLB', 'TSLA']) await expect(histRow(page, s)).toHaveCount(1);
    await expect(page.getByTestId('dp-invested')).toHaveText('฿97,437.90');
    await expect(page.getByTestId('dp-fees')).toHaveText('฿1,373.90');           // 1,070 + 8.92 × 34.07
    await page.screenshot({ path: `${OUT}/ledger-saved-desktop.png`, fullPage: true });

    // Test E: the NVDA price was 200, not 180: edit brings it up into the table; the cost follows; the old values are kept
    await histRow(page, 'NVDA').getByTestId('dp-edit').click();
    await expect(row(page, 1).getByTestId('dp-symbol')).toHaveValue('NVDA');
    await row(page, 1).getByTestId('dp-price').fill('200');
    await expect(row(page, 1).getByTestId('dp-total-thb')).toHaveText('฿65,000.00');
    await page.getByTestId('dp-save-all').click();
    await expect(page.getByText('1 row saved')).toBeVisible();
    expect(fake.dp.trades).toHaveLength(5);
    expect(fake.dp.revisions).toHaveLength(1);
    await expect(page.getByTestId('dp-invested')).toHaveText('฿103,937.90');
    await expect(histRow(page, 'NVDA')).toContainText('edited');

    // Test G: on the NVDA page, sell 4 of 10 at $220, rate 33: realized 4 × 220 × 33 − 4 × 6,500 = ฿3,040; 6 left
    await page.locator('tr', { hasText: 'NVIDIA Corporation' }).first().click();
    await expect(page.getByRole('heading', { level: 1, name: /NVDA/ })).toBeVisible();
    await expect(page.getByTestId('dp-avg')).toHaveText('$200.00');
    await expect(row(page, 1).getByTestId('dp-symbol')).toHaveValue('NVDA');
    await type(page, 1, { kind: 'SELL', date: '01/03/2026', qty: '20', price: '220', fx: '33' });
    await page.getByTestId('dp-save-all').click();
    await expect(page.getByText('Row 1: You hold 10 shares on that day: you cannot sell more.')).toBeVisible();
    await row(page, 1).getByTestId('dp-qty').fill('4');
    await page.getByTestId('dp-save-all').click();
    await expect.poll(() => fake.dp.trades.filter((x) => x.side === 'SELL').length).toBe(1);
    await expect(page.getByTestId('dp-held')).toHaveText('6');
    await expect(page.getByTestId('dp-stock-realized')).toHaveText('+฿3,040.00');
    await expect(page.getByTestId('dp-avg')).toHaveText('$200.00');              // a sale does not change the average cost

    // Test F: a USD dividend with withholding tax: 6 × 0.50 = $3.00 − 0.45 tax = $2.55, at 34 = ฿86.70
    await type(page, 1, { kind: 'DIVIDEND', date: '15/03/2026', qty: '6', price: '0.50', wht: '0.45', fx: '34' });
    await expect(row(page, 1).getByTestId('dp-total')).toHaveText('$2.55');
    await expect(row(page, 1).getByTestId('dp-total-thb')).toHaveText('฿86.70');
    await page.getByTestId('dp-save-all').click();
    await expect.poll(() => fake.dp.dividends.length).toBe(1);
    await expect(page.getByTestId('dp-unsaved')).toHaveCount(0);                 // the table is cleared once the save is back
    expect(fake.dp.dividends[0]).toMatchObject({ gross: 3, withholding_tax: 0.45, net: 2.55, net_thb: 86.7 });
    // the same dividend again: refused by the server, the row named, nothing saved
    await type(page, 1, { kind: 'DIVIDEND', date: '15/03/2026', qty: '6', price: '0.50', wht: '0.45', fx: '34' });
    await page.getByTestId('dp-save-all').click();
    await expect(page.getByText(/Row 1:[\s\S]*รายการซ้ำ/)).toBeVisible();
    expect(fake.dp.dividends).toHaveLength(1);
    await row(page, 1).getByTestId('dp-remove').click();
    await page.screenshot({ path: `${OUT}/stock-desktop.png`, fullPage: true });

    await page.getByRole('link', { name: 'Portfolio overview' }).click();
    await expect(page.getByTestId('dp-dividends')).toHaveText('฿86.70');
    await expect(page.getByTestId('dp-realized')).toHaveText('+฿3,040.00');
    await page.screenshot({ path: `${OUT}/overview-desktop.png`, fullPage: true });
    for (const [name, file] of [['Investment transactions', 'transactions'], ['Dividend records', 'dividends'], ['Portfolio analytics', 'analytics'], ['DIME PORT settings', 'settings']] as const) {
      await page.getByRole('link', { name }).click();
      await expect(page.locator('.content h1')).toBeVisible();
      await page.screenshot({ path: `${OUT}/${file}-desktop.png`, fullPage: true });
    }
  });

  test('paste from Excel, F8, Enter, Ctrl+S; a failed row saves nothing', async ({ page }) => {
    const fake = owner(); await open(page, fake);
    // two rows copied from a sheet: Date, Type, Symbol, Name, Currency, Shares, Price, Amount, Fee, VAT %, Rate, Notes
    const sheet = '05/01/2026\tBuy\tMSFT\tMicrosoft\tUSD\t2\t400\t\t1\t0\t33\tfrom Excel\n06/01/2569\tซื้อ\tAAPL\tApple\tUSD\t3\t200\t\t\t\t33.5\t\n';
    await row(page, 1).getByTestId('dp-date').focus();
    await page.evaluate((text) => {
      const dt = new DataTransfer(); dt.setData('text/plain', text);
      document.activeElement!.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
    }, sheet);
    await expect(page.getByText('2 rows pasted')).toBeVisible();
    await expect(row(page, 1).getByTestId('dp-symbol')).toHaveValue('MSFT');
    await expect(row(page, 1).getByTestId('dp-total')).toHaveText('$801.00');
    await expect(row(page, 2).getByTestId('dp-symbol')).toHaveValue('AAPL');
    await expect(row(page, 2).getByTestId('dp-date')).toHaveValue('06/01/2026');   // a Buddhist year (2569) becomes 2026
    await expect(row(page, 2).getByTestId('dp-vat')).toHaveValue('0');             // an empty VAT cell = no VAT
    // F8 on the empty row copies the row above
    await row(page, 3).getByTestId('dp-qty').focus();
    await page.keyboard.press('F8');
    await expect(row(page, 3).getByTestId('dp-symbol')).toHaveValue('AAPL');
    await expect(page.getByTestId('dp-row')).toHaveCount(4);
    // Enter: the same cell one row down
    await row(page, 1).getByTestId('dp-qty').focus();
    await page.keyboard.press('Enter');
    await expect(row(page, 2).getByTestId('dp-qty')).toBeFocused();
    // the copy is a sale of 10 AAPL: more than the 3 bought above it; the table says so before sending
    await row(page, 3).getByTestId('dp-kind').selectOption('SELL');
    await row(page, 3).getByTestId('dp-qty').fill('10');
    await page.keyboard.press('Control+s');
    await expect(page.getByText('Row 3: You hold 3 shares on that day: you cannot sell more.')).toBeVisible();
    expect(fake.calls.filter((c) => c.fn === 'dp_ledger_save')).toHaveLength(0);
    // the server refuses a row too (a stock recorded in USD typed in THB elsewhere): all rows or none
    fake.dp.rpc('dp_ledger_save', { p_rows: [{ row: 1, op: 'add', key: 'seed-1', kind: 'BUY', stock: { symbol: 'META', name: 'Meta', exchange: 'NASDAQ', currency: 'USD' }, date: '2026-01-02', qty: '1', price: '500', fx: '33' }] });
    expect(() => fake.dp.rpc('dp_ledger_save', { p_rows: [
      { row: 1, op: 'add', key: 'k-a', kind: 'BUY', stock: { symbol: 'AMD', name: 'AMD', exchange: 'NASDAQ', currency: 'USD' }, date: '2026-01-02', qty: '1', price: '100', fx: '33' },
      { row: 2, op: 'add', key: 'k-b', kind: 'BUY', stock_id: fake.dp.stocks[0].id, currency: 'THB', date: '2026-01-02', qty: '1', price: '100', fx: '1' },
    ] })).toThrow(/DP_CURRENCY_MISMATCH.*\[row 2\]/);
    expect(fake.dp.stocks.map((s) => s.symbol)).toEqual(['META']);              // AMD of row 1 was not kept
    // the sale fixed to 2: Ctrl+S saves the three rows in one call
    await row(page, 3).getByTestId('dp-qty').fill('2');
    await row(page, 3).getByTestId('dp-qty').focus();
    await page.keyboard.press('Control+s');
    await expect(page.getByText('3 rows saved')).toBeVisible();
    expect(fake.dp.trades.filter((x) => x.client_key !== 'seed-1').map((x) => [x.side, x.qty, x.price, x.reason])).toEqual([['BUY', 2, 400, 'from Excel'], ['BUY', 3, 200, null], ['SELL', 2, 200, null]]);
  });

  test('delete: a sale can be deleted (archived, shown with Show deleted); the buy it needs cannot until then', async ({ page }) => {
    const fake = owner();
    fake.dp.rpc('dp_ledger_save', { p_rows: [
      { row: 1, op: 'add', key: 'k1', kind: 'BUY', stock: { symbol: 'TSLA', name: 'Tesla', exchange: 'NASDAQ', currency: 'USD' }, date: '2026-01-02', qty: '3', price: '250', fx: '35' },
      { row: 2, op: 'add', key: 'k2', kind: 'SELL', stock: { symbol: 'TSLA', name: 'Tesla', exchange: 'NASDAQ', currency: 'USD' }, date: '2026-02-02', qty: '3', price: '300', fx: '35' },
    ] });
    await open(page, fake, '/dime-port/transactions');
    await histRow(page, '02/01/2026').getByTestId('dp-delete').click();
    await dlg(page).getByRole('button', { name: 'Delete' }).click();
    await expect(page.getByText(/void the later sell first/)).toBeVisible();
    await histRow(page, '02/02/2026').getByTestId('dp-delete').click();
    await dlg(page).getByRole('textbox').fill('wrong price');
    await dlg(page).getByRole('button', { name: 'Delete' }).click();
    await expect(page.getByText('Deleted').first()).toBeVisible();
    await expect(page.getByTestId('dp-edit')).toHaveCount(1);
    await page.getByLabel('Show deleted').check();
    await expect(page.locator('tr', { hasText: '02/02/2026' })).toContainText('wrong price');
    expect(fake.dp.trades.find((x) => x.side === 'SELL')!.voided_at).toBeTruthy();
  });

  test('an ADMIN does not see DIME PORT, and the address leads away', async ({ page }) => {
    const fake = owner('ADMIN'); await open(page, fake, '/');
    await expect(page.locator('.app .content')).toBeVisible();
    await expect(page.getByRole('link', { name: 'Portfolio overview' })).toHaveCount(0);
    await page.goto('/#/dime-port/stocks');
    await expect(page.getByTestId('dime-port')).toHaveCount(0);
    expect(fake.calls.some((c) => c.fn.startsWith('dp_'))).toBe(false);
  });

  test('in Thai on a phone: the overview and the table read in Thai, a card per row; no accessibility violations', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const fake = owner();
    fake.dp.rpc('dp_ledger_save', { p_rows: [{ row: 1, op: 'add', key: 'k1', kind: 'BUY', stock: { symbol: 'RKLB', name: 'Rocket Lab', exchange: 'NASDAQ', currency: 'USD' }, date: '2026-03-02', qty: '20', price: '20', fx: '35' }] });
    const s = fake.dp.stocks[0];
    fake.dp.rpc('dp_prices_save', { p_provider: 'manual', p_asked: [s.id], p_prices: [{ stock_id: s.id, price: 18 }], p_fx: [{ currency: 'USD', rate_thb: 34 }] });
    await open(page, fake, '/dime-port', 'th');
    await expect(page.getByRole('heading', { name: 'DIME PORT' })).toBeVisible();
    await expect(page.getByText('กำไร/ขาดทุนที่ยังไม่ขาย').first()).toBeVisible();
    await expect(page.getByTestId('dp-unrealized')).toHaveText('-฿1,760.00');    // 20 × 18 × 34 − 20 × 20 × 35
    await page.screenshot({ path: `${OUT}/overview-phone-th.png`, fullPage: true });
    let r = await new AxeBuilder({ page }).include('[data-testid="dime-port"]').analyze();
    expect(r.violations.filter((v) => v.impact === 'critical' || v.impact === 'serious')).toEqual([]);

    await page.goto('/#/dime-port/stocks');
    await type(page, 1, { symbol: 'RKLB', date: '05/03/2026', qty: '5', price: '19', fx: '34' });
    await expect(row(page, 1).getByTestId('dp-total-thb')).toHaveText('฿3,230.00');
    await expect(page.getByTestId('dp-save-all')).toContainText('บันทึก');
    const box = await row(page, 1).boundingBox();
    expect(box!.width).toBeLessThanOrEqual(390);                                // a card, not a 1,700-pixel row
    await page.screenshot({ path: `${OUT}/stocks-phone-th.png`, fullPage: true });
    r = await new AxeBuilder({ page }).include('[data-testid="dime-port"]').analyze();
    expect(r.violations.filter((v) => v.impact === 'critical' || v.impact === 'serious')).toEqual([]);
    await page.getByTestId('dp-save-all').click();
    await expect(page.getByText('บันทึกแล้ว 1 แถว')).toBeVisible();
  });
});
