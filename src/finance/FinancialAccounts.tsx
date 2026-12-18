// Financial accounts: the shop's bank accounts, QR payment methods and cash wallets in one place. Each one is linked to the chart of
// accounts, and each bank account has its own "show on the customer app" switch. Records come from Supabase (finance_bank_accounts,
// finance_payment_accounts, finance_cash_wallets); the chart of accounts from this device's ledger. Every change is a server
// function that checks the finance 'manage' role again and writes an audit event. Nothing is deleted: an account is switched off.
import { ReactNode, useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, Banknote, Building2, CheckCircle2, Eye, Pencil, Plus, QrCode, Search, Users, Wallet, AlertTriangle, XCircle } from 'lucide-react';
import { toast, useDB, useLang } from '../domain/store';
import type { Account } from '../domain/types';
import { Badge, Banner, Button, Drawer, Field, Input, Kpi, Modal, Select, Seg, Skeleton, Switch, Textarea, useConfirm } from '../ui/kit';
import { ShopError } from '../shop/api';
import { canFinance, finance, FinanceRole, PaymentAccount } from './api';
import { BankAccountRow, CashWalletRow, walletAdmin } from '../wallet/api';
import { BankBadge } from '../wallet/ui';
import { formatAccountNo } from '../wallet/bank';
import { coaChoices, coaFit, effectiveBankCoa, faSummary, Fit, maskAccountNo, recommendedCoa, reorder, sharedCoa, suggestCode, THAI_BANKS } from './accountRules';
import { AccountPanel } from '../pages/Finance';
import { MoneyGuide, SubAccountSetup } from './moneyUi';

type L = (en: string, th: string) => string;
type Filter = 'all' | 'bank' | 'qr' | 'cash';
/** The message as raised (with its CODE): toasts and red banners show it in Thai and English (FB-001004). */
const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));
const TYPE_LABEL: Record<string, [string, string]> = { savings: ['Savings', 'ออมทรัพย์'], current: ['Current', 'กระแสรายวัน'], fixed: ['Fixed deposit', 'ฝากประจำ'], other: ['Other', 'อื่น ๆ'] };

function KindBadge({ kind, L }: { kind: 'bank' | 'qr' | 'cash'; L: L }) {
  const m = { bank: { icon: <Building2 size={13} />, en: 'Bank', th: 'ธนาคาร', cls: 'fa-kind bank' }, qr: { icon: <QrCode size={13} />, en: 'QR payment', th: 'QR ชำระเงิน', cls: 'fa-kind qr' }, cash: { icon: <Banknote size={13} />, en: 'Cash', th: 'เงินสด', cls: 'fa-kind cash' } }[kind];
  return <span className={m.cls}>{m.icon}{L(m.en, m.th)}</span>;
}
function FitNote({ fit, L }: { fit: Fit; L: L }) {
  const icon = fit.level === 'good' ? <CheckCircle2 size={14} /> : fit.level === 'warn' ? <AlertTriangle size={14} /> : <XCircle size={14} />;
  return <div className={`fa-fit ${fit.level}`} role={fit.level === 'good' ? undefined : 'alert'}>{icon}<span>{L(fit.en, fit.th)}</span></div>;
}
function CoaLabel({ code, accounts, L, via }: { code: string | undefined; accounts: Account[]; L: L; via?: string }) {
  if (!code) return <span className="muted">{L('Not linked', 'ยังไม่ได้ผูก')}</span>;
  const a = accounts.find((x) => x.code === code);
  return <span><span className="mono">{code}</span> {a ? L(a.name, a.nameTh) : <Badge tone="bad">{L('not in chart', 'ไม่มีในผังบัญชี')}</Badge>}{via && <div className="sub muted">{via}</div>}</span>;
}

/** Searchable pick list of the chart of accounts: code, name, classification, and whether it suits this kind of account. */
function CoaPicker({ value, onChange, kind, L }: { value: string; onChange: (code: string) => void; kind: 'bank' | 'cash'; L: L }) {
  const db = useDB();
  const [q, setQ] = useState('');
  const all = useMemo(() => coaChoices(db.accounts), [db.accounts]);
  const rec = recommendedCoa(db, kind);
  const list = useMemo(() => { const s = q.trim().toLowerCase(); return (s ? all.filter((a) => `${a.code} ${a.name} ${a.nameTh} ${a.group}`.toLowerCase().includes(s)) : all).slice(0, 60); }, [all, q]);
  const fit = coaFit(db, value, kind);
  const chosen = db.accounts.find((a) => a.code === value);
  return (
    <div className="col gap-6" data-testid="coa-picker">
      {rec && value !== rec.code && <div className="row wrap gap-6"><span className="muted">{L('Recommended from your chart:', 'แนะนำจากผังบัญชีของคุณ:')}</span><Button size="sm" variant="soft" onClick={() => onChange(rec.code)}>{rec.code} · {L(rec.name, rec.nameTh)}</Button></div>}
      <div className="input-icon"><Search /><Input value={q} placeholder={L('Search the chart of accounts: code or name', 'ค้นหาผังบัญชี: รหัสหรือชื่อ')} onChange={(e) => setQ(e.target.value)} aria-label={L('Search the chart of accounts', 'ค้นหาผังบัญชี')} /></div>
      <div className="fa-coa-list" role="listbox" aria-label={L('Chart of accounts', 'ผังบัญชี')}>
        {list.map((a) => { const f = coaFit(db, a.code, kind); return (
          <div key={a.code} role="option" aria-selected={a.code === value} tabIndex={0} className={`fa-coa-row${a.code === value ? ' on' : ''}${f.level === 'bad' ? ' no' : ''}`}
            onClick={() => onChange(a.code)} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onChange(a.code); } }}>
            <span className="mono">{a.code}</span><span className="grow">{L(a.name, a.nameTh)}<span className="sub muted"> · {a.group}</span></span>
            {f.level === 'good' ? <Badge tone="good">{L('suits', 'เหมาะสม')}</Badge> : f.level === 'warn' ? <Badge tone="warn">{L('check', 'ตรวจสอบ')}</Badge> : <Badge>{L('not suitable', 'ไม่เหมาะสม')}</Badge>}
          </div>); })}
        {!list.length && <div className="muted fa-coa-empty">{L('No account matches.', 'ไม่พบบัญชีที่ตรงกัน')}</div>}
      </div>
      {value && <div className="fa-coa-chosen"><b>{L('Selected:', 'ที่เลือก:')}</b> <span className="mono">{value}</span> {chosen ? `${L(chosen.name, chosen.nameTh)} · ${chosen.group}` : ''}</div>}
      <FitNote fit={fit} L={L} />
      {!all.some((a) => coaFit(db, a.code, kind).level === 'good') && (
        <Banner tone="warn">{L('Your chart has no Cash & bank account that suits. Ask your accountant to add one under Accounting → Chart of accounts (an asset account in the Cash & bank group, e.g. "Bank – savings SCB" or "Petty cash"), then come back.',
          'ผังบัญชียังไม่มีบัญชีหมวดเงินสดและธนาคารที่เหมาะสม ให้ผู้ทำบัญชีเพิ่มที่ บัญชี → ผังบัญชี (บัญชีสินทรัพย์ในหมวดเงินสดและธนาคาร เช่น "เงินฝากออมทรัพย์ SCB" หรือ "เงินสดย่อย") แล้วกลับมาเลือกอีกครั้ง')}</Banner>
      )}
    </div>
  );
}

