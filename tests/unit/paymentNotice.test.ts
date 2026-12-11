// "The shop confirmed your payment" (migration 20261212100000): the labels of the back office, who may send again, what a customer is told, and the API on an older database.
import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
const m = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock('../../src/lib/supabase', () => ({ supabase: { rpc: m.rpc, from: vi.fn(), storage: { from: vi.fn() } } }));
import { finance, staffStatus } from '../../src/finance/api';
import { canResendNotice, lineSendError, noticeLabel, noticePending, type PaymentNotice } from '../../src/finance/notice';
import { review } from '../../src/finance/review';
import { isVerified, ordersToPay } from '../../src/shop/pay';

const SQL = readFileSync('supabase/migrations/20261212100000_payment_verified_notice.sql', 'utf8');
const MISSING = { data: null, error: { code: 'PGRST202', message: 'Could not find the function public.x in the schema cache' } };
beforeEach(() => m.rpc.mockReset());

describe('labels', () => {
  it('only a message LINE accepted says the customer was told on LINE', () => {
    for (const s of ['queued', 'sending', 'failed', 'dead', 'skipped', 'none', 'something_new'] as PaymentNotice['line_status'][]) {
      expect(noticeLabel({ line_status: s, line_note: null }).en, s).not.toBe('Customer told on LINE'); expect(noticeLabel({ line_status: s, line_note: null }).tone, s).not.toBe('good');
    }
    expect(noticeLabel({ line_status: 'sent', line_note: null })).toMatchObject({ tone: 'good', th: 'แจ้งลูกค้าทาง LINE แล้ว' });
  });
  it('every reason the database can write has its own words', () => {
    const notes = [...SQL.match(/line_note in \(([^)]+)\)/)![1].matchAll(/'([A-Z_]+)'/g)].map((x) => x[1]);
    expect(notes.sort()).toEqual(['EVENT_OFF', 'LINE_OFF', 'NO_LINE', 'QUEUE_ERROR', 'WITHDRAWN']);
    expect(new Set(notes.map((n) => noticeLabel({ line_status: 'none', line_note: n as PaymentNotice['line_note'] }).th)).size).toBe(5);
  });
  it('errors a person can act on are explained; others are shown as they are', () => {
    expect(lineSendError('LINE_NOT_FRIEND')!.th).toContain('เพิ่มเพื่อน'); expect(lineSendError('HTTP 429: limit')!.th).toContain('โควตา');
    expect(lineSendError('HTTP 500: x')).toEqual({ en: 'HTTP 500: x', th: 'HTTP 500: x' }); expect(lineSendError(null)).toBeNull();
  });
  it('"send again" only when it did not go out and the payment is still confirmed', () => {
    const can = (line_status: PaymentNotice['line_status'], verification_status: PaymentNotice['verification_status']) => canResendNotice({ line_status, verification_status });
    for (const s of ['failed', 'dead', 'skipped', 'none'] as const) { expect(can(s, 'confirmed')).toBe(true); expect(can(s, 'verified')).toBe(true); expect(can(s, 'rejected')).toBe(false); expect(can(s, 'more_evidence')).toBe(false); }
    for (const s of ['queued', 'sending', 'sent'] as const) expect(can(s, 'verified')).toBe(false);
    expect(noticePending({ line_status: 'queued' })).toBe(true); expect(noticePending({ line_status: 'failed' })).toBe(false);
  });
});

describe('what the customer is told', () => {
  it('verified = the shop confirmed everything still owed; a waiting slip, a part or a rejected one is not', () => {
    const v = (status_code: 0 | 3 | 5 | 7, outstanding: number, confirmed_pending?: number) => isVerified({ status_code, outstanding, confirmed_pending });
    expect(v(3, 320, 320)).toBe(true); expect(v(3, 320, 400)).toBe(true);
    expect(v(3, 320, 0)).toBe(false); expect(v(3, 320)).toBe(false); expect(v(3, 320, 100)).toBe(false); expect(v(7, 320, 0)).toBe(false); expect(v(5, 0, 0)).toBe(false);
  });
});

describe('the same words everywhere', () => {
  const inv = (confirmed_pending: number, status_code: 3 | 5 = 3, outstanding = 320) => ({ status_code, outstanding, confirmed_pending });
  it('staff: a confirmed payment that is not posted is not "pending verification"', () => {
    expect(staffStatus(inv(320)).th).toBe('ยืนยันแล้ว รอลงรายการ'); expect(staffStatus(inv(0)).en).toBe('Pending verification'); expect(staffStatus(inv(0, 5, 0)).en).toBe('Fully paid');
  });
  it('the customer\'s "waiting for payment" count leaves verified orders out', () => {
    expect(ordersToPay({ total: 3, orders: [{ invoice: inv(320) }, { invoice: inv(0) }, {}] })).toBe(2); expect(ordersToPay({ total: 0, orders: [] })).toBe(0);
  });
});

describe('a database without the migration', () => {
  it('shows nothing and breaks nothing', async () => {
    m.rpc.mockResolvedValue(MISSING);
    expect(await finance.myPaymentNotices()).toEqual([]); expect(await review.notices(['e1'])).toBeNull();
  });
  it('asks nothing for an empty list, and keys the answer by payment', async () => {
    expect(await review.notices([])).toEqual({}); expect(m.rpc).not.toHaveBeenCalled();
    m.rpc.mockResolvedValue({ data: [{ evidence_id: 'e1', line_status: 'sent' }], error: null });
    expect((await review.notices(['e1', 'e2']))!.e1.line_status).toBe('sent'); expect(m.rpc).toHaveBeenCalledWith('finance_payment_notices_for', { p_evidence: ['e1', 'e2'] });
  });
});
