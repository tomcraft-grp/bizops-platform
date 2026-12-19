// Receivables → "Outstanding & aging": the customer debtors from the server (finance/arDebtors.ts), the account of one customer (statement, aging,
// credit terms, link to an opening-balance customer) and receiving money against either ledger with the existing, already-proven forms:
// opening balances → OpeningReceivables' ReceiveModal (ar_receive_payment), invoices → CentralPaymentForm (finance_receive_payment).
import { useEffect, useMemo, useState } from 'react';
import { Link2, RefreshCw, Search, Unlink, UserPlus, Wallet } from 'lucide-react';
import { toast, useLang } from '../domain/store';
import { t as tl } from '../lib/i18n';
import { dateFmt, money, money0 } from '../lib/util';
import { Badge, Banner, Button, Card, Check, DataTable, Drawer, Empty, Field, Input, Modal, Seg, Select, Skeleton, Textarea, Tx, useHas } from '../ui/kit';
import { accountStatus, creditProblems, debtorsApi, filterDebtors, OWING, runningBalance, type AccountStatus, type CreditFilter, type Debtor, type HistoryLine, type ShowFilter, type StatusFilter } from './arDebtors';
import { canFinance, finance, type FinanceRole } from './api';
import { centralApi, describeCentralError, type CentralCustomer, type CentralInvoice } from './centralAr';
import { CentralPaymentForm } from './CentralReceivables';
import { ReceiveModal } from '../pages/OpeningReceivables';
import { loadOpeningAr, loadReceiptAccounts, type ArAccount, type ArData } from '../lib/arApi';

const KIND_LABEL: Record<Debtor['kind'], string> = { line_member: 'LINE member', store: 'Store customer', opening: 'Opening balance only' };
const STATUS_BADGE: Record<AccountStatus, { label: string; tone: 'good' | 'warn' | 'bad' | 'info' }> = {
  over_limit: { label: 'Over the credit limit', tone: 'bad' }, suspended: { label: 'Credit suspended', tone: 'bad' }, overdue: { label: 'Overdue', tone: 'warn' },
  owing: { label: 'Owing', tone: 'info' }, paid_up: { label: 'Paid up', tone: 'good' },
};
const errText = (e: unknown) => describeCentralError(e);

export function useFinanceRole() {
  const [role, setRole] = useState<FinanceRole | null>(null);
  useEffect(() => { finance.myRole().then(setRole).catch(() => setRole(null)); }, []);
  return role;
}

export function CreditBadge({ d }: { d: Debtor }) {
  const lang = useLang();
  if (!d.credit_allowed) return <Badge><Tx>Pay now</Tx></Badge>;
  if (d.credit_status === 'suspended') return <Badge tone="bad"><Tx>Credit suspended</Tx></Badge>;
  return <Badge tone="good">{tl(lang, 'Credit · {n} days', { n: d.credit_days })}</Badge>;
}

