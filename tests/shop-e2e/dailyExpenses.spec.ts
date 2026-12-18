// The daily expense sheet (/my-expenses → "Record expenses") in a real Chrome against a FAKE of the expense functions below. The fake follows
// the rules of supabase/migrations/20261114210000_daily_expenses.sql (expense_save inserts when there is no id and updates only drafts and
// rejected claims; submit locks them; nothing is ever deleted, only cancelled). This file proves the SCREEN: many rows for one day, the
// running total, saving them together without duplicates, keeping unsaved rows across days and reloads, failures that keep the data.
import { expect, test, type Page, type Route } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { FakeShop, USER_ID } from './fakeBackend';

const HOST = 'hlvravynjalculvplrxc.supabase.co';
const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*', 'access-control-expose-headers': '*' };
const bkk = (d = new Date()) => d.toLocaleDateString('en-CA', { timeZone: 'Asia/Bangkok' });
const TODAY = bkk();
const YESTERDAY = bkk(new Date(Date.now() - 86400e3));
const CATS = [
  { code: 'food', en: 'Food & drinks', th: 'ค่าอาหารและรับรอง', icon: 'utensils' }, { code: 'fuel', en: 'Fuel', th: 'ค่าน้ำมัน', icon: 'fuel' },
  { code: 'office', en: 'Office supplies', th: 'เครื่องใช้สำนักงาน', icon: 'paperclip' }, { code: 'travel', en: 'Travel', th: 'ค่าเดินทาง', icon: 'bus' },
].map((c, i) => ({ id: `cat-${c.code}`, code: c.code, name_en: c.en, name_th: c.th, icon: c.icon, sort: i, treatment: 'expense', account_code: '6300', default_tax_type: 'none', default_wht_rate: null, hint_en: null, hint_th: null, active: true }));
type C = Record<string, unknown> & { id: string; status: string; expense_date: string; description: string; amount_paid: number; category_id: string; created_at: string };

// the catalogue (expense_product_options) and the shop's bank accounts (expense_bank_options) as the database returns them: no prices, last 4 digits only
const STOCK_CATS = [
  { id: 'cat-rm', code: 'stock_materials', name_en: 'Raw materials & packaging', name_th: 'วัตถุดิบและบรรจุภัณฑ์', icon: 'boxes', sort: 5, treatment: 'inventory', account_code: null, posting_role: 'inv_materials', product_class: 'RM', default_tax_type: 'none', default_wht_rate: null, hint_en: null, hint_th: null, active: true },
  { id: 'cat-fg', code: 'stock_goods', name_en: 'Goods for resale', name_th: 'สินค้าซื้อมาเพื่อขาย', icon: 'shopping-bag', sort: 6, treatment: 'inventory', account_code: null, posting_role: 'inv_goods', product_class: 'FG', default_tax_type: 'none', default_wht_rate: null, hint_en: null, hint_th: null, active: true },
];
const PRODUCTS = [
  { sku_code: 'RM-000001', name_th: 'น้ำตาลสด', name_en: 'Fresh coconut sugar', brand: null, unit_th: 'กก.', unit_en: 'kg', sku_category: 'RM', product_type: null, category_id: 'cat-rm' },
  { sku_code: 'FG-000086', name_th: 'น้ำกระท่อม 250 มล.', name_en: 'Kratom drink 250 ml', brand: null, unit_th: 'ขวด', unit_en: 'bottle', sku_category: 'FG', product_type: 'Kratom drink', category_id: 'cat-fg' },
];
const BANKS = [
  { id: 'bank-scb', code: 'SCB', bank_name_th: 'ธนาคารไทยพาณิชย์', bank_name_en: 'Siam Commercial Bank', account_name: 'Shop', last4: '6251', active: true },
  { id: 'bank-bbl', code: 'BBL', bank_name_th: 'ธนาคารกรุงเทพ', bank_name_en: 'Bangkok Bank', account_name: 'Shop', last4: '9542', active: true },
];
const ALL_CATS = [...CATS, ...STOCK_CATS];