// ================================================================================================ forms
function BankForm({ b, banks, wallets, L, onClose, onSaved }: { b: Partial<BankAccountRow>; banks: BankAccountRow[]; wallets: CashWalletRow[]; L: L; onClose: () => void; onSaved: () => void }) {
  const db = useDB();
  const isNew = !b.id;
  const [f, setF] = useState({ display_name: b.display_name ?? '', code: b.code ?? '', bank_name_th: b.bank_name_th ?? '', bank_name_en: b.bank_name_en ?? '', account_no: b.account_no ?? '', account_name: b.account_name ?? '',
    account_type: b.account_type ?? '', branch: b.branch ?? '', description: b.description ?? '', gl_account_code: b.gl_account_code ?? (isNew ? recommendedCoa(db, 'bank')?.code ?? '' : ''),
    show_to_customers: b.show_to_customers ?? (isNew ? false : b.active ?? true), instructions_th: b.instructions_th ?? '', instructions_en: b.instructions_en ?? '', logo_url: b.logo_url ?? '', sort_order: String(b.sort_order ?? (banks.length + 1) * 10), active: b.active ?? true });
  const [busy, setBusy] = useState(false), [err, setErr] = useState<string | null>(null), [tried, setTried] = useState(false);
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((x) => ({ ...x, [k]: v }));
  const pickBank = (code: string) => { const t = THAI_BANKS.find((x) => x.code === code); if (!t) return; const taken = [...banks.filter((x) => x.id !== b.id).map((x) => x.code), ...wallets.map((w) => w.code)];
    setF((x) => ({ ...x, bank_name_th: t.th, bank_name_en: t.en, code: isNew ? suggestCode(t.code, taken, t.code) : x.code })); };
  const digits = f.account_no.replace(/\D/g, '');
  const fit = coaFit(db, f.gl_account_code, 'bank');
  const problems: string[] = [];
  if (!f.bank_name_th.trim() || !f.bank_name_en.trim()) problems.push(L('Choose the bank (or type its Thai and English names).', 'เลือกธนาคาร (หรือพิมพ์ชื่อภาษาไทยและอังกฤษ)'));
  if (!/^[A-Z0-9_]{2,12}$/.test(f.code.trim().toUpperCase())) problems.push(L('The code must be 2 to 12 letters, digits or _ (e.g. SCB, KBANK2).', 'รหัสต้องเป็นตัวอักษรอังกฤษ ตัวเลข หรือ _ 2 ถึง 12 ตัว (เช่น SCB, KBANK2)'));
  if (banks.some((x) => x.id !== b.id && x.code === f.code.trim().toUpperCase()) || wallets.some((w) => w.code === f.code.trim().toUpperCase())) problems.push(L('Another account already uses this code.', 'รหัสนี้ถูกใช้กับบัญชีอื่นแล้ว'));
  if (!/^[0-9]{6,20}$/.test(digits)) problems.push(L('The account number must be 6 to 20 digits.', 'เลขบัญชีต้องเป็นตัวเลข 6 ถึง 20 หลัก'));
  if (banks.some((x) => x.id !== b.id && x.account_no === digits)) problems.push(L('This account number is already registered.', 'เลขบัญชีนี้มีอยู่ในระบบแล้ว'));
  if (!f.account_name.trim()) problems.push(L('Type the account holder name exactly as the bank shows it.', 'พิมพ์ชื่อบัญชีให้ตรงกับที่ธนาคารแสดง'));
  if ((isNew || f.gl_account_code) && fit.level === 'bad') problems.push(L(fit.en, fit.th));
  const save = async () => {
    setTried(true); if (problems.length) return;
    setBusy(true); setErr(null);
    try {
      await walletAdmin.saveBankAccount({ id: b.id, code: f.code.trim().toUpperCase(), bank_name_th: f.bank_name_th.trim(), bank_name_en: f.bank_name_en.trim(), account_no: digits, account_name: f.account_name.trim(),
        account_type: f.account_type || null, branch: f.branch || null, description: f.description || null, display_name: f.display_name || null, gl_account_code: f.gl_account_code || null,
        show_to_customers: f.show_to_customers, instructions_th: f.instructions_th || null, instructions_en: f.instructions_en || null, logo_url: f.logo_url || null, sort_order: Number(f.sort_order) || 100, active: f.active });
      toast('success', L('Saved', 'บันทึกแล้ว')); onSaved();
    } catch (e) { setErr(errText(e)); } finally { setBusy(false); }
  };
  return (
    <Modal title={isNew ? L('Add a bank account', 'เพิ่มบัญชีธนาคาร') : L('Edit bank account', 'แก้ไขบัญชีธนาคาร')} onClose={onClose} size="lg"
      footer={<><Button onClick={onClose}>{L('Cancel', 'ยกเลิก')}</Button><Button variant="primary" loading={busy} disabled={busy} onClick={() => void save()} data-testid="fa-save">{L('Save', 'บันทึก')}</Button></>}>
      <div className="col gap-10" data-testid="fa-bank-form">
        <Banner tone="info">{L('Select the ledger account that represents this actual bank account. Money recorded on this account is posted to that ledger account.', 'เลือกบัญชีในผังบัญชีที่แทนบัญชีธนาคารจริงนี้ รายการเงินที่บันทึกกับบัญชีนี้จะลงบัญชีไปที่บัญชีนั้น')}</Banner>
        {err && <Banner tone="bad">{err}</Banner>}
        {tried && problems.length > 0 && <Banner tone="bad"><div className="col gap-4">{problems.map((p) => <div key={p}>• {p}</div>)}</div></Banner>}
        <Field label={L('Name for this account (optional)', 'ชื่อเรียกบัญชีนี้ (ไม่บังคับ)')} hint={L('e.g. "SCB shop account". Only staff see it.', 'เช่น "SCB บัญชีร้าน" เห็นเฉพาะพนักงาน')}><Input value={f.display_name} maxLength={80} onChange={(e) => set('display_name', e.target.value)} /></Field>
        <div className="row wrap">
          <Field label={L('Bank', 'ธนาคาร')}><Select value={THAI_BANKS.find((t) => t.th === f.bank_name_th)?.code ?? ''} onChange={(e) => pickBank(e.target.value)} aria-label={L('Bank', 'ธนาคาร')}>
            <option value="">{L('Choose a bank…', 'เลือกธนาคาร…')}</option>{THAI_BANKS.map((t) => <option key={t.code} value={t.code}>{L(t.en, t.th)}</option>)}</Select></Field>
          <Field label={L('Code', 'รหัส')} hint={L('Short and unique, e.g. SCB', 'สั้นและไม่ซ้ำ เช่น SCB')}><Input value={f.code} maxLength={12} onChange={(e) => set('code', e.target.value.toUpperCase())} /></Field>
        </div>
        <div className="row wrap">
          <Field label={L('Bank name (Thai)', 'ชื่อธนาคาร (ไทย)')}><Input value={f.bank_name_th} maxLength={80} onChange={(e) => set('bank_name_th', e.target.value)} /></Field>
          <Field label={L('Bank name (English)', 'ชื่อธนาคาร (อังกฤษ)')}><Input value={f.bank_name_en} maxLength={80} onChange={(e) => set('bank_name_en', e.target.value)} /></Field>
        </div>
        <div className="row wrap">
          <Field label={L('Account number', 'เลขบัญชี')}><Input inputMode="numeric" value={f.account_no} onChange={(e) => set('account_no', e.target.value)} /></Field>
          <Field label={L('Account holder name', 'ชื่อบัญชี')}><Input value={f.account_name} maxLength={120} onChange={(e) => set('account_name', e.target.value)} /></Field>
        </div>
        <div className="row wrap">
          <Field label={L('Account type', 'ประเภทบัญชี')}><Select value={f.account_type} onChange={(e) => set('account_type', e.target.value as typeof f.account_type)} aria-label={L('Account type', 'ประเภทบัญชี')}>
            <option value="">{L('Not set', 'ไม่ระบุ')}</option>{Object.entries(TYPE_LABEL).map(([k, [en, th]]) => <option key={k} value={k}>{L(en, th)}</option>)}</Select></Field>
          <Field label={L('Branch (optional)', 'สาขา (ไม่บังคับ)')}><Input value={f.branch} maxLength={80} onChange={(e) => set('branch', e.target.value)} /></Field>
        </div>
        <Field label={L('Description (optional)', 'รายละเอียด (ไม่บังคับ)')}><Textarea rows={2} maxLength={300} value={f.description} onChange={(e) => set('description', e.target.value)} /></Field>
        <Field label={L('Ledger account (chart of accounts)', 'บัญชีในผังบัญชี')}><CoaPicker value={f.gl_account_code} onChange={(c) => set('gl_account_code', c)} kind="bank" L={L} /></Field>
        {!isNew && !b.gl_account_code && <div className="muted">{L('Now: not linked, so the ledger\'s default bank account is used.', 'ตอนนี้: ยังไม่ได้ผูก จึงใช้บัญชีธนาคารหลักของสมุดบัญชี')}</div>}
        <div className="fa-switch-row"><Switch checked={f.show_to_customers} onChange={(v) => set('show_to_customers', v)} label={L('Show on the customer app', 'แสดงในแอปลูกค้า')} />
          <div><b>{L('Show on the customer app', 'แสดงในแอปลูกค้า')}</b><div className="muted">{L('Customers can choose this account to transfer to at checkout and wallet top-up. Hiding it changes no order or payment.', 'ลูกค้าเลือกโอนเข้าบัญชีนี้ได้ตอนชำระเงินและเติมเงิน การซ่อนไม่กระทบออเดอร์หรือการชำระเงินเดิม')}</div></div></div>
        {f.show_to_customers && <>
          <Field label={L('Instructions for customers (Thai)', 'คำแนะนำสำหรับลูกค้า (ไทย)')}><Textarea rows={2} maxLength={500} value={f.instructions_th} onChange={(e) => set('instructions_th', e.target.value)} /></Field>
          <Field label={L('Instructions for customers (English)', 'คำแนะนำสำหรับลูกค้า (อังกฤษ)')}><Textarea rows={2} maxLength={500} value={f.instructions_en} onChange={(e) => set('instructions_en', e.target.value)} /></Field>
        </>}
        <div className="row wrap">
          <Field label={L('Display order', 'ลำดับการแสดง')} hint={L('Smaller comes first', 'เลขน้อยแสดงก่อน')}><Input type="number" value={f.sort_order} onChange={(e) => set('sort_order', e.target.value)} /></Field>
          <Field label={L('Logo picture link (optional, https)', 'ลิงก์รูปโลโก้ (ไม่บังคับ, https)')}><Input value={f.logo_url} onChange={(e) => set('logo_url', e.target.value)} /></Field>
        </div>
        {!isNew && <div className="muted">{L('If payments are already recorded on this account, its number, holder and code cannot change: add a new account and switch this one off.', 'ถ้ามีการชำระเงินบันทึกกับบัญชีนี้แล้ว จะแก้เลขบัญชี ชื่อบัญชี และรหัสไม่ได้ ให้เพิ่มบัญชีใหม่แล้วปิดบัญชีนี้แทน')}</div>}
      </div>
    </Modal>
  );
}

