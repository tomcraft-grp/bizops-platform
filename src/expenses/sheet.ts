// The daily expense sheet, without the screen: one date, many rows, one total. Pure functions so the arithmetic, the checks and the
// "keep my unsaved rows" logic are tested on their own (tests/unit/expenseSheet.test.ts). Each row is one expense claim in the database
// (public.expense_claims); the sheet only decides which rows to save, and expense_save stays the single writer that recomputes the money.
import type { TaxType } from '../domain/expenseLedger';
import { needsBank, type Category, type Claim, type PayMethod, type ProductOption, type Status } from './api';

export interface SavedFields { description: string; categoryId: string; amount: number; method: PayMethod; notes: string; sku: string | null; bankId: string; walletId?: string; vendor?: string; vendorTaxId?: string; referenceNo?: string; qty?: number | null; unitPrice?: number | null; account?: string }
/** How the account of a bill's lines is chosen: one account for the whole bill (its header) or one per line. */
export type AcctMode = 'header' | 'line';
/** Stock categories (treatment 'inventory') always post to their product category: their lines never carry an account. Set from the categories. */
let stockCats = new Set<string>();
export const setStockCategories = (ids: Iterable<string>) => { stockCats = new Set(ids); };
export const takesAccount = (r: Pick<SheetRow, 'categoryId'>) => !stockCats.has(r.categoryId);
const acctOf = (r: SheetRow) => (takesAccount(r) ? r.account ?? '' : '');
export interface SheetRow {
  /** stable React key: stays the same when the row is saved and gets an id */
  key: string;
  /** the claim id once saved: saving again updates that claim instead of creating a new one */
  id: string | null;
  status: Status | null;
  expenseNo: string | null;
  description: string; categoryId: string; amount: string; method: PayMethod; notes: string;
  /** the catalogue product this row is (null: a free-text item) */
  sku: string | null;
  /** the bank account a transfer / QR payment came from ('' = none chosen) */
  bankId: string;
  /** the cash wallet a cash payment came from ('' = cash on hand); rows kept by an older version have none */
  walletId?: string;
  /** the bill (one receipt from one shop) this line belongs to: lines of a bill share the header fields below and how it was paid */
  bill?: string;
  /** header of the bill, the same on every line of it: shop / payee, its 13-digit tax ID, the receipt or invoice number */
  vendor?: string; vendorTaxId?: string; referenceNo?: string;
  /** quantity and unit price as typed (both or neither): the amount is then quantity × unit price */
  qty?: string; unitPrice?: string;
  /** the account the line posts to ('' = its category's account); kept in expense_claims.account_override */
  account?: string;
  /** how the bill of this line chooses accounts (the same on every line of a bill; absent: worked out from the lines) */
  acctMode?: AcctMode;
  /** how the bill of this line is paid: one way and account for the whole bill (its header) or each line its own (migration 20261219110000) */
  payMode?: AcctMode;
  taxType: TaxType;
  /** the tax type was copied from another line (F8): a new line keeps it instead of the category default */
  taxCopied?: boolean;
  /** the category was filled in from a suggestion, so picking another suggestion may replace it */
  auto?: boolean;
  /** what the database holds now (null for a new row) */
  saved: SavedFields | null;
  /** the stored claim, so fields the sheet does not show (vendor, tax ID, reference) are sent back unchanged */
  base: Claim | null;
}