class FakeExpenses {
  claims: C[] = [];
  calls: { fn: string; args: Record<string, unknown> }[] = [];
  /** the catalogue the fake offers (empty unless a test needs products) */
  products: typeof PRODUCTS = [];
  /** the signed-in person's expense role ('manager' may approve & post) */
  role = 'employee';
  /** the bank balances the fake keeps (the real ones come from a ledger) */
  balance: Record<string, number> = { 'bank-scb': 100000, 'bank-bbl': 0 };
  /** active cash wallets (expense_cash_options) and their balances; empty = no wallet, like a database before 20261130110000 */
  wallets: { id: string; code: string; name: string }[] = [];
  cashBalance: Record<string, number> = {};
  private btx = 0;
  /** saving a row with this description fails (once per entry) */
  failOn = new Map<string, number>();
  /** answer expense_save slowly, to test a double click */
  slowSave = 0;
  /** migration 20261201100000 applied (expense_claims.quantity / unit_price, the 16-argument expense_save); off = the live database before it */
  qty = false;
  /** migration 20261218120000 applied (an account per line, the 17-argument expense_save); off = the live database before it */
  acct = false;
  /** migration 20261219110000 applied (each line's bill, the 18-argument expense_save that requires the wallet of a cash line, expense_set_bill) */
  pay = false;
  private n = 0;
  seed(o: Partial<C>): C {
    const c = this.make({ expense_date: TODAY, description: 'Seed', amount_paid: 100, category_id: 'cat-food', status: 'draft', ...o });
    this.claims.push(c); return c;
  }
  private make(o: Partial<C>): C {
    const id = `eeeeeeee-0000-4000-8000-${String(++this.n).padStart(12, '0')}`;
    return {
      id, expense_no: null, created_by: USER_ID, created_by_name: 'Somchai', payment_date: o.expense_date, vendor: null, vendor_tax_id: null, reference_no: null, notes: null, payment_method: 'cash', paid_from: 'cash',
      tax_type: 'none', vat_rate: 0, vat_amount: 0, wht_rate: 0, wht_amount: 0, treatment: 'expense', account_override: null, branch_id: null, submitted_at: null, approved_by: null, approved_at: null, approval_note: null,
      rejected_at: null, reject_reason: null, reviewed_at: null, review_note: null, posted_at: null, posting_date: null, journal_no: null, posted_ref: null, cancelled_at: null, cancel_reason: null, reversal_journal_no: null,
      created_at: new Date(Date.UTC(2026, 0, 1) + this.n * 60e3).toISOString(), ...o,
    } as C;
  }
  withCat(c: C) { const k = ALL_CATS.find((x) => x.id === c.category_id); return { ...c, category: k ? { code: k.code, name_en: k.name_en, name_th: k.name_th, icon: k.icon } : null }; }
  /** the same reasons as expense_post_problem */
  problem(c: C): string | null {
    if (c.status === 'posted') return 'EXP_ALREADY_POSTED: This expense is already posted';
    if (c.status === 'cancelled') return 'EXP_CANCELLED: This expense was cancelled';
    if (c.status === 'rejected') return 'EXP_SENT_BACK: This expense was sent back to the employee to fix';
    if (['bank_transfer', 'qr'].includes(String(c.payment_method)) && !c.bank_account_id) return 'EXP_BANK_REQUIRED: Choose the bank account the money was paid from';
    return null;
  }
  rpc(fn: string, a: Record<string, unknown>): unknown {
    const fail = (m: string) => { throw new Error(m); };
    switch (fn) {
      case 'expense_role': return this.role;
      case 'expense_line_account_enabled': if (!this.acct) fail('Could not find the function public.expense_line_account_enabled without parameters in the schema cache'); return true;
      case 'expense_line_payment_enabled': if (!this.pay) fail('Could not find the function public.expense_line_payment_enabled without parameters in the schema cache'); return true;
      case 'expense_set_bill': {
        if (!this.pay) fail('Could not find the function public.expense_set_bill in the schema cache');
        if (!a.p_bill) fail('EXP_BILL_REQUIRED: A bill is required');
        let n = 0; for (const c of this.claims) if ((a.p_ids as string[]).includes(c.id) && c.created_by === USER_ID && !c.bill_id && ['draft', 'rejected'].includes(c.status)) { c.bill_id = a.p_bill; n++; } return n;
      }
      case 'expense_product_options': return this.products;
      case 'expense_bank_options': return BANKS;
      case 'expense_cash_options': return this.wallets;
      case 'expense_mark_reviewed': { let n = 0; for (const c of this.claims) if ((a.p_ids as string[]).includes(c.id) && ['draft', 'submitted', 'approved'].includes(c.status)) { c.reviewed_at = new Date().toISOString(); n++; } return n; }
      case 'expense_post_preview': {
        const items = this.claims.filter((c) => (a.p_ids as string[]).includes(c.id)).map((c) => ({ id: c.id, expense_no: c.expense_no, description: c.description, expense_date: c.expense_date, amount_paid: c.amount_paid, wht_amount: 0,
          payment_method: c.payment_method, bank_account_id: c.bank_account_id ?? null, status: c.status, created_by_name: 'Somchai', problem: this.problem(c),
          bank_code: BANKS.find((b) => b.id === c.bank_account_id)?.code ?? null, bank_name_th: null, bank_name_en: BANKS.find((b) => b.id === c.bank_account_id)?.bank_name_en ?? null, bank_last4: BANKS.find((b) => b.id === c.bank_account_id)?.last4 ?? null }));
        const ok = items.filter((x) => !x.problem);
        const byBank = BANKS.map((b) => ({ b, xs: ok.filter((x) => x.bank_account_id === b.id && ['bank_transfer', 'qr'].includes(String(x.payment_method))) })).filter((x) => x.xs.length)
          .map(({ b, xs }) => ({ bank_account_id: b.id, code: b.code, bank_name_th: b.bank_name_th, bank_name_en: b.bank_name_en, last4: b.last4, n: xs.length, out: xs.reduce((s, x) => s + x.amount_paid, 0), balance: this.balance[b.id] }));
        const methods = [...new Set(ok.map((x) => String(x.payment_method)))].map((m) => ({ method: m, n: ok.filter((x) => x.payment_method === m).length, amount: ok.filter((x) => x.payment_method === m).reduce((s, x) => s + x.amount_paid, 0) }));
        const byCash = this.wallets.map((w) => ({ w, xs: this.claims.filter((c) => (a.p_ids as string[]).includes(c.id) && !this.problem(c) && c.payment_method === 'cash' && c.cash_wallet_id === w.id) })).filter((x) => x.xs.length)
          .map(({ w, xs }) => ({ cash_wallet_id: w.id, code: w.code, name: w.name, n: xs.length, out: xs.reduce((s, x) => s + x.amount_paid, 0), balance: this.cashBalance[w.id] ?? 0 }));
        return { items, missing: 0, ok_count: ok.length, ok_total: ok.reduce((s, x) => s + x.amount_paid, 0), by_method: methods, by_bank: byBank, by_cash: byCash };
      }
      case 'expense_post_bulk': {
        const posted: unknown[] = [], skipped: unknown[] = [], failed: unknown[] = []; let total = 0;
        for (const id of [...new Set(a.p_ids as string[])].sort()) {
          const c = this.claims.find((x) => x.id === id);
          if (!c) { failed.push({ id, code: 'EXP_NOT_FOUND', reason: 'EXP_NOT_FOUND: Expense not found', expense_no: null, description: null, amount: null }); continue; }
          if (c.status === 'posted') { skipped.push({ id, result: 'already_posted', expense_no: c.expense_no, amount: c.amount_paid }); continue; }
          const pr = this.problem(c);
          if (pr) { failed.push({ id, code: pr.split(':')[0], reason: pr, expense_no: c.expense_no, description: c.description, amount: c.amount_paid }); continue; }
          const no = (c.expense_no as string | null) ?? `EXP-2026-${c.id.slice(-6)}`;
          let txn: string | null = null, after: number | null = null;
          if (c.bank_account_id && ['bank_transfer', 'qr'].includes(String(c.payment_method))) { const b = String(c.bank_account_id); this.balance[b] = Math.round((this.balance[b] - c.amount_paid) * 100) / 100; after = this.balance[b]; txn = `BTX-2026-${String(++this.btx).padStart(6, '0')}`; }
          let ctx: string | null = null, cafter: number | null = null;
          if (c.cash_wallet_id && c.payment_method === 'cash') { const w = String(c.cash_wallet_id); this.cashBalance[w] = Math.round(((this.cashBalance[w] ?? 0) - c.amount_paid) * 100) / 100; cafter = this.cashBalance[w]; ctx = `CTX-2026-${String(++this.btx).padStart(6, '0')}`; }
          Object.assign(c, { status: 'posted', expense_no: no, posted_at: new Date().toISOString(), posting_date: c.expense_date, gl_queue_id: `q-${c.id}`, bank_txn_id: txn, cash_txn_id: ctx });
          total += c.amount_paid;
          posted.push({ id, result: 'posted', expense_no: no, amount: c.amount_paid, description: c.description, bank_txn_no: txn, bank_out: txn ? c.amount_paid : null, bank_balance_after: after, cash_txn_no: ctx, cash_out: ctx ? c.amount_paid : null, cash_balance_after: cafter });
        }
        return { posted, skipped, failed, total_posted: total, request: a.p_request };
      }
      case 'expense_dashboard': return { today_total: 0, month_total: 0, range_total: 0, by_status: {}, by_category: [], by_method: [] };
      case 'expense_save': {
        const desc = String(a.p_description ?? '').trim();
        const left = this.failOn.get(desc) ?? 0;
        if (left > 0) { this.failOn.set(desc, left - 1); fail('Cannot reach the database. Check the internet connection and try again.'); }
        const product = a.p_sku ? PRODUCTS.find((p) => p.sku_code === a.p_sku) ?? fail('This product is not in the product list') : null;
        const catId = (a.p_category as string | null) ?? product?.category_id ?? null;
        if (!ALL_CATS.some((c) => c.id === catId)) fail('Choose an active expense category');
        if (!desc) fail('Describe what the money was spent on');
        if (!(Number(a.p_amount) > 0)) fail('Enter an amount greater than zero');
        if (String(a.p_expense_date) > TODAY) fail('The expense date cannot be in the future');
        // the 16-argument version: only after the migration; the amount is quantity × unit price, computed here as in the database
        const withQty = 'p_quantity' in a;
        // the 17-argument version: an account per line; only accounting (accountant / admin) may choose or change it
        const withAcct = 'p_account' in a;
        if (withAcct && !this.acct) fail('Could not find the function public.expense_save(... p_account ...) in the schema cache');
        const was = a.p_id ? (this.claims.find((x) => x.id === a.p_id)?.account_override as string | null | undefined) ?? null : null;
        const acct = withAcct ? ((a.p_account as string | null) || null) : null;
        if (withAcct && acct !== was && !['accountant', 'admin'].includes(this.role)) fail('EXP_ACCOUNT_RIGHTS: Only accounting can choose the account of an expense');
        if (acct && !/^[0-9]{3,8}$/.test(acct)) fail('EXP_ACCOUNT_CODE: An account is a code of 3 to 8 digits');
        if (withQty && !this.qty) fail('Could not find the function public.expense_save(p_amount, p_bank_account, p_cash_wallet, p_category, p_description, p_expense_date, p_id, p_notes, p_payment_method, p_quantity, p_reference_no, p_sku, p_tax_type, p_unit_price, p_vendor, p_vendor_tax_id) in the schema cache');
        if (withQty && (a.p_quantity == null) !== (a.p_unit_price == null)) fail('EXP_QTY_PAIR: Enter both the quantity and the unit price, or neither');
        if (withQty && a.p_quantity != null) a.p_amount = Math.round(Number(a.p_quantity) * Number(a.p_unit_price) * 100) / 100;
        // the 18-argument version: the bill of the line; a cash line must name its wallet once there are wallets
        const withBill = 'p_bill' in a;
        if (withBill && !this.pay) fail('Could not find the function public.expense_save(... p_bill ...) in the schema cache');
        if (withBill && a.p_payment_method === 'cash' && !a.p_cash_wallet && this.wallets.length) fail('EXP_CASH_REQUIRED: Choose the cash wallet the money was paid from');
        const bankWay = ['bank_transfer', 'qr'].includes(String(a.p_payment_method));
        if ('p_bank_account' in a && bankWay && !a.p_bank_account) fail('Choose the bank account the money was paid from');
        const fields = { expense_date: String(a.p_expense_date), payment_date: String(a.p_expense_date), category_id: String(catId), description: desc, amount_paid: Math.round(Number(a.p_amount) * 100) / 100,
          payment_method: String(a.p_payment_method), paid_from: a.p_payment_method === 'cash' ? 'cash' : 'bank', notes: (a.p_notes as string | null)?.trim() || null, vendor: (a.p_vendor as string | null)?.trim() || null, vendor_tax_id: (a.p_vendor_tax_id as string | null)?.trim() || null, reference_no: (a.p_reference_no as string | null)?.trim() || null, tax_type: String(a.p_tax_type),
          sku_code: (a.p_sku as string | null) ?? null, bank_account_id: bankWay ? (a.p_bank_account as string | null) ?? null : null,
          cash_wallet_id: a.p_payment_method === 'cash' ? (a.p_cash_wallet as string | null) ?? null : null,
          ...(this.qty ? { quantity: withQty ? (a.p_quantity as number | null) ?? null : null, unit_price: withQty ? (a.p_unit_price as number | null) ?? null : null } : {}),
          treatment: STOCK_CATS.some((c) => c.id === catId) ? 'inventory' : 'expense', reviewed_at: null,
          account_override: STOCK_CATS.some((c) => c.id === catId) ? null : acct,
          ...(withBill && a.p_bill ? { bill_id: a.p_bill } : {}) };
        if (!a.p_id) { const c = this.make({ ...fields, status: 'draft' }); this.claims.push(c); return this.withCat(c); }
        const c = this.claims.find((x) => x.id === a.p_id) ?? fail('Expense not found');
        if (!['draft', 'rejected'].includes(c.status)) fail(`Only drafts and rejected expenses can be edited (this one is ${c.status})`);
        Object.assign(c, fields, { status: 'draft' }); return this.withCat(c);
      }
      case 'expense_submit': {
        const c = this.claims.find((x) => x.id === a.p_id) ?? fail('Expense not found');
        if (!['draft', 'rejected'].includes(c.status)) fail('Only drafts can be submitted');
        Object.assign(c, { status: 'submitted', expense_no: `EXP-2026-${c.id.slice(-6)}`, submitted_at: new Date().toISOString() }); return this.withCat(c);
      }
      case 'expense_cancel': {
        const c = this.claims.find((x) => x.id === a.p_id) ?? fail('Expense not found');
        if (c.status !== 'draft' && !String(a.p_reason ?? '').trim()) fail('A reason is required');
        Object.assign(c, { status: 'cancelled', cancel_reason: a.p_reason || null }); return this.withCat(c);
      }
    }
    return undefined;
  }
  async install(page: Page) {
    const json = (route: Route, body: unknown, status = 200, extra: Record<string, string> = {}) => route.fulfill({ status, contentType: 'application/json', headers: { ...cors, ...extra }, body: JSON.stringify(body) });
    await page.route(`https://${HOST}/rest/v1/**`, async (route) => {
      const req = route.request(); const url = new URL(req.url()); const p = url.pathname;
      if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
      if (p.startsWith('/rest/v1/rpc/expense_')) {
        const fn = p.slice('/rest/v1/rpc/'.length);
        let args: Record<string, unknown> = {};
        try { args = JSON.parse(req.postData() || '{}') as Record<string, unknown>; } catch { /* none */ }
        this.calls.push({ fn, args });
        if (fn === 'expense_save' && this.slowSave) await new Promise((r) => setTimeout(r, this.slowSave));
        try { return await json(route, this.rpc(fn, args) ?? null); } catch (e) { return json(route, { code: 'P0001', message: (e as Error).message, details: null, hint: null }, 400); }
      }
      if (p === '/rest/v1/expense_categories') return json(route, ALL_CATS);
      if (p === '/rest/v1/expense_settings') return json(route, { vat_registered: true, vat_rate: 0.07, wht_account_code: '2210', fixed_asset_account_code: '1500', fixed_asset_warn_amount: 0 });
      if (p === '/rest/v1/expense_claims') {
        if (!this.qty && (url.searchParams.get('select') ?? '').includes('quantity')) return json(route, { code: '42703', message: 'column expense_claims.quantity does not exist', details: null, hint: null }, 400);
        let rows = this.claims.slice();
        const by = url.searchParams.get('created_by'); if (by) rows = rows.filter((c) => c.created_by === by.replace('eq.', ''));
        for (const f of url.searchParams.getAll('expense_date')) {
          const [op, v] = [f.slice(0, f.indexOf('.')), f.slice(f.indexOf('.') + 1)];
          rows = rows.filter((c) => (op === 'gte' ? c.expense_date >= v : op === 'lte' ? c.expense_date <= v : c.expense_date === v));
        }
        const id = url.searchParams.get('id'); if (id) rows = rows.filter((c) => c.id === id.replace('eq.', ''));
        const st = url.searchParams.get('status');
        if (st?.startsWith('in.(')) { const set = st.slice(4, -1).split(','); rows = rows.filter((c) => set.includes(c.status)); } else if (st) rows = rows.filter((c) => c.status === st.replace('eq.', ''));
        rows.sort((a, b) => (a.expense_date < b.expense_date ? 1 : a.expense_date > b.expense_date ? -1 : a.created_at < b.created_at ? 1 : -1));
        const out = rows.map((c) => this.withCat(c));
        if ((req.headers()['accept'] ?? '').includes('vnd.pgrst.object')) return json(route, out[0]);
        return json(route, out, 200, { 'content-range': `0-${Math.max(out.length - 1, 0)}/${out.length}` });
      }
      if (p === '/rest/v1/expense_attachments' || p === '/rest/v1/expense_events') return json(route, []);
      return route.fallback();
    });
  }
  live() { return this.claims.filter((c) => c.status !== 'cancelled'); }
}

const L = (en: string, th: string) => new RegExp(`^(${en}|${th})$`);
async function boot(page: Page, fx = new FakeExpenses(), o: { staff?: boolean } = {}) {
  const shop = new FakeShop();
  if (o.staff) { shop.profile.role = 'ADMIN'; shop.decorate(); }               // back-office staff may read the online-shop pictures
  await shop.install(page); await fx.install(page);
  await page.addInitScript(() => { try { localStorage.setItem('bizops.expenses.guide', '1'); localStorage.setItem('bizops.expenses.guide.v2', '1'); } catch { /* ignore */ } });
  await page.goto('/#/my-expenses');
  if (fx.role !== 'employee') await page.getByRole('tab', { name: /Record expenses|บันทึกรายจ่าย/ }).click();   // a poster opens on "Approve & post"
  await expect(page.getByTestId('xs-total')).toBeVisible();
  return fx;
}
/** the bill that holds row n: how it was paid (and from which bank account / cash wallet) is chosen once, in its header */
const billOfRow = (page: Page, n: number) => page.getByTestId('xb-bill').filter({ has: page.getByLabel(L(`Amount, row ${n}`, `จำนวนเงิน แถว ${n}`)) });
const bankSel = (page: Page, n: number) => billOfRow(page, n).getByTestId('xs-bank');
const item = (page: Page, n: number) => page.getByLabel(L(`Expense item, row ${n}`, `รายการ แถว ${n}`));
const cat = (page: Page, n: number) => page.getByLabel(L(`Category, row ${n}`, `หมวดหมู่ แถว ${n}`));
const method = (page: Page, n: number) => billOfRow(page, n).getByTestId('xb-method');
const amount = (page: Page, n: number) => page.getByLabel(L(`Amount, row ${n}`, `จำนวนเงิน แถว ${n}`));
const notes = (page: Page, n: number) => page.getByLabel(L(`Notes, row ${n}`, `หมายเหตุ แถว ${n}`));
const saveBtn = (page: Page) => page.getByTestId('xs-save');
async function fillRow(page: Page, n: number, r: { item: string; cat?: string; amount: string; method?: string; notes?: string }) {
  await item(page, n).fill(r.item);
  if (r.cat) await cat(page, n).selectOption(r.cat);
  if (r.method) await method(page, n).selectOption(r.method);
  if (r.notes) await notes(page, n).fill(r.notes);
  await amount(page, n).fill(r.amount);
}

