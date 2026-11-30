// Money map screens: which bank account / cash wallet a payment leaves from, where a product's money goes in the chart of accounts,
// the balance of every bank account and wallet on the dashboard, and the one-click "own ledger account per bank account" setup.
// Records (bank accounts, wallets, bank/cash books) come from Supabase; the chart of accounts and the journals from this device.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, Banknote, Building2, CheckCircle2, Info, Landmark, Wand2 } from 'lucide-react';
import { toast, useDB, useLang } from '../domain/store';
import type { DB, PayFrom, PayMethod, ProductKind } from '../domain/types';
import { balancesBetween, natBal } from '../domain/accounting';
import { saveAccount } from '../domain/setup';
import { Badge, Banner, Button, Card, Select, useHas, useRun } from '../ui/kit';
import { money, money0 } from '../lib/util';
import { walletAdmin, type BankAccountRow, type CashWalletRow } from '../wallet/api';
import { bankBooks, type BankBalance } from './BankBooks';
import { cashBooks, type CashBalance } from './CashBooks';
import { moneyRows, productCodes, productMoneyMap, subAccountPlan, type Bi, type MapLine, type MoneyRow } from './moneyMap';

type LFn = (en: string, th: string) => string;
const useL = (): LFn => { const lang = useLang(); return (en, th) => (lang === 'th' ? th : en); };
const bi = (L: LFn, b?: Bi) => (b ? L(b.en, b.th) : '');

/** The shop's bank accounts and cash wallets (Supabase). `failed`: this person cannot read them (no finance role) or the network failed. */
export function useMoneyAccounts() {
  const [banks, setBanks] = useState<BankAccountRow[] | null>(null);
  const [wallets, setWallets] = useState<CashWalletRow[]>([]);
  const [failed, setFailed] = useState(false);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let live = true;
    walletAdmin.banks().then((b) => { if (live) { setBanks(b); setFailed(false); } }).catch(() => { if (live) { setBanks([]); setFailed(true); } });
    walletAdmin.cashWallets().then((w) => live && setWallets(w)).catch(() => live && setWallets([]));
    return () => { live = false; };
  }, [tick]);
  const reload = useCallback(() => setTick((x) => x + 1), []);
  return { banks, wallets, failed, reload, loading: banks === null };
}

// ================================================================================================ pay from (purchasing)
export interface PayChoice { from?: PayFrom; method: PayMethod }
const keyOf = (r: { kind: string; id: string }) => `${r.kind}:${r.id}`;

/** The default for a supplier: its usual account, else the first bank account that can take postings, else the first wallet. */
export function defaultPayFrom(rows: MoneyRow[], usual?: { kind: 'bank' | 'cash'; id: string }): MoneyRow | undefined {
  const ok = rows.filter((r) => !r.r.problem && r.code);
  return (usual && ok.find((r) => r.kind === usual.kind && r.id === usual.id)) || ok.find((r) => r.kind === 'bank') || ok[0];
}
export const toPayFrom = (r: MoneyRow): PayFrom => ({ kind: r.kind, id: r.id, label: r.label, code: r.code! });

/**
 * Pick the bank account or cash wallet the money leaves from, and how (transfer / card / other for a bank, cash for a wallet). Shows the ledger account the payment
 * is credited to. Without access to the accounts (no finance role), it falls back to the method only (the ledger's bank or cash account), and says so.
 */
