// Payment review & invoices (staff). What a person may do here is decided by their finance role in Supabase
// (viewer / clerk / verifier / manager); the buttons only mirror it. "Slips to check" is the end-of-day review dashboard (finance/SlipReview.tsx). The shop's payment account is set from a picture of
// the shop's own QR: the server checks it is a real Thai QR, and every customer QR is generated server-side from it
// with the exact outstanding amount.
import { useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Plus, QrCode, Upload } from 'lucide-react';
import { toast, useLang } from '../domain/store';
import { t as tl } from '../lib/i18n';
import { Badge, Banner, Button, Card, Empty, ErrText, Field, Input, Modal, PageHead, Select, Tabs, Tx, useConfirm } from '../ui/kit';
import { canFinance, finance, FinanceRole, InvoiceRow, PaymentAccount, QrInfo, Receipt, STATUS, staffStatus } from '../finance/api';
import { review } from '../finance/review';
import SlipReview from '../finance/SlipReview';
import RecordPayment, { type RecordTarget } from '../finance/RecordPayment';
import { decodeQrFromImage } from '../finance/qrImage';
import { dateFmt, dateTimeFmt, money } from '../lib/util';
import { DateInput } from '../ui/DateInput';

type Tab = 'slips' | 'review' | 'invoices' | 'access';
const ROLE_LABEL: Record<FinanceRole, string> = { viewer: 'Viewer', clerk: 'Clerk', verifier: 'Verifier', manager: 'Manager' };

export default function Finance() {
  const lang = useLang();
  const [role, setRole] = useState<FinanceRole | null | undefined>(undefined);
  const [err, setErr] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>('slips');
  // a link from LINE: #/payment-review?evidence=<id> opens that slip on "Slips to check"
  const [params] = useSearchParams();
  const linkedEvidence = params.get('evidence');
  const [counts, setCounts] = useState({ slips: 0, review: 0 });
  const refreshCounts = useCallback(async () => {
    try {
      // awaiting = slips submitted + payments confirmed; a database without the review migration still counts the old queue
      const awaiting = await review.summary(null, null).then((x) => x.awaiting.count).catch(() => finance.queue().then((q) => q.length));
      const r = await finance.reviewReceipts();
      setCounts({ slips: awaiting, review: r.length });
    } catch { /* shown by the tab itself */ }
  }, []);
  useEffect(() => {
    finance.myRole().then((r) => { setRole(r); if (r) void refreshCounts(); })
      .catch((e: Error) => { setErr(/finance_role|schema cache|does not exist|Could not find the function/i.test(e.message) ? tl(lang, 'The finance database part is not set up yet. An administrator needs to apply the finance migration in Supabase.') : e.message); setRole(null); });
  }, [refreshCounts]); // eslint-disable-line react-hooks/exhaustive-deps

  if (role === undefined) return <div className="center" style={{ padding: 60 }}><div className="spinner" /></div>;
  if (!role) return (
    <>
      <PageHead title="Payment review" desc="Verify customer payments and manage invoices." />
      <Card><Empty title="No access to payment review" hint={err ? <ErrText>{err}</ErrText> : 'Ask a manager to give you a finance role (Viewer, Clerk, Verifier or Manager).'} /></Card>
    </>
  );
  return (
    <div>
      <PageHead title="Payment review" desc="Customer slips are evidence only. A payment settles an invoice after you verify it against the bank record."
        actions={<Badge tone="info"><Tx>Your role</Tx>: <Tx>{ROLE_LABEL[role]}</Tx></Badge>} />
      <Card flush>
        <Tabs value={tab} onChange={setTab} tabs={[
          { v: 'slips', label: 'Slips to check', count: counts.slips || '' }, { v: 'review', label: 'Overpayments', count: counts.review || '' },
          { v: 'invoices', label: 'Invoices' },
          ...(canFinance(role, 'manage') ? [{ v: 'access' as const, label: 'Access' }] : []),
        ]} />
        <div style={{ padding: 14 }}>
          {/* Not dark: this tab, and "Record payment" below, appear as soon as the app is deployed. The two settings only switch the AI reader and the manager-only Post of transfers (docs/slip-review.md, "What is dark and what is not"). */}
          {tab === 'slips' && <SlipReview role={role} onChanged={refreshCounts} initialOpenId={linkedEvidence} />}
          {tab === 'review' && <OverpaymentQueue role={role} onChanged={refreshCounts} />}
          {tab === 'invoices' && <Invoices role={role} onChanged={refreshCounts} />}
          {tab === 'access' && canFinance(role, 'manage') && <AccessPanel />}
        </div>
      </Card>
    </div>
  );
}

