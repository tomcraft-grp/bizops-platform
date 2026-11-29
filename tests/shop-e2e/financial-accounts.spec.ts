// Payments & wallet → Financial accounts against the fake backend (fakeWallet.ts mirrors 20261130100000_financial_accounts.sql, which is
// tested for real by supabase/tests/financial_accounts.sql). These tests prove the SCREENS: a manager can add a bank account, a cash wallet
// and link a QR, every account is linked to the chart of accounts on this device (unsuitable codes are refused with the reason), the
// customer switch decides what the customer app is offered, switching off asks first and keeps the record, and a viewer only reads.
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { FakeShop } from './fakeBackend';
import type { FRole } from './fakeWallet';

test.use({ viewport: { width: 1440, height: 900 }, locale: 'en-US' });
test.setTimeout(120_000);

async function open(page: Page, fake: FakeShop, role: FRole = 'manager', lang: 'en' | 'th' = 'en') {
  fake.profile.role = 'SUPER_ADMIN'; fake.profile.display_name = 'Owner'; fake.w.role = role;
  const errors: string[] = [];
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push(e.message));
  await fake.install(page);
  await page.addInitScript((l) => { try { localStorage.setItem('bizops.lang', l); } catch { /* ignore */ } }, lang);
  await page.goto('/#/payments');
  await page.getByRole('tab', { name: lang === 'en' ? 'Financial accounts' : 'บัญชีการเงิน' }).click();
  const fa = page.getByTestId('financial-accounts');
  await expect(fa.locator('table.t tbody tr').first()).toBeVisible();
  return { fa, errors };
}
const qr = (fake: FakeShop, linked: string | null = null) => fake.paymentAccounts.push({ id: 'acct-1', label: 'KASIKORN BANK', kind: 'promptpay', target: '0812345678', target_type: 'phone', merchant_name: 'Test shop', is_default: true, active: true, created_at: new Date().toISOString(), bank_account_id: linked });
const methods = (fake: FakeShop) => (fake.rpc('finance_payment_methods', {}) as { banks: { code: string }[] }).banks.map((b) => b.code);

test('the overview: cards counted from the records, a type badge per row, masked numbers, the ledger account, what customers see', async ({ page }) => {
  const fake = new FakeShop(); qr(fake);
  fake.w.cashWallets.push({ id: 'cash-shop', code: 'SHOP', name: 'Shop cash', description: null, gl_account_code: '1100', sort_order: 10, active: true, created_at: '', updated_at: '' });
  const { fa, errors } = await open(page, fake);
  const kpi = (label: string) => fa.locator('.kpi', { hasText: label });
  await expect(kpi('Active accounts')).toContainText('4'); await expect(kpi('Bank accounts')).toContainText('2'); await expect(kpi('QR payment methods')).toContainText('1');
  await expect(kpi('Cash wallets')).toContainText('1'); await expect(kpi('Shown to customers')).toContainText('3');
  const scb = fa.getByTestId('fa-row-bank-SCB');
  await expect(scb).toContainText('Bank'); await expect(scb).toContainText('••6251'); await expect(scb).not.toContainText('5194026251');
  await expect(scb).toContainText('1110'); await expect(scb).toContainText('default bank account (not linked)');   // SCB has no code of its own yet: honest about it
  await expect(fa.getByTestId('fa-row-cash-SHOP')).toContainText('Never (internal)'); await expect(fa.getByTestId('fa-row-cash-SHOP')).toContainText('1100');
  await expect(fa.getByTestId('fa-row-qr-acct-1')).toContainText('At checkout');
  await expect(fa).toContainText('is not linked to a bank account');
  await expect(fa).toContainText('share ledger account 1110');                                       // SCB and BBL both post to the default bank account
  // the cards filter the list
  await kpi('Cash wallets').click(); await expect(fa.locator('table.t tbody tr')).toHaveCount(1);
  await kpi('Active accounts').click(); await expect(fa.locator('table.t tbody tr')).toHaveCount(4);
  // details
  await scb.getByRole('button', { name: /Details of/ }).click();
  const d = page.getByTestId('fa-details');
  await expect(d).toContainText('519-4-02625-1'); await expect(d).toContainText('Shown at checkout and wallet top-up');
  expect(errors).toEqual([]);
});

