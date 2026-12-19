// Finance data access (invoices, QR payment requests, payment evidence, verification). Everything goes through the
// signed-in user's Supabase session: RLS limits reads, and the SECURITY DEFINER functions in
// supabase/migrations/*_finance_ar_payments.sql own every write and recompute every amount. The app never sends a
// settled amount or a status; it can only submit evidence and ask the server to verify it (staff roles only).
import { supabase } from '../lib/supabase';
import { isMissingFunction } from '../lib/missingFunction';

export type FinanceRole = 'viewer' | 'clerk' | 'verifier' | 'manager';
const RANK: Record<FinanceRole, number> = { viewer: 1, clerk: 2, verifier: 3, manager: 4 };
export type FinanceCap = 'view' | 'invoice' | 'verify' | 'manage';
const NEED: Record<FinanceCap, number> = { view: 1, invoice: 2, verify: 3, manage: 4 };
/** UI hint only: the database enforces the same ladder (public.finance_can). */
export const canFinance = (role: FinanceRole | null, cap: FinanceCap) => !!role && RANK[role] >= NEED[cap];

/** 0 unpaid · 1 awaiting payment · 3 pending verification · 4 partially paid · 5 fully paid · 6 overpaid (review) · 7 rejected · 8 cancelled · 9 expired · 10 more evidence requested */
export type StatusCode = 0 | 1 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10;
export const STATUS: Record<StatusCode, { en: string; th: string; tone: 'good' | 'warn' | 'bad' | 'info' | '' }> = {
  0: { en: 'Unpaid', th: 'ยังไม่ชำระ', tone: '' },
  1: { en: 'Awaiting payment', th: 'รอชำระเงิน', tone: 'info' },
  3: { en: 'Pending verification', th: 'รอตรวจสอบ', tone: 'warn' },
  4: { en: 'Partially paid', th: 'ชำระบางส่วน', tone: 'warn' },
  5: { en: 'Fully paid', th: 'ชำระครบแล้ว', tone: 'good' },
  6: { en: 'Overpaid – under review', th: 'จ่ายเกิน – รอตรวจสอบ', tone: 'warn' },
  7: { en: 'Payment rejected', th: 'หลักฐานถูกปฏิเสธ', tone: 'bad' },
  8: { en: 'Cancelled', th: 'ยกเลิก', tone: '' },
  9: { en: 'QR expired', th: 'QR หมดอายุ', tone: 'bad' },
  10: { en: 'More evidence requested', th: 'ขอหลักฐานเพิ่ม', tone: 'warn' },
};

export interface PaymentRequestView { ref: string; amount: number; qr_payload: string; expires_at: string; expired: boolean }
export interface InvoiceState {
  invoice_id: string; amount: number; paid: number; outstanding: number; unapplied: number; refunded?: number; status_code: StatusCode; status: string;
  pending_evidence: number; request: PaymentRequestView | null;
  /** The sum of payments a verifier confirmed that nobody has posted yet (not money yet). Absent before the slip-review migration. */
  confirmed_pending?: number;
  /** What staff asked the customer for, while the status is 10 (more evidence requested). */
  more_evidence_message?: string | null;
}
/** The shop confirmed everything that is still owed, but has not recorded it as received yet (status 3 with a confirmed slip): "verified", not "waiting to be checked". Still not "paid". */
export const isVerified = (inv: Pick<InvoiceState, 'outstanding' | 'status_code' | 'confirmed_pending'>): boolean =>
  inv.status_code === 3 && (inv.confirmed_pending ?? 0) > 0 && (inv.confirmed_pending ?? 0) >= inv.outstanding - 0.004;
/** The payment status as staff read it: a confirmed payment that still has to be posted is not called "pending verification". */
export const staffStatus = (inv: Pick<InvoiceState, 'outstanding' | 'status_code' | 'confirmed_pending'>): (typeof STATUS)[StatusCode] =>
  isVerified(inv) ? { en: 'Confirmed, to be posted', th: 'ยืนยันแล้ว รอลงรายการ', tone: 'info' } : STATUS[inv.status_code] ?? STATUS[0];
