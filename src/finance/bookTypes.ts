// Names of the movement types in the bank books and cash books, in English and Thai. One place for both books, so a type the database
// learns later (a new migration) never breaks the page: an unknown type is shown by its own code instead of throwing.
export type BookMoveType =
  | 'OPENING' | 'EXPENSE' | 'EXPENSE_REVERSAL' | 'ADJUSTMENT'
  | 'RECEIPT' | 'RECEIPT_REVERSAL' | 'SUPPLIER_PAYMENT' | 'SUPPLIER_PAYMENT_REVERSAL' | 'POS_RECEIPT' | 'POS_RECEIPT_REVERSAL'
  | 'AR_RECEIPT' | 'AR_RECEIPT_REVERSAL';

const NAMES: Record<BookMoveType, [string, string]> = {
  OPENING: ['Opening balance', 'ยอดยกมา'],
  EXPENSE: ['Expense paid', 'จ่ายค่าใช้จ่าย'],
  EXPENSE_REVERSAL: ['Expense reversed', 'กลับรายการค่าใช้จ่าย'],
  ADJUSTMENT: ['Adjustment', 'ปรับปรุงยอด'],
  RECEIPT: ['Customer payment', 'รับเงินจากลูกค้า'],
  RECEIPT_REVERSAL: ['Customer payment reversed', 'กลับรายการรับเงินจากลูกค้า'],
  SUPPLIER_PAYMENT: ['Supplier paid', 'จ่ายซัพพลายเออร์'],
  SUPPLIER_PAYMENT_REVERSAL: ['Supplier payment cancelled', 'ยกเลิกการจ่ายซัพพลายเออร์'],
  POS_RECEIPT: ['POS transfer received', 'รับโอนหน้าร้าน (POS)'],
  POS_RECEIPT_REVERSAL: ['POS transfer cancelled', 'ยกเลิกรับโอนหน้าร้าน (POS)'],
  AR_RECEIPT: ['Opening balance payment received', 'รับชำระลูกหนี้ยกมา'],
  AR_RECEIPT_REVERSAL: ['Opening balance payment voided', 'ยกเลิกรับชำระลูกหนี้ยกมา'],
};

/** The name of a movement type; `cash` names an adjustment the way the cash book does (a cash count). */
export function moveTypeName(type: string, lang: 'th' | 'en' | string, opts: { cash?: boolean } = {}): string {
  if (opts.cash && type === 'ADJUSTMENT') return lang === 'th' ? 'ปรับยอดตามเงินที่นับได้' : 'Cash count adjustment';
  const n = (NAMES as Record<string, [string, string] | undefined>)[type];
  if (!n) return type;
  return lang === 'th' ? n[1] : n[0];
}