function CashForm({ w, banks, wallets, L, onClose, onSaved }: { w: Partial<CashWalletRow>; banks: BankAccountRow[]; wallets: CashWalletRow[]; L: L; onClose: () => void; onSaved: () => void }) {
  const db = useDB();
  const isNew = !w.id;
  const [f, setF] = useState({ name: w.name ?? '', code: w.code ?? '', codeTouched: !isNew, description: w.description ?? '', gl_account_code: w.gl_account_code ?? recommendedCoa(db, 'cash')?.code ?? '', sort_order: String(w.sort_order ?? (wallets.length + 1) * 10), active: w.active ?? true });
  const [busy, setBusy] = useState(false), [err, setErr] = useState<string | null>(null), [tried, setTried] = useState(false);
  const taken = [...banks.map((b) => b.code), ...wallets.filter((x) => x.id !== w.id).map((x) => x.code)];
  const setName = (name: string) => setF((x) => ({ ...x, name, code: x.codeTouched ? x.code : suggestCode(name, taken) }));
  const fit = coaFit(db, f.gl_account_code, 'cash');
  const code = f.code.trim().toUpperCase();
  const problems: string[] = [];
  if (!f.name.trim()) problems.push(L('Type a name for the wallet.', 'พิมพ์ชื่อกระเป๋าเงินสด'));
  if (wallets.some((x) => x.id !== w.id && x.name.trim().toLowerCase() === f.name.trim().toLowerCase())) problems.push(L('Another cash wallet already has this name.', 'มีกระเป๋าเงินสดชื่อนี้แล้ว'));
  if (!/^[A-Z0-9_]{2,12}$/.test(code)) problems.push(L('The code must be 2 to 12 letters, digits or _.', 'รหัสต้องเป็นตัวอักษรอังกฤษ ตัวเลข หรือ _ 2 ถึง 12 ตัว'));
  if (taken.includes(code)) problems.push(L('Another account already uses this code.', 'รหัสนี้ถูกใช้กับบัญชีอื่นแล้ว'));
  if (fit.level === 'bad') problems.push(L(fit.en, fit.th));
  const save = async () => {
    setTried(true); if (problems.length) return;
    setBusy(true); setErr(null);
    try { await walletAdmin.saveCashWallet({ id: w.id, code, name: f.name.trim(), description: f.description || null, gl_account_code: f.gl_account_code, sort_order: Number(f.sort_order) || 100, active: f.active }); toast('success', L('Saved', 'บันทึกแล้ว')); onSaved(); }
    catch (e) { setErr(errText(e)); } finally { setBusy(false); }
  };
  return (
    <Modal title={isNew ? L('Add a cash wallet', 'เพิ่มกระเป๋าเงินสด') : L('Edit cash wallet', 'แก้ไขกระเป๋าเงินสด')} onClose={onClose} size="lg"
      footer={<><Button onClick={onClose}>{L('Cancel', 'ยกเลิก')}</Button><Button variant="primary" loading={busy} disabled={busy} onClick={() => void save()} data-testid="fa-save">{L('Save', 'บันทึก')}</Button></>}>
      <div className="col gap-10" data-testid="fa-cash-form">
        <Banner tone="info">{L('Cash wallets should generally be linked to a Cash or cash-equivalent asset account in your chart of accounts.', 'กระเป๋าเงินสดควรผูกกับบัญชีสินทรัพย์ประเภทเงินสดหรือรายการเทียบเท่าเงินสดในผังบัญชี')}</Banner>
        {err && <Banner tone="bad">{err}</Banner>}
        {tried && problems.length > 0 && <Banner tone="bad"><div className="col gap-4">{problems.map((p) => <div key={p}>• {p}</div>)}</div></Banner>}
        <div className="row wrap">
          <Field label={L('Wallet name', 'ชื่อกระเป๋าเงินสด')} hint={L('e.g. Shop cash, Delivery cash, Petty cash', 'เช่น เงินสดหน้าร้าน, เงินสดส่งของ, เงินสดย่อย')}><Input value={f.name} maxLength={80} onChange={(e) => setName(e.target.value)} /></Field>
          <Field label={L('Code', 'รหัส')} hint={L('Short and unique', 'สั้นและไม่ซ้ำ')}><Input value={f.code} maxLength={12} onChange={(e) => setF((x) => ({ ...x, code: e.target.value.toUpperCase(), codeTouched: true }))} /></Field>
        </div>
        <Field label={L('Description (optional)', 'รายละเอียด (ไม่บังคับ)')} hint={L('Who keeps it, where it is', 'ใครดูแล เก็บไว้ที่ไหน')}><Textarea rows={2} maxLength={300} value={f.description} onChange={(e) => setF((x) => ({ ...x, description: e.target.value }))} /></Field>
        <Field label={L('Ledger account (chart of accounts)', 'บัญชีในผังบัญชี')}><CoaPicker value={f.gl_account_code} onChange={(c) => setF((x) => ({ ...x, gl_account_code: c }))} kind="cash" L={L} /></Field>
        <div className="fa-switch-row"><span className="fa-lock"><Users size={14} /></span><div><b>{L('Customer app: never shown', 'แอปลูกค้า: ไม่แสดงเสมอ')}</b><div className="muted">{L('Cash is received in person, so a cash wallet is internal and is never offered to customers.', 'เงินสดรับกันต่อหน้า กระเป๋าเงินสดจึงเป็นบัญชีภายใน และไม่แสดงให้ลูกค้าเห็น')}</div></div></div>
        <Field label={L('Display order', 'ลำดับการแสดง')} hint={L('Smaller comes first', 'เลขน้อยแสดงก่อน')}><Input type="number" value={f.sort_order} onChange={(e) => setF((x) => ({ ...x, sort_order: e.target.value }))} /></Field>
      </div>
    </Modal>
  );
}