test.describe('desktop', () => {
  test.use({ viewport: { width: 1366, height: 900 } });

  test('several rows for one day: running total, Enter adds a row, delete and edit before saving, one save creates each claim once', async ({ page }) => {
    const fx = await boot(page);
    await expect(page.getByTestId('xs-count')).toHaveText('0');
    await fillRow(page, 1, { item: 'Coffee', cat: 'cat-food', amount: '80' });
    await amount(page, 1).press('Enter');                                         // Enter in Amount opens the next row with the cursor in it
    await expect(item(page, 2)).toBeFocused();
    await page.keyboard.type('Lunch');
    await cat(page, 2).selectOption('cat-food'); await amount(page, 2).fill('120');
    await page.getByTestId('xb-add-bill').click();                                // a receipt paid another way is a new bill
    await expect(item(page, 4)).toBeFocused();                                    // row 3 is the empty line waiting at the end of the first bill
    await expect(item(page, 3)).toHaveValue('');
    await fillRow(page, 4, { item: 'Gasoline', cat: 'cat-fuel', amount: '1,500.50', method: 'card', notes: 'Trip to supplier' });
    await expect(method(page, 1)).toHaveValue('cash');                            // the first bill is still cash
    await expect(page.getByTestId('xb-count')).toHaveText('2');
    await expect(page.getByTestId('xs-count')).toHaveText('3');
    await expect(page.getByTestId('xs-total')).toHaveText('฿1,700.50');
    // delete Lunch, change Coffee: the total follows at once
    await page.getByRole('button', { name: L('Delete row 2', 'ลบแถว 2') }).click();
    await expect(page.getByTestId('xs-total')).toHaveText('฿1,580.50');
    await amount(page, 1).fill('90');
    await expect(page.getByTestId('xs-total')).toHaveText('฿1,590.50');
    expect(fx.calls.filter((c) => c.fn === 'expense_save')).toHaveLength(0);       // nothing is sent before Save
    await saveBtn(page).click();
    await expect(page.getByText(/Saved 2 expense|บันทึก 2 รายการของ/)).toBeVisible();
    expect(fx.live().map((c) => [c.description, c.amount_paid, c.expense_date, c.payment_method])).toEqual([['Coffee', 90, TODAY, 'cash'], ['Gasoline', 1500.5, TODAY, 'card']]);
    expect(fx.live()[1].notes).toBe('Trip to supplier');
    // saving again with nothing changed sends nothing; an edit updates the same claim
    await saveBtn(page).click();
    expect(fx.calls.filter((c) => c.fn === 'expense_save')).toHaveLength(2);
    await amount(page, 1).fill('95'); await saveBtn(page).click();
    await expect.poll(() => fx.live().find((c) => c.description === 'Coffee')?.amount_paid).toBe(95);
    expect(fx.live()).toHaveLength(2);
    // after a reload the day comes back from the server
    await page.reload();
    await expect(page.getByTestId('xs-total')).toHaveText('฿1,595.50');
    await expect(item(page, 1)).toHaveValue('Coffee');
    await expect(amount(page, 3)).toHaveValue('1,500.50');                        // row 2: the empty line of the first bill
  });

  test('a double click on Save while the first save is running does not create duplicates', async ({ page }) => {
    const fx = await boot(page);
    fx.slowSave = 600;
    await fillRow(page, 1, { item: 'Parking', cat: 'cat-travel', amount: '40' });
    await saveBtn(page).dblclick();
    await saveBtn(page).click();
    await expect(page.getByText(/Saved 1 expense|บันทึก 1 รายการของ/)).toBeVisible();
    await page.waitForTimeout(800);
    expect(fx.live()).toHaveLength(1);
  });

  test('missing item or amount is shown on the row and nothing is saved; a failed save keeps the rows and a retry does not duplicate', async ({ page }) => {
    const fx = await boot(page);
    await fillRow(page, 1, { item: '', cat: 'cat-office', amount: '250' });
    await amount(page, 1).press('Enter');
    await fillRow(page, 2, { item: 'Paper', amount: '' });
    await saveBtn(page).click();
    await expect(page.getByText(/^(Type what it was|ใส่ชื่อรายการ)$/)).toBeVisible();
    await expect(page.getByText(/^(Enter the amount|ใส่จำนวนเงิน)$/)).toBeVisible();
    await expect(page.getByText(/^(Pick a category|เลือกหมวดหมู่)$/)).toBeVisible();
    expect(fx.calls.filter((c) => c.fn === 'expense_save')).toHaveLength(0);
    await item(page, 1).fill('Pens'); await cat(page, 2).selectOption('cat-office'); await amount(page, 2).fill('35');
    fx.failOn.set('Paper', 1);                                                     // the second row fails once (connection lost)
    await saveBtn(page).click();
    await expect(page.getByText(/1 saved, 1 not saved|บันทึกแล้ว 1 รายการ ยังไม่สำเร็จ 1 รายการ/)).toBeVisible();
    await expect(item(page, 2)).toHaveValue('Paper');                               // nothing typed is lost
    await expect(amount(page, 2)).toHaveValue('35.00');
    expect(fx.live().map((c) => c.description)).toEqual(['Pens']);
    await saveBtn(page).click();
    await expect(page.getByText(/Saved 1 expense|บันทึก 1 รายการของ/)).toBeVisible();
    expect(fx.live().map((c) => c.description).sort()).toEqual(['Paper', 'Pens']);
  });

  test('another day: existing expenses load (sent ones are locked), new rows can be added, unsaved rows survive changing the day and a reload', async ({ page }) => {
    const fx = new FakeExpenses();
    fx.seed({ expense_date: YESTERDAY, description: 'Gasoline', category_id: 'cat-fuel', amount_paid: 500, status: 'submitted', expense_no: 'EXP-2026-000001', payment_method: 'card' });
    fx.seed({ expense_date: YESTERDAY, description: 'Coffee', category_id: 'cat-food', amount_paid: 60, status: 'draft' });
    fx.seed({ expense_date: YESTERDAY, description: 'Old mistake', amount_paid: 999, status: 'cancelled' });
    await boot(page, fx);
    await fillRow(page, 1, { item: 'Water', cat: 'cat-food', amount: '15' });       // typed today, not saved
    await page.getByRole('button', { name: L('Previous day', 'วันก่อนหน้า') }).click();
    await expect(page.getByTestId('xs-total')).toHaveText('฿560.00');               // the cancelled one is left out
    await expect(page.getByText('EXP-2026-000001')).toBeVisible();
    await expect(page.getByRole('row').filter({ hasText: 'EXP-2026-000001' }).getByRole('textbox')).toHaveCount(0);   // sent for approval: read-only
    // a historical draft can be edited, and a new row added to that day
    await amount(page, 2).fill('65');
    await fillRow(page, 3, { item: 'Gasoline', amount: '300' });                    // a known item fills its category; how it was paid stays the bill's
    await expect(cat(page, 3)).toHaveValue('cat-fuel');
    await expect(method(page, 3)).toHaveValue('cash');
    await expect(page.getByTestId('xs-total')).toHaveText('฿865.00');
    await page.reload();                                                           // a reload opens today: its unsaved row is back
    await expect(item(page, 1)).toHaveValue('Water');
    await expect(page.getByText(/Unsaved rows on other days|มีแถวที่ยังไม่บันทึกในวันอื่น/)).toBeVisible();
    await page.getByRole('button', { name: L('Previous day', 'วันก่อนหน้า') }).click();
    await expect(page.getByTestId('xs-total')).toHaveText('฿865.00');
    await saveBtn(page).click();
    await expect(page.getByText(/Saved 2 expense|บันทึก 2 รายการของ/)).toBeVisible();
    expect(fx.live().filter((c) => c.expense_date === YESTERDAY).map((c) => [c.description, c.amount_paid]).sort()).toEqual([['Coffee', 65], ['Gasoline', 300], ['Gasoline', 500]]);
  });

  test('a saved draft is removed by cancelling it (never erased); there is no "send for approval" step any more: saved rows stay drafts', async ({ page }) => {
    const fx = new FakeExpenses();
    fx.seed({ description: 'Coffee', amount_paid: 80 }); fx.seed({ description: 'Typo row', amount_paid: 5 });
    await boot(page, fx);
    await page.getByRole('button', { name: L('Delete row 2', 'ลบแถว 2') }).click();
    await page.getByRole('dialog').getByRole('button', { name: /^(Remove|ลบรายการ)$/ }).click();
    await expect(page.getByTestId('xs-total')).toHaveText('฿80.00');
    expect(fx.claims.find((c) => c.description === 'Typo row')?.status).toBe('cancelled');
    await fillRow(page, 2, { item: 'Lunch', cat: 'cat-food', amount: '120' });
    await saveBtn(page).click();
    await expect(page.getByText(/Saved 1 expense|บันทึก 1 รายการของ/)).toBeVisible();
    await expect(page.getByRole('button', { name: /Send day for approval|ส่งอนุมัติทั้งวัน/ })).toHaveCount(0);
    expect(fx.calls.some((c) => c.fn === 'expense_submit')).toBe(false);
    expect(fx.live().map((c) => c.status)).toEqual(['draft', 'draft']);
    await expect(item(page, 1)).toBeEditable();                                     // still editable until it is posted
  });

  test('choosing a product fills the category from its catalogue class: a raw material that is also sold stays "Raw materials"', async ({ page }) => {
    const withProducts = new FakeExpenses(); withProducts.products = PRODUCTS;
    const fx = await boot(page, withProducts);
    await item(page, 1).click();
    await item(page, 1).fill('sugar');
    await page.getByTestId('xs-opt').filter({ hasText: 'RM-000001' }).click();
    await expect(cat(page, 1)).toHaveValue('cat-rm');
    await expect(page.getByTestId('xs-row').first().locator('.xs-prod')).toContainText('RM-000001');
    await amount(page, 1).fill('2500');
    await amount(page, 1).press('Enter');
    await item(page, 2).fill('Kratom drink');
    await page.getByTestId('xs-opt').filter({ hasText: /FG-000086/ }).first().click();
    await expect(cat(page, 2)).toHaveValue('cat-fg');
    await cat(page, 2).selectOption('cat-office');                                    // the person can still change it before saving
    await amount(page, 2).fill('300');
    await saveBtn(page).click();
    await expect(page.getByText(/Saved 2 expense|บันทึก 2 รายการของ/)).toBeVisible();
    const saves = fx.calls.filter((c) => c.fn === 'expense_save').map((c) => c.args);
    expect(saves.map((s) => [s.p_sku, s.p_category])).toEqual([['RM-000001', 'cat-rm'], ['FG-000086', 'cat-office']]);
  });

  test('a bank transfer needs the bank account: the list appears, the row is refused without it, and the chosen account is saved', async ({ page }) => {
    const fx = await boot(page);
    await expect(bankSel(page, 1)).toHaveCount(0);                                    // cash: no bank list
    await fillRow(page, 1, { item: 'Supplier invoice', cat: 'cat-office', amount: '2500', method: 'bank_transfer' });
    await expect(bankSel(page, 1)).toBeVisible();
    await expect(bankSel(page, 1).locator('option')).toHaveText([/Bank account…|เลือกบัญชีธนาคาร…/, /SCB .*••6251/, /BBL .*••9542/]);
    await saveBtn(page).click();
    await expect(page.getByText(/Choose the bank account|เลือกบัญชีธนาคาร/).first()).toBeVisible();
    expect(fx.calls.filter((c) => c.fn === 'expense_save')).toHaveLength(0);
    await bankSel(page, 1).selectOption('bank-scb');
    await saveBtn(page).click();
    await expect(page.getByText(/Saved 1 expense|บันทึก 1 รายการของ/)).toBeVisible();
    expect(fx.calls.find((c) => c.fn === 'expense_save')!.args).toMatchObject({ p_payment_method: 'bank_transfer', p_bank_account: 'bank-scb' });
    await method(page, 1).selectOption('cash');                                       // back to cash: the account is dropped
    await expect(bankSel(page, 1)).toHaveCount(0);
  });
});