test('a cash wallet: suggested code and ledger account, an unsuitable ledger account is refused with the reason, names must be unique', async ({ page }) => {
  const fake = new FakeShop();
  const { fa, errors } = await open(page, fake);
  await fa.getByTestId('fa-add').click(); await page.getByTestId('fa-choose-cash').click();
  const dlg = page.getByTestId('fa-cash-form');
  await expect(dlg).toContainText('Cash wallets should generally be linked to a Cash or cash-equivalent asset account');
  await dlg.getByLabel('Wallet name').fill('Delivery cash');
  await expect(dlg.getByLabel('Code', { exact: true })).toHaveValue('DELI_CASH');
  await expect(dlg.getByTestId('coa-picker').locator('.fa-coa-chosen')).toContainText('1100');          // the ledger's cash account, recommended
  await expect(dlg.locator('.fa-fit.good')).toBeVisible();
  // an income account: refused, with a reason a non-accountant understands
  const picker = dlg.getByTestId('coa-picker');
  await picker.getByLabel('Search the chart of accounts').fill('4010');
  await picker.getByRole('option').first().click();
  await expect(dlg.locator('.fa-fit.bad')).toContainText('income account');
  await page.getByTestId('fa-save').click();
  await expect(page.locator('.modal')).toContainText('income account');
  expect(fake.w.cashWallets).toHaveLength(0);                                                          // nothing was sent
  await picker.getByLabel('Search the chart of accounts').fill('1100'); await picker.getByRole('option').first().click();
  await page.getByTestId('fa-save').click();
  await expect(fa.getByTestId('fa-row-cash-DELI_CASH')).toContainText('Delivery cash');
  expect(fake.w.cashWallets[0]).toMatchObject({ code: 'DELI_CASH', name: 'Delivery cash', gl_account_code: '1100', active: true });
  expect(methods(fake)).toEqual(['SCB', 'BBL']);                                                       // never offered to customers
  // a second wallet with the same name is refused
  await fa.getByTestId('fa-add').click(); await page.getByTestId('fa-choose-cash').click();
  await page.getByTestId('fa-cash-form').getByLabel('Wallet name').fill('delivery CASH');
  await page.getByTestId('fa-save').click();
  await expect(page.locator('.modal')).toContainText('Another cash wallet already has this name');
  await page.locator('.modal').getByRole('button', { name: 'Cancel' }).click();
  // a third and fourth wallet: no limit
  for (const name of ['Petty cash', 'Cash reserve']) {
    await fa.getByTestId('fa-add').click(); await page.getByTestId('fa-choose-cash').click();
    await page.getByTestId('fa-cash-form').getByLabel('Wallet name').fill(name); await page.getByTestId('fa-save').click();
    await expect(page.locator('.modal')).toHaveCount(0);
  }
  await expect(fa.locator('.kpi', { hasText: 'Cash wallets' })).toContainText('3');
  // order: move the last wallet up
  await fa.locator('.kpi', { hasText: 'Cash wallets' }).click();
  await fa.locator('table.t tbody tr').last().getByRole('button', { name: /Move .* up/ }).click();
  await expect.poll(() => fake.w.cashWallets.slice().sort((a, b) => a.sort_order - b.sort_order).map((w) => w.name)).toEqual(['Delivery cash', 'Cash reserve', 'Petty cash']);
  // switch one off: asked first, kept, and back on
  await fa.getByTestId('fa-row-cash-PETT_CASH').getByRole('switch', { name: /Petty cash active/ }).click();
  await expect(page.locator('.modal')).toContainText('Its history, balances and journals stay exactly as they are');
  await page.getByRole('button', { name: 'Switch off' }).click();
  await expect.poll(() => fake.w.cashWallets.find((w) => w.code === 'PETT_CASH')?.active).toBe(false);
  await fa.getByTestId('fa-row-cash-PETT_CASH').getByRole('switch', { name: /Petty cash active/ }).click();
  await expect.poll(() => fake.w.cashWallets.find((w) => w.code === 'PETT_CASH')?.active).toBe(true);
  expect(errors).toEqual([]);
});

