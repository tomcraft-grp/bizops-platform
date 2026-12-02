// Every movement type the database allows in the bank and cash books has a name on screen (src/finance/bookTypes.ts). Before this, the
// bank book page named only 4 types and broke on the first customer payment the complete bank book wrote.
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { moveTypeName } from '../../src/finance/bookTypes';

const MIG = join(__dirname, '../../supabase/migrations');
/** The txn_type list of the latest CHECK constraint on a table, read from the migration files. */
function allowedTypes(table: string): string[] {
  let last: string[] = [];
  for (const f of readdirSync(MIG).filter((x) => x.endsWith('.sql')).sort()) {
    const sql = readFileSync(join(MIG, f), 'utf8');
    const re = new RegExp(`${table}_txn_type_check\\s+check\\s*\\(\\s*txn_type\\s+in\\s*\\(([^)]*)\\)`, 'gi');
    for (const m of sql.matchAll(re)) last = [...m[1].matchAll(/'([A-Z_]+)'/g)].map((x) => x[1]);
  }
  return last;
}

describe('book movement type names', () => {
  for (const table of ['finance_bank_transactions', 'finance_cash_transactions']) {
    it(`names every type ${table} allows, in Thai and English`, () => {
      const types = allowedTypes(table);
      expect(types.length).toBeGreaterThanOrEqual(4);
      for (const t of types) {
        expect(moveTypeName(t, 'th'), t).not.toBe(t);
        expect(moveTypeName(t, 'en'), t).not.toBe(t);
        expect(moveTypeName(t, 'th'), t).toMatch(/[฀-๿]/);
      }
    });
  }
  it('the types the live books hold have their names', () => {
    expect(moveTypeName('RECEIPT', 'th')).toBe('รับเงินจากลูกค้า');
    expect(moveTypeName('SUPPLIER_PAYMENT', 'en')).toBe('Supplier paid');
  });
  it('an adjustment in the cash book is a cash count', () => {
    expect(moveTypeName('ADJUSTMENT', 'th', { cash: true })).toBe('ปรับยอดตามเงินที่นับได้');
    expect(moveTypeName('ADJUSTMENT', 'th')).toBe('ปรับปรุงยอด');
  });
  it('a type the screen does not know yet is shown by its code, never breaks the page', () => {
    expect(moveTypeName('SOMETHING_NEW', 'th')).toBe('SOMETHING_NEW');
  });
});

// Bank book check (src/finance/BookCheck.tsx): what the owner can do with a line, and that its database messages read in Thai.
import { eventName, lineAction, type BookCheckLine } from '../../src/finance/BookCheck';
import { thaiForError } from '../../src/lib/errorText';

const line = (p: Partial<BookCheckLine>): BookCheckLine => ({ queue_id: 'q', event_type: 'BANK_RECEIPT', ref_no: 'PAY-000009', line: 1, bank_account_id: null, amount: 430, problem: 'no_bank_account', queue_status: 'pending', ...p });
describe('bank book check', () => {
  it('no bank account and not yet in the ledger: the owner picks the account', () => expect(lineAction(line({}))).toBe('pick'));
  it('already in the ledger: only an adjustment', () => expect(lineAction(line({ queue_status: 'posted' }))).toBe('adjust'));
  it('skipped (names an account, writing failed): try again, posted or not', () => {
    expect(lineAction(line({ problem: 'skipped', bank_account_id: 'b' }))).toBe('retry');
    expect(lineAction(line({ problem: 'skipped', bank_account_id: 'b', queue_status: 'posted' }))).toBe('retry');
  });
  it('the document kinds have Thai names; an unknown one shows its code', () => {
    expect(eventName('BANK_RECEIPT', 'th')).toBe('รับชำระจากลูกค้า');
    expect(eventName('NEW_KIND', 'th')).toBe('NEW_KIND');
  });
  it('the database messages of placing read in Thai', () => {
    for (const m of ['BANK_PLACE_POSTED: The ledger already took this payment: correct the bank book with an adjustment', 'BANK_PLACE_BANK: Choose the bank account the money went into',
      'BANK_PLACE_FAILED: The bank book did not take it: Bank account not found', 'You are not allowed to put a payment in the bank book']) expect(thaiForError(m), m).toMatch(/[฀-๿]/);
  });
});
