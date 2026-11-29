// Cash books (สมุดเงินสด): the balance of each cash wallet and every movement behind it. Built like the bank books: the balance is never typed
// in, it is the sum of an append-only ledger (public.finance_cash_transactions) — the opening balance, cash expenses posted from the wallet,
// their reversals and cash-count adjustments. Each movement links to the expense that caused it. Used on Daily expenses → Bank accounts & cash
// (people who post expenses) and on Payments & wallet → Financial accounts (finance staff).
import { useCallback, useEffect, useState } from 'react';
import { ArrowDownLeft, ArrowUpRight, Banknote, Plus, Scale } from 'lucide-react';
import { supabase } from '../lib/supabase';
import { toast, useLang } from '../domain/store';
import { Badge, Banner, Button, Card, Empty, ErrText, Field, Input, Modal, Select, Textarea } from '../ui/kit';
import { cx, dateFmt, dateTimeFmt, dayKey, money } from '../lib/util';

export interface CashBalance {
  id: string; code: string; name: string; gl_account_code: string; active: boolean; balance: number; updated_at: string | null;
  has_opening: boolean; txns: number; expense_out: number; ledger: number;
}
export interface CashMove {
  id: string; txn_no: string; txn_type: 'OPENING' | 'EXPENSE' | 'EXPENSE_REVERSAL' | 'ADJUSTMENT'; direction: 'in' | 'out'; amount: number; balance_before: number; balance_after: number;
  value_date: string; created_at: string; created_by_name: string | null; note: string | null; ref_no: string | null; reversal_of_no: string | null; reversed_by_no: string | null;
  expense: { id: string; expense_no: string | null; description: string; status: string; expense_date: string } | null;
}

async function rpc<T>(fn: string, args?: Record<string, unknown>): Promise<T> {
  const r = await supabase.rpc(fn, args);
  if (r.error) {
    const m = r.error.message;
    // a database without the cash ledger yet: say so, do not show a raw "function not found"
    throw new Error(/finance_cash_|schema cache|does not exist/i.test(m) && /function|relation/i.test(m) ? 'CASH_NOT_INSTALLED' : m);
  }
  return r.data as T;
}
export const cashBooks = {
  overview: () => rpc<CashBalance[]>('finance_cash_overview'),
  ledger: (wallet: string, limit = 200, offset = 0) => rpc<{ balance: number | null; total: number; items: CashMove[] }>('finance_cash_ledger', { p_wallet: wallet, p_limit: limit, p_offset: offset }),
  opening: (wallet: string, amount: number, date: string, note: string) => rpc<CashMove>('finance_cash_opening', { p_wallet: wallet, p_amount: amount, p_date: date, p_note: note || null }),
  adjust: (wallet: string, direction: 'in' | 'out', amount: number, reason: string, key: string) => rpc<CashMove>('finance_cash_adjust', { p_wallet: wallet, p_direction: direction, p_amount: amount, p_reason: reason, p_key: key }),
};

const TYPE: Record<CashMove['txn_type'], [string, string]> = {
  OPENING: ['Opening balance', 'ยอดยกมา'], EXPENSE: ['Expense paid', 'จ่ายค่าใช้จ่าย'], EXPENSE_REVERSAL: ['Expense reversed', 'กลับรายการค่าใช้จ่าย'], ADJUSTMENT: ['Cash count adjustment', 'ปรับยอดตามเงินที่นับได้'],
};
const newKey = () => { try { return crypto.randomUUID(); } catch { return `cadj-${Date.now()}-${Math.random().toString(36).slice(2)}`; } };