// ------------------------------------------------------------------------------------------- overpayments
function OverpaymentQueue({ role, onChanged }: { role: FinanceRole; onChanged: () => void }) {
  const lang = useLang();
  const ask = useConfirm();
  const [rows, setRows] = useState<Receipt[] | null>(null);
  const load = useCallback(() => finance.reviewReceipts().then(setRows).catch((e: Error) => { toast('error', e.message); setRows([]); }), []);
  useEffect(() => { void load(); }, [load]);
  if (!rows) return <div className="spinner" />;
  if (!rows.length) return <Empty title="No overpayments to review" />;
  const resolve = async (r: Receipt) => {
    const a = await ask({ title: tl(lang, 'Apply {r}?', { r: r.receipt_no }), body: tl(lang, 'The invoice is credited up to what is outstanding. Any excess stays as the customer’s credit; refund it or apply it to another invoice separately.'), confirmLabel: tl(lang, 'Apply and keep excess as credit'), reason: tl(lang, 'What was agreed with the customer') });
    if (!a.ok) return;
    try { await finance.resolveOverpayment(r.id, a.reason); toast('success', tl(lang, 'Overpayment resolved')); void load(); onChanged(); } catch (e) { toast('error', (e as Error).message); }
  };
  return (
    <div className="table-wrap"><table className="t compact"><thead><tr><th><Tx>Receipt</Tx></th><th><Tx>Received</Tx></th><th><Tx>Bank ref</Tx></th><th style={{ textAlign: 'right' }}><Tx>Amount</Tx></th><th /></tr></thead>
      <tbody>{rows.map((r) => <tr key={r.id}><td><b>{r.receipt_no}</b></td><td className="muted">{dateTimeFmt(r.received_at)}</td><td className="mono">{r.bank_trans_ref}</td><td style={{ textAlign: 'right' }}>{money(r.amount)}</td>
        <td><Button size="sm" variant="primary" disabled={!canFinance(role, 'verify')} onClick={() => resolve(r)}><Tx>Decide</Tx></Button></td></tr>)}</tbody></table></div>
  );
}

