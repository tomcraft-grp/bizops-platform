// Stock bought as a daily expense arrives in a warehouse when the accounting device posts its entry (Payments & wallet → Accounting ledger),
// in a real Chrome against the fake backend. The catalogue comes through the SKU feed as in production; the quantity is read from the expense.
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page, type Route } from '@playwright/test';
import { FakeShop } from './fakeBackend';

test.use({ viewport: { width: 1440, height: 900 }, locale: 'en-US' });
test.setTimeout(120_000);
const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*', 'access-control-expose-headers': '*' };
const sku = (code: string, name: string) => ({ sku_code: code, legacy_sku_code: null, sku_category: code.split('-')[0], origin: 'app', name_full: name, brand: null, product_type: 'Leaf', domain: 'POD', pack_qty: null,
  unit_en: 'kg', unit_th: 'กก.', barcode: null, status: 'active', cost_price: 5, retail_price: 0, selling_price: 0, friend_price: null, wholesale_price: null, ecommerce_price: null, needs_review: false, review_notes: null,
  updated_at: '2026-11-25T00:00:00Z', category_id: null, category_code: null, category_name_en: null, category_name_th: null });
const FEED = [sku('RM-000001', 'Leaf RM')];
interface Db { products: { id: string; sku: string }[]; balances: Record<string, { qty: number; value: number }>; movements: { type: string; qty: number; value: number; refType: string; refId: string; warehouseId: string }[]; journals: { refId?: string; lines: { account: string; debit: number; credit: number }[] }[] }
const read = (page: Page) => page.evaluate(() => new Promise<Db>((ok, bad) => { const r = indexedDB.open('bizops-platform', 1); r.onerror = bad; r.onsuccess = () => { const g = r.result.transaction('kv').objectStore('kv').get('db'); g.onsuccess = () => { r.result.close(); ok(g.result); }; g.onerror = bad; }; }));

type QRow = FakeShop['w']['queue'][number] & { detail?: Record<string, unknown> };
const expenseRow = (id: string, n: number, amount: number, o: { vat?: number; sku?: string; claim: string }): QRow => {
  const vat = o.vat ?? 0;
  return { id, seq: n, event_type: 'EXPENSE_PAYMENT', ref_no: `EXP-2026-${String(20 + n).padStart(6, '0')}`, amount, status: 'pending', journal_no: null, event_date: new Date().toISOString(),
    plan: [{ side: 'dr', role: 'inv_materials', amount: amount - vat }, ...(vat ? [{ side: 'dr', role: 'input_vat', amount: vat }] : []), { side: 'cr', role: 'cash', amount }],
    detail: { expense_no: `EXP-2026-${String(20 + n).padStart(6, '0')}`, description: 'Leaf for the shop', vat, paid_from: 'cash', treatment: 'inventory', sku_code: o.sku ?? 'RM-000001', claim_id: o.claim } };
};

