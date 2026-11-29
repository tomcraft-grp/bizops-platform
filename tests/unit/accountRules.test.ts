// Financial accounts: which chart-of-accounts code suits a bank account or a cash wallet, what is recommended, and the small helpers.
import { describe, expect, it } from 'vitest';
import { CHART, defaultPostingMap } from '../../src/domain/accounting';
import { coaChoices, coaFit, effectiveBankCoa, faSummary, maskAccountNo, recommendedCoa, reorder, sharedCoa, suggestCode } from '../../src/finance/accountRules';

const db = () => ({ accounts: CHART.map((a) => ({ ...a })), postingMap: defaultPostingMap() });
const firstOf = (pred: (a: (typeof CHART)[number]) => boolean) => CHART.find(pred)!.code;

describe('which ledger account suits a financial account', () => {
  it('the ledger\'s own bank and cash accounts suit a bank account and a cash wallet', () => {
    expect(coaFit(db(), '1110', 'bank').level).toBe('good');
    expect(coaFit(db(), '1100', 'cash').level).toBe('good');
  });
  it('swapped (cash-on-hand for a bank, bank for a wallet): a warning, not a block', () => {
    expect(coaFit(db(), '1100', 'bank').level).toBe('warn');
    expect(coaFit(db(), '1110', 'cash').level).toBe('warn');
  });
  it('income, expense, liability and equity accounts are refused, with the reason', () => {
    for (const type of ['revenue', 'expense', 'liability', 'equity'] as const) {
      const code = firstOf((a) => a.type === type && a.posting && a.active);
      const f = coaFit(db(), code, 'bank');
      expect(f.level, `${type} ${code}`).toBe('bad');
      expect(f.th).toMatch(/[ก-๙]/);
    }
  });
  it('an asset outside Cash & bank (a receivable) only warns', () => {
    expect(coaFit(db(), '1130', 'bank').level).toBe('warn');
  });
  it('a heading, a switched-off account, an unknown code and no code at all are refused', () => {
    const d = db();
    const heading = d.accounts.find((a) => !a.posting)!;
    expect(coaFit(d, heading.code, 'bank').level).toBe('bad');
    d.accounts.find((a) => a.code === '1110')!.active = false;
    expect(coaFit(d, '1110', 'bank').level).toBe('bad');
    expect(coaFit(d, '99999', 'bank').level).toBe('bad');
    expect(coaFit(d, '', 'cash').level).toBe('bad');
  });
  it('the recommendation comes from the posting roles, and is withheld when that account no longer suits', () => {
    expect(recommendedCoa(db(), 'bank')?.code).toBe('1110');
    expect(recommendedCoa(db(), 'cash')?.code).toBe('1100');
    const d = db(); d.accounts.find((a) => a.code === '1100')!.active = false;
    expect(recommendedCoa(d, 'cash')).toBeUndefined();
  });
  it('a bank account without its own code posts to the ledger\'s bank role, and says so', () => {
    expect(effectiveBankCoa(db(), null)).toEqual({ code: '1110', viaDefault: true });
    expect(effectiveBankCoa(db(), '1111')).toEqual({ code: '1111', viaDefault: false });
  });
  it('the pick list has only posting accounts that are on, Cash & bank first', () => {
    const list = coaChoices(db().accounts);
    expect(list.every((a) => a.posting && a.active)).toBe(true);
    expect(list[0].fsLine).toBe('cash');
    const lastCash = list.map((a) => a.fsLine).lastIndexOf('cash'), firstOther = list.findIndex((a) => a.fsLine !== 'cash');
    expect(lastCash).toBeLessThan(firstOther);
  });
});

describe('helpers', () => {
  it('masks an account number to its last four digits', () => {
    expect(maskAccountNo('519-4-02625-1')).toBe('••6251');
    expect(maskAccountNo('123')).toBe('123');
    expect(maskAccountNo(null)).toBe('');
  });
  it('lists only codes shared by two or more accounts', () => {
    const m = sharedCoa([{ key: 'a', name: 'SCB', code: '1110' }, { key: 'b', name: 'BBL', code: '1110' }, { key: 'c', name: 'Shop cash', code: '1100' }, { key: 'd', name: 'x', code: undefined }]);
    expect([...m]).toEqual([['1110', ['SCB', 'BBL']]]);
  });
  it('suggests a short unique code from a name; a Thai-only name gets CASH1, CASH2…', () => {
    expect(suggestCode('Delivery cash', [])).toBe('DELI_CASH');
    expect(suggestCode('Petty', ['PETTY'])).toBe('PETTY1');
    expect(suggestCode('เงินสดหน้าร้าน', [])).toBe('CASH1');
    expect(suggestCode('เงินสดย่อย', ['CASH1'])).toBe('CASH2');
    expect(suggestCode('SCB', ['SCB'], 'SCB')).toBe('SCB1');
    expect(suggestCode('KBANK', [], 'KBANK')).toBe('KBANK');                         // a bank's own code, free: used as it is
  });
  it('counts what the cards show from the records, customers see active shown banks and the checkout QR', () => {
    const s = faSummary([{ active: true, show_to_customers: true }, { active: true, show_to_customers: false }, { active: false, show_to_customers: true }], [{ active: true, is_default: true }, { active: false, is_default: false }], [{ active: true }, { active: false }]);
    expect(s).toEqual({ active: 4, banks: 3, qr: 2, cash: 2, visible: 2 });
    expect(faSummary([{ active: true }], [], []).visible).toBe(1);   // a database without the switch yet: active = shown, as before
  });
  it('moving a row renumbers 10, 20, 30… and returns only the rows that changed', () => {
    const rows = [{ id: 'a', sort_order: 10 }, { id: 'b', sort_order: 20 }, { id: 'c', sort_order: 30 }];
    expect(reorder(rows, 'c', -1)).toEqual([{ id: 'c', sort_order: 20 }, { id: 'b', sort_order: 30 }]);
    expect(reorder(rows, 'a', -1)).toEqual([]);
    expect(reorder([{ id: 'x', sort_order: 100 }, { id: 'y', sort_order: 100 }], 'y', -1)).toEqual([{ id: 'y', sort_order: 10 }, { id: 'x', sort_order: 20 }]);
  });
});
