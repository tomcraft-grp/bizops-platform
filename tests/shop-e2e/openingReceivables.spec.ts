// Receivables → Opening balances, in a real Chrome against a FAKE backend (fakeBackend.ts + the small fake of the opening-AR tables and
// functions below). The fake follows the contracts that supabase/tests/ar_receipt_account.sql proves against the real database (rolled
// back): cash needs a cash account, a transfer or QR a bank account, and the chosen account is sent with the payment.
// THIS file proves the SCREEN: the button says "รับเงิน" (money, not goods), the receiving account follows the method (the two cash
// accounts for cash, the bank accounts for a transfer), the payment cannot be recorded without one, the account is sent with it and is
// shown in the receipts list, and the date is shown and typed as DD/MM/YYYY.
import { expect, test, type Page, type Route } from '@playwright/test';
import { FakeShop } from './fakeBackend';

test.use({ viewport: { width: 1440, height: 900 } });
const HOST = 'hlvravynjalculvplrxc.supabase.co';
const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*', 'access-control-expose-headers': '*' };
const CUST = 'aaaaaaaa-0000-4000-8000-000000000001';
const SCB = 'bbbbbbbb-0000-4000-8000-000000000001', BBL = 'bbbbbbbb-0000-4000-8000-000000000002';
const OY = 'cccccccc-0000-4000-8000-000000000001', EK = 'cccccccc-0000-4000-8000-000000000002';

