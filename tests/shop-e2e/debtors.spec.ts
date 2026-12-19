// Receivables → "Outstanding & aging" with the customer debtors from the server, in a real Chrome against a FAKE backend (fakeBackend.ts + the small
// fake of ar_debtor_overview / ar_debtor_history / ar_set_credit_terms / ar_link_opening_customer below). The fake returns the row shapes and follows
// the rules that supabase/tests/ar_debtors_credit.sql proves against the real database (rolled back); THIS file proves the SCREEN: the opening debtors
// are listed without any sale, the totals, the filters, the customer's account and statement, credit terms (manager only) and linking.
import { expect, test, type Page, type Route } from '@playwright/test';
import { FakeShop } from './fakeBackend';

test.use({ viewport: { width: 1440, height: 900 } });
const HOST = 'hlvravynjalculvplrxc.supabase.co';
const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*', 'access-control-expose-headers': '*' };
type Row = Record<string, unknown>;
const zero = { opening_balance: 0, opening_received: 0, opening_left: 0, opening_items: 0, credit_sales: 0, central_paid: 0, central_outstanding: 0, confirmed_pending: 0, open_invoices: 0, overdue: 0,
  outstanding: 0, payments: 0, available_credit: null, over_limit: false, age_0_30: 0, age_31_60: 0, age_61_90: 0, age_90_plus: 0, age_unknown: 0, oldest_open_date: null, last_payment_date: null,
  last_activity_date: null, credit_allowed: false, credit_limit: null, credit_days: 0, credit_status: 'active', credit_note: null, credit_updated_at: null, phone: null, has_line: false };