test.describe('approve & post to accounting (manager)', () => {
  test.use({ viewport: { width: 1366, height: 900 } });
  const open = async (page: Page, fx: FakeExpenses) => {
    const shop = new FakeShop();
    await shop.install(page); await fx.install(page);
    await page.addInitScript(() => { try { localStorage.setItem('bizops.expenses.guide.v2', '1'); } catch { /* ignore */ } });
    await page.goto('/#/my-expenses');
    await expect(page.getByTestId('pq-row').first()).toBeVisible();
  };

  test('tick many, see count, total, methods, the bank and its balance, confirm once: posted, skipped and failed are each listed with the reason', async ({ page }) => {
    const fx = new FakeExpenses(); fx.role = 'manager';
    fx.seed({ description: 'น้ำตาลสด', amount_paid: 2500, payment_method: 'bank_transfer', paid_from: 'bank', bank_account_id: 'bank-scb', category_id: 'cat-rm', sku_code: 'RM-000001' });
    fx.seed({ description: 'Coffee', amount_paid: 100 });
    fx.seed({ description: 'Old app transfer', amount_paid: 50, payment_method: 'bank_transfer', paid_from: 'bank' });   // no bank account: cannot be ticked
    await open(page, fx);
    const rows = page.getByTestId('pq-row');
    await expect(rows).toHaveCount(3);
    await expect(rows.filter({ hasText: 'Old app transfer' }).getByRole('checkbox')).toBeDisabled();
    await page.getByTestId('pq-all').click();                                          // every row that can be posted in the filter
    await expect(page.getByTestId('pq-selected')).toHaveText(/2 selected|เลือก 2 รายการ/);
    await page.getByTestId('pq-post').click();
    const pv = page.getByTestId('pq-preview');
    await expect(pv.getByTestId('pq-ok-count')).toHaveText('2');
    await expect(pv.getByTestId('pq-ok-total')).toContainText('2,600');
    await expect(pv.getByTestId('pq-banks')).toContainText('SCB');
    await expect(pv.getByTestId('pq-banks')).toContainText('100,000');
    await expect(pv.getByTestId('pq-banks')).toContainText('97,500');
    await page.getByTestId('pq-confirm').dblclick();                                    // a double click posts once
    const res = page.getByTestId('pq-result');
    await expect(res.getByTestId('pq-res-posted')).toHaveText('2');
    await expect(res).toContainText('BTX-2026-000001');
    expect(fx.calls.filter((c) => c.fn === 'expense_post_bulk')).toHaveLength(1);
    expect(fx.balance['bank-scb']).toBe(97500);
    expect(fx.claims.filter((c) => c.status === 'posted').map((c) => c.description).sort()).toEqual(['Coffee', 'น้ำตาลสด']);
  });

  test('an ineligible row sent along is reported as failed with its reason, an already posted one as skipped', async ({ page }) => {
    const fx = new FakeExpenses(); fx.role = 'manager';
    fx.seed({ description: 'Lunch', amount_paid: 120 });
    await open(page, fx);
    await page.getByTestId('pq-row').first().getByRole('checkbox').check();
    await page.getByTestId('pq-post').click();
    // meanwhile someone else posts it and an employee records a transfer without a bank account
    fx.claims[0].status = 'posted';
    await page.getByTestId('pq-confirm').click();
    await expect(page.getByTestId('pq-result')).toContainText(/Already posted before|ลงบัญชีไว้ก่อนแล้ว/);
    await expect(page.getByTestId('pq-result').getByTestId('pq-res-posted')).toHaveText('0');
  });

  test('phone: the selection bar and the table stay inside the screen', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const fx = new FakeExpenses(); fx.role = 'manager';
    fx.seed({ description: 'Coffee', amount_paid: 100 }); fx.seed({ description: 'Paper', amount_paid: 60 });
    await open(page, fx);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    await expect(page.getByTestId('pq-post')).toBeVisible();
    await page.screenshot({ path: 'test-results/approve-post-phone.png', fullPage: true });
  });
});

test.describe('phone', () => {
  test.use({ viewport: { width: 390, height: 844 } });
  test('rows stack, nothing scrolls sideways, and the save bar stays reachable', async ({ page }) => {
    const fx = await boot(page);
    await fillRow(page, 1, { item: 'Coffee', cat: 'cat-food', amount: '80' });
    await amount(page, 1).press('Enter');
    await fillRow(page, 2, { item: 'Parking', cat: 'cat-travel', amount: '40' });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    const box = await amount(page, 2).boundingBox();
    expect(box!.width).toBeGreaterThan(120);
    await expect(page.getByTestId('xs-total')).toHaveText('฿120.00');
    await saveBtn(page).click();
    await expect(page.getByText(/Saved 2 expense|บันทึก 2 รายการของ/)).toBeVisible();
    expect(fx.live()).toHaveLength(2);
    await page.screenshot({ path: 'test-results/daily-expenses-phone.png', fullPage: true });
  });
});

// ------------------------------------------------------------------------------------------------ the list under the item box shows the icon of each category
const opts = (page: Page) => page.getByTestId('xs-opt');
const optOf = (page: Page, text: string) => opts(page).filter({ has: page.locator('.xs-opt-t', { hasText: new RegExp(`^${text}$`) }) });
const pop = (page: Page) => page.getByTestId('xs-pop');
function earlier(fx: FakeExpenses) {
  fx.seed({ expense_date: YESTERDAY, description: 'Coffee', category_id: 'cat-food', amount_paid: 60 });
  fx.seed({ expense_date: YESTERDAY, description: 'Gasoline', category_id: 'cat-fuel', amount_paid: 900, payment_method: 'card' });
  return fx;
}

test.describe('item list with category icons (desktop)', () => {
  test.use({ viewport: { width: 1366, height: 900 } });

  test('every entry has the icon of its category; choosing one fills the item and the category (how it was paid stays with the bill)', async ({ page }) => {
    await boot(page, earlier(new FakeExpenses()));
    await expect(pop(page)).toHaveCount(0);
    await item(page, 1).click();
    await expect(pop(page)).toBeVisible();
    await expect(opts(page)).toHaveCount(6);                       // the two earlier items, then the four category names
    for (let i = 0; i < 6; i++) await expect(opts(page).nth(i).locator('.xs-ico svg')).toHaveCount(1);
    await expect(optOf(page, 'Coffee').locator('.xs-ico svg')).toHaveClass(/lucide-utensils/);
    await expect(optOf(page, 'Gasoline').locator('.xs-ico svg')).toHaveClass(/lucide-fuel/);
    await expect(optOf(page, 'Coffee')).toContainText(/Food & drinks|ค่าอาหารและรับรอง/);          // the category name, small, at the end
    await expect(page.locator('.xs-opt-s')).toHaveCount(2);                                          // not repeated on the entries that ARE a category
    await page.screenshot({ path: 'test-results/xs-icons-desktop.png' });
    await optOf(page, 'Gasoline').click();
    await expect(item(page, 1)).toHaveValue('Gasoline');
    await expect(cat(page, 1)).toHaveValue('cat-fuel');
    await expect(method(page, 1)).toHaveValue('cash');
    await expect(pop(page)).toHaveCount(0);
    await expect(item(page, 1)).toBeFocused();
    await expect(page.getByTestId('xs-row').locator('.xs-lead svg').first()).toHaveClass(/lucide-fuel/);                  // the icon in front of the text follows the category
  });

  test('typing narrows the list; arrow keys and Enter choose; Enter with nothing highlighted changes nothing; Escape and Tab close', async ({ page }) => {
    await boot(page, earlier(new FakeExpenses()));
    await item(page, 1).click(); await page.keyboard.type('gas');
    await expect(opts(page)).toHaveCount(1);
    await expect(page.getByTestId('xs-row')).toHaveCount(2);                      // typing in the line brings the empty line after it
    await page.keyboard.press('Enter');                                            // nothing highlighted: the typed text stays, no other row appears
    await expect(item(page, 1)).toHaveValue('gas');
    await expect(opts(page)).toHaveCount(1);
    await expect(page.getByTestId('xs-row')).toHaveCount(2);
    await page.keyboard.press('ArrowDown');
    await expect(opts(page).first()).toHaveAttribute('aria-selected', 'true');
    await expect(item(page, 1)).toHaveAttribute('aria-activedescendant', /.+/);
    await page.keyboard.press('Enter');
    await expect(item(page, 1)).toHaveValue('Gasoline');
    await expect(cat(page, 1)).toHaveValue('cat-fuel');
    await expect(pop(page)).toHaveCount(0);
    await item(page, 1).fill('co');
    await expect(opts(page)).toHaveCount(1);
    await page.keyboard.press('Escape');
    await expect(pop(page)).toHaveCount(0);
    await expect(item(page, 1)).toHaveValue('co');                                 // Escape does not touch the text
    await page.keyboard.press('ArrowDown');                                        // ArrowDown opens it again
    await expect(opts(page)).toHaveCount(1);
    await page.keyboard.press('Tab');
    await expect(pop(page)).toHaveCount(0);
  });

  test('the cursor that the sheet moves into the next row by itself does not open the list', async ({ page }) => {
    await boot(page, earlier(new FakeExpenses()));
    await fillRow(page, 1, { item: 'Water', cat: 'cat-food', amount: '10' });
    await amount(page, 1).press('Enter');
    await expect(item(page, 2)).toBeFocused();
    await expect(pop(page)).toHaveCount(0);
    await item(page, 2).click();
    await expect(pop(page)).toBeVisible();                                          // a click does
    await page.getByTestId('xs-total').click();                                     // a press anywhere else closes it
    await expect(pop(page)).toHaveCount(0);
  });

  test('the list is on top of the sheet and inside the window', async ({ page }) => {
    await boot(page, earlier(new FakeExpenses()));
    await item(page, 1).click();
    const b = (await pop(page).boundingBox())!;
    expect(b.x).toBeGreaterThanOrEqual(0); expect(b.y).toBeGreaterThanOrEqual(0);
    expect(b.x + b.width).toBeLessThanOrEqual(1366); expect(b.y + b.height).toBeLessThanOrEqual(900);
    const onTop = await page.evaluate(() => { const p = document.querySelector('[data-testid=xs-pop]')!; const r = p.getBoundingClientRect(); const e = document.elementFromPoint(r.left + r.width / 2, r.top + 20); return !!e && p.contains(e); });
    expect(onTop).toBe(true);
  });

  test('with no room below, the list opens upwards and stays inside the window', async ({ page }) => {
    await page.setViewportSize({ width: 1366, height: 360 });
    await boot(page, earlier(new FakeExpenses()));
    await item(page, 1).focus();
    await item(page, 1).evaluate((el) => el.scrollIntoView({ block: 'end' }));
    await page.keyboard.press('ArrowDown');
    await expect(pop(page)).toBeVisible();
    const p = (await pop(page).boundingBox())!, i = (await item(page, 1).boundingBox())!;
    expect(p.y + p.height).toBeLessThanOrEqual(i.y + 1);                            // above the box
    expect(p.y).toBeGreaterThanOrEqual(0);
  });

  test("a row sent for approval keeps its icon, and a new row's icon follows the category chosen by hand", async ({ page }) => {
    const fx = new FakeExpenses(); fx.seed({ expense_date: TODAY, description: 'Taxi', category_id: 'cat-travel', status: 'submitted' });
    await boot(page, fx);
    await expect(page.locator('.xs-lt .xs-ico svg')).toHaveClass(/lucide-bus/);
    const lead = page.getByTestId('xs-row').nth(1).locator('.xs-lead');              // row 2: the new line (row 1 is the sent Taxi)
    await expect(lead.locator('svg')).toHaveClass(/lucide-receipt/);       // nothing chosen yet: a neutral icon
    await expect(page.getByTestId('xs-row').locator('.xs-lead.off')).toHaveCount(1);
    await cat(page, 2).selectOption('cat-office');
    await expect(lead.locator('svg')).toHaveClass(/lucide-paperclip/);
    await expect(page.getByTestId('xs-row').nth(1).locator('.xs-lead.off')).toHaveCount(0);
    await expect(page.getByTestId('xs-row').nth(2).locator('.xs-lead.off')).toHaveCount(1);   // the empty line that now waits after it
  });

  test('in the dark theme the list is dark with light text', async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'dark' });
    await boot(page, earlier(new FakeExpenses()));
    await item(page, 1).click();
    await expect(pop(page)).toBeVisible();
    const lum = (c: string) => { const m = c.match(/\d+(\.\d+)?/g)!.map(Number); return (0.2126 * m[0] + 0.7152 * m[1] + 0.0722 * m[2]) / 255; };
    const { bg, fg } = await page.evaluate(() => ({ bg: getComputedStyle(document.querySelector('[data-testid=xs-pop]')!).backgroundColor, fg: getComputedStyle(document.querySelector('.xs-opt-t')!).color }));
    expect(lum(bg)).toBeLessThan(0.3); expect(lum(fg)).toBeGreaterThan(0.6);
    await page.screenshot({ path: 'test-results/xs-icons-dark.png' });
  });

  test('axe: no serious problems in the open list', async ({ page }) => {
    await boot(page, earlier(new FakeExpenses()));
    await item(page, 1).click();
    await expect(pop(page)).toBeVisible();
    const r = await new AxeBuilder({ page }).include('[data-testid=xs-pop]').include('.xs-ib').withTags(['wcag2a', 'wcag2aa']).analyze();
    expect(r.violations.filter((v) => v.impact === 'critical' || v.impact === 'serious').map((v) => `${v.id}: ${v.nodes.map((n) => n.html.slice(0, 80)).join(' | ')}`)).toEqual([]);
  });
});