// ---------------------------------------------------------------------------------------------- the list
export function DebtorsTable({ rows, onOpen }: { rows: Debtor[]; onOpen: (d: Debtor) => void }) {
  const lang = useLang();
  const [q, setQ] = useState('');
  const [show, setShow] = useState<ShowFilter>('owing');
  const [credit, setCredit] = useState<CreditFilter>('any');
  const [status, setStatus] = useState<StatusFilter>('any');
  const shown = useMemo(() => filterDebtors(rows, { q, show, credit, status }), [rows, q, show, credit, status]);
  return (
    <DataTable rows={shown} rowKey={(d) => d.key} pageSize={15} query={q} onQuery={setQ} resetKey={`${show}|${credit}|${status}|${q}`} onRow={onOpen}
      initialSort={{ key: 'o', dir: 'desc' }}
      toolbar={<div className="row gap-8 wrap">
        <Seg value={show} onChange={setShow} options={[{ v: 'owing', label: 'Owing' }, { v: 'all', label: 'All customers' }]} />
        <Select sm style={{ width: 170 }} value={credit} onChange={(e) => setCredit(e.target.value as CreditFilter)} aria-label={tl(lang, 'Credit')}>
          <option value="any">{tl(lang, 'Any credit')}</option><option value="allowed">{tl(lang, 'May buy on credit')}</option><option value="not_allowed">{tl(lang, 'Pay now only')}</option></Select>
        <Select sm style={{ width: 170 }} value={status} onChange={(e) => setStatus(e.target.value as StatusFilter)} aria-label={tl(lang, 'Account status')}>
          <option value="any">{tl(lang, 'Any status')}</option><option value="active">{tl(lang, 'Credit active')}</option><option value="suspended">{tl(lang, 'Credit suspended')}</option>
          <option value="over_limit">{tl(lang, 'Over the credit limit')}</option><option value="overdue">{tl(lang, 'Overdue')}</option></Select>
      </div>}
      empty={<Empty title={show === 'owing' && !q ? 'No customer owes anything' : 'No customer matches'} hint={show === 'owing' && !q ? 'Choose “All customers” or search to find customers who owe nothing.' : undefined} />}
      cols={[
        { key: 'n', header: 'Customer', sort: (d) => d.name, render: (d) => <><b>{d.name}</b><div className="sub mono">{d.code}{d.opening_code && d.opening_code !== d.code ? ` · ${d.opening_code}` : ''}</div></> },
        { key: 'k', header: 'Type', hideSm: true, sort: (d) => d.kind, render: (d) => <Badge tone={d.kind === 'line_member' ? 'info' : undefined}><Tx>{KIND_LABEL[d.kind]}</Tx></Badge> },
        { key: 'c', header: 'Credit', render: (d) => <CreditBadge d={d} /> },
        { key: 'ob', header: 'Opening balance', num: true, hideSm: true, sort: (d) => d.opening_balance, render: (d) => (d.opening_balance > OWING ? money(d.opening_balance) : <span className="muted">–</span>) },
        { key: 'cs', header: 'Credit sales', num: true, hideSm: true, sort: (d) => d.credit_sales, render: (d) => (d.credit_sales > OWING ? money(d.credit_sales) : <span className="muted">–</span>) },
        { key: 'p', header: 'Payments received', num: true, hideSm: true, sort: (d) => d.payments, render: (d) => (d.payments > OWING ? money(d.payments) : <span className="muted">–</span>) },
        { key: 'o', header: 'Outstanding', num: true, sort: (d) => d.outstanding, render: (d) => <b className={d.over_limit ? 'bad' : ''}>{money(d.outstanding)}</b> },
        { key: 'l', header: 'Credit limit', num: true, hideSm: true, sort: (d) => d.credit_limit ?? -1, render: (d) => !d.credit_allowed ? <span className="muted">–</span>
          : d.credit_limit == null ? <span className="muted"><Tx>No limit</Tx></span> : <>{money0(d.credit_limit)}<div className={`sub ${(d.available_credit ?? 0) < 0 ? 'bad' : ''}`}>{tl(lang, '{amount} available', { amount: money0(d.available_credit ?? 0) })}</div></> },
        { key: 'lp', header: 'Last payment', hideSm: true, sort: (d) => d.last_payment_date ?? '', render: (d) => (d.last_payment_date ? dateFmt(d.last_payment_date) : <span className="muted">–</span>) },
        { key: 'la', header: 'Last activity', hideSm: true, sort: (d) => d.last_activity_date ?? '', render: (d) => (d.last_activity_date ? dateFmt(d.last_activity_date) : <span className="muted">–</span>) },
        { key: 's', header: 'Status', sort: (d) => accountStatus(d), render: (d) => { const s = STATUS_BADGE[accountStatus(d)]; return <Badge tone={s.tone} dot><Tx>{s.label}</Tx></Badge>; } },
      ]} />
  );
}

