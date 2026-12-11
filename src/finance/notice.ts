// "The shop confirmed your payment" (migration 20261212100000_payment_verified_notice.sql): what the back office shows about the message a customer gets when staff approve
// their slip. The database queues the message (once per slip) and keeps the record; nothing here sends or decides anything.
import type { Bilingual, Label } from './review';

export interface PaymentNotice {
  evidence_id: string; invoice_id: string; invoice_no: string; order_id: string | null; order_no: string | null; customer_id: string; customer_name: string; receipt_no: string | null;
  verification_status: 'submitted' | 'confirmed' | 'more_evidence' | 'verified' | 'rejected'; amount: number; approved_by: string | null; approved_at: string;
  line_status: 'queued' | 'sending' | 'sent' | 'failed' | 'dead' | 'skipped' | 'none'; line_note: 'NO_LINE' | 'LINE_OFF' | 'EVENT_OFF' | 'WITHDRAWN' | 'QUEUE_ERROR' | null;
  attempts: number; sent_at: string | null; next_attempt_at: string | null; last_error: string | null; seen_at: string | null;
}

const LINE_STATUS: Record<Exclude<PaymentNotice['line_status'], 'none'>, Label> = {
  sent: { en: 'Customer told on LINE', th: 'แจ้งลูกค้าทาง LINE แล้ว', tone: 'good' },
  queued: { en: 'LINE message waiting to be sent', th: 'รอส่งข้อความ LINE', tone: 'info' },
  sending: { en: 'Sending the LINE message', th: 'กำลังส่งข้อความ LINE', tone: 'info' },
  failed: { en: 'LINE message failed, trying again', th: 'ส่ง LINE ไม่สำเร็จ ระบบจะลองใหม่', tone: 'warn' },
  dead: { en: 'LINE message not delivered', th: 'ส่ง LINE ไม่สำเร็จ', tone: 'bad' },
  skipped: { en: 'LINE message not sent', th: 'ไม่ได้ส่งข้อความ LINE', tone: '' },
};
const NONE: Record<NonNullable<PaymentNotice['line_note']>, Label> = {
  NO_LINE: { en: 'No LINE account: told in the app only', th: 'ลูกค้าไม่มี LINE แจ้งในแอปเท่านั้น', tone: 'warn' },
  LINE_OFF: { en: 'LINE is off: told in the app only', th: 'ปิด LINE อยู่ แจ้งในแอปเท่านั้น', tone: '' },
  EVENT_OFF: { en: 'This LINE message is off: told in the app only', th: 'ปิดข้อความนี้อยู่ แจ้งในแอปเท่านั้น', tone: '' },
  WITHDRAWN: { en: 'Withdrawn: the approval was taken back', th: 'ยกเลิกการแจ้ง เพราะถอนการยืนยันแล้ว', tone: '' },
  QUEUE_ERROR: { en: 'LINE message could not be queued', th: 'เข้าคิวส่ง LINE ไม่สำเร็จ', tone: 'bad' },
};
/** One short label for the list and the detail: how the customer was told. A state this build does not know reads as "not sent", never as sent. */
export function noticeLabel(n: Pick<PaymentNotice, 'line_status' | 'line_note'>): Label {
  if (n.line_status === 'none' || n.line_status === 'skipped') return (n.line_note && NONE[n.line_note]) || LINE_STATUS.skipped;
  return LINE_STATUS[n.line_status] ?? LINE_STATUS.skipped;
}

/** The error of a LINE message in words a person can act on; anything else is shown as LINE said it. */
export function lineSendError(e: string | null | undefined): Bilingual | null {
  if (!e) return null;
  if (e === 'LINE_NOT_FRIEND') return { en: 'The customer has not added the shop’s LINE account as a friend, or blocked it. Tell them another way; send again after they add it.', th: 'ลูกค้ายังไม่ได้เพิ่มเพื่อน LINE ของร้าน หรือบล็อกไว้ กรุณาแจ้งทางอื่น และกดส่งใหม่ได้เมื่อลูกค้าเพิ่มเพื่อนแล้ว' };
  if (e === 'LINE_NOT_CONFIGURED') return { en: 'The LINE access token is not set', th: 'ยังไม่ได้ตั้งค่า token ของ LINE' };
  if (e === 'NOTHING_TO_SEND') return { en: 'The sender does not know this message yet', th: 'ตัวส่งข้อความยังไม่รู้จักข้อความนี้' };
  if (e === 'WITHDRAWN') return { en: 'The approval was taken back before the message was sent', th: 'ถอนการยืนยันก่อนส่งข้อความ' };
  if (/^HTTP 429/.test(e)) return { en: `LINE’s message limit is reached (${e})`, th: `ถึงโควตาหรือความถี่สูงสุดของ LINE (${e})` };
  return { en: e, th: e };
}
/** May staff press "Send again"? Only when it did not go out, and the payment is still confirmed (the database checks again). */
export const canResendNotice = (n: Pick<PaymentNotice, 'line_status' | 'verification_status'>): boolean =>
  ['failed', 'dead', 'skipped', 'none'].includes(n.line_status) && (n.verification_status === 'confirmed' || n.verification_status === 'verified');
export const noticePending = (n: Pick<PaymentNotice, 'line_status'>): boolean => n.line_status === 'queued' || n.line_status === 'sending';