export function PayFromPicker({ db, value, onChange, usual, testId = 'pay-from' }: { db: DB; value: PayChoice; onChange: (v: PayChoice) => void; usual?: { kind: 'bank' | 'cash'; id: string }; testId?: string }) {
  const L = useL();
  const { banks, wallets, failed, loading } = useMoneyAccounts();
  const rows = useMemo(() => (banks ? moneyRows(db, banks, wallets) : []), [db, banks, wallets]);
  // first load: preselect the supplier's usual account (or the first usable one)
  useEffect(() => {
    if (loading || value.from || !rows.length) return;
    const d = defaultPayFrom(rows, usual);
    if (d) onChange({ from: toPayFrom(d), method: d.kind === 'cash' ? 'cash' : value.method === 'cash' ? 'transfer' : value.method });
  }, [loading, rows]);   // eslint-disable-line react-hooks/exhaustive-deps
  const cur = value.from ? rows.find((r) => r.kind === value.from!.kind && r.id === value.from!.id) : undefined;
  const acct = cur?.code ? db.accounts.find((a) => a.code === cur.code) : undefined;
  const methods: { key: PayMethod; en: string; th: string }[] = [{ key: 'transfer', en: 'Bank transfer', th: 'โอนเงิน' }, { key: 'card', en: 'Card', th: 'บัตร' }, { key: 'other', en: 'Other', th: 'อื่น ๆ' }];

  if (loading) return <div className="muted" data-testid={testId}>{L('Loading accounts…', 'กำลังโหลดบัญชี…')}</div>;
  if (failed || !rows.length) {
    return (
      <div className="col gap-4" data-testid={testId}>
        <Select sm value={value.method} onChange={(e) => onChange({ method: e.target.value as PayMethod })} aria-label={L('Method', 'วิธีชำระ')}>
          <option value="transfer">{L('Bank transfer', 'โอนเงินผ่านธนาคาร')}</option><option value="cash">{L('Cash', 'เงินสด')}</option><option value="card">{L('Card', 'บัตร')}</option><option value="other">{L('Other', 'อื่น ๆ')}</option>
        </Select>
        <div className="muted" style={{ fontSize: 12 }}>{failed ? L('The bank accounts could not be loaded (a finance role is needed), so the ledger\'s main bank / cash account is used.', 'โหลดรายชื่อบัญชีธนาคารไม่ได้ (ต้องมีสิทธิ์การเงิน) จึงลงบัญชีธนาคาร/เงินสดหลักของสมุดบัญชี')
          : L('No bank account or cash wallet is set up yet (Payments & wallet → Financial accounts), so the ledger\'s main bank / cash account is used.', 'ยังไม่ได้ตั้งบัญชีธนาคารหรือกระเป๋าเงินสด (การชำระเงินและกระเป๋าเงิน → บัญชีการเงิน) จึงลงบัญชีธนาคาร/เงินสดหลักของสมุดบัญชี')}</div>
      </div>
    );
  }
  const pick = (k: string) => { const r = rows.find((x) => keyOf(x) === k); if (r) onChange({ from: toPayFrom(r), method: r.kind === 'cash' ? 'cash' : value.method === 'cash' ? 'transfer' : value.method }); };
  return (
    <div className="col gap-6 pf" data-testid={testId}>
      <div className="row gap-8 wrap">
        <Select sm value={cur ? keyOf(cur) : ''} onChange={(e) => pick(e.target.value)} aria-label={L('Pay from', 'จ่ายจากบัญชี')} data-testid={`${testId}-account`} style={{ minWidth: 220, flex: 1 }}>
          {!cur && <option value="">{L('Choose the account…', 'เลือกบัญชีที่จ่าย…')}</option>}
          {(['bank', 'cash'] as const).map((k) => { const list = rows.filter((r) => r.kind === k); return list.length ? (
            <optgroup key={k} label={k === 'bank' ? L('Bank accounts', 'บัญชีธนาคาร') : L('Cash wallets', 'กระเป๋าเงินสด')}>
              {list.map((r) => <option key={keyOf(r)} value={keyOf(r)} disabled={!!r.r.problem}>{r.label}{r.code ? ` · ${r.code}` : ''}{r.r.problem ? ` — ${L('cannot be used', 'ใช้ไม่ได้')}` : ''}</option>)}
            </optgroup>) : null; })}
        </Select>
        {cur?.kind === 'bank' && <Select sm value={value.method} onChange={(e) => onChange({ ...value, method: e.target.value as PayMethod })} aria-label={L('Method', 'วิธีชำระ')} style={{ width: 'auto' }}>
          {methods.map((m) => <option key={m.key} value={m.key}>{L(m.en, m.th)}</option>)}</Select>}
        {cur?.kind === 'cash' && <Badge>{L('Cash', 'เงินสด')}</Badge>}
      </div>
      {cur && <div className="pf-post"><span className="mono">Cr {cur.code}</span> {acct ? L(acct.name, acct.nameTh) : ''}{cur.viaDefault && <span className="muted"> · {L('not linked yet: the ledger\'s main bank account', 'ยังไม่ได้ผูก: ใช้บัญชีธนาคารหลัก')}</span>}</div>}
      {cur && cur.sharedWith.length > 0 && <div className="pf-warn"><Info size={13} /> {L(`Shares ledger account ${cur.code} with ${cur.sharedWith.join(', ')}: the ledger cannot tell them apart.`, `ใช้ผังบัญชี ${cur.code} ร่วมกับ ${cur.sharedWith.join(', ')} สมุดบัญชีจะแยกไม่ออกว่าเงินออกจากบัญชีไหน`)} <Link to="/payments?tab=banks">{L('Give each its own account', 'แยกผังบัญชีรายบัญชี')}</Link></div>}
      {rows.some((r) => r.r.problem) && <div className="muted" style={{ fontSize: 12 }}>{L('Accounts marked "cannot be used" have a ledger code this device does not have. Add it in Payments & wallet → Financial accounts.', 'บัญชีที่ขึ้นว่า "ใช้ไม่ได้" มีรหัสผังบัญชีที่เครื่องนี้ยังไม่มี เพิ่มได้ที่ การชำระเงินและกระเป๋าเงิน → บัญชีการเงิน')}</div>}
    </div>
  );
}

