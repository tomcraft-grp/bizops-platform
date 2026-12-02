// Bank book check (ตรวจสมุดธนาคาร): customer money that did not reach any bank book, and the way to put it there (migration 20261203100000).
// A payment confirmed without choosing the bank account (live: PAY-000009) has no book to go to; the owner picks the account here, once.
// A line that names an account but could not be written ("skipped") is tried again. A line the ledger already took cannot get a bank here:
// the book is corrected with "Adjust to statement" instead. Hidden when every line is in a book.
import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';
import { supabase } from '../lib/supabase';
import { toast, useLang } from '../domain/store';
import { Badge, Button, Card, ErrText, Field, Modal, Select, Textarea } from '../ui/kit';
import { dateFmt, money } from '../lib/util';

export interface BookCheckLine {
  queue_id: string; event_type: string; ref_type?: string; ref_no: string | null; line: number; bank_account_id: string | null; amount: number; side?: 'dr' | 'cr';
  /** from 20261203100000 on; undefined before it */ event_date?: string; queue_status?: 'pending' | 'posted'; problem: 'no_bank_account' | 'skipped'; error?: string | null;
}
export interface PlaceResult { txn_no: string; amount: number; already: boolean }
export interface BankChoice { id: string; code: string; last4: string; active: boolean }

async function rpc<T>(fn: string, args?: Record<string, unknown>): Promise<T> {
  const r = await supabase.rpc(fn, args);
  if (r.error) throw new Error(r.error.message);
  return r.data as T;
}
export const bookCheckApi = {
  list: () => rpc<BookCheckLine[]>('finance_bank_book_check'),
  place: (queue: string, line: number, bank: string | null, note: string) => rpc<PlaceResult>('finance_bank_book_place', { p_queue: queue, p_line: line, p_bank: bank, p_note: note || null }),
};

const EVENT: Record<string, [string, string]> = {
  BANK_RECEIPT: ['Customer payment', 'รับชำระจากลูกค้า'], RECEIPT_REVERSAL: ['Customer payment reversed', 'กลับรายการรับชำระ'],
  WALLET_DEPOSIT: ['Wallet top-up', 'เติมเงินเข้ากระเป๋าลูกค้า'], WALLET_REFUND: ['Wallet refund', 'คืนเงินจากกระเป๋าลูกค้า'], RECEIPT_REAPPLY: ['Payment re-applied', 'ย้ายการรับชำระ'],
};
export const eventName = (t: string, lang: string) => { const n = EVENT[t]; return n ? (lang === 'th' ? n[1] : n[0]) : t; };
/** What can be done with a line: pick a bank (owner), try again, or only an adjustment (the ledger already took it). */
export function lineAction(l: BookCheckLine): 'pick' | 'retry' | 'adjust' {
  if (l.problem === 'skipped') return 'retry';
  return l.queue_status === 'posted' ? 'adjust' : 'pick';
}

