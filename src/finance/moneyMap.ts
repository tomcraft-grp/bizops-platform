// Money map (เส้นทางเงิน): where the money of a product goes in the chart of accounts, and how each bank account / cash wallet gets its own
// ledger account. Pure rules: nothing here reads or writes the database or the device ledger.
//
// The product side is the SAME for every bank account: a product posts to the ledger's posting roles (Accounting setup → Transaction
// mapping), chosen by the product's kind (goods for resale / finished goods → inventory goods 1210, materials and packaging → 1200).
// Only the money side differs: a sale is debited to the bank account the customer chose to pay into (that account's own ledger code),
// cash to the wallet, a credit sale to receivables. So the owner maps products once, and gives each bank account its own code.
import type { Account, DB, ProductKind } from '../domain/types';
import { invAccount, roleCode } from '../domain/accounting';
import { effectiveBankCoa, maskAccountNo } from './accountRules';

export interface Bi { en: string; th: string }
export interface Resolved { role?: string; code?: string; account?: Account; problem?: Bi }

/** The account a posting role points to today, and what is wrong with it if it cannot take postings (it would block the posting). */
export function resolveRole(db: Pick<DB, 'accounts' | 'postingMap'>, role: string, iso?: string): Resolved {
  const code = roleCode(db as DB, role, iso);
  if (!code) return { role, problem: { en: 'Not mapped: postings stop until it is mapped in Accounting setup.', th: 'ยังไม่ได้ผูก ระบบจะหยุดลงบัญชีจนกว่าจะผูกที่ ตั้งค่าบัญชี' } };
  return { role, ...checkCode(db, code) };
}
/** The same checks for a code given directly (a bank account's own ledger code). */
export function checkCode(db: Pick<DB, 'accounts'>, code: string): Resolved {
  const account = db.accounts.find((a) => a.code === code);
  if (!account) return { code, problem: { en: `Code ${code} is not in the chart of accounts on this device.`, th: `ไม่พบรหัส ${code} ในผังบัญชีของเครื่องนี้` } };
  if (!account.posting) return { code, account, problem: { en: 'A heading: it cannot take postings.', th: 'เป็นบัญชีหัวข้อ ลงรายการไม่ได้' } };
  if (!account.active) return { code, account, problem: { en: 'Switched off in the chart of accounts.', th: 'ถูกปิดใช้งานในผังบัญชี' } };
  return { code, account };
}

// ------------------------------------------------------------------------------------------------ the product side
/** `money`: this line is the bank account / wallet the money moves through (who pays where), shown as a list instead of one account. */
export interface MapLine { side: 'dr' | 'cr'; label: Bi; r?: Resolved; money?: 'in' | 'out'; note?: Bi }
export interface MapStep { key: 'buy' | 'pay' | 'sell' | 'cost'; title: Bi; when: Bi; lines: MapLine[] }

const L = (en: string, th: string): Bi => ({ en, th });

