import { describe, expect, it } from 'vitest';
import { fmtDate, fmtDateTime, fmtDayMonth, fmtMonth, isRealDay, maskDate, parseDate, parseDateTime } from '../../src/lib/dates';
import { dateFmt, dateTimeFmt, shortDay } from '../../src/lib/util';
import { shopDate, shopDateTime } from '../../src/shop/format';
import { accountLabel, accountsFor, receiptAccount, type ArAccount } from '../../src/lib/arApi';

describe('DD/MM/YYYY everywhere', () => {
  it('a calendar day is formatted from its digits: day first, never moved by a time zone', () => {
    expect(fmtDate('2026-12-17')).toBe('17/12/2026');
    expect(fmtDate('2026-01-02')).toBe('02/01/2026');          // 2 January, not 1 February
    expect(dateFmt('2026-06-22')).toBe('22/06/2026');
    expect(dateFmt(undefined)).toBe('–');
    expect(fmtDate('not a date')).toBe('');
    expect(shortDay('2026-12-17')).toBe('17/12');
    expect(fmtDayMonth('2026-03-09')).toBe('09/03');
    expect(fmtMonth('2026-12')).toBe('12/2026');
  });
  it('an instant on the Bangkok clock: 23:30 UTC is already the next day in Bangkok', () => {
    expect(fmtDate('2026-12-16T23:30:00Z', 'Asia/Bangkok')).toBe('17/12/2026');
    expect(fmtDateTime('2026-12-16T23:30:00Z', 'Asia/Bangkok')).toBe('17/12/2026 06:30');
    expect(fmtDateTime('2026-12-17T13:05:00+07:00', 'Asia/Bangkok')).toBe('17/12/2026 13:05');
  });
  it('a wall-clock date and time (a datetime-local value) is formatted from its digits', () => {
    expect(fmtDateTime('2026-11-19T10:50')).toBe('19/11/2026 10:50');
    expect(dateTimeFmt('2026-11-19T00:05')).toBe('19/11/2026 00:05');
    expect(dateTimeFmt(null)).toBe('–');
  });
  it('the customer app uses the same format in Thai and English', () => {
    expect(shopDate('2026-12-17', 'th')).toBe('17/12/2026');
    expect(shopDate('2026-12-17', 'en')).toBe('17/12/2026');
    expect(shopDate(undefined, 'th')).toBe('');
    expect(shopDateTime('2026-11-19T10:50', 'th')).toBe('19/11/2026 10:50 น.');
    expect(shopDateTime('2026-11-19T10:50', 'en')).toBe('19/11/2026 10:50');
  });
});

describe('typing a date', () => {
  it('reads D/M/YYYY day first and gives yyyy-mm-dd', () => {
    expect(parseDate('17/12/2026')).toBe('2026-12-17');
    expect(parseDate('1/2/2026')).toBe('2026-02-01');           // 1 February
    expect(parseDate('01.02.2026')).toBe('2026-02-01');
    expect(parseDate('17122026')).toBe('2026-12-17');
    expect(parseDate('2026-12-17')).toBe('2026-12-17');          // pasted ISO / a test filling the field
    expect(parseDate(' 17/12/2026 ')).toBe('2026-12-17');
  });
  it('refuses what is not a real day, and what is incomplete', () => {
    expect(parseDate('31/02/2026')).toBeNull();
    expect(parseDate('29/02/2025')).toBeNull();
    expect(parseDate('29/02/2028')).toBe('2028-02-29');
    expect(parseDate('13/13/2026')).toBeNull();
    expect(parseDate('17/12/26')).toBeNull();
    expect(parseDate('17/12')).toBeNull();
    expect(parseDate('')).toBeNull();
    expect(isRealDay(2026, 4, 31)).toBe(false);
  });
  it('reads a date and a time', () => {
    expect(parseDateTime('19/11/2026 10:50')).toBe('2026-11-19T10:50');
    expect(parseDateTime('19/11/2026 9:05')).toBe('2026-11-19T09:05');
    expect(parseDateTime('2026-11-19T10:50')).toBe('2026-11-19T10:50');
    expect(parseDateTime('19/11/2026 24:00')).toBeNull();
    expect(parseDateTime('19/11/2026')).toBeNull();
  });
  it('adds the slashes while digits are typed, and never fights deleting', () => {
    let s = '';
    for (const ch of '17122026') s = maskDate(s + ch, s);
    expect(s).toBe('17/12/2026');
    s = '';
    for (const ch of '171220261030') s = maskDate(s + ch, s, true);
    expect(s).toBe('17/12/2026 10:30');
    expect(maskDate('17/12/202', '17/12/2026')).toBe('17/12/202');
    expect(maskDate('1/2/2026', '1/2/202')).toBe('1/2/2026');      // typed by hand: left as typed
    expect(maskDate('17/', '17')).toBe('17/');
    expect(maskDate('2026-12-17', '')).toBe('2026-12-17');
  });
});

describe('the receiving account of a payment', () => {
  const all: ArAccount[] = [
    { kind: 'bank', id: 'b1', code: 'SCB', name: 'ธนาคารไทยพาณิชย์', tail: '6251', active: true },
    { kind: 'bank', id: 'b2', code: 'OLD', name: 'OLD', active: false },
    { kind: 'cash', id: 'c1', code: 'CASH_OY', name: 'บัญชีเงินสดออย', active: true },
    { kind: 'cash', id: 'c2', code: 'CASH_EK', name: 'บัญชีเงินสดเอก', active: true },
  ];
  it('cash offers the cash accounts, a transfer or a QR the bank accounts, "other" both; switched-off ones never', () => {
    expect(accountsFor(all, 'cash').map((a) => a.id)).toEqual(['c1', 'c2']);
    expect(accountsFor(all, 'transfer').map((a) => a.id)).toEqual(['b1']);
    expect(accountsFor(all, 'promptpay').map((a) => a.id)).toEqual(['b1']);
    expect(accountsFor(all, 'other').map((a) => a.id)).toEqual(['b1', 'c1', 'c2']);
  });
  it('names an account the way people recognise it', () => {
    expect(accountLabel(all[0])).toBe('SCB · ธนาคารไทยพาณิชย์ ••6251');
    expect(accountLabel(all[2])).toBe('บัญชีเงินสดออย');
    expect(accountLabel(all[1])).toBe('OLD');
  });
  it('finds the account of a receipt, also a switched-off one; none for an old receipt', () => {
    expect(receiptAccount(all, { bank_account_id: 'b2', cash_wallet_id: null })?.code).toBe('OLD');
    expect(receiptAccount(all, { bank_account_id: null, cash_wallet_id: 'c2' })?.name).toBe('บัญชีเงินสดเอก');
    expect(receiptAccount(all, { bank_account_id: null, cash_wallet_id: null })).toBeUndefined();
  });
});