// ================================================================================================ product: where its money goes
function LineRow({ l, L, rows }: { l: MapLine; L: LFn; rows: MoneyRow[] | null }) {
  const side = <span className={`mm-side ${l.side}`}>{l.side === 'dr' ? L('Debit', 'เดบิต') : L('Credit', 'เครดิต')}</span>;
  if (l.money) {
    return (
      <div className="mm-line">
        {side}
        <div className="mm-acct">
          <b>{bi(L, l.label)}</b>
          {rows === null ? <div className="muted">{L('Each bank account / cash wallet posts to its own ledger account.', 'แต่ละบัญชีธนาคาร/กระเป๋าเงินสดลงผังบัญชีของตัวเอง')}</div> : rows.length ? (
            <div className="mm-money">{rows.map((r) => <span key={r.kind + r.id} className={`mm-chip${r.r.problem ? ' bad' : ''}`}>{r.kind === 'bank' ? <Building2 size={12} /> : <Banknote size={12} />} {r.label} <span className="mono">{r.code ?? '—'}</span></span>)}</div>
          ) : <div className="muted">{L('No bank account set up: the ledger\'s main bank account.', 'ยังไม่ได้ตั้งบัญชีธนาคาร ใช้บัญชีธนาคารหลักของสมุดบัญชี')}</div>}
          {l.note && <div className="mm-note">{bi(L, l.note)}</div>}
        </div>
      </div>
    );
  }
  return (
    <div className="mm-line">
      {side}
      <div className="mm-acct">
        <span className="row gap-6 wrap"><span className="mono mm-code">{l.r?.code ?? '—'}</span><b>{l.r?.account ? L(l.r.account.name, l.r.account.nameTh) : bi(L, l.label)}</b>{l.r?.problem && <Badge tone="bad">{bi(L, l.r.problem)}</Badge>}</span>
        {l.note && <div className="mm-note">{bi(L, l.note)}</div>}
      </div>
    </div>
  );
}

