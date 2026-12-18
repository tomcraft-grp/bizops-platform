// Daily expenses, entered like a document in an accounting program: pick a day, then one BILL per receipt. A bill has a header (shop / payee,
// its tax ID, the receipt number, how and from where it was paid) and below it a table of lines (item, category, amount, notes), like the
// lines of a purchase document. An item can be looked up by name or SKU code (a catalogue product shows its picture), and the lines of an
// earlier bill can be copied in ("get lines from an earlier bill").
// Every line is still its own expense claim (public.expense_claims) written by expense_save, the single writer the full form uses, with the
// bill header on each line, so approval, tax review and posting work exactly as before. Bills are put back together from what their lines
// share. Unsaved lines are kept in this browser per person and day until they are saved, so changing the day, switching tabs or reloading
// never loses them. Saving gives each new line its claim id at once: saving again updates that claim instead of creating a second one.
// Accounts (migration 20261218120000): a bill takes one account for all its lines (header mode, the default: "category account" = as before)
// or one per line (by-line mode); only accounting (accountant / admin) chooses them, and each line keeps its account in account_override.
// F8 copies the line above the focused line into a new line (sheet.ts copyLineAbove).
// Payment (migration 20261219110000): a bill is paid one way from one account for all its lines (header mode, the default) or each line
// from its own cash wallet or bank account (by-line mode). Every line already is its own claim with its own payment method, bank account and
// wallet, and posting moves the book of each line, so only the sheet changes; lines carry their bill's id (expense_claims.bill_id) so a bill
// paid from several accounts stays one bill after a reload. Once there are cash wallets, a cash line must name its wallet.
import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react';
import { CalendarDays, ChevronLeft, ChevronRight, Copy, ExternalLink, FilePlus2, FileText, Lock, Package, Plus, Search, Trash2 } from 'lucide-react';
import { toast, useDB, useLang } from '../domain/store';
import { Badge, Button, Modal, Seg, useConfirm } from '../ui/kit';
import { cx, dayKey } from '../lib/util';
import { useShopThumbs } from '../shop/thumbs';
import { CLASS_META, METHOD_META, bankLabel, cancelClaim, catName, listClaims, needsBank, saveClaim, setBill, useT, type Claim, type PayMethod } from './api';
import { CatIcon, StatusBadge, useExpense } from './parts';
import { ItemBox, type ItemOption } from './ItemBox';
import { ExpenseForm } from './ExpenseForm';
import {
  billAccounts, copyLineAbove, lineAccount, setBillAccount, setBillMode, setStockCategories, takesAccount, type AcctMode,
  billPaySplit, billUuid, newUuid, payKind, setBillPayMode, setLinePay, type PaySplit,
  blankRow, copyBill, dayTotals, fillFromSuggestion, formatAmount, formatPrice, formatQty, groupBills, parsePrice, parseQty, qtyAmount, isBlank, isDirty, isEditable, lineFor, matchSuggestion, mergeDay, newBillKey, newRowTaxType, parseAmount, pastBills,
  rowFromClaim, setBillHeader, shiftDay, stashOf, suggestionsFrom, validateHeader, validateRow, vendorsFrom, withDefaults, type Bill, type BillHeader, type PastBill, type RowErrors, type SheetRow, type Suggestion,
} from './sheet';
import { DateInput } from '../ui/DateInput';
import { fmtDate, fmtDayMonth } from '../lib/dates';

const STASH = 'expenseSheet.v1';
const stashKey = (uid: string, day: string) => `${STASH}.${uid}.${day}`;
function readStash(uid: string, day: string): SheetRow[] {
  try { const v = JSON.parse(localStorage.getItem(stashKey(uid, day)) ?? '[]') as SheetRow[]; return Array.isArray(v) ? v.map(withDefaults) : []; } catch { return []; }
}
function writeStash(uid: string, day: string, rows: SheetRow[]) {
  try { const s = stashOf(rows); if (s.length) localStorage.setItem(stashKey(uid, day), JSON.stringify(s)); else localStorage.removeItem(stashKey(uid, day)); } catch { /* private mode: rows live in memory only */ }
}
/** other days with rows that were typed but not saved (this browser only) */
function stashedDays(uid: string, except: string): { day: string; n: number }[] {
  const out: { day: string; n: number }[] = [];
  try {
    const pre = `${STASH}.${uid}.`;
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (!k?.startsWith(pre)) continue;
      const day = k.slice(pre.length);
      if (day === except) continue;
      const n = readStash(uid, day).length;
      if (n) out.push({ day, n });
    }
  } catch { /* ignore */ }
  return out.sort((a, b) => (a.day < b.day ? 1 : -1));
}

type Sheet = { day: string; rows: SheetRow[] };
/** Desktop columns of a bill paid by line (a "Paid from" column after the category / account); set as --xs-cols on the bill. */
const lineCols = (acct: boolean, qty: boolean) => [
  '34px', '96px', 'minmax(160px, 1.4fr)', 'minmax(130px, 1fr)', ...(acct ? ['minmax(150px, 1.1fr)'] : []), 'minmax(300px, 2fr)',
  ...(qty ? ['minmax(80px, .6fr)', 'minmax(100px, .8fr)'] : []), 'minmax(112px, .9fr)', 'minmax(100px, .9fr)', '64px',
].join(' ');
const billOf = (r: SheetRow) => r.bill ?? '';