/** Header button: choose a customer who owes, then their account opens (where the payment is received). */
export function ReceivePicker({ rows, onPick, onClose }: { rows: Debtor[]; onPick: (d: Debtor) => void; onClose: () => void }) {
  const lang = useLang();
  const owing = rows.filter((d) => d.outstanding > OWING).sort((a, b) => a.name.localeCompare(b.name, 'th'));
  const [key, setKey] = useState('');
  return (
    <Modal title="Receive payment" size="sm" onClose={onClose} footer={<><Button onClick={onClose}><Tx>Cancel</Tx></Button><Button variant="primary" disabled={!key} onClick={() => { const d = rows.find((x) => x.key === key); if (d) onPick(d); }}><Tx>Continue</Tx></Button></>}>
      <Field label="Customer">
        <Select value={key} onChange={(e) => setKey(e.target.value)} aria-label={tl(lang, 'Customer')}>
          <option value="">{tl(lang, 'Select…')}</option>
          {owing.map((d) => <option key={d.key} value={d.key}>{d.name} · {d.code} — {tl(lang, 'owes {amount}', { amount: money0(d.outstanding) })}</option>)}
        </Select>
      </Field>
      {!owing.length && <div className="muted mt8"><Tx>No customer owes anything.</Tx></div>}
    </Modal>
  );
}