let seq = 0;
const newKey = () => `r${Date.now().toString(36)}${(++seq).toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const cents = (n: number) => Math.round(n * 100) / 100;
const norm = (s: string) => s.trim().replace(/\s+/g, ' ').toLowerCase();

// ------------------------------------------------------------------------------------------ amounts and dates
/** What people type ("1,234.50", "฿ 80", ".5") as a number above zero with at most two decimals, or null. */
export function parseAmount(s: string): number | null {
  const t = s.replace(/[\s,฿]/g, '');
  if (!t || t === '.' || !/^\d*\.?\d{0,2}$/.test(t)) return null;
  const n = Number(t);
  return Number.isFinite(n) && n > 0 ? cents(n) : null;
}
const fmt = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const formatAmount = (n: number) => fmt.format(n);
export const MAX_AMOUNT = 99_999_999;

/** A quantity: above zero, at most 3 decimals ("1.5", "12"), or null. */
export function parseQty(s: string): number | null {
  const t = s.replace(/[\s,]/g, '');
  if (!t || !/^\d*\.?\d{0,3}$/.test(t) || t === '.') return null;
  const n = Number(t);
  return Number.isFinite(n) && n > 0 && n <= 9_999_999 ? n : null;
}
/** A unit price: zero or more, at most 4 decimals, or null. */
export function parsePrice(s: string): number | null {
  const t = s.replace(/[\s,฿]/g, '');
  if (!t || !/^\d*\.?\d{0,4}$/.test(t) || t === '.') return null;
  const n = Number(t);
  return Number.isFinite(n) && n >= 0 && n <= MAX_AMOUNT ? n : null;
}
/** quantity × unit price rounded to the satang exactly as the database does (whole numbers, no floating-point drift). */
export function lineAmount(qty: number, price: number): number {
  const q = BigInt(Math.round(qty * 1000)), p = BigInt(Math.round(price * 10000));
  return Number((q * p + 50_000n) / 100_000n) / 100;
}
const fmtQty = new Intl.NumberFormat('en-US', { maximumFractionDigits: 3, useGrouping: false });
const fmtPrice = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 4 });
export const formatQty = (n: number) => fmtQty.format(n);
export const formatPrice = (n: number) => fmtPrice.format(n);
/** both typed and valid: the amount they make; otherwise null */
export function qtyAmount(r: Pick<SheetRow, 'qty' | 'unitPrice'>): number | null {
  const q = parseQty(r.qty ?? ''), p = parsePrice(r.unitPrice ?? '');
  return q !== null && p !== null ? lineAmount(q, p) : null;
}

/** yyyy-mm-dd plus n days, computed in UTC so no time zone can shift the day. */
export function shiftDay(key: string, n: number): string {
  const [y, m, d] = key.split('-').map(Number);
  const x = new Date(Date.UTC(y, m - 1, d + n));
  return `${x.getUTCFullYear()}-${String(x.getUTCMonth() + 1).padStart(2, '0')}-${String(x.getUTCDate()).padStart(2, '0')}`;
}

// ------------------------------------------------------------------------------------------ rows
/** A new row starts with the payment method (and bank account) of the row above: several transfers from one account are typed quickly. */
/** The header of a bill: who was paid, their tax ID, the receipt number, and how and from where it was paid. */
export interface BillHeader { vendor: string; vendorTaxId: string; referenceNo: string; method: PayMethod; bankId: string; walletId: string }
export function blankRow(method: PayMethod, bankId = '', walletId = '', h?: { bill?: string; vendor?: string; vendorTaxId?: string; referenceNo?: string }): SheetRow {
  return {
    key: newKey(), id: null, status: null, expenseNo: null, description: '', categoryId: '', amount: '', method, notes: '', sku: null, bankId: needsBank(method) ? bankId : '', walletId: method === 'cash' ? walletId : '',
    bill: h?.bill ?? newBillKey(), vendor: h?.vendor ?? '', vendorTaxId: h?.vendorTaxId ?? '', referenceNo: h?.referenceNo ?? '', taxType: 'none', saved: null, base: null,
  };
}
export function rowFromClaim(c: Claim): SheetRow {
  const amount = Number(c.amount_paid);
  const sku = c.sku_code ?? null, bankId = c.bank_account_id ?? '', walletId = c.cash_wallet_id ?? '';
  const vendor = c.vendor ?? '', vendorTaxId = c.vendor_tax_id ?? '', referenceNo = c.reference_no ?? '';
  const q = c.quantity != null ? Number(c.quantity) : null, p = c.quantity != null && c.unit_price != null ? Number(c.unit_price) : null;
  const account = c.account_override ?? '';
  return {
    key: `c-${c.id}`, id: c.id, status: c.status, expenseNo: c.expense_no, description: c.description, categoryId: c.category_id, amount: formatAmount(amount), method: c.payment_method,
    notes: c.notes ?? '', sku, bankId, walletId, vendor, vendorTaxId, referenceNo, qty: q !== null ? formatQty(q) : '', unitPrice: p !== null ? formatPrice(p) : '', bill: c.bill_id ? `id:${c.bill_id}` : billKeyOf({ vendor, vendorTaxId, referenceNo, method: c.payment_method, bankId, walletId }), taxType: c.tax_type, account,
    saved: { description: c.description, categoryId: c.category_id, amount, method: c.payment_method, notes: c.notes ?? '', sku, bankId, walletId, vendor, vendorTaxId, referenceNo, qty: q, unitPrice: p, account }, base: c,
  };
}
/** A row kept in this browser by an earlier version of the app has no product / bank / bill fields yet. */
export const withDefaults = (r: SheetRow): SheetRow => {
  const out = { ...r, sku: r.sku ?? null, bankId: r.bankId ?? '', walletId: r.walletId ?? '', vendor: r.vendor ?? r.base?.vendor ?? '', vendorTaxId: r.vendorTaxId ?? r.base?.vendor_tax_id ?? '', referenceNo: r.referenceNo ?? r.base?.reference_no ?? '', qty: r.qty ?? '', unitPrice: r.unitPrice ?? '', account: r.account ?? r.base?.account_override ?? '' };
  return { ...out, bill: r.bill ?? (r.base?.bill_id ? `id:${r.base.bill_id}` : billKeyOf(headerOf(out))) };
};

// ------------------------------------------------------------------------------------------ bills (one receipt = a header + its lines)
/** A random id (UUID v4): the id a new bill is saved with (expense_claims.bill_id). */
export function newUuid(): string {
  const c = (globalThis as { crypto?: Crypto }).crypto;
  if (c?.randomUUID) return c.randomUUID();
  const b = new Uint8Array(16);
  if (c?.getRandomValues) c.getRandomValues(b); else for (let i = 0; i < 16; i++) b[i] = Math.floor(Math.random() * 256);
  b[6] = (b[6] & 0x0f) | 0x40; b[8] = (b[8] & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}
/** A new bill: its key is "id:" + the id it will be saved with, so its lines stay one bill after a reload whatever account each was paid from. */
export const newBillKey = () => `id:${newUuid()}`;
/** The id a bill is saved with: its own ("id:" key), else the id an already saved line of it has; null = none yet (an older bill). */
export function billUuid(b: Pick<Bill, 'key' | 'rows'>): string | null {
  if (b.key.startsWith('id:')) return b.key.slice(3);
  return b.rows.find((r) => r.base?.bill_id)?.base?.bill_id ?? null;
}
/** Older saved lines (no bill id: grouped by their header) are put back together into bills by what they share: the shop, its tax ID, the
 *  receipt number and how it was paid. Lines saved with a bill id are grouped by that id. */
export const billKeyOf = (h: BillHeader) => `b:${norm(h.vendor)}|${h.vendorTaxId.trim()}|${norm(h.referenceNo)}|${h.method}|${needsBank(h.method) ? h.bankId : ''}|${h.method === 'cash' ? h.walletId : ''}`;
export const headerOf = (r: SheetRow): BillHeader => ({ vendor: r.vendor ?? '', vendorTaxId: r.vendorTaxId ?? '', referenceNo: r.referenceNo ?? '', method: r.method, bankId: r.bankId ?? '', walletId: r.walletId ?? '' });
export interface Bill { key: string; header: BillHeader; rows: SheetRow[]; total: number; count: number; unsaved: number; locked: boolean;
  /** how its lines get their account, and (header mode) the one account of the bill ('' = each line's category account) */
  mode: AcctMode; account: string;
  /** how its lines are paid: the header's way and account for all (header) or each line its own (line) */
  payMode: AcctMode }
/** The bills of a day, in the order their first line appears, each with its lines, total and whether its header can still be changed
 *  (only while every saved line of it is editable). */
export function groupBills(rows: SheetRow[]): Bill[] {
  const out: Bill[] = [];
  const at = new Map<string, Bill>();
  for (const r of rows) {
    const k = r.bill ?? billKeyOf(headerOf(r));
    let b = at.get(k);
    if (!b) { b = { key: k, header: headerOf(r), rows: [], total: 0, count: 0, unsaved: 0, locked: false, mode: 'header', account: '', payMode: 'header' }; at.set(k, b); out.push(b); }
    b.rows.push(r);
    if (!isEditable(r)) b.locked = true;
    if (isBlank(r)) continue;
    b.count++; b.total = cents(b.total + (parseAmount(r.amount) ?? 0));
    if (isDirty(r)) b.unsaved++;
  }
  for (const b of out) Object.assign(b, billAccount(b.rows), { payMode: billPayMode(b.rows) });
  return out;
}

// ------------------------------------------------------------------------------------------ how each line is paid (cash wallet or bank account)
/** What a line was paid with, as one key: the way of paying and its bank account or cash wallet. */
export const payKeyOf = (r: Pick<SheetRow, 'method' | 'bankId' | 'walletId'>) => `${r.method}|${needsBank(r.method) ? r.bankId ?? '' : ''}|${r.method === 'cash' ? r.walletId ?? '' : ''}`;
/** The kind of source a way of paying draws on: a cash wallet, a bank account, or a card (no account). */
export type PayKind = 'cash' | 'bank' | 'card';
export const payKind = (m: PayMethod): PayKind => (m === 'cash' ? 'cash' : needsBank(m) ? 'bank' : 'card');
/** The pay mode of a bill: the one chosen on screen, else worked out from its lines (lines paid from different accounts = by line). */
export function billPayMode(rows: SheetRow[]): AcctMode {
  const chosen = rows.find((r) => r.payMode)?.payMode;
  if (chosen) return chosen;
  return new Set(rows.filter((r) => !isBlank(r)).map(payKeyOf)).size > 1 ? 'line' : 'header';
}
/** Switch how a bill is paid. To 'line': every line keeps what it has (the header's way and account) and can then be changed on its own.
 *  To 'header': every line that can still change takes `src` (the caller asks first when the lines differ). */
export function setBillPayMode(rows: SheetRow[], bill: string, mode: AcctMode, src?: Pick<BillHeader, 'method' | 'bankId' | 'walletId'>): SheetRow[] {
  return rows.map((r) => {
    if ((r.bill ?? billKeyOf(headerOf(r))) !== bill) return r;
    if (mode === 'line' || !src || !isEditable(r)) return { ...r, payMode: mode };
    return { ...r, payMode: mode, method: src.method, bankId: needsBank(src.method) ? src.bankId : '', walletId: src.method === 'cash' ? src.walletId : '' };
  });
}
/** One line paid another way: from a cash wallet or a bank account (a bank line keeps transfer / QR when it already was one). */
export function setLinePay(r: SheetRow, kind: Exclude<PayKind, 'card'>, id: string): SheetRow {
  if (kind === 'cash') return { ...r, method: 'cash', bankId: '', walletId: id, payMode: 'line' };
  return { ...r, method: needsBank(r.method) ? r.method : 'bank_transfer', bankId: id, walletId: '', payMode: 'line' };
}
/** The money of a bill per source (lines with content only), in order of first use: what each bank account and cash wallet pays. */
export interface PaySplit { key: string; kind: PayKind; method: PayMethod; id: string; n: number; total: number }
export function billPaySplit(b: Pick<Bill, 'rows'>): PaySplit[] {
  const at = new Map<string, PaySplit>();
  for (const r of b.rows) {
    if (isBlank(r)) continue;
    const k = payKeyOf(r), kind = payKind(r.method);
    let p = at.get(k);
    if (!p) { p = { key: k, kind, method: r.method, id: kind === 'bank' ? r.bankId ?? '' : kind === 'cash' ? r.walletId ?? '' : '', n: 0, total: 0 }; at.set(k, p); }
    p.n++; p.total = cents(p.total + (parseAmount(r.amount) ?? 0));
  }
  return [...at.values()];
}
/** The account mode of a bill: the mode chosen on screen, else worked out from its lines (one account on every line = header mode).
 *  The header account is the account of its first line that has content (blank waiting lines do not count). */
export function billAccount(rows: SheetRow[]): { mode: AcctMode; account: string } {
  const filled = rows.filter((r) => !isBlank(r) && takesAccount(r));
  const chosen = rows.find((r) => r.acctMode)?.acctMode;
  const accts = new Set(filled.map(acctOf));
  const mode: AcctMode = chosen ?? (accts.size > 1 ? 'line' : 'header');
  return { mode, account: (filled[0] ?? rows[0])?.account ?? '' };
}
/** The account a line is saved with: in header mode the bill's account, in line mode its own. */
export const lineAccount = (r: SheetRow, b: Pick<Bill, 'mode' | 'account'>) => (!takesAccount(r) ? '' : b.mode === 'header' ? b.account : r.account ?? '');
/** The different accounts the lines of a bill use (lines with content only), in order of first use. */
export const billAccounts = (b: Pick<Bill, 'rows'>) => [...new Set(b.rows.filter((r) => !isBlank(r) && takesAccount(r)).map(acctOf))];
/** Header mode: one account on every line of the bill that can still be changed. */
export function setBillAccount(rows: SheetRow[], bill: string, account: string): SheetRow[] {
  return rows.map((r) => ((r.bill ?? billKeyOf(headerOf(r))) === bill && isEditable(r) ? { ...r, account: takesAccount(r) ? account : '', acctMode: 'header' as const } : r));
}
/** Switch a bill's mode. To 'line': every line starts with the bill's account. To 'header': every line takes `account` (the caller asks first when the lines differ). */
export function setBillMode(rows: SheetRow[], bill: string, mode: AcctMode, account: string): SheetRow[] {
  return rows.map((r) => {
    if ((r.bill ?? billKeyOf(headerOf(r))) !== bill) return r;
    if (!isEditable(r)) return { ...r, acctMode: mode };
    if (!takesAccount(r)) return { ...r, acctMode: mode, account: '' };
    return { ...r, acctMode: mode, account: mode === 'header' || !r.account ? account : r.account };
  });
}
/** Changes the header of a bill on every line that can still be changed (locked lines keep what was posted). */
export function setBillHeader(rows: SheetRow[], bill: string, p: Partial<BillHeader>): SheetRow[] {
  return rows.map((r) => {
    if ((r.bill ?? billKeyOf(headerOf(r))) !== bill || !isEditable(r)) return r;
    const method = p.method ?? r.method;
    const bankId = needsBank(method) ? p.bankId ?? r.bankId : '';
    const walletId = method === 'cash' ? p.walletId ?? r.walletId ?? '' : '';
    return { ...r, ...(p.vendor !== undefined && { vendor: p.vendor }), ...(p.vendorTaxId !== undefined && { vendorTaxId: p.vendorTaxId }), ...(p.referenceNo !== undefined && { referenceNo: p.referenceNo }), method, bankId, walletId };
  });
}
/** A new blank line at the end of a bill, with its header. */
export const lineFor = (b: Pick<Bill, 'key' | 'header'> & Partial<Pick<Bill, 'mode' | 'account' | 'payMode' | 'rows'>>): SheetRow => {
  // by-line payment: a new line is paid like the last line typed (several lines from one account are typed quickly); else like the header
  const prev = b.payMode === 'line' ? [...(b.rows ?? [])].reverse().find((r) => !isBlank(r)) : undefined;
  const p = prev ? headerOf(prev) : b.header;
  return {
    ...blankRow(p.method, p.bankId, p.walletId, { bill: b.key, vendor: b.header.vendor, vendorTaxId: b.header.vendorTaxId, referenceNo: b.header.referenceNo }),
    ...(b.mode && { acctMode: b.mode, account: b.mode === 'header' ? b.account ?? '' : '' }),
    ...(b.payMode && { payMode: b.payMode }),
  };
};

/** F8: copy the line above the focused line of the same bill. The copy is a new line with a new key and no claim id (saving creates a new claim);
 *  it goes into the focused line when that line is still empty, else right below it. Item, product, category, quantity, unit price, amount,
 *  notes, tax type and (by-line mode) the account are copied; the bill header is the bill's own. */
export type CopyResult = { rows: SheetRow[]; key: string } | { error: 'none' | 'first' | 'locked' };
export function copyLineAbove(rows: SheetRow[], focusKey: string): CopyResult {
  const i = rows.findIndex((r) => r.key === focusKey);
  if (i < 0) return { error: 'none' };
  const bill = rows[i].bill ?? billKeyOf(headerOf(rows[i]));
  const b = groupBills(rows).find((x) => x.key === bill);
  if (!b) return { error: 'none' };
  if (b.locked) return { error: 'locked' };
  const j = b.rows.findIndex((r) => r.key === focusKey);
  if (j <= 0) return { error: 'first' };
  const src = b.rows[j - 1], target = rows[i];
  const copy: SheetRow = {
    ...lineFor(b),
    description: src.description, sku: src.sku ?? null, categoryId: src.categoryId, notes: src.notes,
    qty: src.qty ?? '', unitPrice: src.unitPrice ?? '', amount: src.amount,
    account: b.mode === 'header' ? b.account : src.account ?? '', acctMode: b.mode,
    taxType: src.taxType === 'vat_excluded' ? 'vat_included' : src.taxType, taxCopied: true,
    // by-line payment: the copy is paid from the same account as the line it copies
    ...(b.payMode === 'line' && { method: src.method, bankId: needsBank(src.method) ? src.bankId ?? '' : '', walletId: src.method === 'cash' ? src.walletId ?? '' : '', payMode: 'line' as const }),
  };
  if (!takesAccount(copy)) copy.account = '';
  const a = qtyAmount(copy);
  if (a !== null) copy.amount = formatAmount(a);
  const n = parseAmount(copy.amount);
  if (n !== null) copy.amount = formatAmount(n);
  const out = [...rows];
  if (target.id === null && isBlank(target)) out[i] = copy; else out.splice(i + 1, 0, copy);
  return { rows: out, key: copy.key };
}

/** Earlier bills of the person (from their saved expenses), newest first, to copy from ("get lines from an earlier bill"). */
export interface PastBill { key: string; day: string; header: BillHeader; lines: { description: string; categoryId: string; amount: number; notes: string; sku: string | null; qty?: number | null; unitPrice?: number | null; method?: PayMethod; bankId?: string; walletId?: string }[]; total: number;
  /** its lines were paid from different accounts */
  mixed?: boolean }
export function pastBills(history: Claim[], except?: string): PastBill[] {
  const at = new Map<string, PastBill>();
  // oldest first, so the lines of a bill keep the order they were typed in (the history comes newest first)
  for (const c of [...history].sort((x, y) => (x.created_at < y.created_at ? -1 : x.created_at > y.created_at ? 1 : 0))) {
    if (c.status === 'cancelled') continue;
    const h: BillHeader = { vendor: c.vendor ?? '', vendorTaxId: c.vendor_tax_id ?? '', referenceNo: c.reference_no ?? '', method: c.payment_method, bankId: c.bank_account_id ?? '', walletId: c.cash_wallet_id ?? '' };
    const k = `${c.expense_date}#${c.bill_id ? `id:${c.bill_id}` : billKeyOf(h)}`;
    if (except && c.expense_date === except) continue;
    let b = at.get(k);
    if (!b) { b = { key: k, day: c.expense_date, header: h, lines: [], total: 0 }; at.set(k, b); }
    b.lines.push({ description: c.description, categoryId: c.category_id, amount: Number(c.amount_paid), notes: c.notes ?? '', sku: c.sku_code ?? null, qty: c.quantity != null ? Number(c.quantity) : null, unitPrice: c.unit_price != null ? Number(c.unit_price) : null,
      method: h.method, bankId: h.bankId, walletId: h.walletId });
    if (payKeyOf(h) !== payKeyOf(b.header)) b.mixed = true;
    b.total = cents(b.total + Number(c.amount_paid));
  }
  return [...at.values()].sort((a, b) => (a.day < b.day ? 1 : a.day > b.day ? -1 : 0));
}
/** The lines of an earlier bill as new, unsaved lines of a new bill (same shop and way of paying; the receipt number is left for the new receipt). */
export function copyBill(p: PastBill, activeCats: Set<string>): SheetRow[] {
  const bill = newBillKey();
  // a bill paid from several accounts is copied with each line's own account (by-line payment); otherwise every line is paid like its header
  return p.lines.map((l) => ({
    ...(p.mixed ? { ...blankRow(l.method ?? p.header.method, l.bankId ?? '', l.walletId ?? '', { bill, vendor: p.header.vendor, vendorTaxId: p.header.vendorTaxId, referenceNo: '' }), payMode: 'line' as const }
      : blankRow(p.header.method, p.header.bankId, p.header.walletId, { bill, vendor: p.header.vendor, vendorTaxId: p.header.vendorTaxId, referenceNo: '' })),
    description: l.description, categoryId: activeCats.has(l.categoryId) ? l.categoryId : '', amount: formatAmount(l.amount), notes: l.notes, sku: l.sku, auto: true,
    qty: l.qty != null && l.unitPrice != null ? formatQty(l.qty) : '', unitPrice: l.qty != null && l.unitPrice != null ? formatPrice(l.unitPrice) : '',
  }));
}
/** Shops paid before, most used first, with the tax ID used last time (for the shop box of a bill). */
export function vendorsFrom(history: Claim[]): { name: string; taxId: string; uses: number }[] {
  const by = new Map<string, { name: string; taxId: string; uses: number; last: string }>();
  for (const c of history) {
    const name = c.vendor?.trim(); if (!name || c.status === 'cancelled') continue;
    const k = norm(name), v = by.get(k);
    if (!v) { by.set(k, { name, taxId: c.vendor_tax_id ?? '', uses: 1, last: c.created_at }); continue; }
    v.uses++;
    if (c.created_at > v.last) { v.last = c.created_at; v.name = name; if (c.vendor_tax_id) v.taxId = c.vendor_tax_id; } else if (!v.taxId && c.vendor_tax_id) v.taxId = c.vendor_tax_id;
  }
  return [...by.values()].sort((a, b) => b.uses - a.uses || (a.last < b.last ? 1 : -1)).map(({ name, taxId, uses }) => ({ name, taxId, uses }));
}
/** New rows, drafts and rejected expenses can be changed here. Anything posted (or sent through the old approval step) is locked (the database enforces the same).
 *  "VAT added on top" is edited in the full form: there the amount typed is the price before VAT, here it is the money paid. */