function ChooseKind({ L, onPick, onClose }: { L: L; onPick: (k: 'bank' | 'qr' | 'cash') => void; onClose: () => void }) {
  const opt = (k: 'bank' | 'qr' | 'cash', icon: ReactNode, title: string, body: string) => (
    <button type="button" className="fa-choice" onClick={() => onPick(k)} data-testid={`fa-choose-${k}`}><span className={`fa-choice-ico ${k}`}>{icon}</span><span><b>{title}</b><span className="muted">{body}</span></span></button>);
  return (
    <Modal title={L('Add a financial account', 'เพิ่มบัญชีการเงิน')} onClose={onClose} desc={L('What kind of account is it?', 'บัญชีนี้เป็นแบบไหน?')}>
      <div className="col gap-8">
        {opt('bank', <Building2 size={20} />, L('Bank account', 'บัญชีธนาคาร'), L('A real account at a bank. Money customers transfer lands here.', 'บัญชีจริงที่ธนาคาร เงินที่ลูกค้าโอนจะเข้าบัญชีนี้'))}
        {opt('qr', <QrCode size={20} />, L('QR payment method', 'ช่องทางชำระด้วย QR'), L('The shop\'s PromptPay / bank QR. It pays INTO one of your bank accounts: it is not a second balance.', 'QR พร้อมเพย์หรือ QR ธนาคารของร้าน เงินเข้าบัญชีธนาคารบัญชีใดบัญชีหนึ่งของร้าน ไม่ใช่ยอดเงินแยกอีกก้อน'))}
        {opt('cash', <Banknote size={20} />, L('Cash wallet', 'กระเป๋าเงินสด'), L('Cash kept at the shop, for deliveries or petty cash. Internal only.', 'เงินสดที่เก็บไว้ที่ร้าน ใช้ส่งของ หรือเงินสดย่อย ใช้ภายในเท่านั้น'))}
      </div>
    </Modal>
  );
}

