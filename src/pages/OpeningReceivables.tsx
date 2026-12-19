import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Check, RefreshCw } from 'lucide-react';
import { Badge, Banner, Button, Card, DataTable, DateInput, Empty, Field, Input, Kpi, Modal, NumInput, Seg, Select, Skeleton, Tx, useHas } from '../ui/kit';
import { dateFmt, dateTimeFmt, money, money0 } from '../lib/util';
import { t } from '../lib/i18n';
import { toast, useLang } from '../domain/store';
import {
  AR_METHODS, METHOD_ACCOUNTS, accountLabel, accountsFor, loadOpeningAr, loadReceiptAccounts, previewFifo, receiptAccount, receivePayment, voidReceipt,
  type ArAccount, type ArCustomerBalance, type ArData, type ArMethod, type ArReceipt,
} from '../lib/arApi';

type State = { status: 'loading' } | { status: 'error'; message: string } | { status: 'ready'; data: ArData };
// today in this device's own calendar (toISOString() is UTC and gives yesterday between midnight and 07:00 in Bangkok)
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
// the account last used for each method on this device, offered first next time (the user still sees it and can change it)
const LAST_KEY = 'ar.receiveAccount.v1';
const lastAccount = (m: ArMethod): string | null => { try { return (JSON.parse(localStorage.getItem(LAST_KEY) ?? '{}') as Record<string, string>)[m] ?? null; } catch { return null; } };
const rememberAccount = (m: ArMethod, id: string | null) => {
  try { const o = JSON.parse(localStorage.getItem(LAST_KEY) ?? '{}') as Record<string, string>; if (id) o[m] = id; else delete o[m]; localStorage.setItem(LAST_KEY, JSON.stringify(o)); } catch { /* private mode */ }
};