export const isEditable = (r: SheetRow) => (r.status === null || r.status === 'draft' || r.status === 'rejected') && r.taxType !== 'vat_excluded';
export const isBlank = (r: SheetRow) => r.id === null && !r.description.trim() && !r.amount.trim() && !r.notes.trim() && !r.categoryId && !(r.qty ?? '').trim() && !(r.unitPrice ?? '').trim();
export function isDirty(r: SheetRow): boolean {
  if (r.id === null) return !isBlank(r);
  if (!isEditable(r) || !r.saved) return false;
  const s = r.saved;
  return r.description.trim() !== s.description || r.categoryId !== s.categoryId || parseAmount(r.amount) !== s.amount || r.method !== s.method || r.notes.trim() !== s.notes
    || (r.sku ?? null) !== (s.sku ?? null) || (needsBank(r.method) ? r.bankId ?? '' : '') !== (needsBank(s.method) ? s.bankId ?? '' : '')
    || (r.method === 'cash' ? r.walletId ?? '' : '') !== (s.method === 'cash' ? s.walletId ?? '' : '')
    || (r.vendor ?? '').trim() !== (s.vendor ?? '') || (r.vendorTaxId ?? '').trim() !== (s.vendorTaxId ?? '') || (r.referenceNo ?? '').trim() !== (s.referenceNo ?? '')
    || parseQty(r.qty ?? '') !== (s.qty ?? null) || parsePrice(r.unitPrice ?? '') !== (s.unitPrice ?? null)
    || acctOf(r) !== (takesAccount(r) ? s.account ?? '' : '');
}