/** The "Accounts" tab of a product: each step (buy, pay, sell, cost) with today's accounts, and the bank accounts the money can go through. */
export function ProductAccounts({ kind }: { kind: ProductKind }) {
  const L = useL(), db = useDB();
  const canSetup = useHas('accounting:view');
  const { banks, wallets, failed } = useMoneyAccounts();
  const rows = useMemo(() => (banks && !failed ? moneyRows(db, banks, wallets) : null), [db, banks, wallets, failed]);
  const steps = useMemo(() => productMoneyMap(db, kind), [db, kind]);
  const problems = steps.flatMap((s) => s.lines).filter((l) => l.r?.problem).length;
  return (
    <div className="col gap-12" data-testid="product-accounts">
      <Banner tone="info"><b>{L('Set once, the same for every bank account.', 'ตั้งครั้งเดียว ใช้เหมือนกันทุกบัญชีธนาคาร')}</b> {L('Products post by their kind to the accounts in Accounting setup → Transaction mapping. Only the money side changes: it is the bank account the customer pays into (or the one you pay the supplier from), each with its own ledger account.', 'สินค้าลงบัญชีตามชนิดสินค้า ตามที่ผูกไว้ใน ตั้งค่าบัญชี → การผูกบัญชีกับรายการ สิ่งเดียวที่เปลี่ยนคือฝั่งเงิน: บัญชีธนาคารที่ลูกค้าเลือกโอนเข้า (หรือบัญชีที่คุณใช้จ่ายผู้ขาย) ซึ่งแต่ละบัญชีมีผังบัญชีของตัวเอง')}</Banner>
      {problems > 0 && <Banner tone="bad">{L(`${problems} account(s) below cannot take postings: sales or purchases of this product will stop until it is fixed.`, `มี ${problems} บัญชีด้านล่างที่ลงรายการไม่ได้ การขายหรือการซื้อสินค้านี้จะหยุดจนกว่าจะแก้ไข`)}</Banner>}
      {steps.map((s, i) => (
        <section key={s.key} className="mm-step" data-testid={`mm-${s.key}`}>
          <div className="mm-head"><span className="mm-no">{i + 1}</span><div><b>{bi(L, s.title)}</b><div className="sub muted">{bi(L, s.when)}</div></div></div>
          {s.lines.map((l, k) => <LineRow key={k} l={l} L={L} rows={rows} />)}
        </section>
      ))}
      <MoneyGuide L={L} />
      <div className="row gap-8 wrap">
        {canSetup && <Link to="/accounting/setup?tab=mapping" className="btn sm">{L('Change the mapping', 'เปลี่ยนการผูกบัญชี')} <ArrowRight size={13} /></Link>}
        <Link to="/payments?tab=banks" className="btn sm">{L('Bank accounts & their ledger accounts', 'บัญชีธนาคารและผังบัญชี')} <ArrowRight size={13} /></Link>
      </div>
    </div>
  );
}

/** One line in the New product form: where a product of this kind will post. */
export function ProductCodesHint({ kind }: { kind: ProductKind }) {
  const L = useL(), db = useDB();
  const c = productCodes(db, kind);
  return (
    <div className="mm-hint full" data-testid="product-codes-hint">
      <Info size={13} /> {L('Posts automatically:', 'ลงบัญชีอัตโนมัติ:')} {kind !== 'menu' && <>{L('bought into', 'ซื้อเข้า')} <b className="mono">{c.stock ?? '—'}</b> · </>}{L('sold to', 'ขายเข้า')} <b className="mono">{c.sales ?? '—'}</b> (+{L('output VAT', 'ภาษีขาย')} <span className="mono">{c.outputVat ?? '—'}</span>) · {L('cost to', 'ต้นทุนขาย')} <b className="mono">{c.cogs ?? '—'}</b>
      <span className="muted"> — {L('money side: the bank account the customer pays into', 'ฝั่งเงิน: บัญชีธนาคารที่ลูกค้าเลือกโอนเข้า')}</span>
    </div>
  );
}