// ---------------------------------------------------------------------------------------------- one customer's account
export function DebtorDrawer({ debtor, role, onClose, onChanged }: { debtor: Debtor; role: FinanceRole | null; onClose: () => void; onChanged: (d?: Debtor) => void }) {
  const lang = useLang();
  const canReceiveOpening = useHas('receivables:create');
  const [hist, setHist] = useState<HistoryLine[] | null>(null);
  const [histErr, setHistErr] = useState<string | null>(null);
  const [receive, setReceive] = useState<'opening' | 'central' | null>(null);
  const loadHist = () => { setHist(null); setHistErr(null); debtorsApi.history(debtor).then(setHist).catch((e) => setHistErr(errText(e))); };
  useEffect(loadHist, [debtor.key, debtor.outstanding, debtor.finance_customer_id, debtor.opening_customer_id]); // eslint-disable-line react-hooks/exhaustive-deps
  const lines = useMemo(() => (hist ? runningBalance(hist) : []), [hist]);
  const done = () => { setReceive(null); onChanged(); };
  return (
    <Drawer title={debtor.name} sub={<span className="mono">{debtor.code}{debtor.opening_code && debtor.opening_code !== debtor.code ? ` · ${debtor.opening_code}` : ''}{debtor.phone ? ` · ${debtor.phone}` : ''}</span>} onClose={onClose}>
      <div className="col gap-16" data-testid="debtor-drawer">
        <div className="row gap-6 wrap"><Badge tone={debtor.kind === 'line_member' ? 'info' : undefined}><Tx>{KIND_LABEL[debtor.kind]}</Tx></Badge><CreditBadge d={debtor} />
          {(() => { const s = STATUS_BADGE[accountStatus(debtor)]; return <Badge tone={s.tone} dot><Tx>{s.label}</Tx></Badge>; })()}</div>
        <table className="t compact"><tbody>
          <tr><td><Tx>Opening balance</Tx></td><td className="num">{money(debtor.opening_balance)}</td></tr>
          <tr><td><Tx>Credit sales</Tx></td><td className="num">+ {money(debtor.credit_sales)}</td></tr>
          <tr><td><Tx>Payments received</Tx></td><td className="num">− {money(debtor.payments)}</td></tr>
          <tr className="total"><td><b><Tx>Outstanding</Tx></b></td><td className="num"><b className={debtor.over_limit ? 'bad' : ''} data-testid="debtor-outstanding">{money(debtor.outstanding)}</b></td></tr>
          {debtor.opening_balance > OWING && <tr><td className="muted"><Tx>of which opening balance</Tx></td><td className="num muted">{money(debtor.opening_left)}</td></tr>}
          {debtor.credit_sales > OWING && <tr><td className="muted"><Tx>of which invoices</Tx></td><td className="num muted">{money(debtor.central_outstanding)}</td></tr>}
          {debtor.confirmed_pending > OWING && <tr><td className="muted"><Tx>Recorded, waiting to post</Tx></td><td className="num muted">{money(debtor.confirmed_pending)}</td></tr>}
          {debtor.credit_allowed && <tr><td><Tx>Available credit</Tx></td><td className="num">{debtor.available_credit == null ? <Tx>No limit</Tx> : <b className={debtor.available_credit < 0 ? 'bad' : 'good'}>{money(debtor.available_credit)}</b>}</td></tr>}
        </tbody></table>
        {debtor.outstanding > OWING && !debtor.credit_allowed && <Banner tone="warn"><Tx>This customer owes money but is not allowed to buy on credit. The debt still counts in full; new credit sales are refused until a finance manager allows credit.</Tx></Banner>}
        <div className="row gap-8 wrap">
          {debtor.opening_left > OWING && debtor.opening_customer_id && canReceiveOpening && <Button variant="primary" onClick={() => setReceive('opening')}><Wallet size={14} />{' '}<Tx>Receive against the opening balance</Tx></Button>}
          {debtor.central_outstanding > OWING && debtor.finance_customer_id && canFinance(role, 'verify') && <Button variant="primary" onClick={() => setReceive('central')}><Wallet size={14} />{' '}<Tx>Receive against invoices</Tx></Button>}
        </div>

        {debtor.outstanding > OWING && <Card title={tl(lang, 'Age of what is owed (from the document date)')} flush>
          <table className="t compact"><thead><tr><th className="num">0–30</th><th className="num">31–60</th><th className="num">61–90</th><th className="num">90+</th>{debtor.age_unknown > OWING && <th className="num"><Tx>No date</Tx></th>}</tr></thead>
            <tbody><tr>{[debtor.age_0_30, debtor.age_31_60, debtor.age_61_90, debtor.age_90_plus].map((v, i) => <td key={i} className={`num ${i >= 2 && v > OWING ? 'bad' : ''}`}>{v > OWING ? money0(v) : '–'}</td>)}
              {debtor.age_unknown > OWING && <td className="num">{money0(debtor.age_unknown)}</td>}</tr></tbody></table>
          {debtor.overdue > OWING && <div className="muted" style={{ padding: '8px 14px' }}>{tl(lang, '{amount} of invoices is past the due date.', { amount: money(debtor.overdue) })}</div>}
        </Card>}

        <CreditCard debtor={debtor} role={role} onSaved={onChanged} />
        <LinkCard debtor={debtor} role={role} onLinked={onChanged} />

        <Card title={tl(lang, 'Account statement')} flush>
          {histErr ? <div style={{ padding: 14 }}><Banner tone="bad">{tl(lang, histErr)}{' '}<Button size="sm" onClick={loadHist}><RefreshCw size={14} />{' '}<Tx>Retry</Tx></Button></Banner></div>
            : !hist ? <div style={{ padding: 14 }}><Skeleton h={120} /></div>
            : !lines.length ? <Empty title="No documents yet" />
            : <div className="table-wrap"><table className="t compact" data-testid="debtor-history"><thead><tr><th><Tx>Date</Tx></th><th><Tx>Document</Tx></th><th className="num"><Tx>Owed</Tx></th><th className="num"><Tx>Paid</Tx></th><th className="num"><Tx>Balance</Tx></th></tr></thead>
              <tbody>{lines.map((l, i) => (
                <tr key={i} className={l.info != null ? 'muted' : ''}>
                  <td>{l.date ? dateFmt(l.date) : '–'}</td>
                  <td><b className="mono">{l.ref}</b> <Badge tone={HIST_TONE[l.kind]}><Tx>{HIST_LABEL[l.kind]}</Tx></Badge>{l.description && <div className="sub">{l.description}</div>}{l.info != null && <div className="sub">{tl(lang, 'Not counted: {amount}', { amount: money(l.info) })}</div>}</td>
                  <td className="num">{l.debit > 0 ? money(l.debit) : ''}</td><td className="num">{l.credit > 0 ? money(l.credit) : ''}</td><td className="num"><b>{money(l.balance)}</b></td>
                </tr>))}</tbody></table></div>}
        </Card>
      </div>
      {receive === 'opening' && debtor.opening_customer_id && <OpeningReceive openingId={debtor.opening_customer_id} onClose={() => setReceive(null)} onDone={done} />}
      {receive === 'central' && debtor.finance_customer_id && <CentralReceive customerId={debtor.finance_customer_id} name={debtor.name} onClose={() => { setReceive(null); onChanged(); }} />}
    </Drawer>
  );
}
const HIST_LABEL: Record<HistoryLine['kind'], string> = {
  opening: 'Opening balance', opening_receipt: 'Payment', opening_receipt_voided: 'Voided payment', invoice: 'Invoice', invoice_cancelled: 'Cancelled invoice', payment: 'Payment', payment_reversed: 'Reversed payment',
};
const HIST_TONE: Record<HistoryLine['kind'], 'good' | 'warn' | 'bad' | 'info' | undefined> = {
  opening: 'warn', opening_receipt: 'good', opening_receipt_voided: 'bad', invoice: 'info', invoice_cancelled: 'bad', payment: 'good', payment_reversed: 'bad',
};