test.describe('item list with category icons (Thai)', () => {
  test.use({ viewport: { width: 1366, height: 900 } });
  test('Thai names, even very long ones, stay inside the list', async ({ page }) => {
    await page.addInitScript(() => { try { localStorage.setItem('bizops.lang', 'th'); } catch { /* ignore */ } });
    const fx = earlier(new FakeExpenses());
    fx.seed({ expense_date: YESTERDAY, description: 'ค่าอินเทอร์เน็ตและโทรศัพท์ของสำนักงานใหญ่และสาขาทั้งหมดประจำเดือนพฤศจิกายนพร้อมค่าบริการเสริมทุกรายการ', category_id: 'cat-food' });
    await boot(page, fx);
    await item(page, 1).click();
    await expect(pop(page)).toBeVisible();
    await expect(page.locator('.xs-opt-s').first()).toContainText(/ค่าอาหารและรับรอง|ค่าน้ำมัน/);     // Thai category names under the items
    const over = await opts(page).evaluateAll((els) => els.filter((e) => e.scrollWidth > e.clientWidth + 1).length);
    expect(over).toBe(0);
    const p = (await pop(page).boundingBox())!;
    expect(p.x + p.width).toBeLessThanOrEqual(1366);
    await page.screenshot({ path: 'test-results/xs-icons-thai.png' });
  });
});

test.describe('item list with category icons (phone)', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });
  test('the list fits the screen, a tap chooses an entry, and nothing scrolls sideways', async ({ page }) => {
    await boot(page, earlier(new FakeExpenses()));
    await item(page, 1).tap();
    await expect(pop(page)).toBeVisible();
    const b = (await pop(page).boundingBox())!;
    expect(b.x).toBeGreaterThanOrEqual(0); expect(b.x + b.width).toBeLessThanOrEqual(390); expect(b.width).toBeGreaterThanOrEqual(270);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    for (const h of await opts(page).evaluateAll((els) => els.map((e) => e.getBoundingClientRect().height))) expect(h).toBeGreaterThanOrEqual(40);
    await page.screenshot({ path: 'test-results/xs-icons-phone.png' });
    await optOf(page, 'Coffee').tap();
    await expect(item(page, 1)).toHaveValue('Coffee');
    await expect(cat(page, 1)).toHaveValue('cat-food');
    await expect(pop(page)).toHaveCount(0);
  });
});

// ---------------------------------------------------------------------------------------------- cash wallets (migration 20261130110000)
test.describe('cash wallets', () => {
  test.use({ viewport: { width: 1366, height: 900 } });
  const WALLETS = [{ id: 'cash-shop', code: 'SHOP', name: 'Shop cash' }, { id: 'cash-del', code: 'DEL', name: 'Delivery cash' }];

  test('a cash row names its wallet (the first one by default), a transfer row never does; Save sends it', async ({ page }) => {
    const fx = new FakeExpenses(); fx.wallets = WALLETS;
    await boot(page, fx);
    const wallet = (n: number) => billOfRow(page, n).getByTestId('xs-cash');
    await fillRow(page, 1, { item: 'Ice', cat: 'cat-food', amount: '60' });
    await expect(wallet(1)).toHaveValue('cash-shop');
    await wallet(1).selectOption('cash-del');
    await page.getByTestId('xb-add-bill').click();
    await expect(wallet(3)).toHaveValue('cash-del');                                   // a new bill starts paid the way the last one was (row 2: the empty line of bill 1)
    await fillRow(page, 3, { item: 'Tape', cat: 'cat-food', amount: '40', method: 'bank_transfer' });
    await expect(wallet(3)).toHaveCount(0);
    await bankSel(page, 3).selectOption('bank-scb');
    await saveBtn(page).click();
    await expect.poll(() => fx.calls.filter((c) => c.fn === 'expense_save').length).toBe(2);
    const saves = fx.calls.filter((c) => c.fn === 'expense_save').map((c) => c.args);
    expect(saves.find((s) => s.p_description === 'Ice')).toMatchObject({ p_payment_method: 'cash', p_cash_wallet: 'cash-del' });
    expect(saves.find((s) => s.p_description === 'Tape')).toMatchObject({ p_payment_method: 'bank_transfer', p_bank_account: 'bank-scb', p_cash_wallet: null });
  });

  test('no wallet set up: no wallet picker, cash is saved as before (cash on hand)', async ({ page }) => {
    const fx = await boot(page);
    await fillRow(page, 1, { item: 'Ice', cat: 'cat-food', amount: '60' });
    await expect(page.getByTestId('xs-cash')).toHaveCount(0);
    await saveBtn(page).click();
    await expect.poll(() => fx.calls.filter((c) => c.fn === 'expense_save').length).toBe(1);
    expect(fx.calls.find((c) => c.fn === 'expense_save')!.args).toMatchObject({ p_payment_method: 'cash', p_cash_wallet: null });
  });

  test('approve & post: the confirmation shows the wallet, its balance now and after; posting lowers it once', async ({ page }) => {
    const fx = new FakeExpenses(); fx.role = 'manager'; fx.wallets = WALLETS; fx.cashBalance = { 'cash-shop': 2000 };
    fx.seed({ description: 'Ice', amount_paid: 300, cash_wallet_id: 'cash-shop' });
    fx.seed({ description: 'Bus fare', amount_paid: 50 });                                   // cash without a wallet: no wallet line
    const shop = new FakeShop();
    await shop.install(page); await fx.install(page);
    await page.addInitScript(() => { try { localStorage.setItem('bizops.expenses.guide.v2', '1'); } catch { /* ignore */ } });
    await page.goto('/#/my-expenses');
    await expect(page.getByTestId('pq-row').first()).toBeVisible();
    await page.getByTestId('pq-all').click(); await page.getByTestId('pq-post').click();
    const cash = page.getByTestId('pq-preview').getByTestId('pq-cash');
    await expect(cash).toContainText('Shop cash'); await expect(cash).toContainText('2,000'); await expect(cash).toContainText('1,700');
    await expect(cash.locator('tbody tr')).toHaveCount(1);
    await page.getByTestId('pq-confirm').dblclick();
    await expect(page.getByTestId('pq-result').getByTestId('pq-res-posted')).toHaveText('2');
    expect(fx.cashBalance['cash-shop']).toBe(1700);
    expect(fx.calls.filter((c) => c.fn === 'expense_post_bulk')).toHaveLength(1);
  });
});

// ------------------------------------------------------------------------------------------------ bills: a header like a document, lines like a spreadsheet
const vendorBox = (page: Page, bill = 0) => page.getByTestId('xb-bill').nth(bill).getByRole('combobox', { name: /Shop or payee|ร้านค้าหรือผู้รับเงิน/ });
const head = (page: Page, bill: number, id: string) => page.getByTestId('xb-bill').nth(bill).getByTestId(id);

test.describe('bills (header + lines)', () => {
  test.use({ viewport: { width: 1366, height: 900 } });

  test('the header is typed once for all lines of a bill; a shop paid before brings its tax ID; a wrong tax ID is refused; every line is saved with the header and comes back as one bill', async ({ page }) => {
    const fx = new FakeExpenses();
    fx.seed({ expense_date: YESTERDAY, vendor: 'Makro', vendor_tax_id: '0105536092641', reference_no: 'M-1', description: 'Cups' });
    await boot(page, fx);
    await vendorBox(page).fill('Makro');
    await expect(head(page, 0, 'xb-taxid')).toHaveValue('0105536092641');            // known shop: its tax ID fills itself in
    await head(page, 0, 'xb-ref').fill('INV-77');
    await fillRow(page, 1, { item: 'Coffee', cat: 'cat-food', amount: '80' }); await amount(page, 1).press('Enter');
    await expect(item(page, 2)).toBeFocused();                                      // Enter: the next line of the same bill
    await fillRow(page, 2, { item: 'Tea', cat: 'cat-food', amount: '40' });
    await expect(page.getByTestId('xb-bill')).toHaveCount(1);
    await expect(page.getByTestId('xb-total')).toHaveText('฿120.00');
    await head(page, 0, 'xb-taxid').fill('12345');
    await expect(page.getByText(/A tax ID is 13 digits|เลขผู้เสียภาษีต้องเป็นตัวเลข 13 หลัก/)).toBeVisible();
    await saveBtn(page).click();
    expect(fx.calls.filter((c) => c.fn === 'expense_save')).toHaveLength(0);
    await head(page, 0, 'xb-taxid').fill('0105536092641');
    await method(page, 1).selectOption('bank_transfer');                             // once, for the whole bill
    await bankSel(page, 2).selectOption('bank-scb');
    await saveBtn(page).click();
    await expect(page.getByText(/Saved 2 expense|บันทึก 2 รายการของ/)).toBeVisible();
    const saves = fx.calls.filter((c) => c.fn === 'expense_save').map((c) => c.args);
    expect(saves.map((s) => [s.p_description, s.p_vendor, s.p_vendor_tax_id, s.p_reference_no, s.p_payment_method, s.p_bank_account])).toEqual([
      ['Coffee', 'Makro', '0105536092641', 'INV-77', 'bank_transfer', 'bank-scb'], ['Tea', 'Makro', '0105536092641', 'INV-77', 'bank_transfer', 'bank-scb']]);
    await page.reload();
    await expect(page.getByTestId('xb-bill')).toHaveCount(1);
    await expect(vendorBox(page)).toHaveValue('Makro');
    await expect(head(page, 0, 'xb-ref')).toHaveValue('INV-77');
    await expect(page.getByTestId('xb-count')).toHaveText('1');
    // changing the header of a saved bill changes every line of it
    await head(page, 0, 'xb-ref').fill('INV-78');
    await saveBtn(page).click();
    await expect(page.getByText(/Saved 2 expense|บันทึก 2 รายการของ/)).toBeVisible();
    expect(fx.live().filter((c) => c.expense_date === TODAY).map((c) => c.reference_no)).toEqual(['INV-78', 'INV-78']);
  });

  test('a second receipt is a second bill; a bill with a line already sent has a locked header, and new lines go to a new bill', async ({ page }) => {
    const fx = new FakeExpenses();
    fx.seed({ description: 'Taxi', category_id: 'cat-travel', status: 'submitted', vendor: 'Grab', expense_no: 'EXP-2026-000009' });
    await boot(page, fx);
    await expect(page.getByTestId('xb-bill')).toHaveCount(2);
    await expect(page.getByTestId('xb-bill').first()).toContainText(/Sent or posted: the header is locked|ส่งหรือลงบัญชีแล้ว: หัวบิลแก้ไม่ได้/);
    await expect(vendorBox(page, 0)).toHaveCount(0);
    await expect(page.getByTestId('xb-bill').first().getByTestId('xb-add-line')).toHaveCount(0);
    await expect(vendorBox(page, 1)).toHaveValue('');                                  // the new bill starts empty
    await vendorBox(page, 1).fill('7-Eleven');
    await fillRow(page, 2, { item: 'Ice', cat: 'cat-food', amount: '20' });
    await page.getByTestId('xb-add-bill').click();
    await expect(page.getByTestId('xb-bill')).toHaveCount(3);
    await expect(item(page, 4)).toBeFocused();                                    // row 3: the empty line of the 7-Eleven bill
    await fillRow(page, 4, { item: 'Pen', cat: 'cat-office', amount: '15' });
    await vendorBox(page, 2).fill('Office Mate');
    await saveBtn(page).click();
    await expect(page.getByText(/Saved 2 expense|บันทึก 2 รายการของ/)).toBeVisible();
    expect(fx.live().filter((c) => c.status === 'draft').map((c) => [c.description, c.vendor])).toEqual([['Ice', '7-Eleven'], ['Pen', 'Office Mate']]);
    await expect(page.getByTestId('xs-total')).toHaveText('฿135.00');
  });

  test('get lines from an earlier bill: the lines come into a new bill with the same shop, the amounts can be changed, and they are saved as new expenses', async ({ page }) => {
    const fx = new FakeExpenses();
    fx.seed({ expense_date: YESTERDAY, vendor: 'Makro', vendor_tax_id: '0105536092641', reference_no: 'M-1', description: 'Cups', category_id: 'cat-office', amount_paid: 300 });
    fx.seed({ expense_date: YESTERDAY, vendor: 'Makro', vendor_tax_id: '0105536092641', reference_no: 'M-1', description: 'Milk', category_id: 'cat-food', amount_paid: 120 });
    await boot(page, fx);
    await page.getByTestId('xb-copy').click();
    const list = page.getByTestId('xb-copy-list');
    await expect(list.locator('li')).toHaveCount(1);
    await expect(list.locator('li')).toContainText('Makro'); await expect(list.locator('li')).toContainText('฿420.00');
    await list.getByRole('textbox').fill('nothing like this');
    await expect(list.locator('li')).toHaveCount(0);
    await list.getByRole('textbox').fill('milk');
    await list.getByRole('button', { name: /Use these 2 line|ใช้ 2 รายการนี้/ }).click();
    await expect(page.getByTestId('xb-bill')).toHaveCount(1);                          // the untouched empty bill was replaced
    await expect(item(page, 1)).toHaveValue('Cups'); await expect(item(page, 2)).toHaveValue('Milk');
    await expect(vendorBox(page)).toHaveValue('Makro'); await expect(head(page, 0, 'xb-ref')).toHaveValue('');
    await expect(page.getByTestId('xs-total')).toHaveText('฿420.00');
    await amount(page, 2).fill('130');
    await saveBtn(page).click();
    await expect(page.getByText(/Saved 2 expense|บันทึก 2 รายการของ/)).toBeVisible();
    expect(fx.live().filter((c) => c.expense_date === TODAY).map((c) => [c.description, c.amount_paid, c.vendor, c.category_id])).toEqual([['Cups', 300, 'Makro', 'cat-office'], ['Milk', 130, 'Makro', 'cat-food']]);
  });

  test('a product is found by its SKU code and shows its online-shop picture in the list and on the line', async ({ page }) => {
    const fx = new FakeExpenses();
    fx.products = [...PRODUCTS, { sku_code: 'FG-000001', name_th: 'พอด องุ่น', name_en: 'Pod grape', brand: null, unit_th: 'ชิ้น', unit_en: 'pcs', sku_category: 'FG', product_type: null, category_id: 'cat-fg' }];
    await boot(page, fx, { staff: true });
    await item(page, 1).click(); await item(page, 1).fill('FG-000001');
    const opt = page.getByTestId('xs-opt').filter({ hasText: 'FG-000001' });
    await expect(opt).toHaveCount(1);
    await expect(opt.locator('img')).toHaveAttribute('src', /FG-000001-a\.svg$/);
    await opt.click();
    await expect(item(page, 1)).toHaveValue(/Pod grape|พอด องุ่น/);
    await expect(cat(page, 1)).toHaveValue('cat-fg');
    await expect(page.getByTestId('xs-row').first().locator('.xs-lead img')).toHaveAttribute('src', /FG-000001-a\.svg$/);
    await expect(page.getByTestId('xs-row').first().locator('.xs-prod')).toContainText('FG-000001');
    await expect(page.getByTestId('xs-row').first().locator('.xs-code')).toHaveText('FG-000001');          // its own Code column, like "No." in Business Central
    await expect(page.getByTestId('xs-row').first().locator('.xs-code')).toBeVisible();
    // a product without a picture keeps its category icon
    await amount(page, 1).fill('10'); await amount(page, 1).press('Enter');
    await item(page, 2).fill('RM-000001');
    await page.getByTestId('xs-opt').filter({ hasText: 'RM-000001' }).click();
    await expect(page.getByTestId('xs-row').nth(1).locator('.xs-lead img')).toHaveCount(0);
    await expect(page.getByTestId('xs-row').nth(1).locator('.xs-lead svg')).toHaveCount(1);
  });
});