class FakeOpeningAr {
  receipts: Record<string, unknown>[] = [];
  calls: { fn: string; args: Record<string, unknown> }[] = [];
  balance = 14780;
  accountsFn = true;
  customers() {
    const received = this.receipts.filter((r) => r.status === 'posted').reduce((s, r) => s + Number(r.amount), 0);
    return [{ customer_id: CUST, customer_code: 'CUST-MK-00502', customer_name: 'ยังเอ', open_items: 2, original_total: this.balance, paid_total: 0, outstanding_total: this.balance,
      received_total: received, balance_total: this.balance - received, oldest_doc_date: '2026-06-22', newest_doc_date: '2026-07-01', max_age_days: 178, overdue_items: 0 }];
  }
  items() {
    return [{ id: 'i1', customer_id: CUST, source_ref: 'R1', register_no: 1, customer_code: 'CUST-MK-00502', customer_name: 'ยังเอ', business_line: 'kratom', doc_date: '2026-06-22', doc_date_raw: null,
      due_date: null, original_amount: this.balance, paid_amount: 0, outstanding_amount: this.balance, received_amount: 0, balance_amount: this.balance, currency: 'THB', source_workbook: 'w', source_sheet: 's',
      source_row: 2, review_flags: [], age_days: 178, aging_bucket: '90+', is_overdue: null, batch_code: 'AR-OPEN-1' }];
  }
  async install(page: Page) {
    const json = (route: Route, body: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', headers: cors, body: JSON.stringify(body) });
    await page.route(`https://${HOST}/rest/v1/ar_*`, (route) => {
      const p = new URL(route.request().url()).pathname;
      if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
      if (p.endsWith('/ar_customer_balances')) return json(route, this.customers());
      if (p.endsWith('/ar_open_item_status')) return json(route, this.items());
      if (p.endsWith('/ar_import_batches')) return json(route, [{ id: 'b', batch_code: 'AR-OPEN-1', source_file: 'MASTER.xlsx', source_sheet: 'Customer_AR', status: 'completed', record_count: 1,
        original_total: this.balance, paid_total: 0, outstanding_total: this.balance, currency: 'THB', imported_at: '2026-11-14T03:27:00+07:00', notes: null }]);
      if (p.endsWith('/ar_receipts')) return json(route, this.receipts);
      return json(route, []);
    });
    await page.route(`https://${HOST}/rest/v1/rpc/ar_*`, (route) => {
      const req = route.request();
      if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
      const fn = new URL(req.url()).pathname.split('/').pop()!;
      const a = JSON.parse(req.postData() || '{}') as Record<string, unknown>;
      this.calls.push({ fn, args: a });
      const err = (message: string) => json(route, { code: 'P0001', message, details: null, hint: null }, 400);
      if (fn === 'ar_receipt_accounts') {
        if (!this.accountsFn) return json(route, { code: 'PGRST202', message: 'Could not find the function public.ar_receipt_accounts', details: null, hint: null }, 404);
        return json(route, {
          banks: [{ id: SCB, code: 'SCB', name: 'ธนาคารไทยพาณิชย์', account_tail: '6251', active: true }, { id: BBL, code: 'BBL', name: 'ธนาคารกรุงเทพ', account_tail: '9542', active: true }],
          wallets: [{ id: OY, code: 'CASH_OY', name: 'บัญชีเงินสดออย', active: true }, { id: EK, code: 'CASH_EK', name: 'บัญชีเงินสดเอก', active: true }],
        });
      }
      if (fn === 'ar_receive_payment') {
        if (a.p_method === 'cash' && !a.p_cash_wallet) return err('AR_ACCOUNT_REQUIRED: Choose the cash account that received the money');
        if (['transfer', 'promptpay'].includes(String(a.p_method)) && !a.p_bank_account) return err('AR_ACCOUNT_REQUIRED: Choose the bank account that received the money');
        const no = `AR-RC-${String(this.receipts.length + 1).padStart(6, '0')}`;
        this.receipts.unshift({ id: `r${this.receipts.length + 1}`, receipt_no: no, customer_id: CUST, received_date: a.p_date, amount: a.p_amount, method: a.p_method, reference: a.p_reference, note: a.p_note,
          status: 'posted', created_by_label: 'Owner', created_at: new Date().toISOString(), voided_at: null, void_reason: null, bank_account_id: a.p_bank_account ?? null, cash_wallet_id: a.p_cash_wallet ?? null });
        return json(route, { receipt_id: 'x', receipt_no: no, amount: a.p_amount, already_recorded: false, book: a.p_cash_wallet ? 'cash' : a.p_bank_account ? 'bank' : null, book_txn_no: 'CTX-2026-000001' });
      }
      return json(route, {});
    });
  }
}

async function boot(page: Page, lang: 'th' | 'en' = 'th') {
  const shop = new FakeShop();
  shop.profile.role = 'SUPER_ADMIN'; shop.profile.display_name = 'Owner';
  const ar = new FakeOpeningAr();
  await shop.install(page); await ar.install(page);
  await page.addInitScript((l) => { try { localStorage.setItem('bizops.lang', l); localStorage.removeItem('ar.receiveAccount.v1'); } catch { /* ignore */ } }, lang);
  const errors: string[] = []; page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/#/receivables?tab=opening');
  return { ar, errors, shop };
}

test('the button says รับเงิน; cash needs one of the two cash accounts, which is sent with the payment and shown on the receipt', async ({ page }) => {
  const { ar, errors } = await boot(page);
  const row = page.locator('table tbody tr').filter({ hasText: 'ยังเอ' });
  await expect(row.getByRole('button', { name: 'รับเงิน', exact: true })).toBeVisible();
  await expect(row.getByRole('button', { name: 'รับสินค้า' })).toHaveCount(0);
  await expect(row).toContainText('22/06/2026');                                                  // the oldest document, DD/MM/YYYY
  await row.getByRole('button', { name: 'รับเงิน', exact: true }).click();
  const dlg = page.getByRole('dialog');
  await dlg.getByLabel('จำนวนเงินที่รับ').fill('500');
  await dlg.getByLabel('วิธีชำระ').selectOption('cash');
  const acc = dlg.getByLabel('บัญชีรับเงิน');
  await expect(acc.locator('option')).toHaveText(['— เลือกบัญชีรับเงิน —', 'บัญชีเงินสดออย', 'บัญชีเงินสดเอก']);   // only the cash accounts, both of them
  await expect(dlg).toContainText('กรุณาเลือกบัญชีเงินสดที่รับเงิน');
  const save = dlg.getByRole('button', { name: 'บันทึกการชำระเงิน' });
  await expect(save).toBeDisabled();                                                              // not without its account
  await acc.selectOption({ label: 'บัญชีเงินสดออย' });
  await expect(save).toBeEnabled();
  // the date: DD/MM/YYYY, typed day first
  const date = dlg.getByLabel('วันที่รับเงิน');
  await expect(date).toHaveValue(/^\d{2}\/\d{2}\/\d{4}$/);
  await date.fill('');
  await date.pressSequentially('01122026');
  await expect(date).toHaveValue('01/12/2026');
  await save.click();
  await expect.poll(() => ar.calls.filter((c) => c.fn === 'ar_receive_payment').length).toBe(1);
  expect(ar.calls.find((c) => c.fn === 'ar_receive_payment')!.args).toMatchObject({ p_method: 'cash', p_amount: 500, p_date: '2026-12-01', p_cash_wallet: OY, p_bank_account: null });
  // the receipts list names the account
  const rc = page.locator('table tbody tr').filter({ hasText: 'AR-RC-000001' });
  await expect(rc).toContainText('บัญชีเงินสดออย');
  await expect(rc).toContainText('01/12/2026');
  expect(errors).toEqual([]);
});

test('a transfer offers the bank accounts; "other" may go without an account; the account last used is offered again', async ({ page }) => {
  const { ar } = await boot(page);
  await page.locator('table tbody tr').filter({ hasText: 'ยังเอ' }).getByRole('button', { name: 'รับเงิน', exact: true }).click();
  let dlg = page.getByRole('dialog');
  await dlg.getByLabel('จำนวนเงินที่รับ').fill('200');
  const acc = dlg.getByLabel('บัญชีรับเงิน');
  await expect(acc.locator('option')).toHaveText(['— เลือกบัญชีรับเงิน —', 'SCB · ธนาคารไทยพาณิชย์ ••6251', 'BBL · ธนาคารกรุงเทพ ••9542']);   // transfer is the default method
  await acc.selectOption({ label: 'BBL · ธนาคารกรุงเทพ ••9542' });
  await dlg.getByRole('button', { name: 'บันทึกการชำระเงิน' }).click();
  await expect.poll(() => ar.calls.filter((c) => c.fn === 'ar_receive_payment').length).toBe(1);
  expect(ar.calls.find((c) => c.fn === 'ar_receive_payment')!.args).toMatchObject({ p_method: 'transfer', p_bank_account: BBL, p_cash_wallet: null });
  // next time the same method starts on that bank; "other" lists both kinds and may be left without one
  await page.getByRole('tab', { name: 'ตามลูกค้า', exact: true }).click();                         // after a payment the page shows the receipts
  await page.locator('table tbody tr').filter({ hasText: 'ยังเอ' }).getByRole('button', { name: 'รับเงิน', exact: true }).click();
  dlg = page.getByRole('dialog');
  await expect(dlg.getByLabel('บัญชีรับเงิน')).toHaveValue(BBL);
  await dlg.getByLabel('วิธีชำระ').selectOption('other');
  await expect(dlg.getByLabel('บัญชีรับเงิน').locator('optgroup')).toHaveCount(2);
  await dlg.getByLabel('จำนวนเงินที่รับ').fill('20');
  await expect(dlg.getByRole('button', { name: 'บันทึกการชำระเงิน' })).toBeEnabled();
});

test('before the database has the receiving accounts the page still opens and says there is no account', async ({ page }) => {
  const shop = new FakeShop(); shop.profile.role = 'SUPER_ADMIN';
  const ar = new FakeOpeningAr(); ar.accountsFn = false;
  await shop.install(page); await ar.install(page);
  await page.addInitScript(() => { try { localStorage.setItem('bizops.lang', 'th'); } catch { /* ignore */ } });
  await page.goto('/#/receivables?tab=opening');
  await page.locator('table tbody tr').filter({ hasText: 'ยังเอ' }).getByRole('button', { name: 'รับเงิน', exact: true }).click();
  const dlg = page.getByRole('dialog');
  await dlg.getByLabel('จำนวนเงินที่รับ').fill('10');
  await expect(dlg).toContainText('ยังไม่มีบัญชีธนาคารที่ใช้งาน');
  await expect(dlg.getByRole('button', { name: 'บันทึกการชำระเงิน' })).toBeDisabled();
});

// One place per job (2026-12-18): customer slips are checked in Payment review. The old on-device "Payment slips" queue never held
// anything real, so it is gone from Receivables; an old link to it opens Payment review. Accounting → Expenses no longer posts expenses
// past the approval (that is Daily expenses' job): it only lists the ones entered there before.
test('no second slip queue: Receivables has no Payment slips tab, and its old link opens Payment review', async ({ page }) => {
  const { errors } = await boot(page, 'en');
  await expect(page.getByRole('tab', { name: /^Opening balances/ })).toBeVisible();
  await expect(page.getByRole('tab', { name: /Payment slips/ })).toHaveCount(0);
  await expect(page.getByText('Slips awaiting review')).toHaveCount(0);
  await page.goto('/#/receivables?tab=slips');
  await expect(page).toHaveURL(/#\/payment-review/);
  await expect(page.getByRole('heading', { name: 'Payment review' })).toBeVisible();
  expect(errors).toEqual([]);
});

test('Accounting → Expenses has no "Add expense": it points to Daily expenses', async ({ page }) => {
  const { errors } = await boot(page, 'en');
  await page.goto('/#/accounting?tab=expenses');
  await expect(page.getByRole('link', { name: 'Open Daily expenses' })).toBeVisible();
  await expect(page.getByRole('button', { name: /Add expense/ })).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('bank & cash books and the shop QR have one page: old links open Financial accounts, Payment review has no Payment account tab', async ({ page }) => {
  const { errors, shop } = await boot(page, 'en');
  shop.w.role = 'manager';
  for (const old of ['/#/expenses?tab=banks', '/#/accounting?tab=cash']) {
    await page.goto(old);
    await expect(page).toHaveURL(/#\/payments\?tab=banks/);
  }
  await page.goto('/#/accounting');
  await expect(page.getByRole('tab', { name: /^Cash & bank$/ })).toHaveCount(0);
  await page.goto('/#/payment-review');
  await expect(page.getByRole('tab', { name: /Slips to check/ })).toBeVisible();
  await expect(page.getByRole('tab', { name: /Payment account/ })).toHaveCount(0);
  expect(errors).toEqual([]);
});