export function BookCheck({ banks, canManage, refreshKey = 0, onPlaced }: { banks: BankChoice[]; canManage: boolean; refreshKey?: number; onPlaced: () => void }) {
  const lang = useLang();
  const T = (en: string, th: string) => (lang === 'th' ? th : en);
  const [rows, setRows] = useState<BookCheckLine[] | null>(null);
  const [err, setErr] = useState('');
  const [pick, setPick] = useState<Record<string, string>>({});
  const [confirm, setConfirm] = useState<{ l: BookCheckLine; bank: BankChoice | null } | null>(null);
  const load = useCallback(() => {
    bookCheckApi.list().then((r) => { setRows(r); setErr(''); }).catch((e) => { setRows([]); setErr((e as Error).message); });
  }, []);
  useEffect(load, [load, refreshKey]);
  const active = banks.filter((b) => b.active);
  if (rows === null || (rows.length === 0 && !err)) return null;
  const k = (l: BookCheckLine) => `${l.queue_id}:${l.line}`;
  const total = rows.reduce((s, l) => s + Number(l.amount) * (l.side === 'cr' ? -1 : 1), 0);
  return (
    <Card flush className="bc-card" title={<span className="row gap-8"><AlertTriangle size={16} />{T(`Not in a bank book (${rows.length})`, `ยังไม่เข้าสมุดธนาคาร (${rows.length})`)}</span>}
      sub={T(`Customer money confirmed but not counted in any bank book: ${money(total)} in all. Choose the account the money went into.`, `เงินลูกค้าที่ยืนยันแล้วแต่ยังไม่ถูกนับในสมุดธนาคารใด รวม ${money(total)} เลือกบัญชีที่เงินเข้าจริง`)}>
      {err && <div className="card-b"><ErrText>{err}</ErrText></div>}
      {rows.length > 0 && <div className="table-wrap"><table className="t" data-testid="bc-table">
        <thead><tr><th>{T('Date', 'วันที่')}</th><th>{T('Document', 'เอกสาร')}</th><th className="num">{T('Amount', 'จำนวนเงิน')}</th><th>{T('Problem', 'ปัญหา')}</th><th>{T('Put it in', 'ลงสมุด')}</th></tr></thead>
        <tbody>{rows.map((l) => {
          const act = lineAction(l);
          const sel = pick[k(l)] ?? '';
          return (
            <tr key={k(l)} data-testid="bc-row">
              <td>{l.event_date ? dateFmt(l.event_date) : '—'}</td>
              <td><b>{l.ref_no ?? '—'}</b><div className="sub">{eventName(l.event_type, lang)}</div></td>
              <td className="num">{l.side === 'cr' ? '−' : ''}{money(Number(l.amount))}</td>
              <td>{l.problem === 'no_bank_account' ? <Badge tone="warn">{T('No bank account chosen', 'ยังไม่ได้ระบุบัญชีธนาคาร')}</Badge>
                : <><Badge tone="bad">{T('Could not be written', 'บันทึกไม่สำเร็จ')}</Badge>{l.error && <div className="sub">{l.error}</div>}</>}</td>
              <td>{!canManage ? <span className="muted">{T('The finance manager chooses the account', 'ให้ผู้จัดการการเงินเลือกบัญชี')}</span>
                : act === 'adjust' ? <span className="muted">{T('Already in the ledger: use "Adjust to statement" on the account', 'ลงบัญชีแล้ว ให้ใช้ “ปรับปรุงยอด” ที่บัญชีนั้นแทน')}</span>
                : act === 'retry' ? <Button size="sm" onClick={() => setConfirm({ l, bank: banks.find((b) => b.id === l.bank_account_id) ?? null })}><RotateCcw size={14} />{' '}{T('Try again', 'ลองอีกครั้ง')}</Button>
                : <span className="row gap-6">
                    <Select sm value={sel} aria-label={T('Bank account', 'บัญชีธนาคาร')} data-testid="bc-bank" onChange={(e) => setPick((p) => ({ ...p, [k(l)]: e.target.value }))}>
                      <option value="">{T('Choose account…', 'เลือกบัญชี…')}</option>
                      {active.map((b) => <option key={b.id} value={b.id}>{b.code} ••{b.last4}</option>)}
                    </Select>
                    <Button size="sm" variant="primary" disabled={!sel} onClick={() => setConfirm({ l, bank: active.find((b) => b.id === sel) ?? null })}>{T('Put in book', 'ลงสมุด')}</Button>
                  </span>}</td>
            </tr>);
        })}</tbody>
      </table></div>}
      {confirm && <PlaceModal l={confirm.l} bank={confirm.bank} onClose={() => setConfirm(null)} onDone={() => { setConfirm(null); load(); onPlaced(); }} />}
    </Card>
  );
}

function PlaceModal({ l, bank, onClose, onDone }: { l: BookCheckLine; bank: BankChoice | null; onClose: () => void; onDone: () => void }) {
  const lang = useLang();
  const T = (en: string, th: string) => (lang === 'th' ? th : en);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const retry = l.problem === 'skipped';
  const where = bank ? `${bank.code} ••${bank.last4}` : T('its account', 'บัญชีเดิม');
  const save = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const r = await bookCheckApi.place(l.queue_id, l.line, retry ? null : bank?.id ?? null, note);
      toast('success', r.already ? T(`Already in the book (${r.txn_no})`, `อยู่ในสมุดแล้ว (${r.txn_no})`) : T(`Put in ${where}: ${r.txn_no}`, `ลงสมุด ${where} แล้ว: ${r.txn_no}`));
      onDone();
    } catch (e) { toast('error', (e as Error).message); } finally { setBusy(false); }
  };
  return (
    <Modal size="sm" title={retry ? T('Try again', 'ลองบันทึกอีกครั้ง') : T('Put in the bank book', 'ลงสมุดธนาคาร')} onClose={onClose}
      footer={<><Button onClick={onClose}>{T('Cancel', 'ยกเลิก')}</Button><Button variant="primary" disabled={busy} onClick={() => void save()} data-testid="bc-confirm">{busy ? T('Saving…', 'กำลังบันทึก…') : T('Confirm', 'ยืนยัน')}</Button></>}>
      <div className="col gap-12">
        <div>{T(`${l.ref_no ?? ''} · ${money(Number(l.amount))}${l.event_date ? ` · ${dateFmt(l.event_date)}` : ''} goes into ${where}, dated the day of the payment.`,
          `${l.ref_no ?? ''} · ${money(Number(l.amount))}${l.event_date ? ` · ${dateFmt(l.event_date)}` : ''} จะเข้าสมุด ${where} โดยใช้วันที่ของการชำระเงิน`)}</div>
        {!retry && <div className="muted">{T('The receipt will name this account from now on. It cannot be changed afterwards; check the slip or the bank statement first.', 'ใบรับเงินจะระบุบัญชีนี้ตั้งแต่นี้ไป และเปลี่ยนภายหลังไม่ได้ ตรวจสลิปหรือรายการเดินบัญชีก่อนยืนยัน')}</div>}
        <Field label={T('Note (optional)', 'หมายเหตุ (ไม่บังคับ)')}><Textarea value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} /></Field>
      </div>
    </Modal>
  );
}