// ------------------------------------------------------------------------------------------- invoices
function Invoices({ role, onChanged }: { role: FinanceRole; onChanged: () => void }) {
  const lang = useLang();
  const ask = useConfirm();
  const [rows, setRows] = useState<InvoiceRow[] | null>(null);
  const [filter, setFilter] = useState('');
  const [adding, setAdding] = useState(false);
  const [recording, setRecording] = useState<RecordTarget | null>(null);
  const load = useCallback(() => finance.overview().then(setRows).catch((e: Error) => { toast('error', e.message); setRows([]); }), []);
  useEffect(() => { void load(); }, [load]);
  if (!rows) return <div className="spinner" />;
  const shown = filter === '' ? rows : rows.filter((r) => String(r.status_code) === filter);
  const cancel = async (r: InvoiceRow) => {
    const a = await ask({ title: tl(lang, 'Cancel invoice {n}?', { n: r.invoice_no }), body: tl(lang, 'Only an invoice with no recorded payment can be cancelled. It stays in the history.'), confirmLabel: tl(lang, 'Cancel invoice'), danger: true, reason: tl(lang, 'Reason') });
    if (!a.ok) return;
    try { await finance.cancelInvoice(r.id, a.reason); toast('success', tl(lang, 'Invoice cancelled')); void load(); } catch (e) { toast('error', (e as Error).message); }
  };
  return (
    <div className="col gap-8">
      <div className="row gap-8 wrap">
        <Select sm style={{ width: 'auto' }} value={filter} onChange={(e) => setFilter(e.target.value)} aria-label={tl(lang, 'Status')}>
          <option value="">{tl(lang, 'All statuses')}</option>{Object.entries(STATUS).map(([k, v]) => <option key={k} value={k}>{lang === 'th' ? v.th : v.en}</option>)}</Select>
        {canFinance(role, 'invoice') && <Button size="sm" onClick={() => setAdding(true)}><Plus size={14} /> <Tx>Issue invoice</Tx></Button>}
      </div>
      {!shown.length ? <Empty title="No invoices" /> : (
        <div className="table-wrap"><table className="t compact"><thead><tr><th><Tx>Invoice</Tx></th><th><Tx>Customer</Tx></th><th><Tx>Due</Tx></th><th style={{ textAlign: 'right' }}><Tx>Amount</Tx></th><th style={{ textAlign: 'right' }}><Tx>Paid</Tx></th><th style={{ textAlign: 'right' }}><Tx>Outstanding</Tx></th><th><Tx>Status</Tx></th><th /></tr></thead>
          <tbody>{shown.map((r) => { const s = staffStatus(r); return (
            <tr key={r.id}><td><b>{r.invoice_no}</b><div className="sub">{dateFmt(r.issue_date)}{r.source_ref ? ` · ${r.source_ref}` : ''}</div></td><td>{r.customer_name}</td><td className="muted">{dateFmt(r.due_date)}</td>
              <td style={{ textAlign: 'right' }}>{money(r.amount)}</td><td style={{ textAlign: 'right' }}>{money(r.paid)}</td><td style={{ textAlign: 'right' }}><b>{money(r.outstanding)}</b></td>
              <td><Badge tone={s.tone} dot>{lang === 'th' ? s.th : s.en}</Badge></td>
              <td><div className="row gap-4">
                {canFinance(role, 'verify') && r.status_code !== 8 && r.outstanding > 0 && <Button size="sm" onClick={() => setRecording({ invoiceId: r.id, invoiceNo: r.invoice_no, customer: r.customer_name, customerId: r.customer_id ?? null, outstanding: r.outstanding, confirmedPending: r.confirmed_pending })}><Tx>Record payment</Tx></Button>}
                {canFinance(role, 'manage') && r.status_code !== 8 && r.paid === 0 && <Button size="sm" variant="ghost" onClick={() => cancel(r)}><Tx>Cancel</Tx></Button>}</div></td></tr>); })}</tbody></table></div>
      )}
      {adding && <NewInvoice onClose={() => setAdding(false)} onDone={() => { setAdding(false); void load(); }} />}
      {recording && <RecordPayment target={recording} onClose={() => setRecording(null)} onDone={() => { setRecording(null); void load(); onChanged(); }} />}
    </div>
  );
}

