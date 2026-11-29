// Financial accounts (bank accounts, QR payment methods, cash wallets): the pure rules behind the page. Nothing here reads or
// writes the database: the chart of accounts comes from this device's ledger (DB.accounts and the posting roles), the accounts
// from Supabase. The rules decide whether a chart-of-accounts code suits an account and what to recommend, never pick one silently.
import type { Account, DB } from '../domain/types';
import { roleCode } from '../domain/accounting';

export type FaKind = 'bank' | 'qr' | 'cash';
export type FitLevel = 'good' | 'warn' | 'bad';
export interface Fit { level: FitLevel; en: string; th: string }
export interface Bi { en: string; th: string }

/** The accounts of the chart that may be picked at all: posting accounts that are switched on. Cash & bank accounts first. */
export function coaChoices(accounts: Account[]): Account[] {
  return accounts.filter((a) => a.posting && a.active)
    .sort((a, b) => Number(b.fsLine === 'cash') - Number(a.fsLine === 'cash') || Number(b.type === 'asset') - Number(a.type === 'asset') || a.code.localeCompare(b.code));
}

/** Does this chart-of-accounts code suit a bank account / a cash wallet? 'bad' blocks saving, 'warn' asks the user to be sure. */
export function coaFit(db: Pick<DB, 'accounts' | 'postingMap'>, code: string | null | undefined, kind: 'bank' | 'cash'): Fit {
  if (!code) return { level: 'bad', en: 'Choose the ledger account.', th: 'กรุณาเลือกบัญชีในผังบัญชี' };
  const a = db.accounts.find((x) => x.code === code);
  if (!a) return { level: 'bad', en: `Code ${code} is not in the chart of accounts on this device.`, th: `ไม่พบรหัส ${code} ในผังบัญชีของเครื่องนี้` };
  if (!a.posting) return { level: 'bad', en: 'This is a heading: choose an account under it.', th: 'บัญชีนี้เป็นบัญชีหัวข้อ กรุณาเลือกบัญชีย่อยที่ลงรายการได้' };
  if (!a.active) return { level: 'bad', en: 'This account is switched off in the chart of accounts.', th: 'บัญชีนี้ถูกปิดใช้งานในผังบัญชี' };
  if (a.type !== 'asset') {
    const what: Bi = a.type === 'revenue' ? { en: 'an income account', th: 'บัญชีรายได้' } : a.type === 'expense' ? { en: 'an expense account', th: 'บัญชีค่าใช้จ่าย' }
      : a.type === 'liability' ? { en: 'a liability (money owed)', th: 'บัญชีหนี้สิน' } : { en: 'an equity account', th: 'บัญชีส่วนของเจ้าของ' };
    return { level: 'bad', en: `This is ${what.en}. Money held in a bank or a wallet is an asset: choose a Cash & bank account.`, th: `บัญชีนี้เป็น${what.th} เงินที่อยู่ในธนาคารหรือกระเป๋าเงินสดเป็นสินทรัพย์ กรุณาเลือกบัญชีในหมวดเงินสดและธนาคาร` };
  }
  if (a.fsLine !== 'cash') return { level: 'warn', en: 'This asset is not in Cash & bank (it could be a receivable or stock). Use it only if your accountant says so.', th: 'สินทรัพย์นี้ไม่อยู่ในหมวดเงินสดและธนาคาร (อาจเป็นลูกหนี้หรือสินค้า) ใช้เฉพาะเมื่อผู้ทำบัญชียืนยัน' };
  const cash = roleCode(db as DB, 'cash'), bank = roleCode(db as DB, 'bank');
  if (kind === 'bank' && code === cash && cash !== bank) return { level: 'warn', en: 'This is the ledger\'s cash-on-hand account. A bank account usually has a bank deposit account.', th: 'บัญชีนี้คือบัญชีเงินสดในมือของสมุดบัญชี บัญชีธนาคารควรใช้บัญชีเงินฝากธนาคาร' };
  if (kind === 'cash' && code === bank && cash !== bank) return { level: 'warn', en: 'This is the ledger\'s bank account. A cash wallet usually has a cash account.', th: 'บัญชีนี้คือบัญชีธนาคารของสมุดบัญชี กระเป๋าเงินสดควรใช้บัญชีเงินสด' };
  return { level: 'good', en: 'A Cash & bank asset account: suitable.', th: 'บัญชีสินทรัพย์หมวดเงินสดและธนาคาร เหมาะสม' };
}

/** The code to suggest: the ledger's own posting role (bank → "Bank – operating", cash → "Cash on hand"), only when it fits. */
export function recommendedCoa(db: Pick<DB, 'accounts' | 'postingMap'>, kind: 'bank' | 'cash'): Account | undefined {
  const code = roleCode(db as DB, kind);
  const a = code ? db.accounts.find((x) => x.code === code) : undefined;
  return a && coaFit(db, a.code, kind).level === 'good' ? a : undefined;
}