class FakeDebtors {
  calls: { fn: string; args: Record<string, unknown> }[] = [];
  rows: Row[] = [
    // an opening-balance customer from the old workbook: no sale, no LINE (numbers come as text, as numeric does)
    { ...zero, key: 'op:o1', finance_customer_id: null, opening_customer_id: 'o1', code: 'CUST-MK-00502', opening_code: 'CUST-MK-00502', name: 'ยังเอ', kind: 'opening', credit_status: null,
      opening_balance: '14780.00', opening_left: '14780.00', opening_items: 108, outstanding: '14780.00', age_90_plus: '14780.00', oldest_open_date: '2026-06-22', last_activity_date: '2026-07-01' },
    // a LINE member owing on online orders
    { ...zero, key: 'fc:f1', finance_customer_id: 'f1', opening_customer_id: null, code: 'LINE-5B6B3DDF2E', opening_code: null, name: 'ท่านออย', kind: 'line_member', has_line: true,
      credit_sales: '4166.00', central_outstanding: '1200.00', central_paid: '2966.00', payments: '2966.00', outstanding: '1200.00', open_invoices: 3, overdue: '200.00', age_0_30: '1200.00',
      last_payment_date: '2026-12-12', last_activity_date: '2026-12-12' },
    // a credit customer who owes nothing (scenario 5)
    { ...zero, key: 'fc:f2', finance_customer_id: 'f2', opening_customer_id: null, code: 'ST00001', opening_code: null, name: 'ร้านเพื่อนบ้าน', kind: 'store', credit_allowed: true, credit_limit: '5000.00',
      credit_days: 15, available_credit: '5000.00' },
  ];
  history: Record<string, Row[]> = {
    f1: [{ date: '2026-12-01', kind: 'invoice', ref: 'INV-000020', description: 'Online order ORD-000020', debit: '300.00', credit: 0, info: null, method: null },
      { date: '2026-12-02', kind: 'invoice_cancelled', ref: 'INV-000021', description: 'Online order ORD-000021', debit: 0, credit: 0, info: '130.00', method: null },
      { date: '2026-12-03', kind: 'invoice', ref: 'INV-000022', description: 'Online order ORD-000022', debit: '3866.00', credit: 0, info: null, method: null },
      { date: '2026-12-12', kind: 'payment', ref: 'PAY-000010', description: '', debit: 0, credit: '2966.00', info: null, method: 'transfer' }],
    o1: [{ date: '2026-06-22', kind: 'opening', ref: '#1', description: 'kratom · Customer_AR row 2', debit: '14780.00', credit: 0, info: null, method: null }],
  };
  async install(page: Page) {
    const json = (route: Route, body: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', headers: cors, body: JSON.stringify(body) });
    await page.route(`https://${HOST}/rest/v1/rpc/ar_*`, (route) => {
      const req = route.request();
      if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
      const fn = new URL(req.url()).pathname.split('/').pop()!;
      const a = JSON.parse(req.postData() || '{}') as Record<string, unknown>;
      this.calls.push({ fn, args: a });
      const err = (message: string) => json(route, { code: 'P0001', message, details: null, hint: null }, 400);
      if (fn === 'ar_debtor_overview') return json(route, this.rows);
      if (fn === 'ar_debtor_history') return json(route, this.history[String(a.p_customer ?? a.p_opening)] ?? []);
      if (fn === 'ar_set_credit_terms') {
        if (String(a.p_reason ?? '').trim().length < 3) return err('REASON_REQUIRED: say why the credit terms change (at least 3 characters)');
        const r = this.rows.find((x) => x.finance_customer_id === a.p_customer)!;
        const out = Number(r.outstanding);
        Object.assign(r, { credit_allowed: a.p_allowed, credit_limit: a.p_limit, credit_days: a.p_days, credit_status: a.p_status, credit_note: a.p_note, credit_updated_at: new Date().toISOString(),
          available_credit: a.p_allowed && a.p_limit != null ? Number(a.p_limit) - out : null, over_limit: !!a.p_allowed && a.p_limit != null && out > Number(a.p_limit) });
        return json(route, r);
      }
      if (fn === 'ar_link_opening_customer') {
        const i = this.rows.findIndex((x) => x.opening_customer_id === a.p_opening);
        const r = { ...this.rows[i], key: 'fc:new1', finance_customer_id: 'new1', kind: 'store', credit_status: 'active', phone: a.p_phone ?? null };
        this.rows[i] = r; this.history.new1 = this.history[String(a.p_opening)];
        return json(route, r);
      }
      return json(route, {});
    });
  }
}

async function boot(page: Page, opts: { role?: 'manager' | 'clerk' | 'viewer' } = {}) {
  const shop = new FakeShop(); shop.profile.role = 'SUPER_ADMIN'; shop.profile.display_name = 'Owner'; shop.w.role = opts.role ?? 'manager';
  const ar = new FakeDebtors();
  await shop.install(page); await ar.install(page);
  await page.addInitScript(() => { try { localStorage.setItem('bizops.lang', 'th'); } catch { /* ignore */ } });
  const errors: string[] = []; page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/#/receivables');
  return { ar, errors };
}
const listRow = (page: Page, name: string) => page.locator('table tbody tr').filter({ hasText: name });

test('the opening-balance customers and the LINE members who owe are listed with the right totals, without any new sale', async ({ page }) => {
  const { errors } = await boot(page);
  await expect(listRow(page, 'ยังเอ')).toContainText('14,780.00');
  await expect(listRow(page, 'ยังเอ')).toContainText('มีเฉพาะยอดยกมา');
  await expect(listRow(page, 'ยังเอ')).toContainText('จ่ายทันที');
  await expect(listRow(page, 'ท่านออย')).toContainText('สมาชิก LINE');
  await expect(listRow(page, 'ท่านออย')).toContainText('เกินกำหนด');
  // the KPI adds both ledgers once: 14,780 + 1,200
  await expect(page.locator('.kpi').filter({ hasText: 'ค้างชำระ (ลูกค้า)' })).toContainText('15,980');
  await expect(page.locator('.kpi').filter({ hasText: 'ค้างชำระ (ลูกค้า)' })).toContainText('2');
  await expect(page.locator('.kpi').filter({ hasText: 'ยอดยกมาค้างชำระ' })).toContainText('14,780');
  // scenario 5: the credit customer who owes nothing is not in the default list, but is found by search and in "all customers"
  await expect(listRow(page, 'ร้านเพื่อนบ้าน')).toHaveCount(0);
  await page.getByRole('textbox').first().fill('เพื่อนบ้าน');
  await expect(listRow(page, 'ร้านเพื่อนบ้าน')).toContainText('เครดิต 15 วัน');
  await page.getByRole('textbox').first().fill('');
  await page.getByRole('tab', { name: 'ลูกค้าทั้งหมด' }).click();
  await expect(page.locator('table tbody tr')).toHaveCount(3);
  // filter: may buy on credit
  await page.getByLabel('เครดิต', { exact: true }).selectOption('allowed');
  await expect(page.locator('table tbody tr')).toHaveCount(1);
  expect(errors).toEqual([]);
});

test('a customer account: statement with a running balance that ends at what is owed; a cancelled invoice is shown but not counted', async ({ page }) => {
  await boot(page);
  await listRow(page, 'ท่านออย').click();
  const drawer = page.getByTestId('debtor-drawer');
  await expect(drawer.getByTestId('debtor-outstanding')).toHaveText('฿1,200.00');
  const hist = drawer.getByTestId('debtor-history');
  await expect(hist.locator('tbody tr')).toHaveCount(4);
  await expect(hist.locator('tbody tr').last()).toContainText('1,200.00');                       // 300 + 3,866 - 2,966
  await expect(hist.locator('tbody tr').filter({ hasText: 'INV-000021' })).toContainText('ไม่นับยอด');
  await expect(drawer.getByRole('button', { name: 'รับชำระใบแจ้งหนี้' })).toBeVisible();
  await expect(drawer).toContainText('ยังไม่ได้รับสิทธิ์ซื้อเชื่อ');                                  // owes without credit: shown, never hidden
});

test('a finance manager sets credit terms with a reason; the list shows them', async ({ page }) => {
  const { ar } = await boot(page);
  await listRow(page, 'ท่านออย').click();
  const drawer = page.getByTestId('debtor-drawer');
  await drawer.getByRole('button', { name: 'แก้ไขเงื่อนไขเครดิต' }).click();
  const form = drawer.getByTestId('credit-form');
  await form.getByText('ให้ซื้อเชื่อ (ซื้อก่อน จ่ายทีหลัง)').click();
  await form.getByLabel('วงเงินเครดิต (฿)').fill('3000');
  await form.getByLabel('เงื่อนไขการชำระ (วัน)').fill('30');
  const save = form.getByRole('button', { name: 'บันทึกเงื่อนไขเครดิต' });
  await expect(save).toBeDisabled();                                                              // no reason yet
  await form.getByLabel('เหตุผลที่เปลี่ยน (เก็บไว้ในบันทึก)').fill('ลูกค้าประจำ เจ้าของอนุมัติ');
  await save.click();
  await expect.poll(() => ar.calls.filter((c) => c.fn === 'ar_set_credit_terms').length).toBe(1);
  expect(ar.calls.find((c) => c.fn === 'ar_set_credit_terms')!.args).toMatchObject({ p_customer: 'f1', p_allowed: true, p_limit: 3000, p_days: 30, p_status: 'active', p_reason: 'ลูกค้าประจำ เจ้าของอนุมัติ' });
  await expect(drawer).toContainText('ซื้อเชื่อได้: ชำระภายใน 30 วัน');
  await expect(drawer).toContainText('1,800.00');                                                 // available = 3,000 - 1,200
  await expect(listRow(page, 'ท่านออย')).toContainText('เครดิต 30 วัน');
});

test('a clerk sees the terms but cannot change them', async ({ page }) => {
  await boot(page, { role: 'clerk' });
  await listRow(page, 'ท่านออย').click();
  const drawer = page.getByTestId('debtor-drawer');
  await expect(drawer).toContainText('เฉพาะผู้จัดการการเงินเท่านั้นที่แก้เงื่อนไขเครดิตได้');
  await expect(drawer.getByRole('button', { name: 'แก้ไขเงื่อนไขเครดิต' })).toHaveCount(0);
});

test('an opening-balance customer is linked to a new customer record (no LINE needed); the debt moves with them as one account', async ({ page }) => {
  const { ar } = await boot(page);
  await listRow(page, 'ยังเอ').click();
  const drawer = page.getByTestId('debtor-drawer');
  await expect(drawer).toContainText('เงื่อนไขเครดิตเก็บไว้ที่ทะเบียนลูกค้า');
  await expect(drawer.getByRole('button', { name: 'รับชำระยอดยกมา' })).toBeVisible();
  const link = drawer.getByTestId('link-opening');
  await link.getByLabel('เบอร์โทร (ไม่บังคับ)').fill('0812345670');
  await link.getByRole('button', { name: 'สร้างทะเบียนลูกค้าจากรายนี้' }).click();
  await expect.poll(() => ar.calls.filter((c) => c.fn === 'ar_link_opening_customer').length).toBe(1);
  expect(ar.calls.find((c) => c.fn === 'ar_link_opening_customer')!.args).toMatchObject({ p_opening: 'o1', p_customer: null, p_create: true, p_phone: '0812345670' });
  await expect(drawer).toContainText('ยอดยกมาที่นำเข้าในรหัส CUST-MK-00502 เป็นของลูกค้ารายนี้');
  await expect(drawer.getByRole('button', { name: 'แก้ไขเงื่อนไขเครดิต' })).toBeVisible();         // credit terms can now be set
  await expect(drawer.getByTestId('debtor-outstanding')).toHaveText('฿14,780.00');
  await expect(listRow(page, 'ยังเอ')).toContainText('ลูกค้าหน้าร้าน');
});