/** `canManage`: may enter the opening balance and cash-count adjustments (finance manager / owner). The database checks it again. */
export function CashBooks({ refreshKey = 0, canManage, onOpenExpense }: { refreshKey?: number; canManage?: boolean; onOpenExpense?: (id: string) => void }) {
  const lang = useLang();
  const T = (en: string, th: string) => (lang === 'th' ? th : en);
  const [list, setList] = useState<CashBalance[] | null>(null);
  const [err, setErr] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const load = useCallback(() => {
    setErr('');
    cashBooks.overview().then((o) => { setList(o); setOpen((x) => (x && o.some((w) => w.id === x) ? x : o.find((w) => w.active)?.id ?? null)); })
      .catch((e) => { setErr((e as Error).message); setList([]); });
  }, []);
  useEffect(load, [load, refreshKey, tick]);
  const bad = (list ?? []).filter((w) => Number(w.balance) !== Number(w.ledger));
  const cur = list?.find((w) => w.id === open);

  if (list === null) return <div className="card-b"><div className="spinner" /></div>;
  if (err === 'CASH_NOT_INSTALLED') return null;   // the cash ledger is not in this database yet: nothing to show
  return (
    <div className="col gap-16" data-testid="cash-books">
      <div className="row gap-8"><Banknote size={18} /><b>{T('Cash wallets', 'กระเป๋าเงินสด')}</b></div>
      {err && <Banner tone="bad"><ErrText>{err}</ErrText></Banner>}
      {list.length === 0 ? <Empty title={T('No cash wallet yet', 'ยังไม่มีกระเป๋าเงินสด')} hint={T('Add one in Payments & wallet → Financial accounts.', 'เพิ่มได้ที่ การชำระเงินและกระเป๋าเงิน → บัญชีการเงิน')} /> : <>
        <div className="bb-cards">
          {list.map((w) => (
            <button key={w.id} type="button" className={cx('bb-card', w.id === open && 'on', !w.active && 'off')} onClick={() => setOpen(w.id)} data-testid="cb-card">
              <span className="row gap-8"><Banknote size={18} /><b>{w.name}</b>{!w.active && <Badge>{T('inactive', 'ปิดใช้')}</Badge>}</span>
              <span className="muted bb-name">{w.code} · {T('ledger account', 'บัญชี')} {w.gl_account_code}</span>
              <span className={cx('bb-bal', Number(w.balance) < 0 && 'exp-err')} data-testid="cb-balance">{money(Number(w.balance))}</span>
              <span className="muted bb-meta">{w.has_opening ? T(`${w.txns} movement(s)`, `${w.txns} รายการเคลื่อนไหว`) : <span className="exp-err">{T('no opening balance yet', 'ยังไม่ได้ใส่ยอดยกมา')}</span>}</span>
            </button>))}
        </div>
        {bad.length ? <Banner tone="bad"><Scale size={14} />{' '}{T(`Cash book check: ${bad.map((w) => w.code).join(', ')} does not add up — tell the developer.`, `ตรวจสมุดเงินสด: ${bad.map((w) => w.code).join(', ')} ยอดไม่ตรงกับรายการ แจ้งผู้พัฒนา`)}</Banner>
          : <Banner tone="good">{T('Cash book check: every balance equals the sum of its movements', 'ตรวจสมุดเงินสด: ยอดคงเหลือทุกกระเป๋าตรงกับผลรวมรายการเคลื่อนไหว')}</Banner>}
        {cur && <Ledger wallet={cur} canManage={!!canManage} refreshKey={refreshKey + tick} onChanged={() => setTick((x) => x + 1)} onOpenExpense={onOpenExpense} />}
      </>}
      <div className="muted">{T('Only posted cash expenses that name the wallet move its balance (drafts never do). Cash sales are not recorded here yet: count the cash and use "Cash count adjustment".', 'ยอดจะเปลี่ยนเฉพาะรายจ่ายเงินสดที่ลงบัญชีแล้วและระบุกระเป๋านี้ (แบบร่างไม่ตัดยอด) เงินสดจากการขายยังไม่ถูกบันทึกในสมุดนี้ ให้นับเงินแล้วใช้ “ปรับยอดตามเงินที่นับได้”')}</div>
    </div>
  );
}