/** The owner's guideline (Thai first): how the chart of accounts, products and several bank accounts fit together. */
export function MoneyGuide({ L, open }: { L: LFn; open?: boolean }) {
  const items: [string, string][] = [
    ['Products: map by kind, once. Goods for resale and finished goods → stock 1210; materials and packaging → 1200; every sale → revenue 4010 and output VAT 2200; cost → 5010. Change them only with your accountant (Accounting setup → Transaction mapping).',
      'สินค้า: ผูกตามชนิด ครั้งเดียว สินค้าซื้อมาขายไป/สินค้าสำเร็จรูป → สินค้าคงเหลือ 1210, วัตถุดิบ/บรรจุภัณฑ์ → 1200, ขายทุกชิ้น → รายได้ 4010 และภาษีขาย 2200, ต้นทุน → 5010 จะเปลี่ยนควรปรึกษาผู้ทำบัญชี (ตั้งค่าบัญชี → การผูกบัญชีกับรายการ)'],
    ['Bank accounts: give each real account its own ledger account (SCB → 1111, BBL → 1112 …; cash wallets 1101, 1102 …). Then the ledger shows how much is in each bank, and a customer transfer lands in the account they chose.',
      'บัญชีธนาคาร: ให้บัญชีจริงแต่ละบัญชีมีผังบัญชีของตัวเอง (SCB → 1111, BBL → 1112 …, กระเป๋าเงินสด 1101, 1102 …) แล้วสมุดบัญชีจะบอกได้ว่าเงินอยู่ธนาคารไหนเท่าไร และเงินที่ลูกค้าโอนจะลงบัญชีที่ลูกค้าเลือกจริง'],
    ['Selling: the product side never changes; the debit is the account the customer paid into (QR → the bank it is linked to). A credit sale goes to receivables first.',
      'การขาย: ฝั่งสินค้าไม่เปลี่ยน ฝั่งเดบิตคือบัญชีที่ลูกค้าโอนเข้า (QR → บัญชีธนาคารที่ QR ผูกไว้) ขายเชื่อลงลูกหนี้ก่อน'],
    ['Buying: receiving goods credits the supplier\'s payable (2100, kept per supplier). Paying credits the bank account or wallet you choose; set each supplier\'s usual account so it is picked for you.',
      'การซื้อ: รับสินค้าเครดิตเจ้าหนี้ 2100 (แยกตามซัพพลายเออร์) ตอนจ่ายเงินเครดิตบัญชีธนาคาร/กระเป๋าเงินสดที่เลือก ตั้ง "บัญชีที่ใช้จ่ายประจำ" ให้ซัพพลายเออร์แต่ละราย ระบบจะเลือกให้อัตโนมัติ'],
    ['Each device keeps its own ledger: on every device that posts (the accountant\'s too), open Payments & wallet → Financial accounts once and press "Set it up" so the bank sub-accounts exist there as well.',
      'สมุดบัญชีอยู่ในแต่ละเครื่อง: ทุกเครื่องที่ลงบัญชี (รวมเครื่องผู้ทำบัญชี) ให้เปิด การชำระเงินและกระเป๋าเงิน → บัญชีการเงิน แล้วกด "ตั้งค่าให้" หนึ่งครั้ง เพื่อให้มีผังบัญชีย่อยของธนาคารในเครื่องนั้นด้วย'],
  ];
  return (
    <details className="mm-guide" open={open} data-testid="money-guide">
      <summary><b>{L('Guideline: chart of accounts, products and several bank accounts', 'แนวทาง: ผังบัญชี สินค้า และการมีหลายบัญชีธนาคาร')}</b></summary>
      <ol>{items.map(([en, th]) => <li key={en}>{L(en, th)}</li>)}</ol>
      <div className="muted" style={{ fontSize: 12 }}>{L('Codes are the defaults of this system: have a Thai accountant confirm them.', 'รหัสเหล่านี้เป็นค่าเริ่มต้นของระบบ ควรให้ผู้ทำบัญชียืนยันอีกครั้ง')}</div>
    </details>
  );
}

