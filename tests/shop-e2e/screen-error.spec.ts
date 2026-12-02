// A page that breaks while drawing stays inside its page (src/ui/ErrorBoundary.tsx): the menu still works, moving to another page clears it.
// The break is made the realistic way: the server answers the bank book check with something that is not a list. Real Chrome, fake backend.
import { expect, test, type Page, type Route } from '@playwright/test';
import { FakeShop } from './fakeBackend';

test.use({ viewport: { width: 1440, height: 900 }, locale: 'en-US' });
test.setTimeout(120_000);
const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*', 'access-control-expose-headers': '*' };
const json = (r: Route, body: unknown) => r.fulfill({ status: 200, headers: cors, contentType: 'application/json', body: JSON.stringify(body) });

async function open(page: Page, lang: 'en' | 'th') {
  const fake = new FakeShop(); fake.profile.role = 'SUPER_ADMIN'; fake.profile.display_name = 'Owner'; fake.w.role = 'manager';
  const pageErrors: string[] = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));
  await fake.install(page);
  const ok = (r: Route) => r.request().method() === 'OPTIONS';
  await page.route('**/rest/v1/rpc/finance_bank_overview', (r) => (ok(r) ? r.fallback() : json(r, fake.w.banks.map((b) => ({ id: b.id, code: b.code, bank_name_th: b.bank_name_th, bank_name_en: b.bank_name_en,
    account_name: b.account_name, last4: b.account_no.slice(-4), active: b.active, balance: 0, updated_at: null, has_opening: false, txns: 0, expense_out: 0 })))));
  await page.route('**/rest/v1/rpc/finance_bank_reconcile', (r) => (ok(r) ? r.fallback() : json(r, [])));
  await page.route('**/rest/v1/rpc/finance_bank_ledger', (r) => (ok(r) ? r.fallback() : json(r, { balance: 0, total: 0, items: [] })));
  // a broken answer: an object where the page expects a list
  await page.route('**/rest/v1/rpc/finance_bank_book_check', (r) => (ok(r) ? r.fallback() : json(r, { length: 1, oops: true })));
  await page.addInitScript((l) => { try { localStorage.setItem('bizops.lang', l); } catch { /* ignore */ } }, lang);
  await page.goto('/#/payments?tab=banks');
  return { pageErrors };
}

test('a page that breaks shows a message with a code inside the page; the menu still works and another page opens normally', async ({ page }) => {
  await open(page, 'en');
  const err = page.locator('.content').getByTestId('screen-error');
  await expect(err).toBeVisible();
  await expect(err).toContainText('This page ran into a problem');
  await expect(page.getByTestId('screen-error-code')).toHaveText(/^E\d{4}-\d{4}-[0-9A-Z]{4}$/);
  await expect(page.locator('.sidebar, nav').first()).toBeVisible();                 // the shell is still there
  await expect(page.locator('.user-chip')).toBeVisible();
  await err.getByRole('button', { name: 'Try again' }).click();                         // same broken answer: still contained
  await expect(page.locator('.content').getByTestId('screen-error')).toBeVisible();
  await page.getByRole('link', { name: 'Orders', exact: true }).first().click();       // another page through the menu
  await expect(page.locator('.content h1')).toHaveText('Orders');
  await expect(page.getByTestId('screen-error')).toHaveCount(0);
});

test('Thai: the message is in Thai', async ({ page }) => {
  await open(page, 'th');
  const err = page.locator('.content').getByTestId('screen-error');
  await expect(err).toContainText('หน้านี้เกิดข้อผิดพลาด');
  await expect(err.getByRole('button', { name: 'ลองใหม่' })).toBeVisible();
  await expect(err).toContainText('ข้อมูลที่บันทึกไว้แล้วไม่หายไป');
});
