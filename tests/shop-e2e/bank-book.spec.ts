// The central bank book from the device side (migration 20261202100000): supplier payments from a bank account and POS transfers into one,
// sent with a key made once (a retry never moves money twice), taken back when cancelled. Real Chrome, fake backend; the database side is
// tested for real by supabase/tests/bank_book_complete.sql.
import { expect, test, type Page, type Route } from '@playwright/test';
import { FakeShop } from './fakeBackend';

test.use({ viewport: { width: 1440, height: 900 }, locale: 'en-US' });
test.setTimeout(180_000);
const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*', 'access-control-expose-headers': '*' };
const sku = (code: string, name: string, o: Record<string, unknown> = {}) => ({ sku_code: code, legacy_sku_code: null, sku_category: code.split('-')[0], origin: 'app', name_full: name, brand: 'BRAND', product_type: 'Puff', domain: 'POD / vape (Ref POD)', pack_qty: null, unit_en: null, unit_th: null, barcode: null,
  status: 'active', cost_price: 10, retail_price: 200, selling_price: 200, friend_price: null, wholesale_price: null, ecommerce_price: null, needs_review: false, review_notes: null, updated_at: '2026-11-25T00:00:00Z', category_id: null, category_code: null, category_name: null, ...o });
const FEED = [sku('FG-000002', 'Pod Grape', { cost_price: 100 }), sku('FG-000003', 'Coil Mesh', { cost_price: 80 })];
interface Db {
  products: { id: string; name: string }[]; accounts: { code: string; nameTh: string; fsLine: string; parent?: string }[];
  journals: { no: string; memo: string; dim?: { supplierId?: string }; lines: { account: string; debit: number; credit: number }[] }[];
  purchaseOrders: { no: string }[]; suppliers: { id: string; name: string; payFrom?: { kind: string; id: string } }[];
  supplierPayments: { amount: number; payFrom?: { code: string; label: string } }[];
}
const read = (page: Page) => page.evaluate(() => new Promise<Db>((ok, bad) => { const r = indexedDB.open('bizops-platform', 1); r.onerror = bad; r.onsuccess = () => { const g = r.result.transaction('kv').objectStore('kv').get('db'); g.onsuccess = () => ok(g.result); g.onerror = bad; }; }));
const modal = (page: Page) => page.locator('.modal').last();

async function open(page: Page, fake: FakeShop, path: string, lang: 'en' | 'th' = 'en') {
  const errors: string[] = [];
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push(e.message));
  await fake.install(page);
  const json = (r: Route, body: unknown, status = 200) => r.fulfill({ status, headers: cors, contentType: 'application/json', body: JSON.stringify(body) });
  await page.route('**/rest/v1/rpc/sku_*', async (r: Route) => {
    if (r.request().method() === 'OPTIONS') return r.fallback();
    const fn = new URL(r.request().url()).pathname.split('/').pop();
    if (fn === 'sku_changes_since') return json(r, { cursor: 1, full: r.request().postDataJSON()?.p_cursor == null, rows: FEED });
    return r.fallback();
  });
  await page.route('**/rest/v1/rpc/product_categories_list', (r) => (r.request().method() === 'OPTIONS' ? r.fallback() : json(r, { code: 'PGRST202', message: 'Could not find the function public.product_categories_list in the schema cache' }, 404)));
  // the bank book overview (the expense-posting migration): SCB and BBL with the live balances of 2026-12-01, no opening balance yet
  await page.route('**/rest/v1/rpc/finance_bank_overview', (r) => (r.request().method() === 'OPTIONS' ? r.fallback() : json(r, fake.w.banks.map((b) => ({ id: b.id, code: b.code, bank_name_th: b.bank_name_th, bank_name_en: b.bank_name_en, account_name: b.account_name,
    last4: b.account_no.slice(-4), active: b.active, balance: b.code === 'SCB' ? -209 : -420, updated_at: null, has_opening: false, txns: 1, expense_out: b.code === 'SCB' ? 209 : 420 })))));
  await page.addInitScript((l) => { try { localStorage.setItem('bizops.lang', l); } catch { /* ignore */ } }, lang);
  await page.goto('/#/purchasing');
  await expect.poll(async () => (await read(page))?.products?.length ?? 0, { timeout: 30_000 }).toBe(FEED.length);
  if (path !== '/purchasing') await page.goto(`/#${path}`);
  return { errors };
}
const owner = () => { const f = new FakeShop(); f.profile.role = 'SUPER_ADMIN'; f.profile.display_name = 'Owner'; f.w.role = 'manager'; return f; };

