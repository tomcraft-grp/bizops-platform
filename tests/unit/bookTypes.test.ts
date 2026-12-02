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