function NewInvoice({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const lang = useLang();
  const [customers, setCustomers] = useState<{ id: string; code: string; name: string }[]>([]);
  const today = new Date().toISOString().slice(0, 10);
  const [f, setF] = useState({ customerId: '', amount: '', issue: today, due: new Date(Date.now() + 30 * 864e5).toISOString().slice(0, 10), description: '', sourceRef: '' });
  const [busy, setBusy] = useState(false);
  // a refused credit sale (CREDIT_NOT_ALLOWED / CREDIT_SUSPENDED / CREDIT_LIMIT): a finance manager may approve it with a reason, which is logged
  const [creditBlock, setCreditBlock] = useState<string | null>(null);
  const [override, setOverride] = useState('');
  const credit = f.due > f.issue;
  useEffect(() => { finance.customers().then((c) => { setCustomers(c); setF((x) => ({ ...x, customerId: x.customerId || c[0]?.id || '' })); }).catch((e: Error) => toast('error', e.message)); }, []);
  const save = async () => {
    setBusy(true);
    try { const i = await finance.createInvoice({ ...f, amount: Number(f.amount), creditOverride: creditBlock ? override : undefined }); toast('success', tl(lang, 'Invoice {n} issued', { n: i.invoice_no })); onDone(); }
    catch (e) { const m = (e as Error).message; if (/CREDIT_(NOT_ALLOWED|SUSPENDED|LIMIT)/.test(m)) { setCreditBlock(m.replace(/^Issue invoice:\s*/, '')); } else toast('error', m); }
    finally { setBusy(false); }
  };
  return (
    <Modal title={tl(lang, 'Issue invoice')} onClose={onClose} footer={<><Button onClick={onClose}><Tx>Cancel</Tx></Button><Button variant="primary" loading={busy} disabled={busy || !f.customerId || !(Number(f.amount) > 0) || (!!creditBlock && override.trim().length < 5)} onClick={save}><Tx>{creditBlock ? 'Approve and issue' : 'Issue'}</Tx></Button></>}>
      <div className="col gap-8">
        {!customers.length && <Banner tone="warn"><Tx>No finance customers yet. Customers must be added (linked to their app sign-in) before invoices can be issued.</Tx></Banner>}
        <Field label="Customer"><Select value={f.customerId} onChange={(e) => { setF({ ...f, customerId: e.target.value }); setCreditBlock(null); }}>{customers.map((c) => <option key={c.id} value={c.id}>{c.code} · {c.name}</option>)}</Select></Field>
        <Field label="Amount (฿)" hint="The amount cannot be changed after issuing."><Input type="number" inputMode="decimal" min={0} step="0.01" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} /></Field>
        <div className="row gap-8"><Field label="Issue date"><DateInput value={f.issue} onChange={(v) => { setF({ ...f, issue: v }); setCreditBlock(null); }} /></Field><Field label="Due date"><DateInput value={f.due} onChange={(v) => { setF({ ...f, due: v }); setCreditBlock(null); }} /></Field></div>
        <div className="muted" style={{ fontSize: 12 }}>{credit ? <Tx>Due after the issue date: this is a credit sale, checked against the customer’s credit terms.</Tx> : <Tx>Due on the issue date: pay now (not a credit sale).</Tx>}</div>
        {creditBlock && <Banner tone="bad">{creditBlock}</Banner>}
        {creditBlock && <Field label="Approve outside the credit terms (finance manager): reason"><Input value={override} maxLength={300} onChange={(e) => setOverride(e.target.value)} placeholder={tl(lang, 'e.g. owner approved by phone')} /></Field>}
        <Field label="Description"><Input maxLength={500} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></Field>
        <Field label="Order / source reference (optional)" hint="Prevents issuing two open invoices for the same order."><Input maxLength={80} value={f.sourceRef} onChange={(e) => setF({ ...f, sourceRef: e.target.value })} /></Field>
      </div>
    </Modal>
  );
}

// ------------------------------------------------------------------------------------------- payment account (QR picture)
const TARGET_TYPE: Record<string, string> = { phone: 'PromptPay (mobile number)', national_id: 'PromptPay (ID / tax number)', e_wallet: 'PromptPay (e-wallet)', biller_id: 'Thai QR bill payment (Biller ID)' };
function maskTarget(t: string) { return t.length > 6 ? `${t.slice(0, 3)}${'•'.repeat(t.length - 6)}${t.slice(-3)}` : t; }