async function open(page: Page, qty: Record<string, number | null>, lang: 'en' | 'th' = 'en') {
  const fake = new FakeShop(); fake.profile.role = 'SUPER_ADMIN'; fake.profile.display_name = 'Staff'; fake.w.role = 'manager';
  fake.w.queue.push(expenseRow('q-e1', 101, 1070, { vat: 70, claim: 'c-1' }), expenseRow('q-e2', 102, 200, { claim: 'c-2' }), expenseRow('q-e3', 103, 90, { sku: 'FG-777777', claim: 'c-3' }));
  await fake.install(page);
  const json = (r: Route, body: unknown, status = 200) => r.fulfill({ status, headers: cors, contentType: 'application/json', body: JSON.stringify(body) });
  const asked: string[] = [];
  await page.route('**/rest/v1/rpc/sku_*', async (r: Route) => {
    if (r.request().method() === 'OPTIONS') return r.fallback();
    const fn = new URL(r.request().url()).pathname.split('/').pop();
    if (fn === 'sku_changes_since') return json(r, { cursor: 1, full: r.request().postDataJSON()?.p_cursor == null, rows: r.request().postDataJSON()?.p_cursor == null ? FEED : [] });
    return r.fallback();
  });
  await page.route('**/rest/v1/expense_claims*', async (r: Route) => {
    if (r.request().method() === 'OPTIONS') return r.fallback();
    const url = new URL(r.request().url()); asked.push(url.search);
    const ids = (url.searchParams.get('id') ?? '').replace(/^in\.\(|\)$/g, '').split(',').map((x) => x.replace(/"/g, ''));
    return json(r, ids.filter((id) => id in qty).map((id) => ({ id, quantity: qty[id] })));
  });
  await page.addInitScript((l) => { try { localStorage.setItem('bizops.lang', l); } catch { /* ignore */ } }, lang);
  await page.goto('/#/payments?tab=ledger');
  await expect.poll(async () => (await read(page))?.products?.length ?? 0, { timeout: 20_000 }).toBe(FEED.length);
  return { fake, asked };
}
const card = (page: Page, ref: string) => page.locator('[data-event^="EXPENSE"]').filter({ hasText: ref });
const pidOf = (db: Db) => db.products.find((p) => p.sku === 'RM-000001')!.id;

test('posting a stock expense receives its quantity at the value debited to inventory; no quantity or an unknown product says why nothing is received; a reversal takes it out again', async ({ page }) => {
  const { fake, asked } = await open(page, { 'c-1': 4, 'c-2': null, 'c-3': 2 });
  await expect(card(page, 'EXP-2026-000121').getByTestId('expense-stock')).toHaveText(/Posting also receives 4 \S+ Leaf RM into Central warehouse & roastery \(฿1,000\.00\)/);   // the unit as the SKU feed names it
  await expect(card(page, 'EXP-2026-000122').getByTestId('expense-stock')).toContainText('No quantity on the expense');
  await expect(card(page, 'EXP-2026-000123').getByTestId('expense-stock')).toContainText('The product FG-777777 is not on this device yet');
  expect(asked.some((q) => q.includes('quantity'))).toBe(true);                        // the quantity comes from the expense itself
  // another warehouse, chosen once on this device
  await page.getByTestId('expense-stock-wh').selectOption('W1');
  await expect(card(page, 'EXP-2026-000121').getByTestId('expense-stock')).toContainText('into Ari store & kitchen');
  await card(page, 'EXP-2026-000121').getByRole('button', { name: 'Post to ledger' }).click();
  await expect(page.getByText(/^4 \S+ Leaf RM received into Ari store & kitchen$/)).toBeVisible();
  let db = await read(page); const pid = pidOf(db);
  expect(db.balances[`W1|${pid}`]).toMatchObject({ qty: 4, value: 1000 });
  expect(db.movements.filter((m) => m.refType === 'expense')).toEqual([expect.objectContaining({ type: 'receipt', qty: 4, value: 1000, refId: 'q-e1', warehouseId: 'W1' })]);
  expect(fake.w.queue.find((q) => q.id === 'q-e1')!.status).toBe('posted');
  // no quantity: the entry posts, nothing is received
  await card(page, 'EXP-2026-000122').getByRole('button', { name: 'Post to ledger' }).click();
  await expect.poll(() => fake.w.queue.find((q) => q.id === 'q-e2')!.status).toBe('posted');
  db = await read(page);
  expect(db.movements.filter((m) => m.refType === 'expense')).toHaveLength(1);
  // the expense is reversed: the reversal entry takes the 4 kg out at the same 1,000
  const orig = fake.w.queue.find((q) => q.id === 'q-e1')! as QRow;
  fake.w.queue.push({ ...orig, id: 'q-e1r', seq: 104, event_type: 'EXPENSE_REVERSAL', status: 'pending', journal_no: null, plan: (orig.plan as { side: string }[]).map((l) => ({ ...l, side: l.side === 'dr' ? 'cr' : 'dr' })),
    detail: { ...orig.detail, reverses_queue_id: 'q-e1', reason: 'Wrong invoice' } } as QRow);
  await page.reload();
  await expect(page.locator('[data-event="EXPENSE_REVERSAL"]')).toBeVisible();
  await page.locator('[data-event="EXPENSE_REVERSAL"]').getByRole('button', { name: 'Post to ledger' }).click();
  await expect.poll(() => fake.w.queue.find((q) => q.id === 'q-e1r')!.status).toBe('posted');
  db = await read(page);
  expect(db.balances[`W1|${pid}`]).toMatchObject({ qty: 0, value: 0 });
  expect(db.movements.filter((m) => m.refType === 'expense').map((m) => [m.type, m.qty, m.value])).toEqual([['receipt', 4, 1000], ['return_out', -4, -1000]]);
  const gl = (code: string) => Math.round(db.journals.flatMap((j) => j.lines).filter((l) => l.account === code).reduce((s, l) => s + l.debit - l.credit, 0) * 100) / 100;
  // stock value = the raw-materials account, except the 200 posted without a quantity (in the ledger, not received: the screen said so)
  expect(gl('1200')).toBe(Math.round((Object.values(db.balances).reduce((s, b) => s + b.value, 0) + 200) * 100) / 100);
});

test('the quantity cannot be read: posting stays possible and says that stock is not received', async ({ page }) => {
  await open(page, {});
  // registered last, so it answers first: the expense table refuses
  await page.route('**/rest/v1/expense_claims*', (r) => (r.request().method() === 'OPTIONS' ? r.fallback() : r.fulfill({ status: 403, headers: cors, contentType: 'application/json', body: JSON.stringify({ code: '42501', message: 'permission denied' }) })));
  await page.reload();
  await expect(card(page, 'EXP-2026-000121').getByTestId('expense-stock')).toContainText('The quantity could not be read');
  await expect(card(page, 'EXP-2026-000121').getByRole('button', { name: 'Post to ledger' })).toBeEnabled();
});

test('Thai, and no serious accessibility problems on the ledger with stock notes', async ({ page }) => {
  await open(page, { 'c-1': 4, 'c-2': null, 'c-3': 2 }, 'th');
  await expect(card(page, 'EXP-2026-000121').getByTestId('expense-stock')).toContainText('ลงบัญชีแล้วจะรับ Leaf RM 4 กก. เข้า');
  await expect(card(page, 'EXP-2026-000122').getByTestId('expense-stock')).toContainText('รายจ่ายนี้ไม่มีจำนวน');
  await expect(page.getByText('สินค้าที่ซื้อผ่านรายจ่ายเข้าคลัง')).toBeVisible();
  const r = await new AxeBuilder({ page }).include('[data-event^="EXPENSE"]').withTags(['wcag2a', 'wcag2aa']).analyze();
  expect(r.violations.filter((v) => v.impact === 'critical' || v.impact === 'serious').map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(' ')}`)).toEqual([]);
});

// Automatic posting (2026-12-18): switched on on the accounting device only; then ready entries post by themselves, now and when the app opens.
test('automatic posting: off by default; switched on, every ready entry is posted and marked, stock is received; the device remembers it', async ({ page }) => {
  const { fake } = await open(page, { 'c-1': 4, 'c-2': null, 'c-3': 2 });
  const auto = page.getByTestId('gl-auto');
  await expect(auto.getByRole('switch')).toHaveAttribute('aria-checked', 'false');
  await page.waitForTimeout(1500);
  expect(fake.w.queue.filter((q) => q.status === 'posted')).toHaveLength(0);              // nothing happens until someone chooses this device
  await auto.getByRole('switch').click();
  await expect.poll(() => fake.w.queue.filter((q) => q.id.startsWith('q-e') && q.status === 'posted').length, { timeout: 15_000 }).toBe(3);
  await expect(page.getByTestId('gl-auto-last')).toContainText('3 posted');
  await expect(page.getByText('Nothing waiting: the ledger is up to date')).toBeVisible();
  let db = await read(page);
  expect(db.movements.filter((m) => m.refType === 'expense')).toEqual([expect.objectContaining({ type: 'receipt', qty: 4, value: 1000, refId: 'q-e1' })]);
  expect(db.journals.filter((j) => j.refId?.startsWith('q-e')).map((j) => j.refId).sort()).toEqual(['q-e1', 'q-e2', 'q-e3']);   // one journal per entry, nothing twice
  // a new entry arrives; the app is opened again: it is posted without a click
  fake.w.queue.push(expenseRow('q-e4', 105, 300, { claim: 'c-2' }));
  await page.reload();
  await expect.poll(() => fake.w.queue.find((q) => q.id === 'q-e4')!.status, { timeout: 15_000 }).toBe('posted');
  db = await read(page);
  expect(db.journals.filter((j) => j.refId === 'q-e4')).toHaveLength(1);
  await expect(page.getByTestId('gl-auto').getByRole('switch')).toHaveAttribute('aria-checked', 'true');
});