// ------------------------------------------------------------------------------------------------ the central bank book (migration 20261202100000)
interface Call { fn: string; args: Record<string, unknown> }
/** the two device functions of the bank book, faked: one movement per key (a retry returns the same), and a switch to make them fail */
async function bankBook(page: Page) {
  const calls: Call[] = []; const st = { fail: false, n: 0, byKey: new Map<string, string>() };
  const json = (r: Route, body: unknown, status = 200) => r.fulfill({ status, headers: cors, contentType: 'application/json', body: JSON.stringify(body) });
  await page.route(/\/rest\/v1\/rpc\/finance_(bank|cash)_device_/, async (r: Route) => {
    if (r.request().method() === 'OPTIONS') return r.fallback();
    const fn = new URL(r.request().url()).pathname.split('/').pop()!; const args = r.request().postDataJSON() as Record<string, unknown>;
    calls.push({ fn, args });
    if (st.fail) return json(r, { code: 'PGRST000', message: 'Failed to fetch' }, 503);
    const k = String(args.p_key);
    if (fn.endsWith('_device_move')) { if (!st.byKey.has(k)) st.byKey.set(k, `BTX-2026-0001${String(++st.n).padStart(2, '0')}`); return json(r, { txn_no: st.byKey.get(k), id: k, balance_after: 0 }); }
    if (!st.byKey.has(k)) return json(r, { result: 'not_found' });
    return json(r, { result: 'reversed', txn_no: 'BTX-2026-000199', balance_after: 0 });
  });
  return { calls, st };
}

test('a supplier paid from BBL is written to the bank book once (a lost connection is sent again with the same key), and cancelling it takes it back; a POS transfer into SCB is written too', async ({ page }) => {
  const fake = owner();
  const { errors } = await open(page, fake, '/payments?tab=banks');
  const book = await bankBook(page);
  await page.getByTestId('sub-accounts-go').click(); await expect(page.getByTestId('sub-accounts-ok')).toBeVisible();
  await page.goto('/#/purchasing?tab=suppliers');
  await page.getByRole('button', { name: 'New supplier' }).click();
  await modal(page).getByRole('textbox', { name: 'Name' }).fill('Alpha Supplies');
  await modal(page).getByTestId('supplier-pay-from').selectOption({ label: 'Bank · BBL ••9542 · 1112' });
  await modal(page).getByRole('button', { name: 'Save' }).click(); await expect(page.locator('.modal')).toHaveCount(0);
  await page.getByRole('tab', { name: /Purchase orders/ }).click();
  await page.getByRole('button', { name: 'New purchase order' }).first().click();
  const row = page.getByTestId('po-line').first();
  await row.getByRole('combobox', { name: 'Item' }).selectOption({ label: 'Pod Grape' });
  await row.getByLabel('Qty').fill('10'); await row.getByLabel('Unit cost').fill('100');
  await modal(page).getByRole('button', { name: 'Approve & send' }).click(); await expect(page.locator('.modal')).toHaveCount(0);
  let db = await read(page);
  // the connection is lost when the payment is made: it is kept here, and the screen says so
  book.st.fail = true;
  await page.locator('table.t tbody tr', { hasText: db.purchaseOrders[0].no }).getByRole('button', { name: 'Receive' }).click();
  await modal(page).getByLabel('Paid now (the invoice of this receipt is paid at once)').check();
  await modal(page).getByRole('button', { name: 'Post receipt' }).click(); await expect(page.locator('.modal')).toHaveCount(0);
  await expect(page.getByText(/could not be written to the bank book yet/)).toBeVisible();
  await page.getByRole('tab', { name: /Payables/ }).click();
  const payRow = page.locator('table.t tbody tr').filter({ hasText: 'SPY-' });
  await expect(payRow.getByText('not in the bank book yet')).toBeVisible();
  const first = book.calls.find((c) => c.fn === 'finance_bank_device_move')!;
  expect(first.args).toMatchObject({ p_bank: 'bank-bbl', p_kind: 'SUPPLIER_PAYMENT', p_amount: 1070, p_note: 'Alpha Supplies' });
  expect(String(first.args.p_key)).toMatch(/^sp-.{8,}/);
  // opening Payables sends it again by itself: let that try fail first, or it may write the payment before the button is pressed
  await expect.poll(() => book.calls.filter((c) => c.fn === 'finance_bank_device_move').length).toBeGreaterThanOrEqual(2);
  await expect(payRow.getByText('not in the bank book yet')).toBeVisible();
  // back online: Send again writes it, with the SAME key (the database cannot move the money twice)
  book.st.fail = false;
  await payRow.getByTestId('bank-send-again').click();
  await expect(payRow.getByText('BTX-2026-000101')).toBeVisible();
  const moves = book.calls.filter((c) => c.fn === 'finance_bank_device_move');
  expect(new Set(moves.map((c) => c.args.p_key)).size).toBe(1);
  db = await read(page);
  expect(db.supplierPayments[0]).toMatchObject({ bank: { state: 'done', txnNo: 'BTX-2026-000101', bankId: 'bank-bbl' } });
  // cancelled: the book takes it back
  await payRow.getByRole('button', { name: 'Cancel' }).click();
  await page.getByRole('dialog').last().getByRole('textbox').fill('Paid from the wrong account');
  await page.getByRole('dialog').last().getByRole('button', { name: 'Cancel the payment' }).click();
  await expect(payRow.getByText('taken back')).toBeVisible();
  expect(book.calls.filter((c) => c.fn === 'finance_bank_device_reverse').map((c) => [c.args.p_key, c.args.p_reason])).toEqual([[first.args.p_key, 'Paid from the wrong account']]);

  // the POS sells from the Ari store: put some there first (Inventory, Adjust stock, Add / remove)
  await page.goto('/#/inventory'); await page.getByTestId('act-adjust').click();
  await modal(page).getByRole('tab', { name: 'Add / remove' }).click(); await modal(page).getByRole('combobox', { name: 'Warehouse' }).selectOption('W1');
  await modal(page).getByRole('combobox', { name: 'Item' }).fill('Pod Grape'); await modal(page).locator('.pp-row').first().click();
  await modal(page).getByTestId('adj-qty').fill('5'); await modal(page).getByRole('button', { name: 'Opening stock' }).click(); await modal(page).getByTestId('adj-save').click();
  await expect(page.locator('.modal')).toHaveCount(0);
  // the POS: a bank transfer into SCB (the cashier says which account; it is remembered on this device)
  await page.goto('/#/pos');
  await page.getByRole('button', { name: 'Add Pod Grape' }).click();
  await page.getByRole('button', { name: /Charge/ }).click();
  await modal(page).getByRole('button', { name: 'Bank transfer' }).click();
  await modal(page).getByTestId('pos-bank').selectOption({ label: 'SCB ••6251' });
  await modal(page).getByRole('button', { name: 'Add payment' }).click();
  await expect(modal(page).getByTestId('pos-pay-bank')).toHaveText('→ SCB ••6251');
  await modal(page).getByRole('button', { name: 'Complete sale' }).click();
  await expect(page.getByText(/Sale complete/)).toBeVisible();
  await expect.poll(() => book.calls.filter((c) => c.fn === 'finance_bank_device_move' && c.args.p_kind === 'POS_RECEIPT').length).toBe(1);
  expect(book.calls.find((c) => c.args.p_kind === 'POS_RECEIPT')!.args).toMatchObject({ p_bank: 'bank-scb' });
  db = await read(page);
  const rc = (db as unknown as { receipts: { journalId: string; bank?: { state: string } }[] }).receipts.at(-1)!;
  await expect.poll(async () => ((await read(page)) as unknown as { receipts: { bank?: { state: string } }[] }).receipts.at(-1)!.bank?.state).toBe('done');
  const j = (db.journals as unknown as { id: string; lines: { account: string; debit: number }[] }[]).find((x) => x.id === rc.journalId)!;
  expect(j.lines.find((l) => l.debit > 0)!.account).toBe('1111');                                     // SCB's own ledger account
  expect(errors).toEqual([]);
});