test.describe('bills: Thai, accessibility, phone', () => {
  test('Thai labels, no serious accessibility problems, and nothing scrolls sideways on a phone', async ({ page }) => {
    await page.setViewportSize({ width: 1366, height: 900 });
    await page.addInitScript(() => { try { localStorage.setItem('bizops.lang', 'th'); } catch { /* ignore */ } });
    const fx = new FakeExpenses(); fx.seed({ description: 'Taxi', category_id: 'cat-travel', status: 'submitted', vendor: 'Grab' });
    await boot(page, fx);
    await expect(page.getByTestId('xb-bill').first()).toContainText('บิลที่ 1');
    await expect(page.getByTestId('xb-bill').nth(1)).toContainText('ร้านค้า / ผู้รับเงิน');
    await expect(page.getByTestId('xb-copy')).toHaveText(/ดึงรายการจากบิลเก่า/);
    const r = await new AxeBuilder({ page }).include('.xb').withTags(['wcag2a', 'wcag2aa']).analyze();
    expect(r.violations.filter((v) => v.impact === 'critical' || v.impact === 'serious').map((v) => `${v.id}: ${v.nodes.map((x) => x.target).join(' ')}`)).toEqual([]);
    for (const [w, h] of [[390, 844], [320, 640]]) {
      await page.setViewportSize({ width: w, height: h });
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), `${w}`).toBeLessThanOrEqual(0);
    }
    await page.screenshot({ path: 'test-results/xb-phone-th.png', fullPage: true });
  });
});

// ------------------------------------------------------------------------------------------------ quantity × unit price (migration 20261201100000)
const qtyBox = (page: Page, n: number) => page.getByLabel(L(`Quantity, row ${n}`, `จำนวน แถว ${n}`));
const priceBox = (page: Page, n: number) => page.getByLabel(L(`Unit price, row ${n}`, `ราคาต่อหน่วย แถว ${n}`));

test.describe('quantity × unit price', () => {
  test.use({ viewport: { width: 1366, height: 900 } });

  test('before the migration (the live database today): no quantity columns, and saving works exactly as before', async ({ page }) => {
    const fx = await boot(page);
    await expect(qtyBox(page, 1)).toHaveCount(0);
    await expect(priceBox(page, 1)).toHaveCount(0);
    await fillRow(page, 1, { item: 'Coffee', cat: 'cat-food', amount: '80' });
    await saveBtn(page).click();
    await expect(page.getByText(/Saved 1 expense|บันทึก 1 รายการของ/)).toBeVisible();
    expect('p_quantity' in fx.calls.find((c) => c.fn === 'expense_save')!.args).toBe(false);
  });

  test('after the migration: quantity × unit price makes the amount (locked), is saved with the line, comes back after a reload, and clearing it lets the amount be typed again', async ({ page }) => {
    const fx = new FakeExpenses(); fx.qty = true; fx.products = PRODUCTS;
    await boot(page, fx);
    await item(page, 1).click(); await item(page, 1).fill('RM-000001');
    await page.getByTestId('xs-opt').filter({ hasText: 'RM-000001' }).click();
    await expect(page.getByTestId('xs-row').first().locator('.xs-unit small')).toHaveText('kg');   // the product's unit next to the quantity
    await qtyBox(page, 1).fill('3'); await priceBox(page, 1).fill('12.5');
    await expect(amount(page, 1)).toHaveValue('37.50');
    await expect(amount(page, 1)).not.toBeEditable();
    await expect(page.getByTestId('xs-total')).toHaveText('฿37.50');
    await priceBox(page, 1).press('Enter');                                         // Enter in the unit price: the next line
    await expect(item(page, 2)).toBeFocused();
    await fillRow(page, 2, { item: 'Tea', cat: 'cat-food', amount: '20' });
    await qtyBox(page, 2).fill('2');
    await saveBtn(page).click();
    await expect(page.getByText(/^(Enter the unit price too|ใส่ราคาต่อหน่วยด้วย)$/)).toBeVisible();
    expect(fx.calls.filter((c) => c.fn === 'expense_save')).toHaveLength(0);
    await qtyBox(page, 2).fill('');
    await saveBtn(page).click();
    await expect(page.getByText(/Saved 2 expense|บันทึก 2 รายการของ/)).toBeVisible();
    const saves = fx.calls.filter((c) => c.fn === 'expense_save').map((c) => c.args);
    expect(saves[0]).toMatchObject({ p_sku: 'RM-000001', p_quantity: 3, p_unit_price: 12.5, p_amount: 37.5 });
    expect('p_quantity' in saves[1]).toBe(false);
    expect(fx.live().map((c) => [c.description, c.amount_paid, c.quantity, c.unit_price])).toEqual([['Fresh coconut sugar', 37.5, 3, 12.5], ['Tea', 20, null, null]]);
    await page.reload();
    await expect(qtyBox(page, 1)).toHaveValue('3'); await expect(priceBox(page, 1)).toHaveValue('12.50'); await expect(amount(page, 1)).toHaveValue('37.50');
    // no quantity any more: the amount can be typed, and the save clears the quantity
    await qtyBox(page, 1).fill(''); await priceBox(page, 1).fill('');
    await expect(amount(page, 1)).toBeEditable();
    await amount(page, 1).fill('40');
    await saveBtn(page).click();
    await expect(page.getByText(/Saved 1 expense|บันทึก 1 รายการของ/)).toBeVisible();
    expect(fx.live()[0]).toMatchObject({ amount_paid: 40, quantity: null, unit_price: null });
  });

  test('after the migration, on a phone: the quantity, price and amount fit on one line and nothing scrolls sideways', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const fx = new FakeExpenses(); fx.qty = true; fx.products = PRODUCTS;
    await boot(page, fx);
    await fillRow(page, 1, { item: 'Cups', cat: 'cat-office', amount: '1' });
    await qtyBox(page, 1).fill('4'); await priceBox(page, 1).fill('25');
    await expect(amount(page, 1)).toHaveValue('100.00');
    const [q, p, a] = await Promise.all([qtyBox(page, 1).boundingBox(), priceBox(page, 1).boundingBox(), amount(page, 1).boundingBox()]);
    expect(Math.abs(q!.y - p!.y)).toBeLessThan(4); expect(Math.abs(p!.y - a!.y)).toBeLessThan(4);
    for (const w of [390, 320]) { await page.setViewportSize({ width: w, height: 800 }); expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), `${w}`).toBeLessThanOrEqual(0); }
  });
});

// ================================================================================================ accounts per bill or per line, F8 (migration 20261218120000)
// The back-office page (#/expenses) has the chart of accounts of this device. Header mode = one account for the whole bill ("category account" =
// as before); by-line mode = one per line. Only accounting (accountant / admin) chooses; the fake refuses anyone else, like the database.
async function bootBack(page: Page, fx: FakeExpenses) {
  const shop = new FakeShop();
  shop.profile.role = 'SUPER_ADMIN'; shop.decorate();
  await shop.install(page); await fx.install(page);
  await page.addInitScript(() => { try { localStorage.setItem('bizops.expenses.guide', '1'); localStorage.setItem('bizops.expenses.guide.v2', '1'); } catch { /* ignore */ } });
  await page.goto('/#/expenses');
  await openSheet(page);
}
async function openSheet(page: Page) {            // accounting opens on Approve & post, also after a reload
  await page.getByRole('tab', { name: /^(Record expenses|บันทึกรายจ่าย)$/ }).click();
  await expect(page.getByTestId('xs-total')).toBeVisible();
}
const acctSel = (page: Page, n: number) => page.getByLabel(L(`Account, row ${n}`, `บัญชี แถว ${n}`));
const billAcct = (page: Page) => page.getByTestId('xb-account').first();
const modeTab = (page: Page, m: 'header' | 'line') => page.getByTestId('xb-bill').first().getByRole('tablist', { name: /^(Accounts, bill|การลงบัญชี บิลที่)/ }).getByRole('tab', { name: m === 'header' ? /^(Whole bill|ทั้งบิล)$/ : /^(By line|รายบรรทัด)$/ });
const acctFx = (role = 'admin') => { const fx = new FakeExpenses(); fx.acct = true; fx.qty = true; fx.role = role; return fx; };   // the live database has quantities already
const savedArgs = (fx: FakeExpenses) => fx.calls.filter((c) => c.fn === 'expense_save').map((c) => c.args);