export type RowErrors = Partial<Record<'description' | 'category' | 'amount' | 'notes' | 'bank' | 'wallet' | 'vendor' | 'vendorTaxId' | 'referenceNo' | 'qty' | 'unitPrice', 'required' | 'inactive' | 'too_long' | 'invalid' | 'too_big'>>;
/** The bill header checks the database makes (vendor ≤ 200, tax ID 13 digits, reference ≤ 100). */
export function validateHeader(h: Pick<BillHeader, 'vendor' | 'vendorTaxId' | 'referenceNo'>): RowErrors {
  const e: RowErrors = {};
  if (h.vendor.trim().length > 200) e.vendor = 'too_long';
  const t = h.vendorTaxId.trim();
  if (t && !/^[0-9]{13}$/.test(t)) e.vendorTaxId = 'invalid';
  if (h.referenceNo.trim().length > 100) e.referenceNo = 'too_long';
  return e;
}
/** The same checks expense_save makes, so a row is fixed before anything is sent. `walletRequired`: the business has cash wallets, so a cash
 *  line must say which one (the 18-argument expense_save refuses it otherwise). */
export function validateRow(r: SheetRow, catById: Record<string, Category | undefined>, opts?: { walletRequired?: boolean }): RowErrors {
  const e: RowErrors = {};
  const d = r.description.trim();
  if (!d) e.description = 'required'; else if (d.length > 300) e.description = 'too_long';
  if (!r.categoryId) e.category = 'required'; else if (!catById[r.categoryId]?.active) e.category = 'inactive';
  const n = parseAmount(r.amount);
  if (!r.amount.trim()) e.amount = 'required'; else if (n === null) e.amount = 'invalid'; else if (n > MAX_AMOUNT) e.amount = 'too_big';
  if (r.notes.trim().length > 1000) e.notes = 'too_long';
  if (needsBank(r.method) && !r.bankId) e.bank = 'required';
  if (r.method === 'cash' && opts?.walletRequired && !r.walletId) e.wallet = 'required';
  // quantity and unit price: both or neither; with both, the amount is theirs
  const qt = (r.qty ?? '').trim(), pt = (r.unitPrice ?? '').trim();
  if (qt || pt) {
    if (!qt) e.qty = 'required'; else if (parseQty(qt) === null) e.qty = 'invalid';
    if (!pt) e.unitPrice = 'required'; else if (parsePrice(pt) === null) e.unitPrice = 'invalid';
    const a = qtyAmount(r);
    if (a !== null) { if (a <= 0) e.amount = 'required'; else if (a > MAX_AMOUNT) e.amount = 'too_big'; else delete e.amount; }
  }
  return { ...e, ...validateHeader({ vendor: r.vendor ?? '', vendorTaxId: r.vendorTaxId ?? '', referenceNo: r.referenceNo ?? '' }) };
}