// ---------------------------------------------------------------------------------------------- credit terms
function CreditCard({ debtor, role, onSaved }: { debtor: Debtor; role: FinanceRole | null; onSaved: (d?: Debtor) => void }) {
  const lang = useLang();
  const isManager = canFinance(role, 'manage');
  const init = () => ({ allowed: debtor.credit_allowed, limit: debtor.credit_limit == null ? '' : String(debtor.credit_limit), days: String(debtor.credit_days), status: (debtor.credit_status ?? 'active') as 'active' | 'suspended', note: debtor.credit_note ?? '', reason: '' });
  const [f, setF] = useState(init);
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { setF(init()); setEditing(false); setError(null); }, [debtor.key, debtor.credit_updated_at]); // eslint-disable-line react-hooks/exhaustive-deps
  const changed = f.allowed !== debtor.credit_allowed || (f.limit.trim() === '' ? null : Number(f.limit)) !== debtor.credit_limit || Number(f.days) !== debtor.credit_days
    || f.status !== (debtor.credit_status ?? 'active') || (f.note.trim() || null) !== (debtor.credit_note ?? null);
  const problems = creditProblems(f, changed);
  const save = async () => {
    if (!debtor.finance_customer_id) return;
    setBusy(true); setError(null);
    try {
      const d = await debtorsApi.setTerms(debtor.finance_customer_id, { allowed: f.allowed, limit: f.limit.trim() === '' ? null : Number(f.limit), days: Number(f.days), status: f.status, note: f.note, reason: f.reason });
      toast('success', tl(lang, 'Credit terms of {name} saved.', { name: debtor.name }));
      setEditing(false); onSaved(d);
    } catch (e) { setError(errText(e)); } finally { setBusy(false); }
  };
  return (
    <Card title={tl(lang, 'Credit terms')}>
      <div className="col gap-8">
        <div className="row between wrap gap-8">
          <div>{debtor.credit_allowed
            ? <>{tl(lang, 'May buy on credit: pays within {n} days.', { n: debtor.credit_days })}{' '}{debtor.credit_limit == null ? <Tx>No credit limit.</Tx> : tl(lang, 'Credit limit {amount}.', { amount: money(debtor.credit_limit) })}{debtor.credit_status === 'suspended' && <>{' '}<b className="bad"><Tx>Suspended: no new credit sales.</Tx></b></>}</>
            : <Tx>Pays at the time of purchase. Credit sales (invoices with time to pay) are refused.</Tx>}
            {debtor.credit_note && <div className="sub">{debtor.credit_note}</div>}</div>
          {isManager && debtor.finance_customer_id && !editing && <Button size="sm" onClick={() => setEditing(true)}><Tx>Change credit terms</Tx></Button>}
        </div>
        {!debtor.finance_customer_id && <div className="muted"><Tx>Credit terms are kept on the customer’s central record: link this opening-balance customer first (below).</Tx></div>}
        {!isManager && debtor.finance_customer_id && <div className="muted" style={{ fontSize: 12 }}><Tx>Only a finance manager can change credit terms.</Tx></div>}
        {editing && (
          <div className="col gap-8" data-testid="credit-form">
            <Check checked={f.allowed} onChange={(v) => setF({ ...f, allowed: v })}><Tx>Allow credit (buy now, pay later)</Tx></Check>
            <div className="form-grid">
              <Field label="Credit limit (฿)" hint={tl(lang, 'Empty = no limit. The limit covers the opening balance and open invoices together.')}><Input inputMode="decimal" value={f.limit} disabled={!f.allowed} onChange={(e) => setF({ ...f, limit: e.target.value })} aria-label={tl(lang, 'Credit limit (฿)')} /></Field>
              <Field label="Payment terms (days)"><Input inputMode="numeric" value={f.days} disabled={!f.allowed} onChange={(e) => setF({ ...f, days: e.target.value })} aria-label={tl(lang, 'Payment terms (days)')} /></Field>
              <Field label="Credit status"><Select value={f.status} onChange={(e) => setF({ ...f, status: e.target.value as 'active' | 'suspended' })} aria-label={tl(lang, 'Credit status')}><option value="active">{tl(lang, 'Active')}</option><option value="suspended">{tl(lang, 'Suspended')}</option></Select></Field>
            </div>
            <Field label="Internal note (staff only)"><Textarea value={f.note} maxLength={1000} onChange={(e) => setF({ ...f, note: e.target.value })} /></Field>
            <Field label="Reason for the change (kept in the log)"><Input value={f.reason} maxLength={300} onChange={(e) => setF({ ...f, reason: e.target.value })} aria-label={tl(lang, 'Reason for the change (kept in the log)')} /></Field>
            {changed && problems.length > 0 && <Banner tone="warn">{problems.map((p) => tl(lang, p)).join(' ')}</Banner>}
            {error && <Banner tone="bad">{tl(lang, error)}</Banner>}
            <div className="row gap-8"><Button variant="primary" disabled={busy || !changed || problems.length > 0} onClick={() => void save()}><Tx>Save credit terms</Tx></Button><Button onClick={() => { setF(init()); setEditing(false); setError(null); }}><Tx>Cancel</Tx></Button></div>
          </div>
        )}
      </div>
    </Card>
  );
}

