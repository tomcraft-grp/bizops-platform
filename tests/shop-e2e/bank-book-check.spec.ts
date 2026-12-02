// Bank book check (migration 20261203100000) and the movement names of the bank book. Real Chrome, fake backend; the database side is
// tested for real by supabase/tests/bank_book_place.sql. Before this release the SCB ledger page broke on its first customer payment.
import { expect, test, type Page, type Route } from '@playwright/test';
import { FakeShop } from './fakeBackend';

test.use({ viewport: { width: 1440, height: 900 }, locale: 'en-US' });
test.setTimeout(120_000);
const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*', 'access-control-expose-headers': '*' };
const json = (r: Route, body: unknown, status = 200) => r.fulfill({ status, headers: cors, contentType: 'application/json', body: JSON.stringify(body) });
const modal = (page: Page) => page.locator('.modal').last();
interface Line { queue_id: string; event_type: string; ref_type: string; ref_no: string; line: number; bank_account_id: string | null; amount: number; side: 'dr' | 'cr'; event_date: string; queue_status: 'pending' | 'posted'; problem: 'no_bank_account' | 'skipped'; error: string | null }
const pay9 = (o: Partial<Line> = {}): Line => ({ queue_id: 'q-pay9', event_type: 'BANK_RECEIPT', ref_type: 'receipt', ref_no: 'PAY-000009', line: 1, bank_account_id: null, amount: 430, side: 'dr',
  event_date: '2026-11-27', queue_status: 'pending', problem: 'no_bank_account', error: null, ...o });

async function open(page: Page, lines: Line[], opts: { lang?: 'en' | 'th'; role?: 'manager' | 'viewer' } = {}) {
  const fake = new FakeShop(); fake.profile.role = 'SUPER_ADMIN'; fake.profile.display_name = 'Owner'; fake.w.role = opts.role ?? 'manager';
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });
  await fake.install(page);
  const scb = fake.w.banks.find((b) => b.code === 'SCB')!;
  const st = { lines: [...lines], calls: [] as Record<string, unknown>[] };
  const ok = (r: Route) => r.request().method() === 'OPTIONS';
  await page.route('**/rest/v1/rpc/finance_bank_overview', (r) => (ok(r) ? r.fallback() : json(r, fake.w.banks.map((b) => ({ id: b.id, code: b.code, bank_name_th: b.bank_name_th, bank_name_en: b.bank_name_en,
    account_name: b.account_name, last4: b.account_no.slice(-4), active: b.active, balance: b.code === 'SCB' ? 1701 : -420, updated_at: null, has_opening: false, txns: b.code === 'SCB' ? 9 : 1, expense_out: 0 })))));
  await page.route('**/rest/v1/rpc/finance_bank_reconcile', (r) => (ok(r) ? r.fallback() : json(r, [])));
  // the live SCB book holds customer payments (RECEIPT) since the complete bank book; the page used to break on them
  await page.route('**/rest/v1/rpc/finance_bank_ledger', (r) => (ok(r) ? r.fallback() : json(r, { balance: 1701, total: 2, items: [
    { id: 't2', txn_no: 'BTX-2026-000090', txn_type: 'RECEIPT', direction: 'in', amount: 1910, balance_before: -209, balance_after: 1701, value_date: '2026-11-28', created_at: '2026-12-02T00:00:00Z', created_by_name: null, note: 'BANK_RECEIPT', ref_no: 'PAY-000012', reversal_of_no: null, reversed_by_no: null, expense: null },
    { id: 't1', txn_no: 'BTX-2026-000001', txn_type: 'EXPENSE', direction: 'out', amount: 209, balance_before: 0, balance_after: -209, value_date: '2026-11-26', created_at: '2026-11-29T00:00:00Z', created_by_name: 'AKE', note: null, ref_no: 'EXP-1', reversal_of_no: null, reversed_by_no: null, expense: null },
  ] })));
  await page.route('**/rest/v1/rpc/finance_bank_book_check', (r) => (ok(r) ? r.fallback() : json(r, st.lines)));
  await page.route('**/rest/v1/rpc/finance_bank_book_place', (r) => {
    if (ok(r)) return r.fallback();
    const a = r.request().postDataJSON() as Record<string, unknown>; st.calls.push(a);
    st.lines = st.lines.filter((l) => !(l.queue_id === a.p_queue && l.line === a.p_line));
    return json(r, { txn_no: 'BTX-2026-000099', amount: 430, already: false });
  });
  await page.addInitScript((l) => { try { localStorage.setItem('bizops.lang', l); } catch { /* ignore */ } }, opts.lang ?? 'en');
  await page.goto('/#/payments?tab=banks');
  return { errors, st, scb };
}