export function AccountPanel({ role }: { role: FinanceRole }) {
  const lang = useLang();
  const ask = useConfirm();
  const [accounts, setAccounts] = useState<PaymentAccount[] | null>(null);
  const [found, setFound] = useState<{ payload: string; info: QrInfo } | null>(null);
  const [label, setLabel] = useState('');
  const [busy, setBusy] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const manage = canFinance(role, 'manage');
  const load = useCallback(() => finance.accounts().then(setAccounts).catch((e: Error) => { toast('error', e.message); setAccounts([]); }), []);
  useEffect(() => { void load(); }, [load]);

  const pick = async (f: File | null) => {
    if (!f) return;
    setBusy(true); setFound(null);
    try {
      const payload = await decodeQrFromImage(f);
      const info = await finance.describeQr(payload);   // the server validates it (Thai QR, checksum, baht, receiving account)
      setFound({ payload, info });
    } catch (e) { toast('error', (e as Error).message); } finally { setBusy(false); }
  };
  const save = async () => {
    if (!found) return;
    const r = await ask({ title: tl(lang, 'Use this account for customer payments?'), body: tl(lang, 'Customers will pay to {t}. Check that it is the shop’s own account.', { t: maskTarget(found.info.target) }), confirmLabel: tl(lang, 'Use this account') });
    if (!r.ok) return;
    setBusy(true);
    try { await finance.saveAccount(found.payload, label.trim() || 'Shop account'); toast('success', tl(lang, 'Payment account saved')); setFound(null); setLabel(''); void load(); } catch (e) { toast('error', (e as Error).message); } finally { setBusy(false); }
  };
  const disable = async (a: PaymentAccount) => {
    const r = await ask({ title: tl(lang, 'Stop using “{n}”?', { n: a.label }), body: tl(lang, 'Customers cannot create new payment QRs until another account is set. QRs already shown still pay this account.'), confirmLabel: tl(lang, 'Stop using'), danger: true });
    if (r.ok) try { await finance.disableAccount(a.id); void load(); } catch (e) { toast('error', (e as Error).message); }
  };
  return (
    <div className="col gap-12">
      <div className="muted" style={{ fontSize: 12.5 }}><Tx>Upload a picture of the shop’s own payment QR (e.g. the one in the bank passbook or app). The system reads the receiving account from it and, for every invoice, makes a new QR from that account with the exact amount still owed. Customers never type the amount.</Tx></div>
      {!accounts ? <div className="spinner" /> : !accounts.some((a) => a.active) && <Banner tone="warn"><Tx>No payment account yet: customers cannot create payment QRs.</Tx></Banner>}
      {accounts?.map((a) => (
        <div key={a.id} className="dev-item">
          <div className="row between"><div><b>{a.label}</b> {a.is_default && a.active && <Badge tone="good"><Tx>in use</Tx></Badge>}{!a.active && <Badge><Tx>stopped</Tx></Badge>}
            <div className="muted" style={{ fontSize: 12 }}><Tx>{TARGET_TYPE[a.target_type] ?? a.target_type}</Tx> · <span className="mono">{maskTarget(a.target)}</span>{a.merchant_name && ` · ${a.merchant_name}`}</div></div>
            {manage && a.active && <Button size="sm" variant="ghost" onClick={() => disable(a)}><Tx>Stop using</Tx></Button>}</div>
          {a.is_default && a.active && !a.merchant_name && <div className="mt8"><Banner tone="warn"><Tx>This account has no recipient name. Customers cannot compare it with their banking app, and the slip check would flag every slip paid by this QR as paid to somebody else.</Tx></Banner></div>}
          {manage && a.is_default && a.active && <AccountName key={`${a.id}:${a.merchant_name}:${a.slip_name_alt}`} account={a} onSaved={load} />}
        </div>
      ))}
      {manage ? (
        <div className="col gap-8">
          <input ref={file} type="file" hidden accept="image/png,image/jpeg,image/webp" onChange={(e) => { const f = e.target.files?.[0] ?? null; e.target.value = ''; void pick(f); }} />
          <div><Button loading={busy && !found} disabled={busy} onClick={() => file.current?.click()}><Upload size={15} /> <Tx>Upload the shop’s QR picture</Tx></Button></div>
          {found && (
            <div className="dev-item">
              <div className="row gap-6"><QrCode size={18} /><b><Tx>QR read successfully</Tx></b></div>
              <div style={{ fontSize: 13 }}><Tx>{TARGET_TYPE[found.info.target_type] ?? found.info.target_type}</Tx>: <b className="mono">{maskTarget(found.info.target)}</b>{found.info.merchant_name && <> · {found.info.merchant_name}</>}</div>
              {found.info.has_amount && <div className="muted" style={{ fontSize: 12 }}><Tx>This QR already has an amount; it is ignored. Each customer QR gets its own amount.</Tx></div>}
              {found.info.kind === 'bill_payment' && <div className="muted" style={{ fontSize: 12 }}><Tx>This is a bank bill-payment QR. Test one real payment with a banking app before you rely on it.</Tx></div>}
              <Field label="Name for this account"><Input maxLength={80} value={label} placeholder={tl(lang, 'e.g. KBank company account')} onChange={(e) => setLabel(e.target.value)} /></Field>
              <div className="row gap-6"><Button variant="primary" loading={busy} disabled={busy} onClick={save}><Tx>Use this account</Tx></Button><Button onClick={() => setFound(null)}><Tx>Cancel</Tx></Button></div>
            </div>
          )}
        </div>
      ) : <div className="muted" style={{ fontSize: 12 }}><Tx>Only a manager can change the payment account.</Tx></div>}
    </div>
  );
}