// ---------------------------------------------------------------------------------------------- opening customer <-> central customer
function LinkCard({ debtor, role, onLinked }: { debtor: Debtor; role: FinanceRole | null; onLinked: (d?: Debtor) => void }) {
  const lang = useLang();
  const canLink = canFinance(role, 'invoice');
  const [q, setQ] = useState(debtor.name);
  const [found, setFound] = useState<CentralCustomer[] | null>(null);
  const [phone, setPhone] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!debtor.opening_customer_id) return null;
  const linked = !!debtor.finance_customer_id;
  const search = async () => { setBusy(true); setError(null); try { setFound(await centralApi.search(q.trim())); } catch (e) { setError(errText(e)); } finally { setBusy(false); } };
  const link = async (p: { customerId?: string | null; create?: boolean }) => {
    setBusy(true); setError(null);
    try { const d = await debtorsApi.linkOpening(debtor.opening_customer_id!, { ...p, phone, reason }); toast('success', tl(lang, '{name} is now one customer account.', { name: d.name })); onLinked(d); }
    catch (e) { setError(errText(e)); } finally { setBusy(false); }
  };
  if (linked) return (
    <Card title={tl(lang, 'Opening-balance record')}>
      <div className="col gap-8">
        <div>{tl(lang, 'The opening balance imported as {code} belongs to this customer. Its documents stay where they are; only the list and the credit check see them together.', { code: debtor.opening_code ?? '' })}</div>
        {canLink && <div className="row gap-8 wrap"><Input value={reason} onChange={(e) => setReason(e.target.value)} placeholder={tl(lang, 'Reason to remove the link')} aria-label={tl(lang, 'Reason to remove the link')} style={{ maxWidth: 280 }} />
          <Button size="sm" disabled={busy || reason.trim().length < 3} onClick={() => void link({ customerId: null })}><Unlink size={14} />{' '}<Tx>Remove the link</Tx></Button></div>}
        {error && <Banner tone="bad">{tl(lang, error)}</Banner>}
      </div>
    </Card>
  );
  return (
    <Card title={tl(lang, 'Link to a customer record')}>
      <div className="col gap-8" data-testid="link-opening">
        <div className="muted"><Tx>This customer exists only in the opening balances imported from the old workbook. Link them to their customer record (the same person, with or without LINE) to give credit terms and see everything in one account. Create a record only if they have none.</Tx></div>
        {!canLink ? <div className="muted" style={{ fontSize: 12 }}><Tx>Linking needs a finance role (clerk or above).</Tx></div> : <>
          <div className="row gap-8"><Input value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') void search(); }} aria-label={tl(lang, 'Phone or name')} placeholder={tl(lang, 'Phone or name')} />
            <Button onClick={() => void search()} disabled={busy || q.trim().length < 2}><Search size={14} />{' '}<Tx>Search</Tx></Button></div>
          {found && (found.length ? <table className="t compact"><tbody>{found.map((c) => (
            <tr key={c.id}><td><b>{c.name}</b><div className="sub mono">{c.code}{c.has_app ? ` · ${tl(lang, 'uses the app')}` : ''}</div></td><td className="num">{money(c.outstanding)}</td>
              <td className="r"><Button size="sm" disabled={busy} onClick={() => void link({ customerId: c.id })}><Link2 size={14} />{' '}<Tx>This is the customer</Tx></Button></td></tr>))}</tbody></table>
            : <div className="muted"><Tx>No customer record matches.</Tx></div>)}
          <div className="row gap-8 wrap"><Input value={phone} onChange={(e) => setPhone(e.target.value)} inputMode="tel" placeholder={tl(lang, 'Phone (optional)')} aria-label={tl(lang, 'Phone (optional)')} style={{ maxWidth: 200 }} />
            <Button disabled={busy} onClick={() => void link({ create: true })}><UserPlus size={14} />{' '}<Tx>Create a customer record from this customer</Tx></Button></div>
        </>}
        {error && <Banner tone="bad">{tl(lang, error)}</Banner>}
      </div>
    </Card>
  );
}