export interface InvoiceRow extends InvoiceState {
  id: string; invoice_no: string; issue_date: string; due_date: string; description: string | null; customer_name?: string;
  customer_id?: string; customer_code?: string; source_ref?: string | null;
  /** 'store': a store credit sale billed centrally (migration 20261122130000); it is paid by transfer or at the store, never from the wallet */
  origin?: 'store' | 'shop';
}
export interface QrRequest { ref: string; amount: number; qr_payload: string; expires_at: string; account_label: string; merchant_name: string | null }
export interface PaymentAccount { id: string; label: string; kind: 'promptpay' | 'bill_payment'; target: string; target_type: string; merchant_name: string | null; is_default: boolean; active: boolean; created_at: string; /** the recipient's name as slips print it in another language (migration 20261124100000) */ slip_name_alt?: string | null;
  /** the bank account this QR pays into (migration 20261127110000); undefined = the database has no such column yet, null = not linked */ bank_account_id?: string | null }
export interface QrInfo { kind: 'promptpay' | 'bill_payment'; target: string; target_type: string; ref1: string | null; merchant_name: string | null; has_amount: boolean }
/** One payment event: a customer's slip, or a payment a staff member recorded at the back office (then it may have no file). */
export interface Evidence {
  id: string; invoice_id: string; customer_id: string; file_path: string | null; file_type: string | null; claimed_amount: number; claimed_transfer_at: string | null;
  claimed_bank: string | null; claimed_ref: string | null; status: 'submitted' | 'confirmed' | 'more_evidence' | 'verified' | 'rejected'; verified_via: string | null; verified_amount: number | null;
  bank_trans_ref: string | null; reject_reason: string | null; reviewed_at: string | null; created_at: string;
  // added by the slip-review migration (absent on a database that does not have it yet)
  source?: 'customer_slip' | 'staff_entry'; method?: 'transfer' | 'cash';
  confirmed_amount?: number | null; confirmed_bank_ref?: string | null; confirmed_transfer_at?: string | null; confirmed_at?: string | null; confirm_note?: string | null;
  posted_at?: string | null; request_message?: string | null; requested_at?: string | null;
}
/**
 * The columns a customer reads of their OWN payment events. Never `*`: a customer can read the whole row through RLS, so the staff-only columns (the shop's notes, who
 * confirmed / posted / requested, what staff confirmed, the file path and its hash, how it was verified) are simply not asked for.
 */