function QrAdd({ role, L, onClose, edit = false }: { role: FinanceRole; L: L; onClose: () => void; edit?: boolean }) {
  return (
    <Modal title={edit ? L('QR payment methods', 'ช่องทางชำระด้วย QR') : L('Add a QR payment method', 'เพิ่มช่องทางชำระด้วย QR')} onClose={onClose} size="lg" footer={<Button onClick={onClose}>{L('Done', 'เสร็จ')}</Button>}>
      <div className="col gap-10">
        <Banner tone="info">{L('Link this QR payment method to the actual bank account that receives the funds. A QR method does not create a separate bank balance. After saving the QR, choose its bank account in the list ("Money goes to").', 'ผูกช่องทาง QR นี้กับบัญชีธนาคารจริงที่รับเงิน ช่องทาง QR ไม่สร้างยอดเงินธนาคารแยก หลังบันทึก QR แล้ว ให้เลือกบัญชีธนาคารของ QR ในรายการ (ช่อง "เงินเข้าบัญชี")')}</Banner>
        <AccountPanel role={role} />
      </div>
    </Modal>
  );
}

// ================================================================================================ the page
interface Row { key: string; kind: 'bank' | 'qr' | 'cash'; id: string; name: string; sub: string; no: string; coa: string | undefined; via?: string; visible: boolean | null; active: boolean; order: number; bank?: BankAccountRow; qr?: PaymentAccount; cash?: CashWalletRow }