test('the SCB book shows customer payments by name (it no longer breaks), and PAY-000009 is put into SCB after a confirmation', async ({ page }) => {
  const { errors, st, scb } = await open(page, [pay9()]);
  const ledger = page.getByTestId('bb-ledger');
  await expect(ledger).toContainText('Customer payment');
  await expect(ledger).toContainText('PAY-000012');
  const row = page.getByTestId('bc-row');
  await expect(row).toHaveCount(1);
  await expect(row).toContainText('PAY-000009');
  await expect(row).toContainText('No bank account chosen');
  const put = row.getByRole('button', { name: 'Put in book' });
  await expect(put).toBeDisabled();                                            // no account chosen yet
  await row.getByTestId('bc-bank').selectOption({ label: `SCB ••${scb.account_no.slice(-4)}` });
  await put.click();
  await expect(modal(page)).toContainText('PAY-000009');
  await expect(modal(page)).toContainText('cannot be changed afterwards');
  await modal(page).getByRole('textbox').fill('Slip shows SCB');
  await page.getByTestId('bc-confirm').click();
  await expect(page.getByText(/Put in SCB .*BTX-2026-000099/)).toBeVisible();
  expect(st.calls).toEqual([{ p_queue: 'q-pay9', p_line: 1, p_bank: scb.id, p_note: 'Slip shows SCB' }]);
  await expect(page.getByTestId('bc-row')).toHaveCount(0);                       // the panel goes away when every line is in a book
  expect(errors).toEqual([]);
});

test('a line the ledger already took only points to an adjustment; a skipped line is tried again without choosing a bank', async ({ page }) => {
  const { errors, st } = await open(page, [pay9({ queue_id: 'q-posted', ref_no: 'PAY-000020', queue_status: 'posted' }),
    pay9({ queue_id: 'q-skip', ref_no: 'PAY-000021', problem: 'skipped', bank_account_id: 'bank-x', error: 'Bank account not found' })]);
  const rows = page.getByTestId('bc-row');
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(0)).toContainText('Already in the ledger');
  await expect(rows.nth(0).getByRole('button')).toHaveCount(0);
  await expect(rows.nth(1)).toContainText('Could not be written');
  await expect(rows.nth(1)).toContainText('Bank account not found');
  await rows.nth(1).getByRole('button', { name: 'Try again' }).click();
  await page.getByTestId('bc-confirm').click();
  await expect.poll(() => st.calls.length).toBe(1);
  expect(st.calls[0]).toMatchObject({ p_queue: 'q-skip', p_line: 1, p_bank: null });
  await expect(rows).toHaveCount(1);
  expect(errors).toEqual([]);
});

test('Thai: names in Thai; someone who may only view sees the lines but cannot place them', async ({ page }) => {
  const { errors } = await open(page, [pay9()], { lang: 'th', role: 'viewer' });
  await expect(page.getByTestId('bb-ledger')).toContainText('รับเงินจากลูกค้า');
  const row = page.getByTestId('bc-row');
  await expect(row).toContainText('ยังไม่ได้ระบุบัญชีธนาคาร');
  await expect(row).toContainText('ให้ผู้จัดการการเงินเลือกบัญชี');
  await expect(row.getByRole('button')).toHaveCount(0);
  expect(errors).toEqual([]);
});