// Opening AR balances (and payments received against them) from Supabase. Three explicit states: loading,
// error (with retry), empty (nothing imported). Never shows placeholder numbers.
export default function OpeningReceivables() {
  const [state, setState] = useState<State>({ status: 'loading' });
  const [view, setView] = useState<'customer' | 'invoice' | 'receipts'>('customer');
  const [receiveFor, setReceiveFor] = useState<ArCustomerBalance | null>(null);
  const [voiding, setVoiding] = useState<ArReceipt | null>(null);
  const [accounts, setAccounts] = useState<ArAccount[]>([]);
  const lang = useLang();
  const canCreate = useHas('receivables:create');
  const canCancel = useHas('receivables:cancel');

  const load = useCallback((quiet = false) => {
    if (!quiet) setState({ status: 'loading' });
    loadOpeningAr()
      .then((r) => setState(r.error || !r.data ? { status: 'error', message: r.error ?? 'Unknown error' } : { status: 'ready', data: r.data }))
      .catch((e) => setState({ status: 'error', message: String(e?.message ?? e) }));
  }, []);
  useEffect(() => load(), [load]);
  useEffect(() => { loadReceiptAccounts().then((r) => setAccounts(r.data)).catch(() => setAccounts([])); }, []);

  const totals = useMemo(() => {
    if (state.status !== 'ready') return null;
    const c = state.data.customers;
    const sum = (k: 'outstanding_total' | 'original_total' | 'paid_total' | 'received_total' | 'balance_total' | 'open_items') => c.reduce((a, r) => a + r[k], 0);
    return { out: sum('outstanding_total'), orig: sum('original_total'), paid: sum('paid_total'), received: sum('received_total'), balance: sum('balance_total'), items: sum('open_items') };
  }, [state]);

  if (state.status === 'loading') return <div className="col gap-4"><div className="grid g4">{[0, 1, 2, 3].map((i) => <Skeleton key={i} h={86} />)}</div><Skeleton h={240} /></div>;
  if (state.status === 'error') {
    return <Banner tone="bad"><b><Tx>Could not load opening balances.</Tx></b>{' '}{state.message}{' '}<Button size="sm" onClick={() => load()}><RefreshCw size={14} />{' '}<Tx>Retry</Tx></Button></Banner>;
  }

  const { data } = state;
  if (data.customers.length === 0) {
    return <Card><Empty icon={<Check size={22} />} title="No opening balances yet" hint="Nothing has been imported, or you do not have access. Balances carried forward from the previous system appear here." /></Card>;
  }

  const batch = data.batches[0];
  const rep = batch?.notes?.source_sheet_reported_totals;
  const sheetDiff = (rep?.kratom_difference ?? 0) + (rep?.pod_difference ?? 0);
  const flagged = data.items.filter((i) => i.review_flags.length > 0).length;
  const custName = (id: string) => data.customers.find((c) => c.customer_id === id)?.customer_name ?? '—';
  const posted = data.receipts.filter((r) => r.status === 'posted');
  return (
    <div className="col gap-4">
      <div className="grid g4">
        <Kpi label="Balance still owed" value={money(totals!.balance)} sub={t(lang, '{c} customers · {n} open items', { c: data.customers.length, n: data.items.filter((i) => i.balance_amount > 0).length })} />
        <Kpi label="Opening balance" value={money(totals!.out)} sub={t(lang, 'Original {orig} less {paid} paid before', { orig: money0(totals!.orig), paid: money0(totals!.paid) })} />
        <Kpi label="Received since import" value={money(totals!.received)} sub={t(lang, posted.length === 1 ? '{n} receipt' : '{n} receipts', { n: posted.length })} />
        <Kpi label="Needs review" value={String(flagged)} sub="Items with data-quality flags" tone={flagged ? 'bad' : undefined} />
      </div>
      {batch && (
        <Banner tone="info">
          <b><Tx>Source</Tx></b>{' '}{batch.source_file} · {batch.source_sheet} · {batch.batch_code} · <Tx>imported</Tx> {dateTimeFmt(batch.imported_at)}.{' '}
          <Tx>Invoice numbers, due dates and tax are not in the source, so overdue status cannot be calculated; age counts from the document date.</Tx>{' '}
          <Tx>These balances are carried forward from the previous system and are separate from the live ledger shown in the summary above.</Tx>
        </Banner>
      )}
      {sheetDiff !== 0 && (
        <Banner tone="warn" icon={<AlertTriangle size={16} />}>
          <b><Tx>Source sheet totals differ by</Tx>{' '}{money0(sheetDiff)}.</b>{' '}
          <Tx>The imported amount is the sum of the individual rows; the sheet’s own summary cells show less. Please confirm with accounting.</Tx>
        </Banner>
      )}
      <Seg value={view} onChange={setView} options={[{ v: 'customer', label: 'By customer' }, { v: 'invoice', label: 'By document' }, { v: 'receipts', label: t(lang, 'Receipts ({n})', { n: data.receipts.length }) }]} />
      <Card flush>
        {view === 'customer' && (
          <DataTable rows={data.customers} rowKey={(r) => r.customer_id} pageSize={15} search={(r) => r.customer_name + r.customer_code}
            cols={[
              { key: 'n', header: 'Customer', sort: (r) => r.customer_name, render: (r) => <><b>{r.customer_name}</b><div className="sub">{r.customer_code}</div></> },
              { key: 'i', header: 'Open items', num: true, sort: (r) => r.open_items, render: (r) => r.open_items },
              { key: 't', header: 'Opening balance', num: true, sort: (r) => r.outstanding_total, render: (r) => money(r.outstanding_total) },
              { key: 'p', header: 'Received', num: true, sort: (r) => r.received_total, render: (r) => (r.received_total > 0 ? money(r.received_total) : <span className="muted">–</span>) },
              { key: 'b', header: 'Balance', num: true, sort: (r) => r.balance_total, render: (r) => <b>{money(r.balance_total)}</b> },
              { key: 'd', header: 'Oldest document', sort: (r) => r.oldest_doc_date ?? '', render: (r) => (r.oldest_doc_date ? dateFmt(r.oldest_doc_date) : <span className="muted">–</span>) },
              { key: 'a', header: 'Max age (days)', num: true, sort: (r) => r.max_age_days ?? -1, render: (r) => (r.max_age_days == null ? <span className="muted">–</span> : r.max_age_days) },
              { key: 'x', header: '', render: (r) => canCreate && r.balance_total > 0 && <Button size="sm" onClick={() => setReceiveFor(r)}><Tx>Receive money</Tx></Button> },
            ]} />
        )}
        {view === 'invoice' && (
          <DataTable rows={data.items} rowKey={(r) => r.id} pageSize={15} search={(r) => `${r.customer_name} ${r.source_ref} ${r.register_no ?? ''}`} initialSort={{ key: 'd', dir: 'asc' }}
            cols={[
              { key: 'n', header: 'Customer', sort: (r) => r.customer_name, render: (r) => <b>{r.customer_name}</b> },
              { key: 'r', header: 'Reference', sort: (r) => r.source_ref, render: (r) => <>{r.register_no != null ? `#${r.register_no}` : r.source_ref}<div className="sub">{r.business_line === 'kratom' ? 'Kratom' : 'POD'} · {r.source_sheet} · row {r.source_row}</div></> },
              { key: 'd', header: 'Document date', sort: (r) => r.doc_date ?? '', render: (r) => (r.doc_date ? dateFmt(r.doc_date) : <span className="muted">{r.doc_date_raw ? `invalid (${r.doc_date_raw.slice(0, 10)})` : '–'}</span>) },
              { key: 'g', header: 'Age', sort: (r) => r.age_days ?? -1, render: (r) => (r.age_days == null ? <span className="muted">–</span> : <Badge tone={r.age_days > 90 ? 'bad' : r.age_days > 30 ? 'warn' : ''}>{r.age_days}{' d'}</Badge>) },
              { key: 'o', header: 'Original', num: true, sort: (r) => r.original_amount, render: (r) => money(r.original_amount) },
              { key: 'p', header: 'Paid before', num: true, sort: (r) => r.paid_amount, render: (r) => (r.paid_amount > 0 ? money(r.paid_amount) : <span className="muted">–</span>) },
              { key: 'v', header: 'Received', num: true, sort: (r) => r.received_amount, render: (r) => (r.received_amount > 0 ? money(r.received_amount) : <span className="muted">–</span>) },
              { key: 't', header: 'Balance', num: true, sort: (r) => r.balance_amount, render: (r) => (r.balance_amount > 0 ? <b>{money(r.balance_amount)}</b> : <Badge tone="good">Paid</Badge>) },
              { key: 'f', header: '', render: (r) => (r.review_flags.length ? <Badge tone="warn">{r.review_flags.join(', ').replace(/_/g, ' ')}</Badge> : null) },
            ]} />
        )}
        {view === 'receipts' && (
          <DataTable rows={data.receipts} rowKey={(r) => r.id} pageSize={15} search={(r) => `${r.receipt_no} ${custName(r.customer_id)} ${r.reference ?? ''}`}
            empty={<Empty title="No payments recorded yet" hint="Use Receive on a customer to record a payment against their opening balance." />}
            cols={[
              { key: 'n', header: 'Receipt', sort: (r) => r.receipt_no, render: (r) => <><b>{r.receipt_no}</b><div className="sub">{dateFmt(r.received_date)}</div></> },
              { key: 'c', header: 'Customer', sort: (r) => custName(r.customer_id), render: (r) => custName(r.customer_id) },
              { key: 'm', header: 'Method', render: (r) => <><Tx>{AR_METHODS.find((m) => m.v === r.method)?.label ?? r.method}</Tx>{r.reference ? <div className="sub">{r.reference}</div> : null}</> },
              { key: 'k', header: 'Receiving account', sort: (r) => { const a = receiptAccount(accounts, r); return a ? accountLabel(a) : ''; }, render: (r) => {
                const a = receiptAccount(accounts, r);
                if (a) return <>{accountLabel(a)}<div className="sub">{t(lang, a.kind === 'cash' ? 'Cash account' : 'Bank account')}</div></>;
                return <span className="muted">{r.bank_account_id || r.cash_wallet_id ? '…' : t(lang, 'Not recorded')}</span>;
              } },
              { key: 'a', header: 'Amount', num: true, sort: (r) => r.amount, render: (r) => (r.status === 'voided' ? <s className="muted">{money(r.amount)}</s> : <b>{money(r.amount)}</b>) },
              { key: 's', header: 'Status', render: (r) => (r.status === 'voided' ? <Badge tone="bad">Voided</Badge> : <Badge tone="good">Posted</Badge>) },
              { key: 'u', header: 'Recorded by', hideSm: true, render: (r) => <>{r.created_by_label}<div className="sub">{dateTimeFmt(r.created_at)}</div></> },
              { key: 'x', header: '', render: (r) => (r.status === 'voided' ? <span className="sub">{r.void_reason}</span> : canCancel && <Button size="sm" variant="ghost" onClick={() => setVoiding(r)}><Tx>Void</Tx></Button>) },
            ]} />
        )}
      </Card>
      {receiveFor && <ReceiveModal customer={receiveFor} data={data} accounts={accounts} onClose={() => setReceiveFor(null)} onDone={() => { setReceiveFor(null); setView('receipts'); load(true); }} />}
      {voiding && <VoidModal receipt={voiding} customerName={custName(voiding.customer_id)} onClose={() => setVoiding(null)} onDone={() => { setVoiding(null); load(true); }} />}
    </div>
  );
}

