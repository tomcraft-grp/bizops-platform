// Owner 2026-12-04: the transfer date and time of a customer's slip is required, and the check compares the time typed with the time printed on the slip.
import { describe, expect, it } from 'vitest';
import { readSlip, type SlipQr } from '../../src/slipReader/parse';
import { judge, needsConfirm, slipTimeInput, TIME_TOLERANCE_MIN, transferTimeProblem } from '../../src/slipReader/SlipLive';

const NO_QR: SlipQr = { found: false, crc_ok: null, sending_bank: null, trans_ref: null };
const NOW = new Date('2026-11-24T10:00:00+07:00');
const SLIP = 'โอนเงินสำเร็จ\n21 ก.ค. 2569 - 07:45\nรหัสอ้างอิง: 2026072175668237606498\nจาก น.ส. สมหญิง รักดี\nไปยัง นาง ณัฐพร อ***\nจำนวนเงิน 928.00\nค่าธรรมเนียม 0.00';
const rule = { before: 120, after: 10 };
const at = (iso: string) => new Date(iso).getTime();
const read = (x: string) => ({ ...readSlip([x, x], NO_QR, NOW), qr: NO_QR });
const J = (typed: string | null, x = SLIP) => judge(read(x), 928, at('2026-07-21T09:00:00+07:00'), rule, undefined, undefined, typed);

describe('the time typed against the time on the slip', () => {
  it('the same minute: ok', () => { const r = J('2026-07-21T07:45'); expect(r.time.state).toBe('ok'); expect(needsConfirm(r)).toBe(false); });
  it(`within ${TIME_TOLERANCE_MIN} minutes: ok`, () => { expect(J('2026-07-21T07:50').time.state).toBe('ok'); expect(J('2026-07-21T07:40').time.state).toBe('ok'); });
  it('more than that, on a slip read surely: differs and must be confirmed', () => {
    const r = J('2026-07-21T08:45'); expect(r.time.state).toBe('differs'); expect(r.time.value).toBe('2026-07-21T07:45'); expect(needsConfirm(r)).toBe(true);
  });
  it('another day is a difference too', () => expect(J('2026-07-20T07:45').time.state).toBe('differs'));
  it('nothing typed yet: no verdict (the form itself requires it)', () => { const r = J(null); expect(r.time.state).toBe('unsure'); expect(needsConfirm(r)).toBe(false); });
  it('a time read by only one of the readings is not sure: never "differs"', () => {
    const r = judge({ ...readSlip([SLIP, 'โอนเงินสำเร็จ\n21 ก.ค. 2569\nจำนวนเงิน 928.00'], NO_QR, NOW), qr: NO_QR }, 928, at('2026-07-21T09:00:00+07:00'), rule, undefined, undefined, '2026-07-21T10:00');
    expect(r.time.state).toBe('unsure'); expect(needsConfirm(r)).toBe(false);
  });
  it('no time on the slip: unsure', () => expect(J('2026-07-21T07:45', SLIP.replace(' - 07:45', '')).time.state).toBe('unsure'));
});

describe('filling the field from the slip', () => {
  it('a sure date and time gives the value for the field (Bangkok wall clock)', () => expect(slipTimeInput(read(SLIP))).toBe('2026-07-21T07:45'));
  it('an unsure or missing time gives nothing: the customer types it', () => {
    expect(slipTimeInput(read(SLIP.replace(' - 07:45', '')))).toBe('');
    expect(slipTimeInput({ ...readSlip([SLIP, 'โอนเงินสำเร็จ\n21 ก.ค. 2569\nจำนวนเงิน 928.00'], NO_QR, NOW), qr: NO_QR })).toBe('');
  });
});

describe('the field is required', () => {
  const now = at('2026-07-21T09:00:00+07:00');
  it('empty or incomplete: missing', () => { expect(transferTimeProblem('', now)).toBe('missing'); expect(transferTimeProblem('2026-07-21', now)).toBe('missing'); expect(transferTimeProblem('2026-02-31T10:00', now)).toBe('missing'); });
  it('later than now (+10 min): future', () => { expect(transferTimeProblem('2026-07-21T09:11', now)).toBe('future'); expect(transferTimeProblem('2026-07-21T09:09', now)).toBeNull(); });
  it('a complete time in the past: fine', () => expect(transferTimeProblem('2026-07-21T07:45', now)).toBeNull());
});

describe('staff see when the typed time and the slip disagree', async () => {
  const { claimedTimeGap, CLAIMED_TIME_TOLERANCE_MIN } = await import('../../src/finance/reviewUi');
  const an = (transfer_at: string | null, time_known = true) => ({ extracted: { transfer_at, time_known } }) as never;
  it('minutes apart, whichever is later', () => {
    expect(claimedTimeGap('2026-07-21T00:45:00Z', an('2026-07-21T00:45:00Z'))).toBe(0);
    expect(claimedTimeGap('2026-07-21T01:45:00Z', an('2026-07-21T00:45:00Z'))).toBe(60);
    expect(claimedTimeGap('2026-07-20T23:45:00Z', an('2026-07-21T00:45:00Z'))).toBe(60);
  });
  it('nothing to compare: no time typed, no analysis, or the slip time of day not read', () => {
    expect(claimedTimeGap(null, an('2026-07-21T00:45:00Z'))).toBeNull();
    expect(claimedTimeGap('2026-07-21T00:45:00Z', null)).toBeNull();
    expect(claimedTimeGap('2026-07-21T00:45:00Z', an('2026-07-21T05:00:00Z', false))).toBeNull();
  });
  it('the same tolerance as the customer check', () => expect(CLAIMED_TIME_TOLERANCE_MIN).toBe(TIME_TOLERANCE_MIN));
});