export function dayTotals(rows: SheetRow[]): { count: number; total: number; unsaved: number } {
  let count = 0, total = 0, unsaved = 0;
  for (const r of rows) {
    if (isBlank(r)) continue;
    count++;
    total = cents(total + (parseAmount(r.amount) ?? 0));
    if (isDirty(r)) unsaved++;
  }
  return { count, total, unsaved };
}

/** A new row's tax type: the category's default when the business is VAT-registered. "VAT added on top" becomes "VAT included",
 *  because a sheet row records the money paid. The accountant still reviews the tax before posting. */
export function newRowTaxType(cat: Category | undefined, vatRegistered: boolean): TaxType {
  if (!cat || !vatRegistered) return 'none';
  return cat.default_tax_type === 'vat_excluded' ? 'vat_included' : cat.default_tax_type;
}

// ------------------------------------------------------------------------------------------ suggestions for the item box
export interface Suggestion {
  text: string; categoryId: string; method: PayMethod | null; uses: number; last: string;
  /** a product of the catalogue: choosing it links the row to that product (and its category) */
  sku?: string | null;
  /** the catalogue class of that product (shown small next to it) */
  productClass?: ProductOption['sku_category'] | null;
}
/** The person's own items, most used first (category and payment method as used last time), then the products of the catalogue
 *  (each with the category its catalogue class maps to), then the active category names. */