// ---------------------------------------------------------------------------------------------- receiving money (existing forms)
function OpeningReceive({ openingId, onClose, onDone }: { openingId: string; onClose: () => void; onDone: () => void }) {
  const lang = useLang();
  const [data, setData] = useState<ArData | null>(null);
  const [accounts, setAccounts] = useState<ArAccount[]>([]);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    loadOpeningAr().then((r) => (r.error || !r.data ? setError(r.error ?? 'Could not load opening balances.') : setData(r.data))).catch((e) => setError(String(e?.message ?? e)));
    loadReceiptAccounts().then((r) => setAccounts(r.data)).catch(() => setAccounts([]));
  }, []);
  const customer = data?.customers.find((c) => c.customer_id === openingId);
  if (error || (data && !customer)) return <Modal title="Receive payment" size="sm" onClose={onClose} footer={<Button onClick={onClose}><Tx>Close</Tx></Button>}><Banner tone="bad">{tl(lang, error ?? 'This customer has no opening balance left.')}</Banner></Modal>;
  if (!data || !customer) return <Modal title="Receive payment" size="sm" onClose={onClose}><Skeleton h={160} /></Modal>;
  return <ReceiveModal customer={customer} data={data} accounts={accounts} onClose={onClose} onDone={onDone} />;
}

function CentralReceive({ customerId, name, onClose }: { customerId: string; name: string; onClose: () => void }) {
  const lang = useLang();
  const [state, setState] = useState<{ customer: CentralCustomer; invoices: CentralInvoice[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = async () => { try { setState(await centralApi.openInvoices(customerId)); } catch (e) { setError(errText(e)); } };
  useEffect(() => { void load(); }, [customerId]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <Modal title={`${tl(lang, 'Receive payment')} — ${name}`} size="lg" onClose={onClose} footer={<Button onClick={onClose}><Tx>Close</Tx></Button>}>
      {error ? <Banner tone="bad">{tl(lang, error)}</Banner> : !state ? <Skeleton h={160} /> : <CentralPaymentForm customer={state.customer} invoices={state.invoices} onSaved={load} />}
    </Modal>
  );
}