export const CUSTOMER_EVIDENCE_COLUMNS = 'id, invoice_id, status, created_at, claimed_amount, claimed_transfer_at, claimed_bank, claimed_ref, file_type, reject_reason, request_message, verified_amount, transfer_at, bank_trans_ref, reviewed_at, source, method';
/** The same list without the three columns the slip-review migration added (request_message, source, method): what a database that does not have the migration yet can answer. */
export const CUSTOMER_EVIDENCE_COLUMNS_BASE = 'id, invoice_id, status, created_at, claimed_amount, claimed_transfer_at, claimed_bank, claimed_ref, file_type, reject_reason, verified_amount, transfer_at, bank_trans_ref, reviewed_at';
/** PostgREST says a selected column does not exist: 42703 (Postgres undefined_column) or PGRST204 (the schema cache has no such column). */
const unknownColumn = (e: { code?: string } | null) => e?.code === '42703' || e?.code === 'PGRST204';
/** A payment event as a customer sees it (see CUSTOMER_EVIDENCE_COLUMNS). A narrower type than Evidence on purpose: a customer screen cannot reach a staff-only field. */
export interface CustomerEvidence {
  id: string; invoice_id: string; status: Evidence['status']; created_at: string; claimed_amount: number; claimed_transfer_at: string | null; claimed_bank: string | null; claimed_ref: string | null;
  file_type: string | null; reject_reason: string | null; verified_amount: number | null; transfer_at: string | null; bank_trans_ref: string | null; reviewed_at: string | null;
  // added by the slip-review migration (absent on a database that does not have it yet)
  request_message?: string | null; source?: 'customer_slip' | 'staff_entry'; method?: 'transfer' | 'cash';
  /** when the shop confirmed it, and the amount it confirmed (migration 20261212100000; absent before it) */
  approved_at?: string | null; approved_amount?: number | null;
}
/** A payment the shop confirmed that the customer has not looked at yet (finance_my_payment_notices). */
export interface MyPaymentNotice { evidence_id: string; order_id: string | null; order_no: string | null; invoice_no: string; amount: number; approved_at: string }
export interface Receipt { id: string; receipt_no: string; invoice_id: string; amount: number; bank_trans_ref: string | null; received_at: string; needs_review: boolean; status: 'posted' | 'reversed'; created_at: string }
/** What the customer is told about their own newest slip (finance_my_slip_check): never a verdict, a confidence or a fraud signal. */
export interface SlipCheckState {
  state: 'none' | 'processing' | 'attention' | 'review'; code?: 'AMOUNT' | 'DATE_PAST' | 'DATE_FUTURE' | 'DUPLICATE' | 'NOT_A_SLIP' | 'UNREADABLE';
  slip_amount?: number | null; expected_amount?: number | null; slip_date?: string | null; expected_date?: string | null;
}
export interface VerifyResult { result: 'fully_paid' | 'partially_paid' | 'overpaid_credited' | 'overpaid_review'; receipt_no: string; credited_to_wallet?: number; state: InvoiceState }

export function must<T>(r: { data: T | null; error: { message: string } | null }, what: string): T {
  if (r.error) throw new Error(`${what}: ${r.error.message}`);
  return r.data as T;
}
const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
export const sha256 = async (f: Blob) => hex(await crypto.subtle.digest('SHA-256', await f.arrayBuffer()));

export const EVIDENCE_TYPES = ['image/jpeg', 'image/png', 'application/pdf'] as const;
export const EVIDENCE_MAX = 5 * 1024 * 1024;

/** Real type from the first bytes (the file name / browser type can lie). */
export async function sniffType(f: Blob): Promise<(typeof EVIDENCE_TYPES)[number] | null> {
  const b = new Uint8Array(await f.slice(0, 8).arrayBuffer());
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'image/png';
  if (b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46) return 'application/pdf';
  return null;
}