export function suggestionsFrom(history: Claim[], categories: Category[], lang: string, products: ProductOption[] = []): Suggestion[] {
  const active = new Set(categories.filter((c) => c.active).map((c) => c.id));
  const by = new Map<string, Suggestion>();
  for (const c of history) {
    if (c.status === 'cancelled') continue;
    const text = c.description.trim().replace(/\s+/g, ' ');
    if (!text) continue;
    const k = norm(text);
    const prev = by.get(k);
    const fields = { text, categoryId: active.has(c.category_id) ? c.category_id : '', method: c.payment_method, last: c.created_at, sku: c.sku_code ?? null };
    if (!prev) { by.set(k, { ...fields, uses: 1 }); continue; }
    prev.uses++;
    if (c.created_at > prev.last) Object.assign(prev, fields);
  }
  const mine = [...by.values()].sort((a, b) => b.uses - a.uses || (a.last < b.last ? 1 : -1));
  const items: Suggestion[] = [];
  for (const p of products) {
    const text = (lang === 'th' ? p.name_th || p.name_en : p.name_en || p.name_th)?.trim().replace(/\s+/g, ' ');
    if (!text) continue;
    const own = by.get(norm(text));
    if (own) { own.sku ??= p.sku_code; own.productClass = p.sku_category; continue; }   // typed before under the same name: that line now stands for the product
    if (items.some((x) => norm(x.text) === norm(text))) continue;
    items.push({ text, categoryId: p.category_id && active.has(p.category_id) ? p.category_id : '', method: null, uses: 0, last: '', sku: p.sku_code, productClass: p.sku_category });
  }
  const taken = new Set([...by.keys(), ...items.map((x) => norm(x.text))]);
  const cats = categories.filter((c) => c.active && !c.product_class).map((c) => ({ text: lang === 'th' ? c.name_th : c.name_en, categoryId: c.id, method: null, uses: 0, last: '' }))
    .filter((s) => !taken.has(norm(s.text)));
  return [...mine, ...items, ...cats];
}
export const matchSuggestion = (list: Suggestion[], typedText: string): Suggestion | null => { const k = norm(typedText); return k ? list.find((s) => norm(s.text) === k) ?? null : null; };
/** The suggestions that fit what was typed (any part of the text, upper or lower case), in the same order. Nothing is offered when the only fit is exactly what is
 *  typed: there is nothing left to choose. */