/** The entries a product of this kind produces, step by step, with today's accounts. Menu items (recipes) are not bought: their materials are. */
export function productMoneyMap(db: Pick<DB, 'accounts' | 'postingMap'>, kind: ProductKind, iso?: string): MapStep[] {
  const r = (role: string) => resolveRole(db, role, iso);
  const recipe = kind === 'menu';
  const inv = recipe ? 'inv_materials' : invAccount(kind);
  const invLabel = inv === 'inv_materials' ? L('Inventory – raw materials & packaging', 'สินค้าคงเหลือ – วัตถุดิบและบรรจุภัณฑ์') : L('Inventory – goods for sale', 'สินค้าคงเหลือ – สินค้าสำเร็จรูป/ซื้อมาขาย');
  const steps: MapStep[] = [];
  if (!recipe) {
    steps.push({ key: 'buy', title: L('Buy it in', 'ซื้อเข้า'), when: L('Goods received from a supplier (Purchasing), or bought as a daily expense', 'รับสินค้าจากผู้ขาย (การจัดซื้อ) หรือซื้อเป็นค่าใช้จ่ายรายวัน'),
      lines: [
        { side: 'dr', label: invLabel, r: r(inv), note: L('The goods become stock at their cost (before VAT).', 'สินค้าเข้าสต็อกตามต้นทุน (ก่อน VAT)') },
        { side: 'dr', label: L('Input VAT', 'ภาษีซื้อ'), r: r('input_vat'), note: L('Only when the supplier charges VAT.', 'เฉพาะเมื่อผู้ขายคิด VAT') },
        { side: 'cr', label: L('Accounts payable – suppliers', 'เจ้าหนี้การค้า'), r: r('ap'), note: L('Bought on credit. A daily expense paid on the spot credits the bank account or wallet it was paid from instead.', 'ซื้อเชื่อ ถ้าซื้อเป็นค่าใช้จ่ายรายวันและจ่ายทันที จะเครดิตบัญชีธนาคาร/กระเป๋าเงินสดที่จ่ายแทน') },
      ] });
    steps.push({ key: 'pay', title: L('Pay the supplier', 'จ่ายเงินผู้ขาย'), when: L('Supplier payment (Purchasing → Payables)', 'จ่ายชำระเจ้าหนี้ (การจัดซื้อ → เจ้าหนี้)'),
      lines: [
        { side: 'dr', label: L('Accounts payable – suppliers', 'เจ้าหนี้การค้า'), r: r('ap') },
        { side: 'cr', label: L('The account you pay from', 'บัญชีที่จ่ายเงินออก'), money: 'out' },
      ] });
  }
  steps.push({ key: 'sell', title: L('Sell it', 'ขาย'), when: L('A sale on any channel, and the customer\'s payment', 'ขายผ่านทุกช่องทาง และลูกค้าชำระเงิน'),
    lines: [
      { side: 'dr', label: L('The account the customer pays into', 'บัญชีที่ลูกค้าเลือกชำระเข้า'), money: 'in', note: L('A credit sale goes to customer receivables first; marketplace sales to platform receivables until the platform pays out.', 'ขายเชื่อลงลูกหนี้การค้าก่อน ขายผ่านมาร์เก็ตเพลสลงลูกหนี้แพลตฟอร์มจนกว่าแพลตฟอร์มโอนเงิน') },
      { side: 'dr', label: L('Sales discounts', 'ส่วนลดการขาย'), r: r('sales_discount'), note: L('Only when a discount is given.', 'เฉพาะเมื่อให้ส่วนลด') },
      { side: 'cr', label: L('Sales revenue', 'รายได้จากการขาย'), r: r('sales'), note: L('The price before VAT.', 'ราคาก่อน VAT') },
      { side: 'cr', label: L('Output VAT', 'ภาษีขาย'), r: r('output_vat') },
    ] });
  steps.push({ key: 'cost', title: L('Cost of the sale', 'ต้นทุนขาย'), when: L('At the same time as the sale: the stock leaves at its average cost', 'พร้อมกับการขาย สินค้าออกจากสต็อกตามต้นทุนเฉลี่ย'),
    lines: [
      { side: 'dr', label: L('Cost of goods sold', 'ต้นทุนสินค้าที่ขาย'), r: r('cogs') },
      { side: 'cr', label: invLabel, r: r(inv), note: recipe ? L('A recipe uses up its materials.', 'สินค้าสูตรตัดวัตถุดิบตามสูตร') : undefined },
      ...(recipe ? [{ side: 'cr' as const, label: L('Labour & overhead absorbed', 'ค่าแรงและค่าโสหุ้ยที่ปันส่วนเข้าต้นทุน'), r: r('conversion_absorbed'), note: L('Only when the recipe has labour or overhead.', 'เฉพาะเมื่อสูตรมีค่าแรงหรือค่าโสหุ้ย') }] : []),
    ] });
  return steps;
}

/** The three codes worth showing in one line when a product is created: bought into, sold to, cost to. */
export function productCodes(db: Pick<DB, 'accounts' | 'postingMap'>, kind: ProductKind): { stock?: string; sales?: string; cogs?: string; outputVat?: string } {
  const inv = kind === 'menu' ? 'inv_materials' : invAccount(kind);
  return { stock: roleCode(db as DB, inv), sales: roleCode(db as DB, 'sales'), cogs: roleCode(db as DB, 'cogs'), outputVat: roleCode(db as DB, 'output_vat') };
}

// ------------------------------------------------------------------------------------------------ the money side
export interface BankLike { id: string; code: string; account_no: string; gl_account_code: string | null; active: boolean; sort_order?: number; display_name?: string | null; bank_name_th?: string }
export interface WalletLike { id: string; code: string; name: string; gl_account_code: string; active: boolean; sort_order?: number }
export interface MoneyRow { kind: 'bank' | 'cash'; id: string; label: string; code?: string; viaDefault: boolean; r: Resolved; sharedWith: string[] }

export const bankLabel = (b: BankLike) => `${b.code} ${maskAccountNo(b.account_no)}`.trim();