export function ReceiveModal({ customer, data, accounts, onClose, onDone }: { customer: ArCustomerBalance; data: ArData; accounts: ArAccount[]; onClose: () => void; onDone: () => void }) {
  const lang = useLang();
  const [amount, setAmount] = useState<number>(0);
  const [method, setMethod] = useState<ArMethod>('transfer');
  const offered = useMemo(() => accountsFor(accounts, method), [accounts, method]);
  // the account follows the method: the one used last for it, or the only one there is; otherwise the user picks (never a silent guess)
  const pickFor = useCallback((m: ArMethod) => {
    const list = accountsFor(accounts, m);
    const last = lastAccount(m);
    if (last && list.some((a) => a.id === last)) return last;
    return list.length === 1 && METHOD_ACCOUNTS[m].required ? list[0].id : '';
  }, [accounts]);
  const [accountId, setAccountId] = useState<string>(() => pickFor('transfer'));
  useEffect(() => { setAccountId(pickFor(method)); }, [method, pickFor]);
  const account = offered.find((a) => a.id === accountId) ?? null;
  const needAccount = METHOD_ACCOUNTS[method].required && !account;
  const [date, setDate] = useState(today());
  const [reference, setReference] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // One key per opened dialog: pressing the button twice (or a retry after a timeout) can never post two receipts.
  const key = useRef(typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `k-${Date.now()}-${Math.random()}`);
  const items = useMemo(() => data.items.filter((i) => i.customer_id === customer.customer_id), [data.items, customer.customer_id]);
  const over = amount > customer.balance_total + 0.004;
  const invalid = !(amount > 0) || over || !date || date > today() || needAccount || busy;
  const prev = amount > 0 && !over ? previewFifo(items, amount) : null;
  const submit = async () => {
    setBusy(true); setError(null);
    const r = await receivePayment({ customerId: customer.customer_id, amount, method, date, reference, note, idempotencyKey: key.current, account: account ? { kind: account.kind, id: account.id } : null });
    setBusy(false);
    if (r.error) { setError(r.error); return; }
    rememberAccount(method, account?.id ?? null);
    toast('success', account ? t(lang, 'Recorded {no} into {account}', { no: r.receiptNo ?? '', account: accountLabel(account) }) : t(lang, 'Recorded {no}', { no: r.receiptNo ?? '' }));
    onDone();
  };
  return (
    <Modal title="Receive payment" size="sm" onClose={onClose}
      footer={<><Button onClick={onClose}><Tx>Cancel</Tx></Button><Button variant="primary" disabled={invalid} onClick={submit}>{busy ? '…' : <Tx>Record payment</Tx>}</Button></>}>
      <div className="col gap-3">
        <div><b>{customer.customer_name}</b><div className="sub">{customer.customer_code} · <Tx>owes</Tx> {money(customer.balance_total)} <Tx>across</Tx> {items.filter((i) => i.balance_amount > 0).length} <Tx>documents</Tx></div></div>
        <Field label="Amount received"><NumInput value={amount || ''} onChange={setAmount} min={0} step={1} autoFocus /></Field>
        <Field label="Method"><Select value={method} onChange={(e) => setMethod(e.target.value as ArMethod)}>{AR_METHODS.map((m) => <option key={m.v} value={m.v}>{m.label}</option>)}</Select></Field>
        <Field label="Receiving account" hint={needAccount
          ? <span className="bad">{offered.length ? t(lang, method === 'cash' ? 'Choose the cash account that received the money' : 'Choose the bank account that received the money') : t(lang, method === 'cash' ? 'There is no cash account in use. Add one in Payments → Financial accounts.' : 'There is no bank account in use. Add one in Payments → Financial accounts.')}</span>
          : account ? t(lang, account.kind === 'cash' ? 'The money is added to this cash account\u2019s balance.' : 'The money is added to this bank account\u2019s balance.') : t(lang, 'Optional for "Other": without an account no bank or cash balance changes.')}>
          <Select value={accountId} onChange={(e) => setAccountId(e.target.value)} aria-invalid={needAccount || undefined}>
            <option value="">{METHOD_ACCOUNTS[method].required ? t(lang, '— Choose an account —') : t(lang, '— No account —')}</option>
            {(['cash', 'bank'] as const).filter((k) => offered.some((a) => a.kind === k)).map((k) => (
              <optgroup key={k} label={t(lang, k === 'cash' ? 'Cash accounts' : 'Bank accounts')}>
                {offered.filter((a) => a.kind === k).map((a) => <option key={a.id} value={a.id}>{accountLabel(a)}</option>)}
              </optgroup>
            ))}
          </Select>
        </Field>
        <Field label="Date received"><DateInput value={date} max={today()} onChange={setDate} /></Field>
        <Field label="Reference (optional)"><Input value={reference} maxLength={120} onChange={(e) => setReference(e.target.value)} placeholder="Transfer ref, slip no." /></Field>
        <Field label="Note (optional)"><Input value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} /></Field>
        {over && <Banner tone="bad"><Tx>This is more than the customer owes. Overpayment/credit is not supported yet.</Tx></Banner>}
        {prev && <Banner tone="info"><Tx>Applied to the oldest documents first:</Tx> {prev.cleared} <Tx>cleared</Tx>{prev.partial ? <>, <Tx>1 partly paid</Tx></> : null}. <Tx>Balance after:</Tx> <b>{money(customer.balance_total - amount)}</b></Banner>}
        {error && <Banner tone="bad">{error}</Banner>}
      </div>
    </Modal>
  );
}

function VoidModal({ receipt, customerName, onClose, onDone }: { receipt: ArReceipt; customerName: string; onClose: () => void; onDone: () => void }) {
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async () => {
    setBusy(true); setError(null);
    const r = await voidReceipt(receipt.id, reason.trim());
    setBusy(false);
    if (r.error) { setError(r.error); return; }
    toast('success', `Voided ${receipt.receipt_no}`);
    onDone();
  };
  return (
    <Modal title="Void receipt" size="sm" onClose={onClose}
      footer={<><Button onClick={onClose}><Tx>Cancel</Tx></Button><Button variant="danger" disabled={reason.trim().length < 3 || busy} onClick={submit}>{busy ? '…' : <Tx>Void receipt</Tx>}</Button></>}>
      <div className="col gap-3">
        <Banner tone="warn"><b>{receipt.receipt_no}</b> · {customerName} · {money(receipt.amount)}. <Tx>The receipt is kept for the record, the amount becomes owed again, and the money is taken back out of the account it went into.</Tx></Banner>
        <Field label="Reason (required)"><Input value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} autoFocus /></Field>
        {error && <Banner tone="bad">{error}</Banner>}
      </div>
    </Modal>
  );
}