/** The name a customer sees in their banking app and on the slip: shown on the payment card and compared with every slip paid by this QR. */
function AccountName({ account, onSaved }: { account: PaymentAccount; onSaved: () => void }) {
  const lang = useLang();
  const [name, setName] = useState(account.merchant_name ?? '');
  const [alt, setAlt] = useState(account.slip_name_alt ?? '');
  const [busy, setBusy] = useState(false);
  const dirty = name.trim() !== (account.merchant_name ?? '') || alt.trim() !== (account.slip_name_alt ?? '');
  const save = async () => {
    setBusy(true);
    try { await finance.setAccountName(account.id, name.trim(), alt.trim()); toast('success', tl(lang, 'Recipient name saved')); onSaved(); }
    catch (e) { toast('error', /INVALID_NAME/.test((e as Error).message) ? tl(lang, 'Write the full name, at least 3 letters without the title') : (e as Error).message); } finally { setBusy(false); }
  };
  return (
    <div className="col gap-6 mt8" data-testid="account-name">
      <Field label="Recipient name as the banking app shows it"><Input maxLength={120} value={name} onChange={(e) => setName(e.target.value)} /></Field>
      <Field label="The same name in English (optional)"><Input maxLength={120} value={alt} onChange={(e) => setAlt(e.target.value)} /></Field>
      <div><Button size="sm" variant="primary" loading={busy} disabled={busy || !dirty || name.trim().length < 3} onClick={save}><Tx>Save recipient name</Tx></Button></div>
    </div>
  );
}

// ------------------------------------------------------------------------------------------- access
function AccessPanel() {
  const lang = useLang();
  const [rows, setRows] = useState<{ user_id: string; email: string; display_name: string | null; profile_role: string; finance_role: FinanceRole | null }[] | null>(null);
  const load = useCallback(() => finance.staff().then(setRows).catch((e: Error) => { toast('error', e.message); setRows([]); }), []);
  useEffect(() => { void load(); }, [load]);
  if (!rows) return <div className="spinner" />;
  return (
    <div className="col gap-8">
      <div className="muted" style={{ fontSize: 12.5 }}><Tx>Verifying payments, resolving overpayments, reversing receipts and changing the payment account are limited to these roles. A SUPER_ADMIN is always a manager.</Tx></div>
      <div className="table-wrap"><table className="t compact"><thead><tr><th><Tx>Employee</Tx></th><th><Tx>Account role</Tx></th><th><Tx>Finance role</Tx></th></tr></thead>
        <tbody>{rows.map((r) => (
          <tr key={r.user_id}><td>{r.display_name || r.email}<div className="sub">{r.email}</div></td><td className="muted">{r.profile_role}</td>
            <td>{r.profile_role === 'SUPER_ADMIN' ? <Badge tone="good"><Tx>Manager</Tx></Badge> : (
              <Select sm style={{ width: 'auto' }} value={r.finance_role ?? ''} aria-label={tl(lang, 'Finance role')} onChange={async (e) => {
                try { await finance.setRole(r.user_id, (e.target.value || null) as FinanceRole | null); toast('success', tl(lang, 'Access updated')); void load(); } catch (er) { toast('error', (er as Error).message); }
              }}><option value="">{tl(lang, 'No access')}</option>{(['viewer', 'clerk', 'verifier', 'manager'] as FinanceRole[]).map((x) => <option key={x} value={x}>{ROLE_LABEL[x]}</option>)}</Select>)}</td></tr>))}</tbody></table></div>
    </div>
  );
}