export function FinancialAccounts({ role }: { role: FinanceRole | null }) {
  const lang = useLang(), db = useDB(), ask = useConfirm();
  const L: L = (en, th) => (lang === 'th' ? th : en);
  const manage = canFinance(role, 'manage');
  const [banks, setBanks] = useState<BankAccountRow[] | null>(null);
  const [qrs, setQrs] = useState<PaymentAccount[]>([]);
  const [wallets, setWallets] = useState<CashWalletRow[]>([]);
  const [installed, setInstalled] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>('all');
  const [adding, setAdding] = useState<null | 'choose' | 'bank' | 'qr' | 'cash' | 'qr-edit'>(null);
  const [editBank, setEditBank] = useState<BankAccountRow | null>(null);
  const [editCash, setEditCash] = useState<CashWalletRow | null>(null);
  const [view, setView] = useState<Row | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(() => {
    walletAdmin.banks().then((b) => { setBanks(b); setError(null); }).catch((e) => setError(errText(e)));
    finance.accounts().then(setQrs).catch(() => setQrs([]));
    walletAdmin.cashWallets().then((w) => { setWallets(w); setInstalled(true); }).catch((e) => { setWallets([]); if (e instanceof ShopError && e.code === 'NOT_INSTALLED') setInstalled(false); });
  }, []);
  useEffect(load, [load]);

  const bankById = useMemo(() => new Map((banks ?? []).map((b) => [b.id, b])), [banks]);
  const rows: Row[] = useMemo(() => {
    const out: Row[] = [];
    for (const b of [...(banks ?? [])].sort((x, y) => x.sort_order - y.sort_order || x.code.localeCompare(y.code))) {
      const eff = effectiveBankCoa(db, b.gl_account_code);
      out.push({ key: `b:${b.id}`, kind: 'bank', id: b.id, name: b.display_name || `${b.bank_name_th} (${b.code})`, sub: b.display_name ? `${b.bank_name_th} · ${b.code}` : b.bank_name_en, no: b.account_no, coa: eff.code,
        via: eff.viaDefault ? L('default bank account (not linked)', 'บัญชีธนาคารหลัก (ยังไม่ได้ผูก)') : undefined, visible: b.show_to_customers ?? b.active, active: b.active, order: b.sort_order, bank: b });
    }
    for (const q of qrs) {
      const to = q.bank_account_id ? bankById.get(q.bank_account_id) : undefined;
      const eff = to ? effectiveBankCoa(db, to.gl_account_code) : { code: undefined, viaDefault: false };
      out.push({ key: `q:${q.id}`, kind: 'qr', id: q.id, name: q.label, sub: `${q.kind === 'promptpay' ? 'PromptPay' : L('Bill payment', 'ชำระบิล')}${q.merchant_name ? ` · ${q.merchant_name}` : ''}`, no: q.target, coa: eff.code,
        via: to ? L(`via ${to.code} ${maskAccountNo(to.account_no)}`, `ผ่าน ${to.code} ${maskAccountNo(to.account_no)}`) : undefined, visible: q.active && q.is_default, active: q.active, order: 0, qr: q });
    }
    for (const w of wallets) out.push({ key: `c:${w.id}`, kind: 'cash', id: w.id, name: w.name, sub: w.code, no: '', coa: w.gl_account_code, visible: null, active: w.active, order: w.sort_order, cash: w });
    return out;
  }, [banks, qrs, wallets, bankById, db, lang]);   // eslint-disable-line react-hooks/exhaustive-deps
  const shown = rows.filter((r) => filter === 'all' || r.kind === filter);
  const sum = faSummary(banks ?? [], qrs, wallets);
  const shared = sharedCoa(rows.filter((r) => r.kind !== 'qr' && r.active).map((r) => ({ key: r.key, name: r.name, code: r.coa })));
  const unlinkedQr = qrs.filter((q) => q.active && q.is_default && !q.bank_account_id);

  const run = async (key: string, fn: () => Promise<unknown>, ok: string) => {
    setBusy(key);
    try { await fn(); toast('success', ok); load(); } catch (e) { toast('error', errText(e)); } finally { setBusy(null); }
  };
  const toggleActive = async (r: Row) => {
    if (r.kind === 'qr') return;
    if (r.active) {
      const qrUses = r.kind === 'bank' && qrs.some((q) => q.active && q.bank_account_id === r.id);
      const a = await ask({ title: L(`Switch off "${r.name}"?`, `ปิดใช้งาน "${r.name}"?`), confirmLabel: L('Switch off', 'ปิดใช้งาน'),
        body: <div className="col gap-6"><div>{L('It is no longer offered for new payments or entries. Its history, balances and journals stay exactly as they are, and you can switch it on again.', 'บัญชีนี้จะไม่ถูกเสนอให้ใช้กับรายการใหม่ ประวัติ ยอดคงเหลือ และรายการบัญชีเดิมยังอยู่ครบ และเปิดใช้งานอีกครั้งได้')}</div>
          {qrUses && <Banner tone="warn">{L('The shop QR pays into this account. While it is off, customers see no QR option for wallet top-ups.', 'QR ของร้านรับเงินเข้าบัญชีนี้ ระหว่างปิด ลูกค้าจะไม่เห็นตัวเลือก QR ตอนเติมเงิน')}</Banner>}</div> });
      if (!a.ok) return;
    }
    if (r.kind === 'bank') await run(r.key, () => walletAdmin.setBankAccount(r.id, { active: !r.active }), r.active ? L('Switched off', 'ปิดใช้งานแล้ว') : L('Switched on', 'เปิดใช้งานแล้ว'));
    else await run(r.key, () => walletAdmin.setCashWallet(r.id, { active: !r.active }), r.active ? L('Switched off', 'ปิดใช้งานแล้ว') : L('Switched on', 'เปิดใช้งานแล้ว'));
  };
  const toggleVisible = (r: Row) => r.kind === 'bank' && run(r.key, () => walletAdmin.setBankAccount(r.id, { show: !r.visible }), !r.visible ? L('Now shown on the customer app', 'แสดงในแอปลูกค้าแล้ว') : L('Hidden from the customer app', 'ซ่อนจากแอปลูกค้าแล้ว'));
  const move = (r: Row, dir: -1 | 1) => {
    if (r.kind === 'bank' && banks) { const ch = reorder(banks, r.id, dir); return run(r.key, () => Promise.all(ch.map((c) => walletAdmin.setBankAccount(c.id, { sort_order: c.sort_order }))), L('Order saved', 'บันทึกลำดับแล้ว')); }
    if (r.kind === 'cash') { const ch = reorder(wallets, r.id, dir); return run(r.key, () => Promise.all(ch.map((c) => walletAdmin.setCashWallet(c.id, { sort_order: c.sort_order }))), L('Order saved', 'บันทึกลำดับแล้ว')); }
    return undefined;
  };
  const linkQr = (q: PaymentAccount, bank: string) => run(`q:${q.id}`, () => walletAdmin.linkQrBank(q.id, bank || null), L('Saved', 'บันทึกแล้ว'));

  const kindList = (k: 'bank' | 'cash') => rows.filter((x) => x.kind === k);
  return (
    <div className="col gap-12" style={{ marginTop: 12 }} data-testid="financial-accounts">
      <div className="row between wrap gap-8">
        <div><h2 className="fa-h">{L('Financial accounts', 'บัญชีการเงิน')}</h2><div className="muted">{L('Bank accounts, QR payment methods and cash wallets: each linked to your chart of accounts. You choose, per account, what customers see.', 'บัญชีธนาคาร ช่องทาง QR และกระเป๋าเงินสด แต่ละบัญชีผูกกับผังบัญชี และเลือกได้ทีละบัญชีว่าจะให้ลูกค้าเห็นหรือไม่')}</div></div>
        {manage && <Button variant="primary" onClick={() => setAdding('choose')} data-testid="fa-add"><Plus size={14} /> {L('Add financial account', 'เพิ่มบัญชีการเงิน')}</Button>}
      </div>
      {!installed && <Banner tone="warn">{L('The database is not updated for financial accounts yet: cash wallets and the customer switch are not available. Bank accounts below still work as before.', 'ฐานข้อมูลยังไม่ได้อัปเดตสำหรับบัญชีการเงิน จึงยังใช้กระเป๋าเงินสดและสวิตช์แสดงต่อลูกค้าไม่ได้ บัญชีธนาคารด้านล่างยังทำงานเหมือนเดิม')}</Banner>}
      {error && <Banner tone="bad">{error}</Banner>}
      <div className="fa-kpis">
        <Kpi label={L('Active accounts', 'บัญชีที่ใช้งาน')} value={sum.active} icon={<Wallet size={15} />} onClick={() => setFilter('all')} active={filter === 'all'} />
        <Kpi label={L('Bank accounts', 'บัญชีธนาคาร')} value={sum.banks} icon={<Building2 size={15} />} onClick={() => setFilter('bank')} active={filter === 'bank'} />
        <Kpi label={L('QR payment methods', 'ช่องทาง QR')} value={sum.qr} icon={<QrCode size={15} />} onClick={() => setFilter('qr')} active={filter === 'qr'} />
        <Kpi label={L('Cash wallets', 'กระเป๋าเงินสด')} value={sum.cash} icon={<Banknote size={15} />} onClick={() => setFilter('cash')} active={filter === 'cash'} />
        <Kpi label={L('Shown to customers', 'แสดงต่อลูกค้า')} value={sum.visible} icon={<Eye size={15} />} />
      </div>
      {unlinkedQr.map((q) => <Banner key={q.id} tone="warn">{L(`The QR "${q.label}" is not linked to a bank account: choose where its money goes in the list below. Until then customers see no QR option when they top up.`, `QR "${q.label}" ยังไม่ได้ผูกกับบัญชีธนาคาร ให้เลือกบัญชีที่รับเงินในรายการด้านล่าง ระหว่างนี้ลูกค้าจะไม่เห็นตัวเลือก QR ตอนเติมเงิน`)}</Banner>)}
      {[...shared].map(([code, names]) => <Banner key={code} tone="info">{L(`${names.join(', ')} share ledger account ${code}: their money is added up in one ledger account. Fine if that is intended; otherwise give each its own account.`, `${names.join(', ')} ใช้บัญชี ${code} ร่วมกัน ยอดเงินจะรวมอยู่ในบัญชีเดียว ถ้าตั้งใจไว้ก็ใช้ได้ ถ้าไม่ใช่ให้แยกบัญชีในผังบัญชี`)}</Banner>)}
      {banks && installed && <SubAccountSetup banks={banks} wallets={wallets} manage={manage} onDone={load} />}
      <MoneyGuide L={L} />
      <Seg<Filter> value={filter} onChange={setFilter} label={L('Show', 'แสดง')} options={[{ v: 'all', label: L('All', 'ทั้งหมด') }, { v: 'bank', label: L('Bank', 'ธนาคาร') }, { v: 'qr', label: 'QR' }, { v: 'cash', label: L('Cash', 'เงินสด') }]} />
      {!banks ? <Skeleton h={160} /> : (
        <div className="card table-wrap"><table className="t fa-table">
          <thead><tr><th>{L('Account', 'บัญชี')}</th><th>{L('Type', 'ประเภท')}</th><th>{L('Number', 'เลขที่')}</th><th>{L('Ledger account', 'บัญชีในผังบัญชี')}</th><th>{L('Customer app', 'แอปลูกค้า')}</th><th>{L('Status', 'สถานะ')}</th><th>{L('Order', 'ลำดับ')}</th><th /></tr></thead>
          <tbody>{shown.map((r) => {
            const list = r.kind === 'bank' || r.kind === 'cash' ? kindList(r.kind) : [];
            const at = list.findIndex((x) => x.key === r.key);
            const fit = r.kind === 'bank' && r.bank?.gl_account_code ? coaFit(db, r.bank.gl_account_code, 'bank') : r.kind === 'cash' ? coaFit(db, r.coa, 'cash') : null;
            return (
              <tr key={r.key} data-testid={`fa-row-${r.kind}-${r.kind === 'qr' ? r.id : r.bank?.code ?? r.cash?.code}`} className={r.active ? '' : 'fa-off'}>
                <td><div className="row gap-8">{r.bank ? <BankBadge bank={r.bank} /> : <span className={`fa-ico ${r.kind}`}>{r.kind === 'qr' ? <QrCode size={16} /> : <Banknote size={16} />}</span>}<div><b>{r.name}</b><div className="sub muted">{r.sub}</div></div></div></td>
                <td><KindBadge kind={r.kind} L={L} /></td>
                <td className="mono">{r.kind === 'bank' ? maskAccountNo(r.no) : r.kind === 'qr' ? maskAccountNo(r.no) : <span className="muted">—</span>}</td>
                <td>{r.kind === 'qr' ? (
                  manage && r.qr?.active ? <Select sm value={r.qr.bank_account_id ?? ''} onChange={(e) => void linkQr(r.qr!, e.target.value)} disabled={busy === r.key} aria-label={L('Money goes to', 'เงินเข้าบัญชี')}>
                    <option value="">{L('Money goes to: not linked', 'เงินเข้าบัญชี: ยังไม่ได้ผูก')}</option>{(banks ?? []).filter((b) => b.active).map((b) => <option key={b.id} value={b.id}>{L('Money goes to', 'เงินเข้าบัญชี')} {b.code} {maskAccountNo(b.account_no)}</option>)}</Select>
                    : <CoaLabel code={r.coa} accounts={db.accounts} L={L} via={r.via} />
                ) : <><CoaLabel code={r.coa} accounts={db.accounts} L={L} via={r.via} />{fit && fit.level !== 'good' && <div className={`fa-fit-mini ${fit.level}`}><AlertTriangle size={12} /> {L(fit.en, fit.th)}</div>}</>}
                  {r.kind === 'qr' && r.qr?.bank_account_id && r.coa && manage && r.qr.active && <div className="sub muted"><span className="mono">{r.coa}</span> {r.via}</div>}</td>
                <td>{r.kind === 'bank' ? (manage ? <div className="row gap-6"><Switch checked={!!r.visible} onChange={() => void toggleVisible(r)} label={L(`Show ${r.name} on the customer app`, `แสดง ${r.name} ในแอปลูกค้า`)} /><span className="sub">{r.visible ? (r.active ? L('Shown', 'แสดง') : L('Off (inactive)', 'ไม่แสดง (ปิดใช้งาน)')) : L('Hidden', 'ซ่อน')}</span></div>
                    : <Badge tone={r.visible && r.active ? 'good' : ''}>{r.visible && r.active ? L('Shown', 'แสดง') : L('Hidden', 'ซ่อน')}</Badge>)
                  : r.kind === 'qr' ? <Badge tone={r.visible ? 'good' : ''}>{r.visible ? L('At checkout', 'แสดงตอนชำระเงิน') : L('Not used', 'ไม่ได้ใช้')}</Badge>
                  : <span className="muted">{L('Never (internal)', 'ไม่แสดง (ภายใน)')}</span>}</td>
                <td>{r.kind === 'qr' ? <Badge tone={r.active ? 'good' : ''} dot>{r.active ? L('Active', 'ใช้งาน') : L('Stopped', 'หยุดใช้')}</Badge>
                  : manage ? <div className="row gap-6"><Switch checked={r.active} onChange={() => void toggleActive(r)} label={L(`${r.name} active`, `${r.name} ใช้งาน`)} /><span className="sub">{r.active ? L('Active', 'ใช้งาน') : L('Inactive', 'ปิดใช้งาน')}</span></div>
                  : <Badge tone={r.active ? 'good' : ''} dot>{r.active ? L('Active', 'ใช้งาน') : L('Inactive', 'ปิดใช้งาน')}</Badge>}</td>
                <td>{r.kind !== 'qr' && manage ? <div className="row gap-4">
                  <Button size="sm" icon variant="ghost" disabled={at <= 0 || busy === r.key} onClick={() => void move(r, -1)} aria-label={L(`Move ${r.name} up`, `เลื่อน ${r.name} ขึ้น`)}><ArrowUp size={14} /></Button>
                  <Button size="sm" icon variant="ghost" disabled={at < 0 || at >= list.length - 1 || busy === r.key} onClick={() => void move(r, 1)} aria-label={L(`Move ${r.name} down`, `เลื่อน ${r.name} ลง`)}><ArrowDown size={14} /></Button></div>
                  : r.kind !== 'qr' ? <span className="mono">{r.order}</span> : <span className="muted">—</span>}</td>
                <td><div className="row gap-4 nowrap">
                  <Button size="sm" variant="ghost" onClick={() => setView(r)} aria-label={L(`Details of ${r.name}`, `รายละเอียด ${r.name}`)}><Eye size={14} /></Button>
                  {manage && r.kind === 'bank' && <Button size="sm" onClick={() => setEditBank(r.bank!)} aria-label={L(`Edit ${r.name}`, `แก้ไข ${r.name}`)}><Pencil size={14} /> {L('Edit', 'แก้ไข')}</Button>}
                  {manage && r.kind === 'cash' && <Button size="sm" onClick={() => setEditCash(r.cash!)} aria-label={L(`Edit ${r.name}`, `แก้ไข ${r.name}`)}><Pencil size={14} /> {L('Edit', 'แก้ไข')}</Button>}
                  {/* the one place for the shop QR: name on the slip, default, stop (Payment review no longer has its own copy) */}
                  {role && r.kind === 'qr' && <Button size="sm" onClick={() => setAdding('qr-edit')} aria-label={L(`Edit ${r.name}`, `แก้ไข ${r.name}`)} data-testid="fa-qr-edit"><Pencil size={14} /> {manage ? L('Edit', 'แก้ไข') : L('Open', 'เปิดดู')}</Button>}
                </div></td>
              </tr>);
          })}
          {!shown.length && <tr><td colSpan={8} className="muted" style={{ textAlign: 'center', padding: 24 }}>{filter === 'cash' ? L('No cash wallet yet. Add one with "Add financial account".', 'ยังไม่มีกระเป๋าเงินสด เพิ่มได้ที่ "เพิ่มบัญชีการเงิน"') : L('Nothing here yet.', 'ยังไม่มีรายการ')}</td></tr>}
          </tbody></table></div>
      )}
      {!manage && <div className="muted">{L('Only a finance manager can add or change financial accounts.', 'เฉพาะผู้จัดการฝ่ายการเงินเท่านั้นที่เพิ่มหรือแก้ไขบัญชีการเงินได้')}</div>}

      {adding === 'choose' && <ChooseKind L={L} onClose={() => setAdding(null)} onPick={(k) => setAdding(k === 'cash' && !installed ? null : k)} />}
      {adding === 'bank' && banks && <BankForm b={{}} banks={banks} wallets={wallets} L={L} onClose={() => setAdding(null)} onSaved={() => { setAdding(null); load(); }} />}
      {adding === 'cash' && banks && <CashForm w={{}} banks={banks} wallets={wallets} L={L} onClose={() => setAdding(null)} onSaved={() => { setAdding(null); load(); }} />}
      {adding === 'qr' && role && <QrAdd role={role} L={L} onClose={() => { setAdding(null); load(); }} />}
      {adding === 'qr-edit' && role && <QrAdd edit role={role} L={L} onClose={() => { setAdding(null); load(); }} />}
      {editBank && banks && <BankForm b={editBank} banks={banks} wallets={wallets} L={L} onClose={() => setEditBank(null)} onSaved={() => { setEditBank(null); load(); }} />}
      {editCash && banks && <CashForm w={editCash} banks={banks} wallets={wallets} L={L} onClose={() => setEditCash(null)} onSaved={() => { setEditCash(null); load(); }} />}
      {view && <Details r={view} L={L} accounts={db.accounts} bankById={bankById} onClose={() => setView(null)} />}
    </div>
  );
}