test('customer visibility is independent per bank account and decides what the customer app is offered', async ({ page }) => {
  const fake = new FakeShop();
  const { fa, errors } = await open(page, fake);
  expect(methods(fake)).toEqual(['SCB', 'BBL']);
  await fa.getByTestId('fa-row-bank-BBL').getByRole('switch', { name: /Show .*BBL.* on the customer app/ }).click();
  await expect(fa.getByTestId('fa-row-bank-BBL')).toContainText('Hidden');
  expect(methods(fake)).toEqual(['SCB']);
  expect(fake.w.banks.find((b) => b.code === 'BBL')!.active).toBe(true);                               // hidden, still active for staff use
  await expect(fa.locator('.kpi', { hasText: 'Shown to customers' })).toContainText('1');
  await fa.getByTestId('fa-row-bank-BBL').getByRole('switch', { name: /Show .*BBL.* on the customer app/ }).click();
  await expect.poll(() => methods(fake)).toEqual(['SCB', 'BBL']);
  // the customer order of the list follows the display order
  await fa.getByTestId('fa-row-bank-BBL').getByRole('button', { name: /Move .* up/ }).click();
  await expect.poll(() => methods(fake)).toEqual(['BBL', 'SCB']);
  expect(errors).toEqual([]);
});

test('editing a bank account: link its own ledger account; a QR is linked to the bank that receives its money', async ({ page }) => {
  const fake = new FakeShop(); qr(fake);
  const { fa, errors } = await open(page, fake);
  await fa.getByTestId('fa-row-bank-SCB').getByRole('button', { name: /Edit/ }).click();
  const dlg = page.getByTestId('fa-bank-form');
  await expect(dlg).toContainText('Now: not linked, so the ledger\'s default bank account is used');
  await dlg.getByTestId('coa-picker').getByRole('button', { name: /1110/ }).click();                       // the recommendation
  await dlg.getByLabel('Name for this account (optional)').fill('SCB shop account');
  await page.getByTestId('fa-save').click();
  await expect(fa.getByTestId('fa-row-bank-SCB')).toContainText('SCB shop account');
  expect(fake.w.banks.find((b) => b.code === 'SCB')).toMatchObject({ gl_account_code: '1110', display_name: 'SCB shop account', account_no: '5194026251', show_to_customers: true });
  await fa.getByTestId('fa-row-qr-acct-1').getByRole('combobox', { name: 'Money goes to' }).selectOption('bank-bbl');
  await expect.poll(() => fake.w.qrBankId).toBe('bank-bbl');
  await expect(fa).not.toContainText('is not linked to a bank account');
  // the add flow for a QR explains that it is not a second balance and opens the QR reader
  await fa.getByTestId('fa-add').click(); await page.getByTestId('fa-choose-qr').click();
  await expect(page.locator('.modal')).toContainText('A QR method does not create a separate bank balance');
  await expect(page.locator('.modal').getByRole('button', { name: /Upload the shop/ })).toBeVisible();
  expect(errors).toEqual([]);
});

test('a viewer reads everything and changes nothing', async ({ page }) => {
  const fake = new FakeShop(); qr(fake, 'bank-scb');
  const { fa, errors } = await open(page, fake, 'viewer');
  await expect(fa.getByTestId('fa-add')).toHaveCount(0);
  await expect(fa.getByRole('switch')).toHaveCount(0);
  await expect(fa.getByRole('button', { name: /Edit/ })).toHaveCount(0);
  await expect(fa.getByRole('combobox', { name: 'Money goes to' })).toHaveCount(0);
  await expect(fa).toContainText('Only a finance manager can add or change financial accounts');
  await expect(fa.getByTestId('fa-row-qr-acct-1')).toContainText('1110');
  expect(errors).toEqual([]);
});