export function filterSuggestions<T extends { text: string; keys?: string }>(list: T[], typed: string, limit = 60): T[] {
  const k = norm(typed);
  // `keys`: other words that find the entry (a product's SKU code), like the No. column of a document line
  const hit = k ? list.filter((s) => norm(s.text).includes(k) || (!!s.keys && norm(s.keys).includes(k))) : list;
  if (k && hit.length === 1 && norm(hit[0].text) === k) return [];
  return hit.slice(0, limit);
}
/** Fill the category (and how it was paid) from a suggestion. `overwrite` = the person did not choose them by hand.
 *  Choosing a PRODUCT always applies the category its catalogue class maps to (the person can still change it before saving). */
export function fillFromSuggestion(r: SheetRow, s: Suggestion, overwrite: boolean): SheetRow {
  const out = { ...r, sku: s.sku ?? null };
  if (s.categoryId && (overwrite || !r.categoryId || (s.sku && s.sku !== r.sku))) { out.categoryId = s.categoryId; out.auto = true; }
  if (s.method && overwrite) out.method = s.method;
  return out;
}

// ------------------------------------------------------------------------------------------ unsaved work
/** The rows worth keeping in this browser until they are saved. */
export const stashOf = (rows: SheetRow[]) => rows.filter(isDirty);
/** The day as the server has it (creation order, cancelled left out) with the unsaved rows put back, then one blank row.
 *  An edit to a row that is no longer editable here (sent for approval, cancelled elsewhere) is dropped and counted. */