/** The ledger account a bank account really posts to: its own code, else the ledger's bank role (what finance_gl_queue rows use). */
export function effectiveBankCoa(db: Pick<DB, 'postingMap'>, code: string | null | undefined): { code: string | undefined; viaDefault: boolean } {
  return code ? { code, viaDefault: false } : { code: roleCode(db as DB, 'bank'), viaDefault: true };
}

/** ••6251 */
export const maskAccountNo = (no: string | null | undefined) => { const d = (no ?? '').replace(/\D/g, ''); return d.length > 4 ? `••${d.slice(-4)}` : d; };

/** Codes used by more than one financial account: allowed (their money is added up in that ledger account) but worth a warning. */
export function sharedCoa(rows: { key: string; name: string; code: string | undefined }[]): Map<string, string[]> {
  const by = new Map<string, string[]>();
  for (const r of rows) if (r.code) by.set(r.code, [...(by.get(r.code) ?? []), r.name]);
  for (const [k, v] of by) if (v.length < 2) by.delete(k);
  return by;
}

/** A short code from a name ("Delivery cash" → DELIVERY), unique against the codes in use. Thai-only names give CASH1, CASH2… */
export function suggestCode(name: string, taken: string[], fallback = 'CASH'): string {
  const used = new Set(taken.map((t) => t.toUpperCase()));
  const word = name.normalize('NFKD').toUpperCase().replace(/[^A-Z0-9 ]/g, ' ').trim().split(/\s+/).filter(Boolean);
  let base = word.length ? (word.length === 1 ? word[0] : word.map((w) => w.slice(0, 4)).join('_')).slice(0, 10) : '';
  const fromFallback = base.length < 2;   // no usable letters (a Thai-only name): always numbered, CASH1, CASH2…
  if (fromFallback) base = fallback;
  if (!used.has(base) && !fromFallback) return base;
  for (let i = 1; i < 100; i++) { const c = `${base.slice(0, 10)}${i}`; if (!used.has(c)) return c; }
  return `${fallback}${Date.now() % 1000}`;
}

/** Thai banks for the "bank" pick list: code, Thai and English names (the code matches the colours used for the badge). */
export const THAI_BANKS: { code: string; th: string; en: string }[] = [
  { code: 'SCB', th: 'ธนาคารไทยพาณิชย์', en: 'Siam Commercial Bank' }, { code: 'KBANK', th: 'ธนาคารกสิกรไทย', en: 'Kasikornbank' },
  { code: 'BBL', th: 'ธนาคารกรุงเทพ', en: 'Bangkok Bank' }, { code: 'KTB', th: 'ธนาคารกรุงไทย', en: 'Krungthai Bank' },
  { code: 'BAY', th: 'ธนาคารกรุงศรีอยุธยา', en: 'Bank of Ayudhya (Krungsri)' }, { code: 'TTB', th: 'ธนาคารทหารไทยธนชาต', en: 'TMBThanachart Bank' },
  { code: 'GSB', th: 'ธนาคารออมสิน', en: 'Government Savings Bank' }, { code: 'BAAC', th: 'ธนาคารเพื่อการเกษตรและสหกรณ์การเกษตร', en: 'BAAC' },
  { code: 'KKP', th: 'ธนาคารเกียรตินาคินภัทร', en: 'Kiatnakin Phatra Bank' }, { code: 'CIMBT', th: 'ธนาคารซีไอเอ็มบี ไทย', en: 'CIMB Thai' },
  { code: 'UOB', th: 'ธนาคารยูโอบี', en: 'UOB Thailand' }, { code: 'LHB', th: 'ธนาคารแลนด์ แอนด์ เฮ้าส์', en: 'Land and Houses Bank' },
];

export interface FaSummary { active: number; banks: number; qr: number; cash: number; visible: number }
/** Counts for the cards at the top: from the records as loaded, nothing assumed. "Visible" = what a customer is offered now. */
export function faSummary(banks: { active: boolean; show_to_customers?: boolean }[], qrs: { active: boolean; is_default: boolean }[], wallets: { active: boolean }[]): FaSummary {
  const shownBank = (b: { active: boolean; show_to_customers?: boolean }) => b.active && (b.show_to_customers ?? true);
  return {
    active: banks.filter((b) => b.active).length + qrs.filter((q) => q.active).length + wallets.filter((w) => w.active).length,
    banks: banks.length, qr: qrs.length, cash: wallets.length,
    visible: banks.filter(shownBank).length + qrs.filter((q) => q.active && q.is_default).length,
  };
}

/** New sort orders after moving one row up or down within its list: 10, 20, 30… Only rows whose order changes are returned. */
export function reorder<T extends { id: string; sort_order: number }>(rows: T[], id: string, dir: -1 | 1): { id: string; sort_order: number }[] {
  const list = [...rows].sort((a, b) => a.sort_order - b.sort_order);
  const i = list.findIndex((r) => r.id === id), j = i + dir;
  if (i < 0 || j < 0 || j >= list.length) return [];
  [list[i], list[j]] = [list[j], list[i]];
  return list.map((r, k) => ({ id: r.id, sort_order: (k + 1) * 10, was: r.sort_order })).filter((r) => r.sort_order !== r.was).map(({ id: x, sort_order }) => ({ id: x, sort_order }));
}