// ================================================================================================ financial accounts: own ledger account per account
/** "Give every bank account and wallet its own ledger account": creates the missing sub-accounts on this device and links the records. */
export function SubAccountSetup({ banks, wallets, manage, onDone }: { banks: BankAccountRow[]; wallets: CashWalletRow[]; manage: boolean; onDone: () => void }) {
  const L = useL(), db = useDB(), run = useRun();
  const canChart = useHas('accounting:create');
  const plan = useMemo(() => subAccountPlan(db, banks, wallets), [db, banks, wallets]);
  const [busy, setBusy] = useState(false);
  const linkNeeded = plan.some((p) => p.link);
  const go = async () => {
    if (busy) return;
    setBusy(true);
    try {
      // 1) the accounts on this device first: a record is never linked to a code this chart does not have
      for (const p of plan.filter((x) => x.create && !db.accounts.some((a) => a.code === x.code))) {
        const ok = run((d, c) => saveAccount(d, c, { ...p.account, posting: true }, true), { perm: 'accounting:create' });
        if (ok === undefined && !db.accounts.some((a) => a.code === p.code)) { /* run() already showed the reason */ }
      }
      // 2) then the records in the central database
      let linked = 0;
      for (const p of plan.filter((x) => x.link)) {
        if (p.kind === 'bank') {
          const b = banks.find((x) => x.id === p.id)!;
          await walletAdmin.saveBankAccount({ id: b.id, code: b.code, bank_name_th: b.bank_name_th, bank_name_en: b.bank_name_en, account_no: b.account_no, account_name: b.account_name, account_type: b.account_type ?? null,
            branch: b.branch, description: b.description ?? null, display_name: b.display_name ?? null, gl_account_code: p.code, show_to_customers: b.show_to_customers, instructions_th: b.instructions_th, instructions_en: b.instructions_en,
            logo_url: b.logo_url, sort_order: b.sort_order, active: b.active });
        } else {
          const w = wallets.find((x) => x.id === p.id)!;
          await walletAdmin.saveCashWallet({ id: w.id, code: w.code, name: w.name, description: w.description, gl_account_code: p.code, sort_order: w.sort_order, active: w.active });
        }
        linked++;
      }
      toast('success', L(`Done: ${plan.filter((p) => p.create).length} ledger account(s) ready, ${linked} account(s) linked.`, `เรียบร้อย: เตรียมผังบัญชี ${plan.filter((p) => p.create).length} บัญชี ผูกแล้ว ${linked} บัญชี`));
      onDone();
    } catch (e) { toast('error', (e as Error).message); onDone(); } finally { setBusy(false); }
  };
  if (!plan.length) {
    return <div className="mm-ok" data-testid="sub-accounts-ok"><CheckCircle2 size={15} /> {L('Every active bank account and cash wallet has its own ledger account on this device.', 'บัญชีธนาคารและกระเป๋าเงินสดที่ใช้งานทุกบัญชีมีผังบัญชีของตัวเองในเครื่องนี้แล้ว')}</div>;
  }
  return (
    <Card title={L('Recommended: give each account its own ledger account', 'แนะนำ: แยกผังบัญชีให้แต่ละบัญชี')} className="mm-setup">
      <div className="col gap-8" data-testid="sub-accounts">
        <div className="muted">{linkNeeded ? L('These accounts share one ledger account, so the ledger cannot show how much is in each. This sets up the defaults below:', 'บัญชีเหล่านี้ใช้ผังบัญชีร่วมกัน สมุดบัญชีจึงบอกไม่ได้ว่าแต่ละบัญชีมีเงินเท่าไร ระบบจะตั้งค่าเริ่มต้นตามนี้:')
          : L('These ledger accounts are linked but missing from this device\'s chart (another device set them up). This adds them here:', 'บัญชีเหล่านี้ผูกผังบัญชีแล้ว แต่ผังบัญชีในเครื่องนี้ยังไม่มี (ตั้งจากเครื่องอื่น) ระบบจะเพิ่มให้ในเครื่องนี้:')}</div>
        <table className="mm-plan"><tbody>{plan.map((p) => (
          <tr key={p.kind + p.id}><td>{p.kind === 'bank' ? <Landmark size={14} /> : <Banknote size={14} />} {p.label}</td><td><ArrowRight size={13} /></td><td><span className="mono">{p.code}</span> {L(p.account.name, p.account.nameTh)}</td>
            <td className="muted">{[p.create && L('add to chart', 'เพิ่มในผังบัญชี'), p.link && L('link', 'ผูก')].filter(Boolean).join(' + ')}</td></tr>))}</tbody></table>
        <div className="muted" style={{ fontSize: 12 }}>{L('Nothing already posted changes. New entries go to the new accounts. The ledger\'s 1110 / 1100 stay for entries that do not say which account (POS transfers, older records).', 'รายการที่ลงบัญชีไปแล้วไม่เปลี่ยน รายการใหม่จะลงบัญชีใหม่ บัญชี 1110 / 1100 เดิมยังใช้กับรายการที่ไม่ได้ระบุบัญชี (เช่น โอนเงินที่ POS หรือรายการเก่า)')}</div>
        {(!canChart || (linkNeeded && !manage)) ? <Banner tone="warn">{L('Only an accountant who may edit the chart of accounts and a finance manager can do this.', 'ต้องเป็นผู้มีสิทธิ์แก้ผังบัญชีและผู้จัดการฝ่ายการเงินจึงจะทำได้')}</Banner>
          : <div><Button variant="primary" loading={busy} disabled={busy} onClick={() => void go()} data-testid="sub-accounts-go"><Wand2 size={14} /> {L('Set it up', 'ตั้งค่าให้')}</Button></div>}
      </div>
    </Card>
  );
}