test('a supplier paid from a cash wallet is written to the cash book, and cancelling it takes it back there', async ({ page }) => {
  const fake = owner();
  fake.w.cashWallets.push({ id: 'cash-shop', code: 'SHOP', name: 'Shop cash', description: null, gl_account_code: '1100', sort_order: 10, active: true, created_at: '', updated_at: '' });
  const { errors } = await open(page, fake, '/purchasing?tab=suppliers');
  const book = await bankBook(page);
  await page.getByRole('button', { name: 'New supplier' }).click();
  await modal(page).getByRole('textbox', { name: 'Name' }).fill('Beta');
  await modal(page).getByRole('button', { name: 'Save' }).click(); await expect(page.locator('.modal')).toHaveCount(0);
  await page.getByRole('tab', { name: /Payables/ }).click();
  await page.getByRole('button', { name: /Pay supplier/ }).first().click();
  await modal(page).getByTestId('pay-from-account').selectOption('cash:cash-shop');
  await modal(page).getByLabel('Amount').fill('50');
  await modal(page).getByRole('button', { name: /^Pay ฿/ }).click(); await expect(page.locator('.modal')).toHaveCount(0);
  const payRow = page.locator('table.t tbody tr').filter({ hasText: 'SPY-' });
  await expect(payRow.getByText('BTX-2026-000101')).toBeVisible();
  const move = book.calls.find((c) => c.fn === 'finance_cash_device_move')!;
  expect(move.args).toMatchObject({ p_wallet: 'cash-shop', p_kind: 'SUPPLIER_PAYMENT', p_amount: 50, p_note: 'Beta' });
  expect(book.calls.some((c) => c.fn === 'finance_bank_device_move')).toBe(false);
  await payRow.getByRole('button', { name: 'Cancel' }).click();
  await page.getByRole('dialog').last().getByRole('textbox').fill('Paid from the wrong wallet');
  await page.getByRole('dialog').last().getByRole('button', { name: 'Cancel the payment' }).click();
  await expect(payRow.getByText('taken back')).toBeVisible();
  expect(book.calls.filter((c) => c.fn === 'finance_cash_device_reverse').map((c) => c.args.p_key)).toEqual([move.args.p_key]);
  const db = await read(page);
  expect(db.supplierPayments[0]).toMatchObject({ cash: { bankId: 'cash-shop', state: 'done', undo: 'done' } });
  expect(errors).toEqual([]);
});