test('Thai, axe in light and dark theme, and a phone: nothing in English left on the page, nothing cut off', async ({ page }) => {
  const fake = new FakeShop(); qr(fake);
  fake.w.cashWallets.push({ id: 'cash-shop', code: 'SHOP', name: 'เงินสดหน้าร้าน', description: null, gl_account_code: '1100', sort_order: 10, active: true, created_at: '', updated_at: '' });
  const { fa, errors } = await open(page, fake, 'manager', 'th');
  await expect(fa).toContainText('บัญชีการเงิน'); await expect(fa).toContainText('กระเป๋าเงินสด'); await expect(fa).toContainText('ไม่แสดง (ภายใน)');
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    const r = await new AxeBuilder({ page }).include('[data-testid=financial-accounts]').withTags(['wcag2a', 'wcag2aa']).analyze();
    expect(r.violations.map((v) => `${v.id}: ${v.nodes.slice(0, 2).map((n) => n.target.join(' ')).join(' | ')}`), scheme).toEqual([]);
  }
  await page.emulateMedia({ colorScheme: 'light' });
  await fa.getByTestId('fa-add').click(); await page.getByTestId('fa-choose-bank').click();
  await expect(page.getByTestId('fa-bank-form')).toContainText('เลือกบัญชีในผังบัญชีที่แทนบัญชีธนาคารจริงนี้');
  const m = await new AxeBuilder({ page }).include('.modal').withTags(['wcag2a', 'wcag2aa']).analyze();
  expect(m.violations.map((v) => v.id)).toEqual([]);
  await page.locator('.modal').getByRole('button', { name: 'ยกเลิก' }).click();
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
  await expect(fa.getByTestId('fa-add')).toBeVisible();
  if (process.env.FA_SHOTS) { await page.screenshot({ path: `${process.env.FA_SHOTS}/fa-390.png`, fullPage: true }); }
  expect(errors).toEqual([]);
});

test('cash books: opening balance once, a cash count that is short records the difference, the ledger shows each movement; a viewer only reads', async ({ page }) => {
  const fake = new FakeShop();
  fake.w.cashWallets.push({ id: 'cash-shop', code: 'SHOP', name: 'Shop cash', description: null, gl_account_code: '1100', sort_order: 10, active: true, created_at: '', updated_at: '' });
  const { errors } = await open(page, fake);
  const books = page.getByTestId('cash-books');
  await expect(books.getByTestId('cb-card')).toContainText('no opening balance yet');
  await books.getByTestId('cb-opening').click();
  await page.locator('.modal').getByLabel('Amount (฿)').fill('5000'); await page.getByTestId('cb-save').click();
  await expect(books.getByTestId('cb-balance')).toHaveText(/5,000/);
  await expect(books.getByTestId('cb-opening')).toHaveCount(0);                                        // once only
  // the drawer holds 4,950: short by 50
  await books.getByTestId('cb-adjust').click();
  const m = page.locator('.modal');
  await m.getByLabel('Cash counted (฿)').fill('4950');
  await expect(m.getByTestId('cb-diff')).toContainText('Short by');
  await m.getByLabel('Reason (required)').fill('short'); await page.getByTestId('cb-save').click();
  await expect(m).toBeVisible();                                                                        // the reason is too short: nothing sent
  expect(fake.w.cashTxns).toHaveLength(1);
  await m.getByLabel('Reason (required)').fill('Counted at closing, 50 missing'); await page.getByTestId('cb-save').click();
  await expect(books.getByTestId('cb-balance')).toHaveText(/4,950/);
  expect(fake.w.cashTxns.map((t) => [t.txn_type, t.direction, t.amount])).toEqual([['OPENING', 'in', 5000], ['ADJUSTMENT', 'out', 50]]);
  const ledger = books.getByTestId('cb-ledger');
  await expect(ledger.locator('tbody tr')).toHaveCount(2);
  await expect(ledger.locator('tbody tr').first()).toContainText('Cash count adjustment');
  await expect(books).toContainText('Cash book check: every balance equals the sum of its movements');
  expect(errors).toEqual([]);
  // a viewer sees the balance, cannot change it
  const fake2 = new FakeShop(); fake2.w.cashWallets.push({ ...fake.w.cashWallets[0] }); fake2.w.cashTxns = fake.w.cashTxns.map((t) => ({ ...t }));
  const page2 = await page.context().newPage();
  await open(page2, fake2, 'viewer');
  await expect(page2.getByTestId('cash-books').getByTestId('cb-balance')).toHaveText(/4,950/);
  await expect(page2.getByTestId('cb-adjust')).toHaveCount(0); await expect(page2.getByTestId('cb-opening')).toHaveCount(0);
});