export function DailySheet({ refreshKey, onOpen, onChanged }: { refreshKey: number; onOpen: (id: string) => void; onChanged: () => void }) {
  const T = useT();
  const lang = useLang();
  const confirm = useConfirm();
  const { userId, categories, catById, settings, products, productBySku, banks, bankById, cashWallets, cashById, qtyOn, acctOn, payOn, backoffice, can } = useExpense();
  const db = useDB();
  // accounts: the chart of accounts is on this back-office device; only accounting chooses, everyone else sees what was chosen
  const showAcct = !!acctOn && backoffice;
  const canAcct = showAcct && can('post');
  const accounts = useMemo(() => (showAcct ? db.accounts.filter((a) => a.posting && a.active && (a.type === 'expense' || a.fsLine === 'fixed_assets')).sort((a, b) => (a.code < b.code ? -1 : 1)) : []), [showAcct, db.accounts]);
  const acctByCode = useMemo(() => Object.fromEntries(db.accounts.map((a) => [a.code, a])), [db.accounts]);
  const acctName = (code: string) => { const a = acctByCode[code]; return a ? (lang === 'th' ? a.nameTh || a.name : a.name) : ''; };
  const acctLabel = (code: string) => (code ? `${code}${acctName(code) ? ` · ${acctName(code)}` : ''}` : T('Category account', 'ตามหมวดหมู่'));
  useMemo(() => setStockCategories(categories.filter((c) => c.treatment === 'inventory').map((c) => c.id)), [categories]);
  const today = dayKey(new Date());
  const [day, setDay] = useState(today);
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const [loadErr, setLoadErr] = useState('');
  const [errs, setErrs] = useState<Record<string, RowErrors>>({});
  const [rowErr, setRowErr] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<'' | 'save' | 'submit'>('');
  const [history, setHistory] = useState<Claim[]>([]);
  const [full, setFull] = useState(false);
  const [copying, setCopying] = useState(false);
  const [others, setOthers] = useState<{ day: string; n: number }[]>([]);
  const busyRef = useRef(false);
  const sheetRef = useRef<Sheet | null>(null);
  sheetRef.current = sheet;
  const itemRefs = useRef<Record<string, HTMLInputElement | null>>({});
  const focusNext = useRef<string | null>(null);
  const thumbs = useShopThumbs(true);
  const active = useMemo(() => categories.filter((c) => c.active), [categories]);
  const suggestions = useMemo(() => suggestionsFrom(history, categories, lang, products), [history, categories, lang, products]);
  // each suggestion carries the icon of its category and, small at the end, the category name (not repeated when the suggestion IS the category);
  // a product of the catalogue shows its picture, its class and code ("วัตถุดิบ · RM-000001") and is also found by typing that code
  const options = useMemo<ItemOption[]>(() => suggestions.map((x) => {
    const c = x.categoryId ? catById[x.categoryId] : undefined, name = c ? catName(lang, c) : '';
    if (x.sku) return { text: x.text, icon: c?.icon ?? 'package', img: thumbs[x.sku], keys: x.sku, sub: `${x.productClass ? (lang === 'th' ? CLASS_META[x.productClass].th : CLASS_META[x.productClass].en) : ''} · ${x.sku}` };
    return { text: x.text, icon: c?.icon, sub: name && name !== x.text ? name : undefined };
  }), [suggestions, catById, lang, thumbs]);
  const vendors = useMemo(() => vendorsFrom(history), [history]);
  const vendorOptions = useMemo<ItemOption[]>(() => vendors.map((v) => ({ text: v.name, icon: 'receipt', sub: v.taxId || undefined, keys: v.taxId })), [vendors]);
  const past = useMemo(() => pastBills(history), [history]);
  /** a single active bank account is chosen for you; with several, you choose */
  const defaultBank = banks.length === 1 ? banks[0].id : '';
  const defaultWallet = cashWallets[0]?.id ?? '';
  /** once the business has cash wallets (and the database checks it), a cash line must say which wallet paid */
  const walletRequired = !!payOn && cashWallets.length > 0;

  // ---------------------------------------------------------------- loading
  const loadHistory = useCallback(() => {
    listClaims({ employee: userId }, 0, 300).then((r) => setHistory(r.rows)).catch(() => undefined);
  }, [userId]);
  useEffect(() => { loadHistory(); }, [loadHistory]);

  const reqSeq = useRef(0);
  const loadDay = useCallback(async (d: string, quiet: boolean) => {
    const my = ++reqSeq.current;
    if (!quiet) setSheet(null);
    setLoadErr('');
    try {
      const { rows } = await listClaims({ employee: userId, from: d, to: d }, 0, 500);
      if (my !== reqSeq.current) return;
      // read the stash only now: rows typed while the request was out are in it too
      const cur = sheetRef.current?.day === d ? sheetRef.current.rows : [];
      const live = sheetRef.current?.day === d ? stashOf(cur) : readStash(userId, d);
      const merged = mergeDay(rows, live, 'cash', defaultWallet);
      // rows already on screen keep their React key and their bill, so a background reload never remounts a row or splits a bill
      const keyOf = new Map(cur.filter((r) => r.id).map((r) => [r.id, r]));
      const keep = merged.rows.map((r) => { const on = r.id ? keyOf.get(r.id) : undefined; return on ? { ...r, key: on.key, bill: on.bill, acctMode: on.acctMode, payMode: on.payMode } : r; });
      const lastCur = cur[cur.length - 1], lastNew = keep[keep.length - 1];
      if (lastCur && lastNew && lastCur.id === null && lastNew.id === null && isBlank(lastCur) && isBlank(lastNew) && !keep.some((r) => r.key === lastCur.key)) keep[keep.length - 1] = { ...lastNew, key: lastCur.key, bill: keep.some((r) => r !== lastNew && r.bill === lastCur.bill) || keep.length === 1 ? lastCur.bill : lastNew.bill };
      setSheet({ day: d, rows: keep });
      if (merged.dropped) toast('error', T(`${merged.dropped} unsaved change(s) could not be kept: those expenses were posted to accounting or cancelled in the meantime.`, `มี ${merged.dropped} รายการที่แก้ไว้แต่เก็บไม่ได้ เพราะรายการนั้นถูกลงบัญชีหรือยกเลิกไปแล้ว`));
    } catch (e) { if (my === reqSeq.current) { setLoadErr((e as Error).message); if (!quiet) setSheet(null); } }
  }, [userId]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { void loadDay(day, false); setErrs({}); setRowErr({}); }, [day]); // eslint-disable-line react-hooks/exhaustive-deps
  const first = useRef(true);
  useEffect(() => { if (first.current) { first.current = false; return; } void loadDay(day, true); }, [refreshKey]); // eslint-disable-line react-hooks/exhaustive-deps

  // keep unsaved rows in this browser, per person and day
  useEffect(() => { if (sheet) writeStash(userId, sheet.day, sheet.rows); }, [sheet, userId]);
  useEffect(() => { setOthers(stashedDays(userId, day)); }, [userId, day, sheet]);
  useEffect(() => {
    if (focusNext.current) { itemRefs.current[focusNext.current]?.focus(); focusNext.current = null; }
  });

  // ---------------------------------------------------------------- editing
  const rows = sheet?.day === day ? sheet.rows : null;
  const totals = useMemo(() => dayTotals(rows ?? []), [rows]);
  const bills = useMemo(() => groupBills(rows ?? []), [rows]);
  const setRows = (fn: (r: SheetRow[]) => SheetRow[]) => setSheet((s) => (s ? { ...s, rows: fn(s.rows) } : s));
  const patch = (key: string, p: Partial<SheetRow> | ((r: SheetRow) => SheetRow)) => {
    setRows((rs) => rs.map((r) => (r.key === key ? (typeof p === 'function' ? p(r) : { ...r, ...p }) : r)));
    setRowErr((e) => (e[key] ? { ...e, [key]: '' } : e));
  };
  const clearErr = (key: string, f: keyof RowErrors) => setErrs((e) => (e[key]?.[f] ? { ...e, [key]: { ...e[key], [f]: undefined } } : e));
  /** a new line at the end of a bill (the cursor goes into it); an empty last line is used instead of adding another */
  const addLine = (b: Pick<Bill, 'key' | 'header'>) => {
    if (!rows) return;
    const mine = rows.filter((r) => billOf(r) === b.key);
    const last = mine[mine.length - 1];
    if (last && isBlank(last) && isEditable(last)) { itemRefs.current[last.key]?.focus(); return; }
    const r = lineFor(b);
    focusNext.current = r.key;
    setRows((rs) => { const at = rs.map(billOf).lastIndexOf(b.key); const out = [...rs]; out.splice(at < 0 ? out.length : at + 1, 0, r); return out; });
  };
  /** a new bill at the end, paid the way the last bill was (a different shop is the usual reason for a new bill) */
  const addBill = () => {
    if (!rows) return;
    const lastBill = bills[bills.length - 1];
    if (lastBill && !lastBill.count && lastBill.rows.every((r) => r.id === null) && !lastBill.header.vendor && !lastBill.header.referenceNo) { itemRefs.current[lastBill.rows[0].key]?.focus(); return; }
    const h = lastBill?.header;
    const r = blankRow(h?.method ?? 'cash', h?.bankId || defaultBank, h ? h.walletId : defaultWallet, { bill: newBillKey() });
    focusNext.current = r.key;
    setRows((rs) => [...rs, r]);
  };
  // like a spreadsheet: every bill that can still take lines ends with one empty line to type into (an empty line is never saved or counted)
  useEffect(() => {
    if (!rows) return;
    const need = bills.filter((b) => !b.locked && b.rows.length > 0 && !isBlank(b.rows[b.rows.length - 1]));
    if (!need.length) return;
    // decided again on the rows as they are when the update runs (fast typing can queue this twice): never two empty lines
    setRows((rs) => {
      const out = [...rs];
      for (const b of groupBills(rs)) {
        const last = b.rows[b.rows.length - 1];
        if (b.locked || !last || isBlank(last)) continue;
        const at = out.map(billOf).lastIndexOf(b.key); out.splice(at < 0 ? out.length : at + 1, 0, lineFor(b));
      }
      return out.length === rs.length ? rs : out;
    });
  }, [bills]); // eslint-disable-line react-hooks/exhaustive-deps
  const addRow = () => { const b = bills[bills.length - 1]; if (b && !b.locked) addLine(b); else addBill(); };
  const nextRow = (key: string) => {
    if (!rows) return;
    const i = rows.findIndex((r) => r.key === key), bill = billOf(rows[i]);
    const next = rows.slice(i + 1).find((r) => isEditable(r) && billOf(r) === bill);
    const b = bills.find((x) => x.key === bill);
    if (next) itemRefs.current[next.key]?.focus(); else if (b) addLine(b);
  };
  const onEnter = (key: string) => (e: KeyboardEvent<HTMLInputElement>) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); nextRow(key); } };
  const typeItem = (r: SheetRow, text: string) => {
    const m: Suggestion | null = matchSuggestion(suggestions, text);
    // a typed text that is not a product unlinks the product (the row becomes a free-text item)
    // how it was paid belongs to the bill: a suggestion fills the item and its category, never the line's way of paying
    patch(r.key, (x) => { const y = { ...x, description: text, sku: null }; return m ? { ...fillFromSuggestion(y, m, !x.categoryId || !!x.auto), method: x.method, bankId: x.bankId, walletId: x.walletId } : y; });
    clearErr(r.key, 'description'); if (m) clearErr(r.key, 'category');
  };
  const typeQty = (r: SheetRow, f: 'qty' | 'unitPrice', v: string) => {
    const clean = v.replace(/[^0-9.,]/g, '');
    patch(r.key, (x) => { const y = { ...x, [f]: clean }; const a = qtyAmount(y); return a !== null ? { ...y, amount: formatAmount(a) } : y; });
    clearErr(r.key, f); clearErr(r.key, 'amount');
  };
  const headerErrKey = (b: string) => `bill:${b}`;
  const setHeader = (b: Bill, p: Partial<BillHeader>) => {
    const method = p.method ?? b.header.method;
    const q: Partial<BillHeader> = { ...p };
    if (p.method) { q.bankId = needsBank(method) ? b.header.bankId || defaultBank : ''; q.walletId = method === 'cash' ? b.header.walletId || defaultWallet : ''; }
    // a shop paid before brings its tax ID along, when none is typed yet
    if (p.vendor !== undefined && !b.header.vendorTaxId) { const v = vendors.find((x) => x.name.trim().toLowerCase() === p.vendor!.trim().toLowerCase()); if (v?.taxId) q.vendorTaxId = v.taxId; }
    setRows((rs) => setBillHeader(rs, b.key, q));
    setErrs((e) => { const k = headerErrKey(b.key); if (!e[k]) return e; const n = { ...e }; delete n[k]; for (const r of b.rows) if (n[r.key]) n[r.key] = { ...n[r.key], bank: undefined, vendor: undefined, vendorTaxId: undefined, referenceNo: undefined }; return n; });
  };
  const takeCopy = (p: PastBill) => {
    const lines = copyBill(p, new Set(active.map((c) => c.id)));
    if (!lines.length) return;
    focusNext.current = lines[0].key;
    // an untouched empty bill at the end is replaced by the copy
    setRows((rs) => { const last = groupBills(rs).at(-1); const drop = last && !last.count && last.rows.every((r) => r.id === null) && !last.header.vendor && !last.header.referenceNo ? new Set(last.rows.map((r) => r.key)) : null; return [...rs.filter((r) => !drop?.has(r.key)), ...lines]; });
    setCopying(false);
    toast('success', T(`${lines.length} line(s) copied into a new bill: check the amounts, then save`, `ดึง ${lines.length} รายการมาเป็นบิลใหม่แล้ว ตรวจจำนวนเงินแล้วกดบันทึก`));
  };

  const changeDay = (d: string) => {
    if (!d || d > today || d === day || busyRef.current) return;   // never mid-save: the saved ids must land on this day's rows
    const n = rows ? stashOf(rows).length : 0;
    if (n) toast('info', T(`${n} unsaved row(s) of ${dateLabel(day, lang)} are kept on this device. Come back to that day to save them.`, `เก็บ ${n} แถวที่ยังไม่บันทึกของ${dateLabel(day, lang)}ไว้ในเครื่องนี้แล้ว กลับไปที่วันนั้นเพื่อบันทึก`));
    setDay(d);
  };

  // ---------------------------------------------------------------- saving
  const errText = (f: keyof RowErrors, code?: string) => {
    if (!code) return '';
    if (f === 'description') return code === 'too_long' ? T('At most 300 characters', 'ไม่เกิน 300 ตัวอักษร') : T('Type what it was', 'ใส่ชื่อรายการ');
    if (f === 'category') return code === 'inactive' ? T('This category is closed: pick another', 'หมวดนี้ปิดใช้แล้ว เลือกหมวดอื่น') : T('Pick a category', 'เลือกหมวดหมู่');
    if (f === 'amount') return code === 'too_big' ? T('Too large', 'จำนวนเงินมากเกินไป') : code === 'invalid' ? T('Numbers only, up to 2 decimals', 'ใส่ตัวเลข ทศนิยมไม่เกิน 2 ตำแหน่ง') : T('Enter the amount', 'ใส่จำนวนเงิน');
    if (f === 'bank') return T('Choose the bank account', 'เลือกบัญชีธนาคาร');
    if (f === 'wallet') return T('Choose the cash wallet', 'เลือกกระเป๋าเงินสด');
    if (f === 'vendor') return T('At most 200 characters', 'ไม่เกิน 200 ตัวอักษร');
    if (f === 'vendorTaxId') return T('A tax ID is 13 digits', 'เลขผู้เสียภาษีต้องเป็นตัวเลข 13 หลัก');
    if (f === 'referenceNo') return T('At most 100 characters', 'ไม่เกิน 100 ตัวอักษร');
    if (f === 'qty') return code === 'required' ? T('Enter the quantity too', 'ใส่จำนวนด้วย') : T('Above 0, up to 3 decimals', 'มากกว่า 0 ทศนิยมไม่เกิน 3 ตำแหน่ง');
    if (f === 'unitPrice') return code === 'required' ? T('Enter the unit price too', 'ใส่ราคาต่อหน่วยด้วย') : T('Numbers only, up to 4 decimals', 'ใส่ตัวเลข ทศนิยมไม่เกิน 4 ตำแหน่ง');
    return T('At most 1,000 characters', 'ไม่เกิน 1,000 ตัวอักษร');
  };

  /** Saves every changed row. Returns the day's rows as they are after saving, or null when something is still unsaved. */
  const save = async (): Promise<SheetRow[] | null> => {
    const cur = sheetRef.current;
    if (busyRef.current || !cur) return null;
    const dirty = cur.rows.filter(isDirty);
    if (!dirty.length) return cur.rows;
    let latest = cur.rows;
    const curBills = groupBills(cur.rows);
    const billByRow = new Map(curBills.flatMap((b) => b.rows.map((r) => [r.key, b] as const)));
    const bad: Record<string, RowErrors> = {};
    for (const r of dirty) { const e = validateRow(r, catById, { walletRequired }); if (Object.keys(e).length) bad[r.key] = e; }
    // header problems are shown once, under the header of the bill; in a bill paid by line, the bank / wallet stays on its line
    for (const r of dirty) {
      const e = bad[r.key]; if (!e) continue;
      const byLine = billByRow.get(r.key)?.payMode === 'line';
      const pay = byLine ? {} : { bank: e.bank, wallet: e.wallet };
      if (e.vendor || e.vendorTaxId || e.referenceNo || pay.bank || pay.wallet) bad[headerErrKey(billOf(r))] = { ...pay, vendor: e.vendor, vendorTaxId: e.vendorTaxId, referenceNo: e.referenceNo };
    }
    setErrs(bad);
    if (Object.keys(bad).length) {
      toast('error', T('Some rows are not complete: fix the fields marked in red', 'บางแถวยังกรอกไม่ครบ กรุณาแก้ช่องที่มีสีแดง'));
      const k = Object.keys(bad).find((x) => !x.startsWith('bill:')); if (k) itemRefs.current[k]?.focus();
      return null;
    }
    busyRef.current = true; setBusy('save');
    // the id each bill is saved with: its own, else one a saved line of it already has, else a new one (the same for all its lines)
    const sendBill = !!payOn && !!acctOn;
    const uuidOf = new Map<string, string>();
    if (sendBill) for (const b of curBills) if (b.rows.some(isDirty)) uuidOf.set(b.key, billUuid(b) ?? newUuid());
    const failed: Record<string, string> = {};
    let ok = 0;
    try {
      for (const r of dirty) {
        try {
          const c = await saveClaim({
            id: r.id, expenseDate: cur.day, categoryId: r.categoryId, description: r.description.trim(), amount: parseAmount(r.amount)!,
            taxType: r.id || r.taxCopied ? r.taxType : newRowTaxType(catById[r.categoryId], settings.vat_registered), paymentMethod: r.method,
            vendor: (r.vendor ?? '').trim(), vendorTaxId: (r.vendorTaxId ?? '').trim(), referenceNo: (r.referenceNo ?? '').trim(), notes: r.notes.trim(),
            sku: r.sku, bankAccountId: r.bankId, cashWalletId: r.walletId || null,
            ...(qtyOn && qtyAmount(r) !== null ? { quantity: parseQty(r.qty ?? ''), unitPrice: parsePrice(r.unitPrice ?? '') } : {}),
            // accounting sends the line's account; anyone else sends back what the line already has (the database refuses anything else)
            ...(acctOn ? { withAccount: true, account: canAcct ? lineAccount(r, billByRow.get(r.key) ?? { mode: 'line', account: '' }) : r.id ? r.saved?.account ?? '' : '' } : {}),
            ...(sendBill ? { bill: uuidOf.get(billOf(r)) ?? null } : {}),
          });
          ok++;
          // the row keeps its place, key and bill; from now on it is that claim (a second save updates it)
          const done = { ...rowFromClaim(c), key: r.key, bill: r.bill, acctMode: r.acctMode, payMode: r.payMode };
          latest = latest.map((x) => (x.key === r.key ? done : x));
          setSheet((s) => (s && s.day === cur.day ? { ...s, rows: s.rows.map((x) => (x.key === r.key ? done : x)) } : s));
        } catch (e) { failed[r.key] = (e as Error).message; }
      }
      // older saved lines of a saved bill (no bill id yet) join it without being saved again, so the bill stays together after a reload
      for (const [key, id] of uuidOf) {
        const old = latest.filter((x) => billOf(x) === key && x.id && x.base && !x.base.bill_id && isEditable(x));
        if (!old.length) continue;
        try {
          await setBill(old.map((x) => x.id!), id);
          const mark = (x: SheetRow) => (old.some((o) => o.key === x.key) && x.base ? { ...x, base: { ...x.base, bill_id: id } } : x);
          latest = latest.map(mark);
          setSheet((s) => (s && s.day === cur.day ? { ...s, rows: s.rows.map(mark) } : s));
        } catch { /* only the grouping after a reload is affected: the lines and their money are saved */ }
      }
    } finally { busyRef.current = false; setBusy(''); }
    setRowErr(failed);
    const nFail = Object.keys(failed).length;
    if (ok) { onChanged(); loadHistory(); }
    if (nFail) { toast('error', T(`${ok} saved, ${nFail} not saved: ${Object.values(failed)[0]}. Your rows are still here; press Save again.`, `บันทึกแล้ว ${ok} รายการ ยังไม่สำเร็จ ${nFail} รายการ: ${Object.values(failed)[0]} ข้อมูลยังอยู่ครบ กด “บันทึก” อีกครั้งได้`)); return null; }
    toast('success', T(`Saved ${ok} expense(s) for ${dateLabel(cur.day, 'en')}`, `บันทึก ${ok} รายการของ${dateLabel(cur.day, 'th')}แล้ว`));
    return latest;
  };

  const removeRow = async (r: SheetRow) => {
    if (busyRef.current) return;
    if (r.id === null) {
      setRows((rs) => {
        const left = rs.filter((x) => x.key !== r.key);
        if (left.some((x) => isEditable(x) && isBlank(x)) || left.some((x) => isEditable(x) && billOf(x) === billOf(r))) return left;
        return left.length ? left : [blankRow(r.method, r.bankId, r.walletId ?? '')];
      });
      setErrs((e) => ({ ...e, [r.key]: {} }));
      return;
    }
    const needReason = r.status !== 'draft';
    const x = await confirm({
      title: T('Remove this expense?', 'ลบรายการนี้?'),
      body: T(`“${r.saved?.description ?? r.description}” will be cancelled. Expenses are never erased: it stays in the history as cancelled.`, `“${r.saved?.description ?? r.description}” จะถูกยกเลิก ระบบไม่ลบรายการทิ้ง แต่จะเก็บไว้ในประวัติว่ายกเลิกแล้ว`),
      danger: true, confirmLabel: T('Remove', 'ลบรายการ'), ...(needReason ? { reason: T('Reason', 'เหตุผล') } : {}),
    });
    if (!x.ok) return;
    busyRef.current = true;
    try {
      await cancelClaim(r.id, x.reason);
      setRows((rs) => { const left = rs.filter((y) => y.key !== r.key); return left.length ? left : [blankRow(r.method, r.bankId, r.walletId ?? '')]; });
      toast('success', T('Removed', 'ลบรายการแล้ว'));
      onChanged();
    } catch (e) { toast('error', (e as Error).message); } finally { busyRef.current = false; }
  };

  /** Header mode → by line: every line starts with the bill's account. By line → header: when the lines use different accounts, ask first. */
  const switchMode = async (b: Bill, m: AcctMode) => {
    if (m === b.mode) return;
    if (m === 'line') { setRows((rs) => setBillMode(rs, b.key, 'line', b.account)); return; }
    const list = billAccounts(b);
    if (list.length > 1) {
      const x = await confirm({
        title: T('Use one account for the whole bill?', 'ใช้บัญชีเดียวทั้งบิล?'),
        body: T(`The lines of this bill use ${list.length} accounts (${list.map(acctLabel).join(', ')}). Every line will then use ${acctLabel(list[0])}. Nothing is saved until you press Save.`,
          `รายการในบิลนี้ใช้ ${list.length} บัญชี (${list.map(acctLabel).join(', ')}) ถ้าเปลี่ยนเป็นทั้งบิล ทุกรายการจะใช้ ${acctLabel(list[0])} ยังไม่มีอะไรถูกบันทึกจนกว่าจะกดบันทึก`),
        confirmLabel: T('Use one account', 'ใช้บัญชีเดียว'),
      });
      if (!x.ok) return;
    }
    setRows((rs) => setBillMode(rs, b.key, 'header', list[0] ?? b.account));
  };
  /** Payment of a bill: whole bill → by line keeps what every line has. By line → whole bill: when the lines are paid from different accounts,
   *  ask first; every line then takes the first line's way and account. */
  const switchPay = async (b: Bill, m: AcctMode) => {
    if (m === b.payMode) return;
    if (m === 'line') { setRows((rs) => setBillPayMode(rs, b.key, 'line')); return; }
    const split = billPaySplit(b);
    const first = split[0] ? b.rows.find((r) => !isBlank(r)) : undefined;
    const src = first ? { method: first.method, bankId: first.bankId, walletId: first.walletId ?? '' } : b.header;
    if (split.length > 1) {
      const names = split.map(splitLabel).join(', ');
      const x = await confirm({
        title: T('Pay the whole bill from one account?', 'จ่ายทั้งบิลจากบัญชีเดียว?'),
        body: T(`The lines of this bill are paid from ${split.length} accounts (${names}). Every line will then be paid from ${splitLabel(split[0])}. Nothing is saved until you press Save.`,
          `รายการในบิลนี้จ่ายจาก ${split.length} บัญชี (${names}) ถ้าเปลี่ยนเป็นทั้งบิล ทุกรายการจะจ่ายจาก ${splitLabel(split[0])} ยังไม่มีอะไรถูกบันทึกจนกว่าจะกดบันทึก`),
        confirmLabel: T('Use one account', 'ใช้บัญชีเดียว'),
      });
      if (!x.ok) return;
    }
    setRows((rs) => setBillPayMode(rs, b.key, 'header', src));
    setErrs((e) => { const n = { ...e }; for (const r of b.rows) if (n[r.key]) n[r.key] = { ...n[r.key], bank: undefined, wallet: undefined }; return n; });
  };
  /** one line paid from another kind of account (cash / bank) or another account of that kind */
  const setPay = (r: SheetRow, kind: 'cash' | 'bank', id: string) => {
    // the empty line waiting at the end of the bill follows, so the next line typed is paid like this one
    setRows((rs) => rs.map((x) => (x.key === r.key || (x.id === null && isBlank(x) && billOf(x) === billOf(r)) ? setLinePay(x, kind, id) : x)));
    setRowErr((e) => (e[r.key] ? { ...e, [r.key]: '' } : e));
    clearErr(r.key, 'bank'); clearErr(r.key, 'wallet');
  };
  /** F8: copy the line above the focused line (only when the cursor is in a line of this sheet, never in a dialog). */
  const copyAbove = (e: KeyboardEvent<HTMLDivElement>) => {
    const el = (e.target as HTMLElement).closest?.('[data-rowkey]') as HTMLElement | null;
    if (!el || !e.currentTarget.contains(el)) return;
    e.preventDefault();
    const cur = sheetRef.current;
    if (busyRef.current || !cur || cur.day !== day) return;
    const res = copyLineAbove(cur.rows, el.dataset.rowkey ?? '');
    if ('error' in res) {
      if (res.error === 'first') toast('info', T('There is no line above this one to copy.', 'ไม่มีรายการด้านบนให้คัดลอก'));
      else if (res.error === 'locked') toast('info', T('This bill is posted: lines cannot be added to it.', 'บิลนี้ลงบัญชีแล้ว เพิ่มรายการไม่ได้'));
      return;
    }
    focusNext.current = res.key;
    setRows(() => res.rows);
    toast('success', T('Expense line copied successfully.', 'คัดลอกรายการแล้ว'));
  };
  const onKeys = (e: KeyboardEvent<HTMLDivElement>) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); void save(); }
    if (e.key === 'F8' && !e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey) copyAbove(e);
  };
  const acctSelect = (value: string, onChange: (v: string) => void, label: string, testId: string, disabled = false) => (
    <select className="select" value={value} disabled={disabled} aria-label={label} data-testid={testId} onChange={(ev) => onChange(ev.target.value)}>
      <option value="">{T('Category account (default)', 'ตามหมวดหมู่ (ค่าเริ่มต้น)')}</option>
      <optgroup label={T('Expense accounts', 'บัญชีค่าใช้จ่าย')}>{accounts.filter((a) => a.type === 'expense').map((a) => <option key={a.code} value={a.code}>{acctLabel(a.code)}</option>)}</optgroup>
      {accounts.some((a) => a.type !== 'expense') && <optgroup label={T('Fixed assets', 'สินทรัพย์ถาวร')}>{accounts.filter((a) => a.type !== 'expense').map((a) => <option key={a.code} value={a.code}>{acctLabel(a.code)}</option>)}</optgroup>}
      {value && !accounts.some((a) => a.code === value) && <option value={value}>{value} ({T('not in the chart of accounts', 'ไม่พบในผังบัญชี')})</option>}
    </select>);

  // ---------------------------------------------------------------- view
  const isToday = day === today;
  const methodLabel = (m: PayMethod) => (lang === 'th' ? METHOD_META[m].th : METHOD_META[m].en);
  const productTag = (sku: string | null) => {
    if (!sku) return null;
    const p = productBySku[sku];
    return <span className="xs-prod" title={T('Product from the catalogue', 'สินค้าจากรายการสินค้า')}><Package size={12} aria-hidden />{p ? `${lang === 'th' ? CLASS_META[p.sku_category].th : CLASS_META[p.sku_category].en} · ` : ''}{sku}</span>;
  };
  const walletName = (id: string) => (id ? cashById[id]?.name ?? T('(wallet no longer active)', '(กระเป๋าปิดใช้แล้ว)') : T('cash on hand', 'เงินสดในมือ'));
  const bankName = (id: string) => (id ? bankLabel(lang, bankById[id]) || T('(account no longer active)', '(บัญชีปิดใช้แล้ว)') : T('no bank account', 'ไม่ระบุบัญชี'));
  /** "SCB · ไทยพาณิชย์ ••1234" / "บัญชีเงินสดออย" / "บัตร": where one share of a bill's money comes from */
  function splitLabel(p: Pick<PaySplit, 'kind' | 'id' | 'method'>) { return p.kind === 'bank' ? bankName(p.id) : p.kind === 'cash' ? walletName(p.id) : methodLabel(p.method); }
  const kindLabel = (k: ReturnType<typeof payKind>) => (k === 'cash' ? T('Cash', 'เงินสด') : k === 'bank' ? T('Bank', 'ธนาคาร') : T('Card', 'บัตร'));
  const paidFrom = (h: BillHeader) => (needsBank(h.method) ? bankLabel(lang, bankById[h.bankId]) || (h.bankId ? T('(account no longer active)', '(บัญชีปิดใช้แล้ว)') : '') : h.method === 'cash' ? (h.walletId ? cashById[h.walletId]?.name ?? T('cash wallet', 'กระเป๋าเงินสด') : T('cash on hand', 'เงินสดในมือ')) : '');
  const unitOf = (sku: string | null) => { const p = sku ? productBySku[sku] : undefined; return p ? (lang === 'th' ? p.unit_th || p.unit_en : p.unit_en || p.unit_th) ?? '' : ''; };
  let lineNo = 0;
  return (
    <div className={cx('xs xb', qtyOn && 'xb-q')} onKeyDown={onKeys}>
      <div className="xs-head">
        <div className="xs-date">
          <div className="xs-date-nav">
            <Button icon aria-label={T('Previous day', 'วันก่อนหน้า')} onClick={() => changeDay(shiftDay(day, -1))}><ChevronLeft size={18} /></Button>
            <label className="xs-date-pick">
              <CalendarDays size={16} />
              <DateInput aria-label={T('Expense date', 'วันที่จ่ายเงิน')} value={day} max={today} onChange={(v) => changeDay(v)} />
            </label>
            <Button icon aria-label={T('Next day', 'วันถัดไป')} onClick={() => changeDay(shiftDay(day, 1))} style={isToday ? { visibility: 'hidden' } : undefined}><ChevronRight size={18} /></Button>
            {!isToday && <Button variant="soft" onClick={() => changeDay(today)}>{T('Today', 'วันนี้')}</Button>}
          </div>
          <div className="xs-date-label"><b>{dateLabel(day, lang)}</b>{isToday && <Badge tone="info">{T('Today', 'วันนี้')}</Badge>}</div>
        </div>
        <div className="xs-stats" aria-live="polite">
          <div className="xs-stat"><span>{T('Bills', 'จำนวนบิล')}</span><b data-testid="xb-count">{bills.filter((b) => b.count).length}</b></div>
          <div className="xs-stat"><span>{T('Items', 'จำนวนรายการ')}</span><b data-testid="xs-count">{totals.count}</b></div>
          <div className="xs-stat main"><span>{T('Total for the day', 'รวมทั้งวัน')}</span><b data-testid="xs-total">฿{formatAmount(totals.total)}</b></div>
        </div>
      </div>

      {others.length > 0 && (
        <div className="xs-others">
          {T('Unsaved rows on other days:', 'มีแถวที่ยังไม่บันทึกในวันอื่น:')}{' '}
          {others.slice(0, 5).map((o) => <button key={o.day} type="button" className="exp-chip" onClick={() => changeDay(o.day)}>{dateLabel(o.day, lang, true)} ({o.n})</button>)}
        </div>)}

      {loadErr && <div className="exp-err xs-loaderr" role="alert">{loadErr} <Button size="sm" onClick={() => void loadDay(day, false)}>{T('Try again', 'ลองอีกครั้ง')}</Button></div>}
      {!rows ? (!loadErr && <div className="card-b"><div className="spinner" /></div>) : bills.map((b, bi) => {
        const h = b.header, he = errs[headerErrKey(b.key)] ?? {}, hEdit = !b.locked && busy === '';
        const payLine = b.payMode === 'line';
        const live = { ...validateHeader(h), ...he };
        return (
          <section key={b.key} className={cx('xb-bill', b.locked && 'locked', b.unsaved > 0 && 'dirty', showAcct && b.mode === 'line' && 'xb-a', payLine && 'xb-p')} data-testid="xb-bill"
            data-acct-mode={showAcct ? b.mode : undefined} data-pay-mode={payOn ? b.payMode : undefined} aria-label={T(`Bill ${bi + 1}`, `บิลที่ ${bi + 1}`)}
            style={payLine ? ({ '--xs-cols': lineCols(showAcct && b.mode === 'line', !!qtyOn) } as CSSProperties) : undefined}>
            <div className="xb-title">
              <b>{T(`Bill ${bi + 1}`, `บิลที่ ${bi + 1}`)}</b>
              {h.vendor && <span className="muted">· {h.vendor}</span>}
              {b.locked && <Badge tone="info"><Lock size={11} aria-hidden />{' '}{T('Sent or posted: the header is locked', 'ส่งหรือลงบัญชีแล้ว: หัวบิลแก้ไม่ได้')}</Badge>}
              <span className="xb-sum">{T(`${b.count} item(s)`, `${b.count} รายการ`)} · <b data-testid="xb-total">฿{formatAmount(b.total)}</b></span>
            </div>
            <div className={cx('xb-head', showAcct && 'has-acct')} role="group" aria-label={T(`Header of bill ${bi + 1}`, `หัวบิลที่ ${bi + 1}`)} data-testid="xb-head">
              <label className="xb-cell xb-vendor"><span>{T('Shop / payee', 'ร้านค้า / ผู้รับเงิน')}</span>
                {hEdit ? <ItemBox value={h.vendor} options={vendorOptions} icon="receipt" invalid={!!live.vendor} maxLength={200} placeholder={T('Optional', 'ไม่บังคับ')}
                  label={T(`Shop or payee, bill ${bi + 1}`, `ร้านค้าหรือผู้รับเงิน บิลที่ ${bi + 1}`)} listLabel={T(`Shops paid before, bill ${bi + 1}`, `ร้านที่เคยจ่าย บิลที่ ${bi + 1}`)} onChange={(v) => setHeader(b, { vendor: v })} testId="xb-vendor" />
                  : <b className="xb-ro">{h.vendor || '–'}</b>}
                {live.vendor && <span className="exp-err">{errText('vendor', live.vendor)}</span>}
              </label>
              <label className="xb-cell"><span>{T('Tax ID (13 digits)', 'เลขผู้เสียภาษี (13 หลัก)')}</span>
                {hEdit ? <input className={cx('input mono', live.vendorTaxId && 'bad')} inputMode="numeric" maxLength={13} value={h.vendorTaxId} placeholder={T('Optional', 'ไม่บังคับ')} aria-label={T(`Tax ID, bill ${bi + 1}`, `เลขผู้เสียภาษี บิลที่ ${bi + 1}`)} aria-invalid={!!live.vendorTaxId}
                  onChange={(e) => setHeader(b, { vendorTaxId: e.target.value.replace(/\D/g, '') })} data-testid="xb-taxid" /> : <b className="xb-ro mono">{h.vendorTaxId || '–'}</b>}
                {live.vendorTaxId && h.vendorTaxId && <span className="exp-err">{errText('vendorTaxId', live.vendorTaxId)}</span>}
              </label>
              <label className="xb-cell"><span>{T('Receipt / invoice no.', 'เลขที่ใบเสร็จ / ใบกำกับ')}</span>
                {hEdit ? <input className={cx('input', live.referenceNo && 'bad')} maxLength={100} value={h.referenceNo} placeholder={T('Optional', 'ไม่บังคับ')} aria-label={T(`Receipt number, bill ${bi + 1}`, `เลขที่ใบเสร็จ บิลที่ ${bi + 1}`)}
                  onChange={(e) => setHeader(b, { referenceNo: e.target.value })} data-testid="xb-ref" /> : <b className="xb-ro">{h.referenceNo || '–'}</b>}
                {live.referenceNo && <span className="exp-err">{errText('referenceNo', live.referenceNo)}</span>}
              </label>
              <div className="xb-cell xb-pay"><span>{T('Paid by', 'จ่ายโดย')}</span>
                {payOn && (hEdit ? <Seg value={b.payMode} onChange={(m) => void switchPay(b, m)} label={T(`Payment, bill ${bi + 1}`, `การจ่ายเงิน บิลที่ ${bi + 1}`)}
                  options={[{ v: 'header', label: T('Whole bill', 'ทั้งบิล') }, { v: 'line', label: T('By line', 'รายบรรทัด') }]} />
                  : b.payMode === 'line' && <b className="xb-ro" data-testid="xb-pay-mode">{T('By line', 'รายบรรทัด')}</b>)}
                {b.payMode === 'line' ? <span className="xb-ro muted" data-testid="xb-pay-line">{T('Each line chooses cash or bank', 'แต่ละรายการเลือกเงินสดหรือธนาคารเอง')}</span>
                  : hEdit ? <select className="select" value={h.method} aria-label={T(`Paid by, bill ${bi + 1}`, `จ่ายโดย บิลที่ ${bi + 1}`)} onChange={(e) => setHeader(b, { method: e.target.value as PayMethod })} data-testid="xb-method">
                  {(Object.keys(METHOD_META) as PayMethod[]).map((m) => <option key={m} value={m}>{methodLabel(m)}</option>)}
                </select> : <b className="xb-ro">{methodLabel(h.method)}</b>}
              </div>
              {b.payMode === 'line' ? <div className="xb-cell"><span>{T('From', 'จ่ายจาก')}</span>
                <span className="xb-ro" data-testid="xb-pay-sum">{(() => { const sp = billPaySplit(b); return sp.length ? T(`${sp.length} account(s), see the lines`, `${sp.length} บัญชี (ดูที่แต่ละรายการ)`) : '–'; })()}</span>
              </div>
              : <label className="xb-cell"><span>{needsBank(h.method) ? T('From bank account', 'จากบัญชีธนาคาร') : h.method === 'cash' ? T('From cash wallet', 'จากกระเป๋าเงินสด') : T('From', 'จ่ายจาก')}</span>
                {hEdit && needsBank(h.method) ? (
                  <select className={cx('select', he.bank && 'bad')} value={h.bankId} data-testid="xs-bank" aria-label={T(`Bank account, bill ${bi + 1}`, `บัญชีธนาคาร บิลที่ ${bi + 1}`)} aria-invalid={!!he.bank} onChange={(e) => setHeader(b, { bankId: e.target.value })}>
                    <option value="">{T('Bank account…', 'เลือกบัญชีธนาคาร…')}</option>
                    {banks.map((x) => <option key={x.id} value={x.id}>{bankLabel(lang, x)}</option>)}
                    {h.bankId && !bankById[h.bankId] && <option value={h.bankId}>{T('(account no longer active)', '(บัญชีปิดใช้แล้ว)')}</option>}
                  </select>)
                  : hEdit && h.method === 'cash' && (cashWallets.length > 0 || !!h.walletId) ? (
                  <select className={cx('select', he.wallet && 'bad')} value={h.walletId} data-testid="xs-cash" aria-label={T(`Cash wallet, bill ${bi + 1}`, `กระเป๋าเงินสด บิลที่ ${bi + 1}`)} aria-invalid={!!he.wallet} onChange={(e) => setHeader(b, { walletId: e.target.value })}>
                    <option value="">{walletRequired ? T('Cash wallet…', 'เลือกกระเป๋าเงินสด…') : T('No wallet (cash on hand)', 'ไม่ระบุกระเป๋า (เงินสดในมือ)')}</option>
                    {cashWallets.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
                    {h.walletId && !cashById[h.walletId] && <option value={h.walletId}>{T('(wallet no longer active)', '(กระเป๋าปิดใช้แล้ว)')}</option>}
                  </select>)
                  : <b className="xb-ro">{paidFrom(h) || '–'}</b>}
                {he.bank && <span className="exp-err">{errText('bank', he.bank)}</span>}
                {he.wallet && <span className="exp-err">{errText('wallet', he.wallet)}</span>}
              </label>}
              {showAcct && <div className="xb-cell xb-acct">
                <span id={`xb-acct-${bi}`}>{T('Accounts', 'การลงบัญชี')}</span>
                {canAcct && hEdit ? <Seg value={b.mode} onChange={(m) => void switchMode(b, m)} label={T(`Accounts, bill ${bi + 1}`, `การลงบัญชี บิลที่ ${bi + 1}`)}
                  options={[{ v: 'header', label: T('Whole bill', 'ทั้งบิล') }, { v: 'line', label: T('By line', 'รายบรรทัด') }]} />
                  : <b className="xb-ro" data-testid="xb-acct-mode">{b.mode === 'header' ? T('Whole bill', 'ทั้งบิล') : T('By line', 'รายบรรทัด')}</b>}
                {b.mode === 'header' && (canAcct && hEdit
                  ? acctSelect(b.account, (v) => setRows((rs) => setBillAccount(rs, b.key, v)), T(`Account of bill ${bi + 1}`, `บัญชีของบิลที่ ${bi + 1}`), 'xb-account')
                  : <span className="xb-ro" data-testid="xb-account-ro">{acctLabel(b.account)}</span>)}
              </div>}
            </div>

            <div className="xs-grid" role="table" aria-label={T(`Lines of bill ${bi + 1}`, `รายการของบิลที่ ${bi + 1}`)}>
              <div className="xs-row xs-hrow" role="row">
                <span role="columnheader" className="xs-n">#</span>
                <span role="columnheader" className="xs-code">{T('Code', 'รหัส')}</span>
                <span role="columnheader">{T('Item (name or SKU)', 'รายการ (ชื่อหรือรหัสสินค้า)')}</span>
                <span role="columnheader">{T('Category', 'หมวดหมู่')}</span>
                {showAcct && b.mode === 'line' && <span role="columnheader">{T('Account', 'บัญชี')}</span>}
                {payLine && <span role="columnheader">{T('Paid from (cash / bank · account)', 'จ่ายจาก (เงินสด / ธนาคาร · บัญชี)')}</span>}
                {qtyOn && <span role="columnheader" className="num">{T('Qty', 'จำนวน')}</span>}
                {qtyOn && <span role="columnheader" className="num">{T('Unit price (฿)', 'ราคาต่อหน่วย')}</span>}
                <span role="columnheader" className="num">{T('Amount (฿)', 'จำนวนเงิน (บาท)')}</span>
                <span role="columnheader">{T('Notes', 'หมายเหตุ')}</span>
                <span role="columnheader" className="sr-only">{T('Actions', 'จัดการ')}</span>
              </div>
              {b.rows.map((r) => {
                const i = lineNo++;
                const e = errs[r.key] ?? {};
                const edit = isEditable(r) && busy === '';
                const dirty = isDirty(r);
                const n = parseAmount(r.amount);
                const pic = r.sku ? thumbs[r.sku] : undefined;
                if (!isEditable(r)) return (
                  <div key={r.key} className="xs-row xs-locked" role="row" data-testid="xs-row" data-rowkey={r.key}>
                    <span className="xs-n" role="cell">{i + 1}</span>
                    <span role="cell" className="xs-code mono" title={r.sku ? T('Product from the catalogue', 'สินค้าจากรายการสินค้า') : undefined}>{r.sku ?? ''}</span>
                    <span role="cell" className="xs-item"><b className="xs-lt">{pic ? <span className="xs-ico pic" aria-hidden><img src={pic} alt="" width={24} height={24} /></span> : <span className="xs-ico" aria-hidden><CatIcon name={(catById[r.categoryId] ?? r.base?.category)?.icon} size={14} /></span>}{r.description}</b><span className="xs-meta"><StatusBadge status={r.status!} />{r.expenseNo && <span className="muted">{r.expenseNo}</span>}{productTag(r.sku)}</span></span>
                    <span role="cell" className="xs-cat">{catName(lang, catById[r.categoryId] ?? r.base?.category)}</span>
                    {showAcct && b.mode === 'line' && <span role="cell" className="xs-acct muted">{takesAccount(r) ? acctLabel(r.account ?? '') : T('Product category', 'ตามหมวดสินค้า')}</span>}
                    {payLine && <span role="cell" className="xs-pay xs-pay-ro muted" data-testid="xs-pay-ro">{kindLabel(payKind(r.method))} · {splitLabel({ kind: payKind(r.method), method: r.method, id: payKind(r.method) === 'bank' ? r.bankId : r.walletId ?? '' })}</span>}
                    {qtyOn && <span role="cell" className="xs-qty num">{r.qty ? `${r.qty} ${unitOf(r.sku)}`.trim() : ''}</span>}
                    {qtyOn && <span role="cell" className="xs-price num">{r.unitPrice ? `฿${r.unitPrice}` : ''}</span>}
                    <span role="cell" className="xs-amt num"><b>{n !== null ? formatAmount(n) : r.amount}</b></span>
                    <span role="cell" className="xs-notes muted">{r.notes}</span>
                    <span role="cell" className="xs-act"><Button size="sm" variant="ghost" icon aria-label={T('Open details', 'ดูรายละเอียด')} title={T('Open details', 'ดูรายละเอียด')} onClick={() => onOpen(r.id!)}><ExternalLink size={15} /></Button></span>
                  </div>);
                return (
                  <Fragment key={r.key}>
                    <div className={cx('xs-row', dirty && 'dirty', rowErr[r.key] && 'failed')} role="row" data-testid="xs-row" data-rowkey={r.key}>
                      <span className="xs-n" role="cell" title={dirty ? T('Not saved yet', 'ยังไม่บันทึก') : undefined}>{dirty ? <i className="xs-dot" role="img" aria-label={T('Not saved yet', 'ยังไม่บันทึก')} /> : i + 1}</span>
                      <span role="cell" className="xs-code mono" title={r.sku ? T('Product from the catalogue', 'สินค้าจากรายการสินค้า') : undefined}>{r.sku ?? ''}</span>
                      <span role="cell" className="xs-item">
                        <ItemBox inputRef={(el) => { itemRefs.current[r.key] = el; }} value={r.description} options={options} icon={catById[r.categoryId]?.icon} img={pic} invalid={!!e.description} readOnly={!edit}
                          placeholder={T('Type a name or SKU, e.g. Coffee, FG-000001…', 'พิมพ์ชื่อหรือรหัส เช่น กาแฟ, FG-000001…')} label={T(`Expense item, row ${i + 1}`, `รายการ แถว ${i + 1}`)} listLabel={T(`Suggestions for the item, row ${i + 1}`, `รายการแนะนำ แถว ${i + 1}`)} onChange={(text) => typeItem(r, text)} />
                        {e.description && <span className="exp-err">{errText('description', e.description)}</span>}
                        {(r.status === 'rejected' || r.id || r.sku) && <span className="xs-meta">{r.status && <StatusBadge status={r.status} />}{r.status === 'rejected' && r.base?.reject_reason && <span className="muted">{r.base.reject_reason}</span>}{productTag(r.sku)}</span>}
                      </span>
                      <span role="cell" className="xs-cat">
                        <select className={cx('select', e.category && 'bad')} value={r.categoryId} disabled={!edit} aria-label={T(`Category, row ${i + 1}`, `หมวดหมู่ แถว ${i + 1}`)} aria-invalid={!!e.category}
                          onChange={(ev) => { const categoryId = ev.target.value; patch(r.key, (x) => ({ ...x, categoryId, auto: false, taxCopied: false, account: !takesAccount({ categoryId }) ? '' : b.mode === 'header' ? b.account : x.account })); clearErr(r.key, 'category'); }}>
                          <option value="">{T('Category…', 'เลือกหมวด…')}</option>
                          {active.map((c) => <option key={c.id} value={c.id}>{catName(lang, c)}</option>)}
                          {r.categoryId && !catById[r.categoryId]?.active && <option value={r.categoryId}>{catName(lang, catById[r.categoryId] ?? r.base?.category)} ({T('closed', 'ปิดใช้')})</option>}
                        </select>
                        {e.category && <span className="exp-err">{errText('category', e.category)}</span>}
                      </span>
                      {showAcct && b.mode === 'line' && <span role="cell" className="xs-acct">
                        {!takesAccount(r) ? <span className="muted xs-acct-ro">{T('Product category', 'ตามหมวดสินค้า')}</span>
                          : canAcct ? acctSelect(r.account ?? '', (v) => patch(r.key, { account: v, acctMode: 'line' }), T(`Account, row ${i + 1}`, `บัญชี แถว ${i + 1}`), 'xs-account', !edit)
                          : <span className="muted xs-acct-ro">{acctLabel(r.account ?? '')}</span>}
                      </span>}
                      {payLine && <span role="cell" className="xs-pay" data-testid="xs-pay">
                        <span className="xs-pay-pair">
                          <select className="select xs-pay-kind" value={payKind(r.method)} disabled={!edit} aria-label={T(`Paid with, row ${i + 1}`, `ประเภทการจ่าย แถว ${i + 1}`)} data-testid="xs-pay-kind"
                            onChange={(ev) => { const k = ev.target.value as 'cash' | 'bank'; setPay(r, k, k === 'cash' ? (r.method === 'cash' ? r.walletId ?? '' : defaultWallet) : (needsBank(r.method) ? r.bankId : defaultBank)); }}>
                            <option value="cash">{T('Cash', 'เงินสด')}</option>
                            <option value="bank">{T('Bank', 'ธนาคาร')}</option>
                            {r.method === 'card' && <option value="card" disabled>{T('Card', 'บัตร')}</option>}
                          </select>
                          {r.method === 'cash' ? (
                            <select className={cx('select xs-pay-acct', e.wallet && 'bad')} value={r.walletId ?? ''} disabled={!edit} aria-label={T(`Cash wallet, row ${i + 1}`, `กระเป๋าเงินสด แถว ${i + 1}`)} aria-invalid={!!e.wallet} data-testid="xs-pay-cash"
                              onChange={(ev) => setPay(r, 'cash', ev.target.value)}>
                              <option value="">{walletRequired ? T('Cash wallet…', 'เลือกกระเป๋าเงินสด…') : T('No wallet (cash on hand)', 'ไม่ระบุกระเป๋า (เงินสดในมือ)')}</option>
                              {cashWallets.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
                              {r.walletId && !cashById[r.walletId] && <option value={r.walletId}>{T('(wallet no longer active)', '(กระเป๋าปิดใช้แล้ว)')}</option>}
                            </select>)
                          : needsBank(r.method) ? (
                            <select className={cx('select xs-pay-acct', e.bank && 'bad')} value={r.bankId} disabled={!edit} aria-label={T(`Bank account, row ${i + 1}`, `บัญชีธนาคาร แถว ${i + 1}`)} aria-invalid={!!e.bank} data-testid="xs-pay-bank"
                              onChange={(ev) => setPay(r, 'bank', ev.target.value)}>
                              <option value="">{T('Bank account…', 'เลือกบัญชีธนาคาร…')}</option>
                              {banks.map((x) => <option key={x.id} value={x.id}>{bankLabel(lang, x)}</option>)}
                              {r.bankId && !bankById[r.bankId] && <option value={r.bankId}>{T('(account no longer active)', '(บัญชีปิดใช้แล้ว)')}</option>}
                            </select>)
                          : <span className="muted xs-acct-ro">–</span>}
                        </span>
                        {e.wallet && <span className="exp-err">{errText('wallet', e.wallet)}</span>}
                        {e.bank && <span className="exp-err">{errText('bank', e.bank)}</span>}
                      </span>}
                      {qtyOn && <span role="cell" className="xs-qty">
                        <span className="xs-unit">
                          <input className={cx('input num', e.qty && 'bad')} inputMode="decimal" autoComplete="off" placeholder="–" readOnly={!edit} aria-label={T(`Quantity, row ${i + 1}`, `จำนวน แถว ${i + 1}`)} aria-invalid={!!e.qty}
                            value={r.qty ?? ''} onChange={(ev) => typeQty(r, 'qty', ev.target.value)} onBlur={() => { const q = parseQty(r.qty ?? ''); if (q !== null && r.qty !== formatQty(q)) patch(r.key, { qty: formatQty(q) }); }} />
                          {unitOf(r.sku) && <small className="muted">{unitOf(r.sku)}</small>}
                        </span>
                        {e.qty && <span className="exp-err">{errText('qty', e.qty)}</span>}
                      </span>}
                      {qtyOn && <span role="cell" className="xs-price">
                        <span className={cx('xs-money', e.unitPrice && 'bad')}><i aria-hidden>฿</i>
                          <input className="input num" inputMode="decimal" autoComplete="off" placeholder="–" readOnly={!edit} aria-label={T(`Unit price, row ${i + 1}`, `ราคาต่อหน่วย แถว ${i + 1}`)} aria-invalid={!!e.unitPrice}
                            value={r.unitPrice ?? ''} onChange={(ev) => typeQty(r, 'unitPrice', ev.target.value)} onBlur={() => { const p = parsePrice(r.unitPrice ?? ''); if (p !== null && r.unitPrice !== formatPrice(p)) patch(r.key, { unitPrice: formatPrice(p) }); }} onKeyDown={onEnter(r.key)} />
                        </span>
                        {e.unitPrice && <span className="exp-err">{errText('unitPrice', e.unitPrice)}</span>}
                      </span>}
                      <span role="cell" className="xs-amt">
                        <span className={cx('xs-money', e.amount && 'bad', qtyOn && qtyAmount(r) !== null && 'calc')} title={qtyOn && qtyAmount(r) !== null ? T('Quantity × unit price', 'จำนวน × ราคาต่อหน่วย') : undefined}>
                          <i aria-hidden>฿</i>
                          <input className="input num" inputMode="decimal" autoComplete="off" placeholder="0.00" readOnly={!edit || (qtyOn && qtyAmount(r) !== null)} aria-label={T(`Amount, row ${i + 1}`, `จำนวนเงิน แถว ${i + 1}`)} aria-invalid={!!e.amount}
                            value={r.amount} onBlur={() => { if (n !== null && r.amount !== formatAmount(n)) patch(r.key, { amount: formatAmount(n) }); }}
                            onChange={(ev) => { patch(r.key, { amount: ev.target.value.replace(/[^0-9.,]/g, '') }); clearErr(r.key, 'amount'); }} onKeyDown={onEnter(r.key)} />
                        </span>
                        {e.amount && <span className="exp-err">{errText('amount', e.amount)}</span>}
                      </span>
                      <span role="cell" className="xs-notes">
                        <input className={cx('input', e.notes && 'bad')} value={r.notes} maxLength={1000} readOnly={!edit} placeholder={T('Optional', 'ไม่บังคับ')} aria-label={T(`Notes, row ${i + 1}`, `หมายเหตุ แถว ${i + 1}`)}
                          onChange={(ev) => { patch(r.key, { notes: ev.target.value }); clearErr(r.key, 'notes'); }} onKeyDown={onEnter(r.key)} />
                      </span>
                      <span role="cell" className="xs-act">
                        {r.id && <Button size="sm" variant="ghost" icon aria-label={T('Open details (receipts, VAT)', 'ดูรายละเอียด (ใบเสร็จ, VAT)')} title={T('Open details (receipts, VAT)', 'ดูรายละเอียด (ใบเสร็จ, VAT)')} onClick={() => onOpen(r.id!)}><ExternalLink size={15} /></Button>}
                        {!(r.id === null && isBlank(r) && (rows.length === 1 || (b.count > 0 && b.rows[b.rows.length - 1].key === r.key))) && <Button size="sm" variant="ghost" icon aria-label={T(`Delete row ${i + 1}`, `ลบแถว ${i + 1}`)} title={T('Delete row', 'ลบแถว')} onClick={() => void removeRow(r)}><Trash2 size={15} /></Button>}
                      </span>
                    </div>
                    {rowErr[r.key] && <div className="xs-rowerr exp-err" role="alert">{T('Not saved', 'ยังไม่ได้บันทึก')}: {rowErr[r.key]}</div>}
                  </Fragment>);
              })}
            </div>
            {payLine && (() => { const sp = billPaySplit(b); return sp.length > 0 && (
              <div className="xb-split" data-testid="xb-split" aria-label={T(`Money per account, bill ${bi + 1}`, `ยอดแยกตามบัญชีที่จ่าย บิลที่ ${bi + 1}`)}>
                <span className="muted">{T('Paid from:', 'ยอดแยกตามบัญชีที่จ่าย:')}</span>
                {sp.map((p) => <span key={p.key} className="xb-split-i" data-testid="xb-split-item"><b>{splitLabel(p)}</b> <span className="muted">({kindLabel(p.kind)}, {T(`${p.n} line(s)`, `${p.n} รายการ`)})</span> <b className="num">฿{formatAmount(p.total)}</b></span>)}
              </div>); })()}
            {!b.locked && <div className="xb-foot"><Button size="sm" onClick={() => addLine(b)} data-testid="xb-add-line"><Plus size={14} />{' '}{T('Add a line to this bill', 'เพิ่มรายการในบิลนี้')}</Button><span className="muted xb-f8"><kbd>F8</kbd> {T('copies the line above', 'คัดลอกรายการด้านบน')}</span></div>}
          </section>);
      })}

      {rows && (
        <div className="xs-bar">
          <Button onClick={addBill} data-testid="xb-add-bill"><FilePlus2 size={16} />{' '}{T('New bill', 'บิลใหม่')}</Button>
          <Button onClick={() => setCopying(true)} data-testid="xb-copy"><Copy size={16} />{' '}{T('Get lines from an earlier bill', 'ดึงรายการจากบิลเก่า')}</Button>
          <span className="xs-bar-sum">
            <span>{T(`${totals.count} item(s)`, `${totals.count} รายการ`)}</span><b>฿{formatAmount(totals.total)}</b>
            {totals.unsaved > 0 && <Badge tone="warn" dot>{T(`${totals.unsaved} not saved`, `ยังไม่บันทึก ${totals.unsaved}`)}</Badge>}
          </span>
          <span className="xs-bar-act">
            <Button variant="primary" data-testid="xs-save" onClick={() => { void save().then((ok) => { if (ok && totals.unsaved === 0) toast('info', T('Everything on this day is already saved', 'บันทึกครบทุกรายการแล้ว')); }); }}>
              {busy === 'save' ? T('Saving…', 'กำลังบันทึก…') : totals.unsaved > 0 ? T(`Save ${totals.unsaved} expense(s)`, `บันทึก ${totals.unsaved} รายการ`) : T('Save expenses', 'บันทึกรายการ')}
            </Button>
          </span>
        </div>)}

      <div className="xs-foot muted">
        <span className="xs-keys">{T('One bill per receipt: the header (shop, receipt no., how it was paid) is shared by its lines · Enter in Amount or Notes goes to the next line · F8 copies the line above · Ctrl+S saves · Saved lines are drafts until they are posted.', 'หนึ่งบิลต่อหนึ่งใบเสร็จ: หัวบิล (ร้าน เลขที่ใบเสร็จ วิธีจ่าย) ใช้ร่วมกันทุกรายการในบิล · กด Enter ที่ช่องจำนวนเงินหรือหมายเหตุเพื่อไปรายการถัดไป · F8 คัดลอกรายการด้านบน · Ctrl+S บันทึก · รายการที่บันทึกเป็นแบบร่างจนกว่าจะลงบัญชี')}</span>
        <button type="button" className="exp-more" onClick={() => setFull(true)}><FileText size={15} />{' '}{T('Detailed entry (receipt photo, VAT, vendor)', 'บันทึกแบบละเอียด (ถ่ายใบเสร็จ, VAT, ร้านค้า)')}</button>
      </div>
      {full && <Modal title={T('New expense (detailed)', 'บันทึกรายจ่ายแบบละเอียด')} size="lg" onClose={() => setFull(false)}>
        <ExpenseForm defaultDate={day} onDone={() => { setFull(false); onChanged(); loadHistory(); }} />
      </Modal>}
      {copying && <CopyBill bills={past} onPick={takeCopy} onClose={() => setCopying(false)} lang={lang} methodLabel={methodLabel} catLabel={(id) => catName(lang, catById[id])} thumbs={thumbs} />}
    </div>
  );
}

/** "Get lines from an earlier bill": the person's earlier bills, searchable by shop, receipt number or item; choosing one copies its lines. */
function CopyBill({ bills, onPick, onClose, lang, methodLabel, catLabel, thumbs }: {
  bills: PastBill[]; onPick: (b: PastBill) => void; onClose: () => void; lang: string; methodLabel: (m: PayMethod) => string; catLabel: (id: string) => string; thumbs: Record<string, string>;
}) {
  const T = useT();
  const [q, setQ] = useState('');
  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const shown = bills.filter((b) => { const hay = `${b.header.vendor} ${b.header.referenceNo} ${b.header.vendorTaxId} ${b.lines.map((l) => `${l.description} ${l.sku ?? ''}`).join(' ')}`.toLowerCase(); return words.every((w) => hay.includes(w)); }).slice(0, 40);
  return (
    <Modal title={T('Get lines from an earlier bill', 'ดึงรายการจากบิลเก่า')} desc={T('The lines are copied into a new bill for this day. Check the amounts before saving.', 'รายการจะถูกคัดลอกมาเป็นบิลใหม่ของวันนี้ ตรวจจำนวนเงินก่อนบันทึก')} size="lg" onClose={onClose}>
      <div className="col" data-testid="xb-copy-list">
        <div className="input-icon"><Search aria-hidden /><input className="input" value={q} onChange={(e) => setQ(e.target.value)} placeholder={T('Search a shop, receipt no., item or SKU', 'ค้นหาร้าน เลขที่ใบเสร็จ รายการ หรือรหัสสินค้า')} aria-label={T('Search earlier bills', 'ค้นหาบิลเก่า')} autoFocus /></div>
        {!bills.length ? <div className="muted">{T('No earlier bill yet: saved expenses of other days show here.', 'ยังไม่มีบิลเก่า รายจ่ายที่บันทึกในวันอื่นจะแสดงที่นี่')}</div>
          : !shown.length ? <div className="muted">{T('No bill matches the search', 'ไม่พบบิลที่ตรงกับคำค้น')}</div> : (
          <ul className="xb-past">{shown.map((b) => (
            <li key={b.key}>
              <div className="grow">
                <div className="xb-past-h"><b>{b.header.vendor || T('No shop name', 'ไม่ระบุร้าน')}</b><span className="muted">{dateLabel(b.day, lang, true)}{b.header.referenceNo ? ` · ${b.header.referenceNo}` : ''} · {b.mixed ? T('several accounts', 'หลายบัญชี') : methodLabel(b.header.method)}</span></div>
                <div className="xb-past-l">{b.lines.slice(0, 4).map((l, i) => <span key={i} className="xb-chipline">{l.sku && thumbs[l.sku] ? <img src={thumbs[l.sku]} alt="" width={18} height={18} /> : null}{l.description} <span className="muted">฿{formatAmount(l.amount)}{l.categoryId ? ` · ${catLabel(l.categoryId)}` : ''}</span></span>)}{b.lines.length > 4 && <span className="muted">+{b.lines.length - 4}</span>}</div>
              </div>
              <div className="xb-past-r"><b>฿{formatAmount(b.total)}</b><Button size="sm" variant="primary" onClick={() => onPick(b)}>{T(`Use these ${b.lines.length} line(s)`, `ใช้ ${b.lines.length} รายการนี้`)}</Button></div>
            </li>))}
          </ul>)}
      </div>
    </Modal>
  );
}

/** "Thursday 26/11/2026" / "วันพฤหัสบดี 26/11/2026" (short: "26/11"): the one date format of the app, with the weekday */
export function dateLabel(day: string, lang: string, short = false): string {
  const [y, m, d] = day.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  if (short) return fmtDayMonth(day);
  return `${dt.toLocaleDateString(lang === 'th' ? 'th-TH' : 'en-GB', { weekday: 'long' })} ${fmtDate(day)}`;
}