export function mergeDay(server: Claim[], stash: SheetRow[], method: PayMethod, defaultWallet = ''): { rows: SheetRow[]; dropped: number } {
  const rows = server.filter((c) => c.status !== 'cancelled').sort((a, b) => (a.created_at < b.created_at ? -1 : a.created_at > b.created_at ? 1 : 0)).map(rowFromClaim);
  let dropped = 0;
  for (const raw of stash) {
    const s = withDefaults(raw);
    if (s.id === null) { rows.push(s); continue; }
    const i = rows.findIndex((r) => r.id === s.id);
    if (i < 0 || !isEditable(rows[i])) { dropped++; continue; }
    rows[i] = { ...rows[i], description: s.description, categoryId: s.categoryId, amount: s.amount, method: s.method, notes: s.notes, auto: s.auto, sku: s.sku, bankId: s.bankId, walletId: s.walletId,
      vendor: s.vendor, vendorTaxId: s.vendorTaxId, referenceNo: s.referenceNo, bill: s.bill, qty: s.qty, unitPrice: s.unitPrice, account: s.account, acctMode: s.acctMode, payMode: s.payMode, taxCopied: s.taxCopied, taxType: s.taxCopied ? s.taxType : rows[i].taxType };
  }
  // one blank line to type into: at the end of the last bill that can still take lines, else a new bill
  const last = rows[rows.length - 1];
  const lastBill = last && isEditable(last) ? groupBills(rows).find((b) => b.key === (last.bill ?? billKeyOf(headerOf(last)))) : undefined;
  rows.push(last && isEditable(last) ? lineFor(lastBill ?? { key: last.bill ?? billKeyOf(headerOf(last)), header: headerOf(last) }) : blankRow(last?.method ?? method, last?.bankId ?? '', last ? last.walletId ?? '' : defaultWallet));
  return { rows, dropped };
}