function Ledger({ wallet, canManage, refreshKey, onChanged, onOpenExpense }: { wallet: CashBalance; canManage: boolean; refreshKey: number; onChanged: () => void; onOpenExpense?: (id: string) => void }) {
  const lang = useLang();
  const T = (en: string, th: string) => (lang === 'th' ? th : en);
  const [data, setData] = useState<{ balance: number | null; total: number; items: CashMove[] } | null>(null);
  const [err, setErr] = useState('');
  const [form, setForm] = useState<'' | 'opening' | 'adjust'>('');
  useEffect(() => {
    let live = true;
    setData(null); setErr('');
    cashBooks.ledger(wallet.id).then((d) => live && setData(d)).catch((e) => { if (live) setErr((e as Error).message); });
    return () => { live = false; };
  }, [wallet.id, refreshKey]);
  return (
    <Card flush title={<span className="row gap-8"><Banknote size={16} />{wallet.name} · {money(Number(wallet.balance))}</span>} sub={T('Movements, newest first. Click an expense to open it.', 'รายการเคลื่อนไหว ล่าสุดอยู่บน คลิกรายการค่าใช้จ่ายเพื่อเปิดดู')}
      actions={canManage && <span className="row gap-8">
        {!wallet.has_opening && <Button size="sm" variant="primary" onClick={() => setForm('opening')} data-testid="cb-opening"><Plus size={14} />{' '}{T('Opening balance', 'ใส่ยอดยกมา')}</Button>}
        <Button size="sm" onClick={() => setForm('adjust')} data-testid="cb-adjust"><Scale size={14} />{' '}{T('Cash count adjustment', 'ปรับยอดตามเงินที่นับได้')}</Button></span>}>
      {err && <div className="card-b"><ErrText>{err}</ErrText></div>}
      {!data ? <div className="card-b"><div className="spinner" /></div> : data.items.length === 0 ? <Empty title={T('No movements yet', 'ยังไม่มีรายการเคลื่อนไหว')} /> : (
        <div className="table-wrap"><table className="t" data-testid="cb-ledger">
          <thead><tr><th>{T('Date', 'วันที่')}</th><th>{T('Movement', 'รายการ')}</th><th className="num">{T('In', 'เงินเข้า')}</th><th className="num">{T('Out', 'เงินออก')}</th><th className="num">{T('Balance', 'คงเหลือ')}</th></tr></thead>
          <tbody>{data.items.map((m) => (
            <tr key={m.id} className={cx(m.expense && onOpenExpense && 'clickable')} onClick={() => m.expense && onOpenExpense?.(m.expense.id)}>
              <td>{dateFmt(m.value_date)}<div className="sub">{dateTimeFmt(m.created_at)}</div></td>
              <td><span className="row gap-6">{m.direction === 'in' ? <ArrowDownLeft size={14} /> : <ArrowUpRight size={14} />}<b>{lang === 'th' ? TYPE[m.txn_type][1] : TYPE[m.txn_type][0]}</b><span className="muted">{m.txn_no}</span></span>
                <div className="sub">{m.expense ? `${m.expense.expense_no ?? ''} ${m.expense.description}` : m.note}{m.reversal_of_no ? ` · ${T('reverses', 'กลับรายการ')} ${m.reversal_of_no}` : ''}{m.reversed_by_no ? ` · ${T('reversed by', 'ถูกกลับโดย')} ${m.reversed_by_no}` : ''}{m.created_by_name ? ` · ${m.created_by_name}` : ''}</div></td>
              <td className="num">{m.direction === 'in' ? money(Number(m.amount)) : ''}</td>
              <td className="num">{m.direction === 'out' ? money(Number(m.amount)) : ''}</td>
              <td className={cx('num', Number(m.balance_after) < 0 && 'exp-err')}><b>{money(Number(m.balance_after))}</b></td>
            </tr>))}</tbody>
        </table></div>)}
      {data && data.total > data.items.length && <div className="card-b muted">{T(`Showing the latest ${data.items.length} of ${data.total}.`, `แสดงล่าสุด ${data.items.length} จาก ${data.total} รายการ`)}</div>}
      {form && <MoveForm kind={form} wallet={wallet} onClose={() => setForm('')} onDone={() => { setForm(''); onChanged(); }} />}
    </Card>
  );
}