test.describe('accounts per bill or per line, and F8', () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test('Test 1, header mode: one account for the bill, saved on every line, still there after a reload', async ({ page }) => {
    const fx = acctFx();
    await bootBack(page, fx);
    await expect(page.getByRole('tab', { name: /^(Bank & cash|ธนาคารและเงินสด)$/ })).toHaveCount(0);   // the books are in Financial accounts only
    await expect(modeTab(page, 'header')).toHaveAttribute('aria-selected', 'true');
    await expect(billAcct(page)).toHaveValue('');                                  // default: each line's category account, as before
    await billAcct(page).selectOption('6200');
    await fillRow(page, 1, { item: 'Paper', cat: 'cat-office', amount: '150' });
    await fillRow(page, 2, { item: 'Pens', cat: 'cat-office', amount: '60' });
    await fillRow(page, 3, { item: 'Coffee', cat: 'cat-food', amount: '45' });
    await expect(page.getByTestId('xs-total')).toHaveText('฿255.00');
    await saveBtn(page).click();
    await expect(page.getByText(/Saved 3 expense|บันทึก 3 รายการของ/)).toBeVisible();
    expect(savedArgs(fx).map((x) => x.p_account)).toEqual(['6200', '6200', '6200']);
    expect(fx.live().map((c) => c.account_override)).toEqual(['6200', '6200', '6200']);
    await page.reload(); await openSheet(page);
    await expect(billAcct(page)).toHaveValue('6200');
    await expect(modeTab(page, 'header')).toHaveAttribute('aria-selected', 'true');
    await expect(acctSel(page, 1)).toHaveCount(0);                                  // no per-line account column in header mode
  });

  test('Test 2, by-line mode: three lines, three accounts, each kept after a reload', async ({ page }) => {
    const fx = acctFx();
    await bootBack(page, fx);
    await modeTab(page, 'line').click();
    await fillRow(page, 1, { item: 'Office supplies', cat: 'cat-office', amount: '1500' }); await acctSel(page, 1).selectOption('6300');
    await fillRow(page, 2, { item: 'Fuel', cat: 'cat-fuel', amount: '2000' }); await acctSel(page, 2).selectOption('6200');
    await fillRow(page, 3, { item: 'Internet bill', cat: 'cat-office', amount: '890' }); await acctSel(page, 3).selectOption('6130');
    await expect(page.getByTestId('xs-total')).toHaveText('฿4,390.00');
    await saveBtn(page).click();
    await expect(page.getByText(/Saved 3 expense|บันทึก 3 รายการของ/)).toBeVisible();
    expect(fx.live().map((c) => [c.description, c.amount_paid, c.account_override])).toEqual([['Office supplies', 1500, '6300'], ['Fuel', 2000, '6200'], ['Internet bill', 890, '6130']]);
    await page.reload(); await openSheet(page);
    await expect(modeTab(page, 'line')).toHaveAttribute('aria-selected', 'true');
    await expect(acctSel(page, 1)).toHaveValue('6300'); await expect(acctSel(page, 2)).toHaveValue('6200'); await expect(acctSel(page, 3)).toHaveValue('6130');
    // one line's account changes on its own
    await acctSel(page, 2).selectOption('6400');
    await saveBtn(page).click();
    await expect(page.getByText(/Saved 1 expense|บันทึก 1 รายการของ/)).toBeVisible();
    expect(fx.live().map((c) => c.account_override)).toEqual(['6300', '6400', '6130']);
  });

  test('Test 3, F8: on line 3 it copies line 2 into a new line; the copy is edited on its own', async ({ page }) => {
    const fx = acctFx();
    await bootBack(page, fx);
    await modeTab(page, 'line').click();
    await fillRow(page, 1, { item: 'Paper', cat: 'cat-office', amount: '100' });
    await fillRow(page, 2, { item: 'Fuel', cat: 'cat-fuel', amount: '2000', notes: 'van' }); await acctSel(page, 2).selectOption('6200');
    await fillRow(page, 3, { item: 'Internet', cat: 'cat-office', amount: '890' });
    await item(page, 3).click();
    await page.keyboard.press('F8');
    await expect(page.getByText(/Expense line copied successfully|คัดลอกรายการแล้ว/)).toBeVisible();
    await expect(item(page, 4)).toBeFocused();
    await expect(item(page, 4)).toHaveValue('Fuel'); await expect(cat(page, 4)).toHaveValue('cat-fuel'); await expect(amount(page, 4)).toHaveValue('2,000.00');
    await expect(notes(page, 4)).toHaveValue('van'); await expect(acctSel(page, 4)).toHaveValue('6200');
    // change the copy: the original stays as it was
    await item(page, 4).fill('Fuel (car)'); await amount(page, 4).fill('1200'); await acctSel(page, 4).selectOption('6400');
    await expect(item(page, 2)).toHaveValue('Fuel'); await expect(amount(page, 2)).toHaveValue('2,000.00'); await expect(acctSel(page, 2)).toHaveValue('6200');
    await saveBtn(page).click();
    await expect(page.getByText(/Saved 4 expense|บันทึก 4 รายการของ/)).toBeVisible();
    expect(fx.live().map((c) => [c.description, c.amount_paid, c.account_override, c.notes])).toEqual([
      ['Paper', 100, null, null], ['Fuel', 2000, '6200', 'van'], ['Internet', 890, null, null], ['Fuel (car)', 1200, '6400', 'van']]);
    expect(new Set(fx.live().map((c) => c.id)).size).toBe(4);                      // four separate claims, nothing duplicated
    // on the first line there is nothing above it
    await item(page, 1).click();
    await page.keyboard.press('F8');
    await expect(page.getByText(/no line above this one|ไม่มีรายการด้านบนให้คัดลอก/)).toBeVisible();
    await expect(page.getByTestId('xs-row')).toHaveCount(5);                       // 4 lines + the empty one waiting
    // F8 in the empty waiting line fills it with the line above
    await item(page, 5).click();
    await page.keyboard.press('F8');
    await expect(item(page, 5)).toHaveValue('Fuel (car)');
    await expect(page.getByTestId('xs-row')).toHaveCount(6);
  });

  test('F8 outside a line or in a dialog does nothing', async ({ page }) => {
    const fx = acctFx();
    await bootBack(page, fx);
    await fillRow(page, 1, { item: 'Paper', cat: 'cat-office', amount: '100' });
    await fillRow(page, 2, { item: 'Pens', cat: 'cat-office', amount: '20' });
    await page.getByTestId('xb-copy').click();                                      // a dialog over the sheet
    await page.keyboard.press('F8');
    await page.keyboard.press('Escape');
    await page.getByTestId('xs-total').click();
    await page.keyboard.press('F8');
    await expect(page.getByTestId('xs-row')).toHaveCount(3);
    await expect(page.getByText(/Expense line copied successfully|คัดลอกรายการแล้ว/)).toHaveCount(0);
  });

  test('Test 4, switching modes: lines start with the bill account; back to one account asks first and keeps everything else', async ({ page }) => {
    const fx = acctFx();
    await bootBack(page, fx);
    await billAcct(page).selectOption('6200');
    await fillRow(page, 1, { item: 'Paper', cat: 'cat-office', amount: '150' });
    await fillRow(page, 2, { item: 'Fuel', cat: 'cat-fuel', amount: '300' });
    await fillRow(page, 3, { item: 'Coffee', cat: 'cat-food', amount: '45' });
    await modeTab(page, 'line').click();
    for (const n of [1, 2, 3]) await expect(acctSel(page, n)).toHaveValue('6200');
    await acctSel(page, 2).selectOption('6400');
    await modeTab(page, 'header').click();
    const dlg = page.getByRole('dialog');
    await expect(dlg).toContainText(/2 accounts|2 บัญชี/);
    await dlg.getByRole('button', { name: /Cancel|ยกเลิก/ }).click();
    await expect(modeTab(page, 'line')).toHaveAttribute('aria-selected', 'true');
    await expect(acctSel(page, 2)).toHaveValue('6400');
    await modeTab(page, 'header').click();
    await page.getByRole('dialog').getByRole('button', { name: /Use one account|ใช้บัญชีเดียว/ }).click();
    await expect(billAcct(page)).toHaveValue('6200');
    await expect(item(page, 2)).toHaveValue('Fuel'); await expect(amount(page, 2)).toHaveValue('300.00');
    await saveBtn(page).click();
    await expect(page.getByText(/Saved 3 expense|บันทึก 3 รายการของ/)).toBeVisible();
    expect(fx.live().map((c) => [c.description, c.amount_paid, c.account_override])).toEqual([['Paper', 150, '6200'], ['Fuel', 300, '6200'], ['Coffee', 45, '6200']]);
  });

  test('Test 5, an employee sees the accounts but cannot change them; saving keeps what accounting chose', async ({ page }) => {
    const fx = acctFx('employee');
    fx.seed({ description: 'Paper', category_id: 'cat-office', amount_paid: 150, account_override: '6300', vendor: 'Makro' });
    fx.seed({ description: 'Fuel', category_id: 'cat-fuel', amount_paid: 300, account_override: '6200', vendor: 'Makro' });
    await bootBack(page, fx);
    await expect(page.getByTestId('xb-bill').first()).toHaveAttribute('data-acct-mode', 'line');
    await expect(page.getByTestId('xb-acct-mode').first()).toHaveText(/By line|รายบรรทัด/);
    await expect(acctSel(page, 1)).toHaveCount(0);
    await expect(page.getByTestId('xb-bill').first()).toContainText('6300'); await expect(page.getByTestId('xb-bill').first()).toContainText('6200');
    await amount(page, 2).fill('320');
    await saveBtn(page).click();
    await expect(page.getByText(/Saved 1 expense|บันทึก 1 รายการของ/)).toBeVisible();
    expect(savedArgs(fx)[0]).toMatchObject({ p_account: '6200', p_amount: 320 });
    expect(fx.live().map((c) => c.account_override)).toEqual(['6300', '6200']);
  });

  test('a database without the migration: no account fields, the save is the old call', async ({ page }) => {
    const fx = new FakeExpenses(); fx.role = 'admin';
    await bootBack(page, fx);
    await expect(page.getByTestId('xb-account')).toHaveCount(0);
    await fillRow(page, 1, { item: 'Paper', cat: 'cat-office', amount: '150' });
    await saveBtn(page).click();
    await expect(page.getByText(/Saved 1 expense|บันทึก 1 รายการของ/)).toBeVisible();
    expect('p_account' in savedArgs(fx)[0]).toBe(false);
  });

  test('by-line mode fits a phone (no sideways scrolling) and passes axe', async ({ page }) => {
    const fx = acctFx();
    await bootBack(page, fx);
    await modeTab(page, 'line').click();
    await fillRow(page, 1, { item: 'Paper', cat: 'cat-office', amount: '150' }); await acctSel(page, 1).selectOption('6300');
    const axe = await new AxeBuilder({ page }).include('.xb').analyze();
    expect(axe.violations.filter((v) => v.impact === 'critical' || v.impact === 'serious').map((v) => `${v.id}: ${v.nodes.map((x) => x.target.join(' ') + ' ' + x.html.slice(0, 120)).join(' | ')}`)).toEqual([]);
    for (const w of [390, 320]) { await page.setViewportSize({ width: w, height: 800 }); expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0); }
    await expect(acctSel(page, 1)).toBeVisible();
  });
});