/** Every active bank account and cash wallet with the ledger account its money really posts to, and who else shares that account. */
export function moneyRows(db: Pick<DB, 'accounts' | 'postingMap'>, banks: BankLike[], wallets: WalletLike[]): MoneyRow[] {
  const rows: MoneyRow[] = [];
  for (const b of [...banks].filter((x) => x.active).sort(byOrder)) {
    const eff = effectiveBankCoa(db, b.gl_account_code);
    rows.push({ kind: 'bank', id: b.id, label: bankLabel(b), code: eff.code, viaDefault: eff.viaDefault, r: eff.code ? checkCode(db, eff.code) : resolveRole(db, 'bank'), sharedWith: [] });
  }
  for (const w of [...wallets].filter((x) => x.active).sort(byOrder)) rows.push({ kind: 'cash', id: w.id, label: w.name, code: w.gl_account_code, viaDefault: false, r: checkCode(db, w.gl_account_code), sharedWith: [] });
  for (const row of rows) row.sharedWith = rows.filter((o) => o !== row && o.code && o.code === row.code).map((o) => o.label);
  return rows;
}
const byOrder = (a: { sort_order?: number; code: string }, b: { sort_order?: number; code: string }) => (a.sort_order ?? 100) - (b.sort_order ?? 100) || a.code.localeCompare(b.code);

// ------------------------------------------------------------------------------------------------ one ledger account per bank account / wallet
/** Bank accounts get 1111…1119 and cash wallets 1101…1109: under "Cash & bank" (1010), next to the ledger's own 1110 / 1100. */
export const BANK_RANGE = [1111, 1119] as const;
export const CASH_RANGE = [1101, 1109] as const;
export const SUB_EFFECTIVE_FROM = '2020-01-01T00:00:00.000Z';   // effective for old entries too: a receipt dated before today must still post

export interface SubAction {
  kind: 'bank' | 'cash'; id: string; label: string; code: string;
  /** add the account to the chart of accounts of this device (it is missing here) */
  create: boolean;
  /** save the code on the bank account / wallet (it shares an account with another one, or has none) */
  link: boolean;
  account: Pick<Account, 'code' | 'name' | 'nameTh' | 'type' | 'normal' | 'group' | 'fsLine' | 'parent' | 'control' | 'cashFlow' | 'effectiveFrom'>;
}

const subAccount = (db: Pick<DB, 'accounts'>, code: string, name: string, nameTh: string): SubAction['account'] => {
  const parent = db.accounts.find((a) => a.code === '1010' && !a.posting) ? '1010' : undefined;
  return { code, name, nameTh, type: 'asset', normal: 'debit', group: 'Cash & bank', fsLine: 'cash', parent, control: 'cash_bank', cashFlow: 'cash', effectiveFrom: SUB_EFFECTIVE_FROM };
};

/**
 * What it takes for every active bank account and wallet to have its own ledger account that exists on this device:
 *  - one that shares its account with another bank account / wallet (including "not linked", which shares the ledger's 1110) gets a new code;
 *  - one whose own code is missing from this device's chart gets that account created here (the code is kept).
 * The plan never renames or changes an existing account, and never takes a code that is in the chart or used by any record.
 */
export function subAccountPlan(db: Pick<DB, 'accounts' | 'postingMap'>, banks: BankLike[], wallets: WalletLike[]): SubAction[] {
  const rows = moneyRows(db, banks, wallets);
  const taken = new Set<string>([...db.accounts.map((a) => a.code), ...banks.map((b) => b.gl_account_code ?? ''), ...wallets.map((w) => w.gl_account_code)].filter(Boolean));
  const next = (range: readonly [number, number]) => { for (let c = range[0]; c <= range[1]; c++) if (!taken.has(String(c))) { taken.add(String(c)); return String(c); } return undefined; };
  const out: SubAction[] = [];
  for (const row of rows) {
    const bank = row.kind === 'bank' ? banks.find((b) => b.id === row.id) : undefined;
    const names: [string, string] = bank ? [`Bank – ${bankLabel(bank)}`, `เงินฝากธนาคาร – ${bankLabel(bank)}`] : [`Cash – ${row.label}`, `เงินสด – ${row.label}`];
    if (row.sharedWith.length) {   // the only one on the ledger's default (not linked, no one else there) has nothing to split
      const code = next(row.kind === 'bank' ? BANK_RANGE : CASH_RANGE);
      if (!code) continue;   // the range is full: the owner links it by hand
      out.push({ kind: row.kind, id: row.id, label: row.label, code, create: true, link: true, account: subAccount(db, code, ...names) });
    } else if (row.code && !db.accounts.some((a) => a.code === row.code)) {
      out.push({ kind: row.kind, id: row.id, label: row.label, code: row.code, create: true, link: false, account: subAccount(db, row.code, ...names) });
    }
  }
  return out;
}