export const finance = {
  async myRole(): Promise<FinanceRole | null> { return must(await supabase.rpc('finance_role'), 'Load finance role') as FinanceRole | null; },
  // ---- customer
  async myInvoices(): Promise<InvoiceRow[]> { return must(await supabase.rpc('finance_my_invoices'), 'Load invoices') ?? []; },
  async requestPayment(invoiceId: string): Promise<QrRequest> { return must(await supabase.rpc('finance_request_payment', { p_invoice: invoiceId }), 'Create QR'); },
  async mySlipCheck(invoiceId: string): Promise<SlipCheckState | null> { return must(await supabase.rpc('finance_my_slip_check', { p_invoice: invoiceId }), 'Check slip'); },
  async myReceipts(invoiceId: string): Promise<Receipt[]> {
    return must(await supabase.from('finance_receipts').select('*').eq('invoice_id', invoiceId).order('created_at', { ascending: false }), 'Load receipts');
  },
  async myEvidence(invoiceId: string): Promise<CustomerEvidence[]> {
    // the function returns only what a customer may see; the table itself is for staff (20261211110000). Before that migration there is no such function: read the table.
    const f = await supabase.rpc('finance_my_evidence', { p_invoice: invoiceId });
    if (!isMissingFunction(f.error)) return must(f, 'Load slips') as unknown as CustomerEvidence[];
    const read = (cols: string) => supabase.from('finance_payment_evidence').select(cols).eq('invoice_id', invoiceId).order('created_at', { ascending: false });
    let r = await read(CUSTOMER_EVIDENCE_COLUMNS);
    // a database without the slip-review migration has no request_message / source / method: ask again, once, for the columns it does have (never `*`)
    if (r.error && unknownColumn(r.error)) r = await read(CUSTOMER_EVIDENCE_COLUMNS_BASE);
    return must(r, 'Load slips') as unknown as CustomerEvidence[];
  },
  /** My confirmed payments I have not looked at yet; none on a database without the migration. */
  async myPaymentNotices(): Promise<MyPaymentNotice[]> {
    const r = await supabase.rpc('finance_my_payment_notices');
    return isMissingFunction(r.error) ? [] : must(r, 'Load notices') ?? [];
  },
  async paymentNoticeSeen(evidenceIds: string[]): Promise<void> { must(await supabase.rpc('finance_my_payment_notice_seen', { p_evidence: evidenceIds }), 'Close notice'); },
  /** Upload the slip into the caller's own folder of the private bucket, then record it. Settles nothing by itself. */
  async submitEvidence(p: { invoiceId: string; file: File; claimedAmount: number; transferAt: string | null; bank: string; ref: string; bankAccountId?: string | null }): Promise<string> {
    const type = await sniffType(p.file);
    if (!type) throw new Error('Only JPG, PNG or PDF files are accepted');
    if (p.file.size > EVIDENCE_MAX) throw new Error('The file must be 5 MB or smaller');
    const { data: u } = await supabase.auth.getUser();
    const uid = u.user?.id; if (!uid) throw new Error('Please sign in');
    const sum = await sha256(p.file);
    const path = `${uid}/${new Date().toISOString().slice(0, 10)}/${crypto.randomUUID()}.${type === 'application/pdf' ? 'pdf' : type === 'image/png' ? 'png' : 'jpg'}`;
    const up = await supabase.storage.from('payment-evidence').upload(path, p.file, { contentType: type, upsert: false });
    if (up.error) throw new Error(`Upload slip: ${up.error.message}`);
    const r = await supabase.rpc('finance_submit_evidence', {
      p_invoice: p.invoiceId, p_file_path: path, p_sha256: sum, p_file_type: type, p_claimed_amount: p.claimedAmount,
      p_transfer_at: p.transferAt, p_bank: p.bank || null, p_ref: p.ref || null, p_bank_account: p.bankAccountId || null,
    });
    if (r.error) {
      // refused by the database (it gives a code): the picture is not needed. No code = the answer was lost: the shop may have received the slip, so its picture stays.
      if (r.error.code) void supabase.storage.from('payment-evidence').remove([path]);
      throw new Error(r.error.message);
    }
    return r.data as string;
  },
  async slipUrl(path: string): Promise<string> {
    const r = await supabase.storage.from('payment-evidence').createSignedUrl(path, 120);
    if (r.error) throw new Error(`Open slip: ${r.error.message}`);
    return r.data.signedUrl;
  },
  // ---- staff
  async overview(status: number | null = null): Promise<InvoiceRow[]> { return must(await supabase.rpc('finance_invoice_overview', { p_status: status }), 'Load invoices') ?? []; },
  async queue(): Promise<(Evidence & { invoice_no?: string; customer_name?: string })[]> {
    const ev = must(await supabase.from('finance_payment_evidence').select('*').eq('status', 'submitted').order('created_at'), 'Load slips') as Evidence[];
    if (!ev.length) return [];
    const inv = must(await supabase.from('finance_invoices').select('id, invoice_no, customer_id').in('id', [...new Set(ev.map((e) => e.invoice_id))]), 'Load invoices') as { id: string; invoice_no: string; customer_id: string }[];
    const cu = must(await supabase.from('finance_customers').select('id, name').in('id', [...new Set(inv.map((i) => i.customer_id))]), 'Load customers') as { id: string; name: string }[];
    return ev.map((e) => { const i = inv.find((x) => x.id === e.invoice_id); return { ...e, invoice_no: i?.invoice_no, customer_name: cu.find((c) => c.id === i?.customer_id)?.name }; });
  },
  async verify(p: { evidenceId: string; amount: number; bankTransRef: string; transferAt: string; note: string }): Promise<VerifyResult> {
    return must(await supabase.rpc('finance_verify_evidence', { p_evidence: p.evidenceId, p_amount: p.amount, p_bank_trans_ref: p.bankTransRef, p_transfer_at: p.transferAt, p_note: p.note || null, p_via: 'staff' }), 'Verify payment');
  },
  async reject(evidenceId: string, reason: string) { must(await supabase.rpc('finance_reject_evidence', { p_evidence: evidenceId, p_reason: reason }), 'Reject payment'); },
  async resolveOverpayment(receiptId: string, note: string): Promise<InvoiceState> { return must(await supabase.rpc('finance_resolve_overpayment', { p_receipt: receiptId, p_note: note }), 'Resolve overpayment'); },
  async reverseReceipt(receiptId: string, reason: string): Promise<InvoiceState> { return must(await supabase.rpc('finance_reverse_receipt', { p_receipt: receiptId, p_reason: reason }), 'Reverse receipt'); },
  async reviewReceipts(): Promise<Receipt[]> {
    return must(await supabase.from('finance_receipts').select('*').eq('status', 'posted').eq('needs_review', true).order('created_at'), 'Load receipts');
  },
  async cancelInvoice(id: string, reason: string) { must(await supabase.rpc('finance_cancel_invoice', { p_invoice: id, p_reason: reason }), 'Cancel invoice'); },
  /** An invoice due after its issue date is a credit sale: the server checks the customer's credit terms (20261219120000); creditOverride = a finance manager's reason to allow one outside them. */
  async createInvoice(p: { customerId: string; amount: number; issue: string; due: string; description: string; sourceRef: string; creditOverride?: string }): Promise<InvoiceRow> {
    return must(await supabase.rpc('finance_create_invoice', { p_customer: p.customerId, p_amount: p.amount, p_issue: p.issue, p_due: p.due, p_description: p.description || null, p_source_ref: p.sourceRef || null,
      ...(p.creditOverride?.trim() ? { p_credit_override: p.creditOverride.trim() } : {}) }), 'Issue invoice');
  },
  async staff(): Promise<{ user_id: string; email: string; display_name: string | null; profile_role: string; finance_role: FinanceRole | null }[]> { return must(await supabase.rpc('finance_staff'), 'Load staff'); },
  async setRole(userId: string, role: FinanceRole | null) { must(await supabase.rpc('finance_set_role', { p_user: userId, p_role: role }), 'Change role'); },
  async customers(): Promise<{ id: string; code: string; name: string }[]> { return must(await supabase.from('finance_customers').select('id, code, name').order('name'), 'Load customers'); },
  // ---- shop payment account (from the shop's own QR picture)
  async accounts(): Promise<PaymentAccount[]> { return must(await supabase.from('finance_payment_accounts').select('*').order('created_at', { ascending: false }), 'Load payment accounts'); },
  async describeQr(payload: string): Promise<QrInfo> { return must(await supabase.rpc('finance_qr_describe', { p: payload }), 'Check QR'); },
  async saveAccount(payload: string, label: string): Promise<PaymentAccount> { return must(await supabase.rpc('finance_save_payment_account', { p_payload: payload, p_label: label, p_make_default: true }), 'Save payment account'); },
  async setAccountName(id: string, name: string, alt: string): Promise<PaymentAccount> { return must(await supabase.rpc('finance_set_payment_account_name', { p_account: id, p_name: name, p_name_alt: alt || null }), 'Save the recipient name'); },
  async disableAccount(id: string) { must(await supabase.rpc('finance_disable_payment_account', { p_account: id }), 'Disable payment account'); },
};