function Details({ r, L, accounts, bankById, onClose }: { r: Row; L: L; accounts: Account[]; bankById: Map<string, BankAccountRow>; onClose: () => void }) {
  const line = (k: string, v: ReactNode) => <div className="fa-dl"><dt>{k}</dt><dd>{v ?? <span className="muted">—</span>}</dd></div>;
  const b = r.bank, q = r.qr, w = r.cash;
  return (
    <Drawer title={r.name} sub={<KindBadge kind={r.kind} L={L} />} onClose={onClose}>
      <dl className="col gap-6" data-testid="fa-details">
        {b && <>
          {line(L('Bank', 'ธนาคาร'), `${b.bank_name_th} · ${b.bank_name_en}`)}{line(L('Code', 'รหัส'), <span className="mono">{b.code}</span>)}
          {line(L('Account number', 'เลขบัญชี'), <span className="mono">{formatAccountNo(b.account_no)}</span>)}{line(L('Account holder', 'ชื่อบัญชี'), b.account_name)}
          {line(L('Account type', 'ประเภทบัญชี'), b.account_type ? L(...(TYPE_LABEL[b.account_type] as [string, string])) : null)}{line(L('Branch', 'สาขา'), b.branch)}{line(L('Description', 'รายละเอียด'), b.description)}
          {line(L('Customer app', 'แอปลูกค้า'), (b.show_to_customers ?? b.active) && b.active ? L('Shown at checkout and wallet top-up', 'แสดงตอนชำระเงินและเติมเงิน') : L('Hidden', 'ซ่อน'))}
          {line(L('Instructions for customers', 'คำแนะนำสำหรับลูกค้า'), b.instructions_th)}
        </>}
        {q && <>
          {line(L('Method', 'ช่องทาง'), q.kind === 'promptpay' ? 'PromptPay' : L('Bill payment', 'ชำระบิล'))}{line(L('Receiving ID', 'ผู้รับเงิน'), <span className="mono">{maskAccountNo(q.target)}</span>)}
          {line(L('Recipient name', 'ชื่อผู้รับ'), q.merchant_name)}
          {line(L('Money goes to', 'เงินเข้าบัญชี'), q.bank_account_id ? (() => { const t = bankById.get(q.bank_account_id); return t ? `${t.bank_name_th} (${t.code}) ${maskAccountNo(t.account_no)}` : '—'; })() : L('Not linked', 'ยังไม่ได้ผูก'))}
          {line(L('Customer app', 'แอปลูกค้า'), q.active && q.is_default ? L('The checkout QR', 'QR ที่ใช้ตอนชำระเงิน') : L('Not used', 'ไม่ได้ใช้'))}
        </>}
        {w && <>{line(L('Code', 'รหัส'), <span className="mono">{w.code}</span>)}{line(L('Description', 'รายละเอียด'), w.description)}{line(L('Customer app', 'แอปลูกค้า'), L('Never shown (internal)', 'ไม่แสดง (บัญชีภายใน)'))}</>}
        {line(L('Ledger account', 'บัญชีในผังบัญชี'), <CoaLabel code={r.coa} accounts={accounts} L={L} via={r.via} />)}
        {line(L('Status', 'สถานะ'), r.active ? L('Active', 'ใช้งาน') : L('Inactive: kept with its history', 'ปิดใช้งาน: เก็บประวัติไว้ครบ'))}
      </dl>
    </Drawer>
  );
}