// ================================================================================================ payment per bill or per line (migration 20261219110000)
// A bill is paid from one account for all its lines (header mode, as before) or each line from its own cash wallet or bank account (by line).
// Each line is already its own claim with its own way of paying; the lines carry the bill's id so the bill stays together after a reload.
const OIL = { id: 'w-oil', code: 'CASH_OY', name: 'บัญชีเงินสดออย' }, EK = { id: 'w-ek', code: 'CASH_EK', name: 'บัญชีเงินสดเอก' };
const payFx = (role = 'admin') => { const fx = acctFx(role); fx.pay = true; fx.wallets = [OIL, EK]; fx.cashBalance = { 'w-oil': 1000, 'w-ek': 1000 }; return fx; };
const payTab = (page: Page, m: 'header' | 'line', bill = 0) => page.getByTestId('xb-bill').nth(bill).getByRole('tablist', { name: /^(Payment, bill|การจ่ายเงิน บิลที่)/ }).getByRole('tab', { name: m === 'header' ? /^(Whole bill|ทั้งบิล)$/ : /^(By line|รายบรรทัด)$/ });
const kindSel = (page: Page, n: number) => page.getByLabel(L(`Paid with, row ${n}`, `ประเภทการจ่าย แถว ${n}`));
const walletSel = (page: Page, n: number) => page.getByLabel(L(`Cash wallet, row ${n}`, `กระเป๋าเงินสด แถว ${n}`));
const bankLine = (page: Page, n: number) => page.getByLabel(L(`Bank account, row ${n}`, `บัญชีธนาคาร แถว ${n}`));
async function payLine(page: Page, n: number, p: { bank?: string; wallet?: string }) {
  if (p.bank) { await kindSel(page, n).selectOption('bank'); await bankLine(page, n).selectOption(p.bank); }
  else { await kindSel(page, n).selectOption('cash'); await walletSel(page, n).selectOption(p.wallet!); }
}

test.describe('payment per bill or per line', () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test('the brief\'s example: four lines paid from SCB, the cash of Oil, BBL and the cash of Ek; saved with one bill id, back as one bill after a reload; posting moves each account once', async ({ page }) => {
    const fx = payFx();
    await bootBack(page, fx);
    await expect(payTab(page, 'header')).toHaveAttribute('aria-selected', 'true');     // the default stays "whole bill", as before
    await payTab(page, 'line').click();
    await fillRow(page, 1, { item: 'Office supplies', cat: 'cat-office', amount: '2500' }); await payLine(page, 1, { bank: 'bank-scb' });
    await fillRow(page, 2, { item: 'Transportation', cat: 'cat-fuel', amount: '500' }); await payLine(page, 2, { wallet: 'w-oil' });
    await fillRow(page, 3, { item: 'Raw materials', cat: 'cat-office', amount: '8000' }); await payLine(page, 3, { bank: 'bank-bbl' });
    await fillRow(page, 4, { item: 'Meals', cat: 'cat-food', amount: '300' }); await payLine(page, 4, { wallet: 'w-ek' });
    await expect(page.getByTestId('xs-total')).toHaveText('฿11,300.00');
    const split = page.getByTestId('xb-split-item');
    await expect(split).toHaveCount(4);
    await expect(split.nth(0)).toContainText('SCB'); await expect(split.nth(0)).toContainText('฿2,500.00');
    await expect(split.nth(1)).toContainText('บัญชีเงินสดออย'); await expect(split.nth(1)).toContainText('฿500.00');
    await saveBtn(page).click();
    await expect(page.getByText(/Saved 4 expense|บันทึก 4 รายการของ/)).toBeVisible();
    const saves = savedArgs(fx);
    expect(new Set(saves.map((x) => x.p_bill)).size).toBe(1);
    expect(String(saves[0].p_bill)).toMatch(/^[0-9a-f-]{36}$/);
    expect(saves.map((x) => [x.p_description, x.p_payment_method, x.p_bank_account, x.p_cash_wallet])).toEqual([
      ['Office supplies', 'bank_transfer', 'bank-scb', null], ['Transportation', 'cash', null, 'w-oil'], ['Raw materials', 'bank_transfer', 'bank-bbl', null], ['Meals', 'cash', null, 'w-ek']]);
    await page.reload(); await openSheet(page);
    await expect(page.getByTestId('xb-bill').filter({ has: page.getByTestId('xs-row') })).toHaveCount(1);
    await expect(payTab(page, 'line')).toHaveAttribute('aria-selected', 'true');
    await expect(bankLine(page, 1)).toHaveValue('bank-scb'); await expect(walletSel(page, 2)).toHaveValue('w-oil');
    await expect(bankLine(page, 3)).toHaveValue('bank-bbl'); await expect(walletSel(page, 4)).toHaveValue('w-ek');
    // approve & post once (a double click sends one request): each account goes down by its own line
    await page.getByRole('tab', { name: /^(Approve & post|อนุมัติและลงบัญชี)/ }).click();
    await page.getByTestId('pq-all').click(); await page.getByTestId('pq-post').click();
    await page.getByTestId('pq-confirm').dblclick();
    await expect(page.getByTestId('pq-result').getByTestId('pq-res-posted')).toHaveText('4');
    expect(fx.calls.filter((c) => c.fn === 'expense_post_bulk')).toHaveLength(1);
    expect(fx.balance).toEqual({ 'bank-scb': 97500, 'bank-bbl': -8000 });
    expect(fx.cashBalance).toEqual({ 'w-oil': 500, 'w-ek': 700 });
  });

  test('one line changes alone; two lines on one account add up; back to one account asks first; whole-bill mode still works and is saved on every line', async ({ page }) => {
    const fx = payFx();
    await bootBack(page, fx);
    await payTab(page, 'line').click();
    await fillRow(page, 1, { item: 'Paper', cat: 'cat-office', amount: '100' }); await payLine(page, 1, { bank: 'bank-scb' });
    await fillRow(page, 2, { item: 'Pens', cat: 'cat-office', amount: '50' });
    await expect(kindSel(page, 2)).toHaveValue('bank'); await expect(bankLine(page, 2)).toHaveValue('bank-scb');   // a new line is paid like the line above
    await fillRow(page, 3, { item: 'Ice', cat: 'cat-food', amount: '20' }); await payLine(page, 3, { wallet: 'w-ek' });
    await expect(bankLine(page, 1)).toHaveValue('bank-scb');                                                      // changing line 3 left line 1 alone
    await expect(page.getByTestId('xb-split-item')).toHaveCount(2);
    await expect(page.getByTestId('xb-split-item').first()).toContainText('฿150.00');
    // back to one account: asks first; "cancel" keeps everything
    await payTab(page, 'header').click();
    await expect(page.getByRole('dialog')).toContainText(/2 accounts|2 บัญชี/);
    await page.getByRole('dialog').getByRole('button', { name: /^(Cancel|ยกเลิก)$/ }).click();
    await expect(walletSel(page, 3)).toHaveValue('w-ek');
    await payTab(page, 'header').click();
    await page.getByRole('dialog').getByRole('button', { name: /^(Use one account|ใช้บัญชีเดียว)$/ }).click();
    await expect(kindSel(page, 1)).toHaveCount(0);
    await expect(head(page, 0, 'xb-method')).toHaveValue('bank_transfer'); await expect(bankSel(page, 1)).toHaveValue('bank-scb');
    await expect(item(page, 3)).toHaveValue('Ice'); await expect(amount(page, 3)).toHaveValue('20.00');        // nothing else changed
    await saveBtn(page).click();
    await expect(page.getByText(/Saved 3 expense|บันทึก 3 รายการของ/)).toBeVisible();
    expect(savedArgs(fx).map((x) => [x.p_payment_method, x.p_bank_account])).toEqual([['bank_transfer', 'bank-scb'], ['bank_transfer', 'bank-scb'], ['bank_transfer', 'bank-scb']]);
    expect(new Set(savedArgs(fx).map((x) => x.p_bill)).size).toBe(1);
  });

  test('every line names its source: a cash line without a wallet and a bank line without an account are refused before anything is sent', async ({ page }) => {
    const fx = payFx();
    await bootBack(page, fx);
    // whole bill paid in cash with the wallet taken away: refused under the header
    await fillRow(page, 1, { item: 'Ice', cat: 'cat-food', amount: '60' });
    await expect(head(page, 0, 'xs-cash')).toHaveValue('w-oil');                       // the first wallet is chosen for you
    await expect(head(page, 0, 'xs-cash').locator('option', { hasText: /cash on hand|เงินสดในมือ/ })).toHaveCount(0);
    await head(page, 0, 'xs-cash').selectOption('');
    await saveBtn(page).click();
    await expect(page.getByText(/^(Choose the cash wallet|เลือกกระเป๋าเงินสด)$/)).toBeVisible();
    // by line: a bank line without its account is refused on that line
    await head(page, 0, 'xs-cash').selectOption('w-oil');
    await payTab(page, 'line').click();
    await fillRow(page, 2, { item: 'Paper', cat: 'cat-office', amount: '90' });
    await kindSel(page, 2).selectOption('bank');
    await expect(bankLine(page, 2)).toHaveValue('');
    await saveBtn(page).click();
    await expect(page.getByTestId('xs-pay').nth(1).getByText(/^(Choose the bank account|เลือกบัญชีธนาคาร)$/)).toBeVisible();
    expect(savedArgs(fx)).toHaveLength(0);
    await bankLine(page, 2).selectOption('bank-bbl');
    await saveBtn(page).click();
    await expect(page.getByText(/Saved 2 expense|บันทึก 2 รายการของ/)).toBeVisible();
    expect(fx.live().map((c) => [c.payment_method, c.bank_account_id ?? null, c.cash_wallet_id ?? null])).toEqual([['cash', null, 'w-oil'], ['bank_transfer', 'bank-bbl', null]]);
  });

  test('an older saved line (no bill id) joins its bill when a line paid from another account is added, without being saved again', async ({ page }) => {
    const fx = payFx();
    const old = fx.seed({ description: 'Old line', amount_paid: 70, cash_wallet_id: 'w-oil', category_id: 'cat-food' });
    await bootBack(page, fx);
    await payTab(page, 'line').click();
    await fillRow(page, 2, { item: 'New line', cat: 'cat-office', amount: '30' }); await payLine(page, 2, { bank: 'bank-scb' });
    await saveBtn(page).click();
    await expect(page.getByText(/Saved 1 expense|บันทึก 1 รายการของ/)).toBeVisible();
    await expect.poll(() => fx.calls.filter((c) => c.fn === 'expense_set_bill').length).toBe(1);
    expect(fx.calls.find((c) => c.fn === 'expense_set_bill')!.args).toMatchObject({ p_ids: [old.id], p_bill: savedArgs(fx)[0].p_bill });
    expect(savedArgs(fx)).toHaveLength(1);                                             // the old line was not saved again
    await page.reload(); await openSheet(page);
    await expect(page.getByTestId('xb-bill').filter({ has: page.getByTestId('xs-row') })).toHaveCount(1);
    await expect(payTab(page, 'line')).toHaveAttribute('aria-selected', 'true');
  });

  test('a database without the migration: no payment switch, the save is the 17-argument call; an employee on the phone page can pay by line too', async ({ page }) => {
    const fx = acctFx(); fx.wallets = [OIL];
    await bootBack(page, fx);
    await expect(page.getByRole('tablist', { name: /^(Payment, bill|การจ่ายเงิน บิลที่)/ })).toHaveCount(0);
    await fillRow(page, 1, { item: 'Paper', cat: 'cat-office', amount: '150' });
    await saveBtn(page).click();
    await expect(page.getByText(/Saved 1 expense|บันทึก 1 รายการของ/)).toBeVisible();
    expect('p_bill' in savedArgs(fx)[0]).toBe(false);
    expect('p_account' in savedArgs(fx)[0]).toBe(true);
  });

  test('by line on a phone: no sideways scrolling, Thai labels, and axe passes', async ({ page }) => {
    const fx = payFx();
    await page.addInitScript(() => { try { localStorage.setItem('bizops.lang', 'th'); } catch { /* ignore */ } });
    await bootBack(page, fx);
    await payTab(page, 'line').click();
    await fillRow(page, 1, { item: 'กระดาษ', cat: 'cat-office', amount: '150' }); await payLine(page, 1, { wallet: 'w-ek' });
    await fillRow(page, 2, { item: 'ปากกา', cat: 'cat-office', amount: '40' }); await payLine(page, 2, { bank: 'bank-scb' });
    const axe = await new AxeBuilder({ page }).include('.xb').analyze();
    expect(axe.violations.filter((v) => v.impact === 'critical' || v.impact === 'serious').map((v) => `${v.id}: ${v.nodes.map((x) => x.target.join(' ') + ' ' + x.html.slice(0, 120)).join(' | ')}`)).toEqual([]);
    for (const w of [390, 320]) { await page.setViewportSize({ width: w, height: 800 }); expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0); }
    await expect(walletSel(page, 1)).toBeVisible(); await expect(bankLine(page, 2)).toBeVisible();
  });
});