// ================================================================================================ dashboard: every bank account and cash wallet
interface Tile { key: string; kind: 'bank' | 'cash'; title: string; sub: string; book: number; hasOpening: boolean; code?: string; gl?: number; shared: string[] }

/** All bank accounts and cash wallets with their balance (bank / cash book) and their ledger account's balance on this device. Hidden for people without access. */
export function MoneyAccountsCard() {
  const L = useL(), db = useDB();
  const [data, setData] = useState<{ banks: BankBalance[]; cash: CashBalance[]; recs: BankAccountRow[] } | null>(null);
  const [hidden, setHidden] = useState(false);
  useEffect(() => {
    let live = true;
    Promise.all([bankBooks.overview(), cashBooks.overview().catch(() => [] as CashBalance[]), walletAdmin.banks().catch(() => [] as BankAccountRow[])])
      .then(([banks, cash, recs]) => live && setData({ banks, cash, recs })).catch(() => live && setHidden(true));
    return () => { live = false; };
  }, []);
  const bal = useMemo(() => balancesBetween(db.journals), [db.journals]);
  const glOf = useCallback((code?: string) => { const a = code ? db.accounts.find((x) => x.code === code) : undefined; return a ? natBal(a, bal[a.code]) : undefined; }, [db.accounts, bal]);
  if (hidden) return null;
  if (!data) return <Card title={L('Money in every account', 'เงินในทุกบัญชี')}><div className="spinner" /></Card>;
  const tiles: Tile[] = [
    ...data.banks.filter((b) => b.active).map((b) => { const rec = data.recs.find((r) => r.id === b.id); const code = rec ? (rec.gl_account_code ?? db.postingMap.bank?.[db.postingMap.bank.length - 1]?.code) : undefined;
      return { key: 'b' + b.id, kind: 'bank' as const, title: `${b.code} ••${b.last4}`, sub: `${L(b.bank_name_en, b.bank_name_th)} · ${b.account_name}`, book: Number(b.balance), hasOpening: b.has_opening, code, gl: glOf(code), shared: [] }; }),
    ...data.cash.filter((w) => w.active).map((w) => ({ key: 'c' + w.id, kind: 'cash' as const, title: w.name, sub: w.code, book: Number(w.balance), hasOpening: w.has_opening, code: w.gl_account_code, gl: glOf(w.gl_account_code), shared: [] })),
  ];
  for (const t of tiles) t.shared = tiles.filter((o) => o !== t && o.code && o.code === t.code).map((o) => o.title);
  const sumOf = (k: 'bank' | 'cash') => tiles.filter((t) => t.kind === k).reduce((s, t) => s + t.book, 0);
  const shared = tiles.some((t) => t.shared.length);
  return (
    <Card title={L('Money in every account', 'เงินในทุกบัญชี')} sub={L('Bank accounts and cash wallets: balance in the bank / cash book, and in the ledger account on this device', 'บัญชีธนาคารและกระเป๋าเงินสด: ยอดตามสมุดธนาคาร/สมุดเงินสด และยอดในผังบัญชีของเครื่องนี้')}
      actions={<Link to="/payments?tab=banks">{L('Manage', 'จัดการ')}</Link>} className="mb16">
      <div className="mm-totals" data-testid="money-totals">
        <div><span className="muted">{L('All banks', 'รวมทุกธนาคาร')}</span><b>{money0(sumOf('bank'))}</b></div>
        <div><span className="muted">{L('All cash', 'รวมเงินสด')}</span><b>{money0(sumOf('cash'))}</b></div>
        <div><span className="muted">{L('Total', 'รวมทั้งหมด')}</span><b>{money0(sumOf('bank') + sumOf('cash'))}</b></div>
      </div>
      {tiles.length ? <div className="bb-cards mt8" data-testid="money-tiles">{tiles.map((t) => (
        <div key={t.key} className="bb-card mm-tile" data-testid="money-tile">
          <span className="row gap-8">{t.kind === 'bank' ? <Landmark size={16} /> : <Banknote size={16} />}<b>{t.title}</b></span>
          <span className="muted bb-name">{t.sub}</span>
          <span className={`bb-bal${t.book < 0 ? ' exp-err' : ''}`}>{money(t.book)}</span>
          {!t.hasOpening && <span className="exp-err" style={{ fontSize: 12 }}>{L('no opening balance yet', 'ยังไม่ได้ใส่ยอดยกมา')}</span>}
          <span className="muted" style={{ fontSize: 12 }}>{L('Ledger', 'ผังบัญชี')} <span className="mono">{t.code ?? '—'}</span>{t.gl !== undefined ? `: ${money(t.gl)}` : ''}{t.shared.length ? ` · ${L('shared with', 'รวมกับ')} ${t.shared.join(', ')}` : ''}</span>
        </div>))}</div>
        : <div className="muted">{L('No bank account or cash wallet yet.', 'ยังไม่มีบัญชีธนาคารหรือกระเป๋าเงินสด')}</div>}
      {shared && <div className="mt8"><Banner tone="info">{L('Some accounts share one ledger account, so their ledger balance is added up. Give each its own account in Payments & wallet → Financial accounts.', 'บางบัญชีใช้ผังบัญชีร่วมกัน ยอดในผังบัญชีจึงรวมกัน แยกผังบัญชีได้ที่ การชำระเงินและกระเป๋าเงิน → บัญชีการเงิน')} <Link to="/payments?tab=banks">{L('Open', 'เปิด')}</Link></Banner></div>}
      <div className="muted mt8" style={{ fontSize: 12 }}>{L('The bank / cash book holds the opening balance, posted expenses and adjustments; customer transfers and supplier payments show in the ledger column once posted on this device.', 'สมุดธนาคาร/เงินสดมียอดยกมา รายจ่ายที่ลงบัญชีแล้ว และการปรับปรุงยอด ส่วนเงินที่ลูกค้าโอนและการจ่ายผู้ขายจะเห็นในยอดผังบัญชีเมื่อลงบัญชีในเครื่องนี้แล้ว')}</div>
    </Card>
  );
}