function MoveForm({ kind, wallet, onClose, onDone }: { kind: 'opening' | 'adjust'; wallet: CashBalance; onClose: () => void; onDone: () => void }) {
  const lang = useLang();
  const T = (en: string, th: string) => (lang === 'th' ? th : en);
  const [amount, setAmount] = useState('');
  const [counted, setCounted] = useState('');
  const [date, setDate] = useState(dayKey(new Date()));
  const [mode, setMode] = useState<'count' | 'in' | 'out'>('count');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [key] = useState(newKey);   // one key per form: pressing Save twice records it once
  const num = (s: string) => Number(s.replace(/,/g, ''));
  const book = Number(wallet.balance);
  // "I counted X": the difference with the book decides the direction and the amount
  const diff = mode === 'count' && counted !== '' ? Math.round((num(counted) - book) * 100) / 100 : null;
  const dir: 'in' | 'out' = mode === 'count' ? ((diff ?? 0) >= 0 ? 'in' : 'out') : mode;
  const n = kind === 'opening' || mode !== 'count' ? num(amount) : Math.abs(diff ?? 0);
  const save = async () => {
    if (busy) return;
    if (kind === 'adjust' && mode === 'count' && diff === 0) { toast('info', T('The count equals the book: nothing to adjust', 'เงินที่นับได้ตรงกับยอดในสมุดแล้ว ไม่ต้องปรับ')); return; }
    if (!(n > 0)) { toast('error', T('Enter an amount greater than zero', 'ใส่จำนวนเงินมากกว่าศูนย์')); return; }
    if (kind === 'adjust' && note.trim().length < 10) { toast('error', T('Write the reason (at least 10 characters)', 'ใส่เหตุผลอย่างน้อย 10 ตัวอักษร')); return; }
    setBusy(true);
    try {
      if (kind === 'opening') await cashBooks.opening(wallet.id, num(amount), date, note);
      else await cashBooks.adjust(wallet.id, dir, n, note, key);
      toast('success', T('Saved', 'บันทึกแล้ว'));
      onDone();
    } catch (e) { const m = (e as Error).message; toast('error', m === 'REASON_TOO_SHORT' ? T('Write the reason (at least 10 characters)', 'ใส่เหตุผลอย่างน้อย 10 ตัวอักษร') : m); } finally { setBusy(false); }
  };
  return (
    <Modal title={kind === 'opening' ? T(`Opening balance of ${wallet.name}`, `ยอดยกมาของ ${wallet.name}`) : T(`Cash count: ${wallet.name}`, `นับเงินสด: ${wallet.name}`)} onClose={onClose}
      footer={<><Button onClick={onClose}>{T('Cancel', 'ยกเลิก')}</Button><Button variant="primary" disabled={busy} onClick={() => void save()} data-testid="cb-save">{busy ? T('Saving…', 'กำลังบันทึก…') : T('Save', 'บันทึก')}</Button></>}>
      <div className="col gap-12">
        {kind === 'opening' ? <>
          <div className="muted">{T('The cash in this wallet on the day its cash book starts. It is entered once; later corrections are cash count adjustments.', 'เงินสดในกระเป๋านี้ ณ วันที่เริ่มใช้สมุดเงินสด ใส่ได้ครั้งเดียว หากต้องแก้ภายหลังให้ใช้ “ปรับยอดตามเงินที่นับได้”')}</div>
          <Field label={T('Amount (฿)', 'จำนวนเงิน (บาท)')}><Input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^0-9.,]/g, ''))} /></Field>
          <Field label={T('As of', 'ณ วันที่')}><Input type="date" value={date} max={dayKey(new Date())} onChange={(e) => setDate(e.target.value)} /></Field>
        </> : <>
          <div className="muted">{T(`In the book: ${money(book)}`, `ยอดในสมุด: ${money(book)}`)}</div>
          <Field label={T('How', 'วิธี')}><Select value={mode} onChange={(e) => setMode(e.target.value as typeof mode)} aria-label={T('How', 'วิธี')}>
            <option value="count">{T('I counted the cash', 'ใส่ยอดที่นับได้')}</option><option value="in">{T('Money in (no document here)', 'เงินเข้า (ไม่มีเอกสารในระบบ)')}</option><option value="out">{T('Money out (no document here)', 'เงินออก (ไม่มีเอกสารในระบบ)')}</option></Select></Field>
          {mode === 'count'
            ? <Field label={T('Cash counted (฿)', 'เงินสดที่นับได้ (บาท)')}><Input inputMode="decimal" value={counted} onChange={(e) => setCounted(e.target.value.replace(/[^0-9.,]/g, ''))} /></Field>
            : <Field label={T('Amount (฿)', 'จำนวนเงิน (บาท)')}><Input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^0-9.,]/g, ''))} /></Field>}
          {diff !== null && diff !== 0 && <div className={diff < 0 ? 'exp-err' : ''} data-testid="cb-diff">{diff < 0 ? T(`Short by ${money(-diff)}: money out ${money(-diff)}`, `ขาด ${money(-diff)}: บันทึกเงินออก ${money(-diff)}`) : T(`Over by ${money(diff)}: money in ${money(diff)}`, `เกิน ${money(diff)}: บันทึกเงินเข้า ${money(diff)}`)}</div>}
        </>}
        <Field label={kind === 'opening' ? T('Note (optional)', 'หมายเหตุ (ไม่บังคับ)') : T('Reason (required)', 'เหตุผล (จำเป็น)')}><Textarea value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} /></Field>
      </div>
    </Modal>
  );
}
