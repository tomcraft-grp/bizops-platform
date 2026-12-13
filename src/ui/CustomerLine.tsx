// Customer <-> LINE member relationship on screen (docs/customer-line-links.md): the status tag, the shared state of this device, the LINE section of a customer card,
// the member picker (Customers page) and the customer picker (LINE members page). The database decides every rule; these only ask and explain.
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { Link } from 'react-router-dom';
import { Link2, Link2Off, MessageCircle, Clock, UserPlus, History, AlertTriangle } from 'lucide-react';
import { act, toast, useDB, useStore } from '../domain/store';
import { setCustomerLineIds } from '../domain/master';
import { deviceId } from '../finance/centralAr';
import { useAuth } from '../auth/AuthProvider';
import { Avatar, Badge, Banner, Button, Card, Empty, Modal, SearchBox, useConfirm, useHas } from './kit';
import { dateTimeFmt } from '../lib/util';
import {
  KIND_LABEL, customerMatches, fmtPhone, lineApi, lineErrText, lineKind, lineMissing, maskLineId, memberMatches, memberNo, mirrorChanges,
  type LineKind, type LineMember, type LineRel, type LineState,
} from '../lib/customerLine';
import type { Customer } from '../domain/types';

// ------------------------------------------------------------------------------------------------ the state of this device, shared by every screen
type Status = 'off' | 'loading' | 'ready' | 'missing' | 'error';
interface Shared { st: LineState | null; status: Status; err: string | null; at: number }
let shared: Shared = { st: null, status: 'loading', err: null, at: 0 };
const subs = new Set<() => void>();
const setShared = (p: Partial<Shared>) => { shared = { ...shared, ...p }; subs.forEach((f) => f()); };
let inflight: Promise<void> | null = null;

const isStaff = (role: string | undefined) => role === 'ADMIN' || role === 'SUPER_ADMIN';

/** Send this device's cards, get back their relationships, and bring the LINE id kept on each card in step. One call at a time. */
export function refreshLine(): Promise<void> {
  if (inflight) return inflight;
  inflight = (async () => {
    const db = useStore.getState().db;
    if (!db) return;
    if (shared.status !== 'ready') setShared({ status: 'loading' });
    try {
      const st = await lineApi.sync(deviceId(db), db.customers);
      const now = useStore.getState().db;
      const changes = mirrorChanges(now.customers, st);
      if (Object.keys(changes).length) act((d, ctx) => setCustomerLineIds(d, ctx, changes));
      setShared({ st: { current: st.current ?? {}, last_ended: st.last_ended ?? {} }, status: 'ready', err: null, at: Date.now() });
    } catch (e) {
      const m = (e as Error).message;
      setShared({ st: null, status: lineMissing(m) ? 'missing' : 'error', err: lineErrText(m), at: Date.now() });
    }
  })().finally(() => { inflight = null; });
  return inflight;
}

/** The relationships of this device's customer cards. Loads once per page visit (and again after every change made here). */
export function useLineLinks() {
  const { profile } = useAuth();
  const staff = isStaff(profile?.role);
  const s = useSyncExternalStore((f) => { subs.add(f); return () => { subs.delete(f); }; }, () => shared);
  const db = useDB();
  useEffect(() => { if (staff && Date.now() - shared.at > 3000) void refreshLine(); }, [staff]);
  const device = useMemo(() => deviceId(db), [db.meta?.seededAt]); // eslint-disable-line react-hooks/exhaustive-deps
  return { st: staff ? s.st : null, status: staff ? s.status : ('off' as Status), err: s.err, staff, device, reload: refreshLine };
}

// ------------------------------------------------------------------------------------------------ small pieces
export function LineTag({ kind }: { kind: LineKind }) {
  if (kind === 'linked') return <Badge tone="good"><MessageCircle size={12} /> {KIND_LABEL.linked}</Badge>;
  if (kind === 'pending') return <Badge tone="warn"><Clock size={12} /> {KIND_LABEL.pending}</Badge>;
  return <Badge>{KIND_LABEL.none}</Badge>;
}

const AVATAR_COLORS = ['#06c755', '#2f80ed', '#9b51e0', '#f2994a', '#eb5757', '#219653', '#56ccf2'];
const colorOf = (id: string) => AVATAR_COLORS[[...id].reduce((s, ch) => s + ch.charCodeAt(0), 0) % AVATAR_COLORS.length];
export const MemberAvatar = ({ m, size = 40 }: { m: Pick<LineMember, 'id' | 'display_name'>; size?: number }) => <Avatar name={(m.display_name ?? 'LINE').trim() || 'LINE'} color={colorOf(m.id)} size={size} />;

function MemberFacts({ m }: { m: LineMember }) {
  return (
    <div className="row gap-12" style={{ alignItems: 'flex-start' }}>
      <MemberAvatar m={m} size={44} />
      <div className="col gap-4" style={{ minWidth: 0 }}>
        <div className="row gap-6 wrap"><b>{m.display_name ?? '—'}</b>{m.status === 'active' ? <Badge tone="good" dot>ใช้งาน</Badge> : <Badge tone="bad" dot>ปิดบัญชี</Badge>}</div>
        <div className="muted" style={{ fontSize: 12.5 }}>เบอร์ <span className="mono">{fmtPhone(m.phone)}</span> · รหัสสมาชิก <span className="mono">{memberNo(m.id)}</span></div>
        <div className="muted mono" style={{ fontSize: 12 }} title="LINE User ID">LINE ID {maskLineId(m.line_user_id)}</div>
      </div>
    </div>
  );
}

const cardOf = (c: Customer) => ({ id: c.id, code: c.code, name: c.name, phone: c.phone });
/** What the server keeps about a card, as a customer for the picker (a card on another device is shown by its kept name). */
const relLabel = (r: LineRel) => `${r.local_name ?? '—'}${r.local_code ? ` (${r.local_code})` : ''}`;

// ------------------------------------------------------------------------------------------------ the LINE section of a customer card
export function CustomerLineSection({ c }: { c: Customer }) {
  const { st, status, err, staff, device } = useLineLinks();
  const canEdit = useHas('customers:edit') && staff;
  const confirm = useConfirm();
  const [picking, setPicking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [hist, setHist] = useState<LineRel[] | null>(null);
  const rel = st?.current[c.id];
  const kind = lineKind(c, st);

  const unlink = async () => {
    if (!rel) return;
    const who = rel.member?.display_name ?? 'สมาชิก LINE';
    const r = await confirm({
      title: rel.status === 'pending' ? 'ยกเลิกสถานะรอเชื่อม LINE?' : `ยกเลิกการเชื่อมกับ ${who}?`,
      body: rel.status === 'pending' ? 'ลูกค้ากลับเป็น "ไม่มี LINE"' : 'ยกเลิกเฉพาะการเชื่อมเท่านั้น ข้อมูลลูกค้า ออเดอร์ ยอดค้าง แต้ม และบัญชี LINE ของสมาชิกยังอยู่ครบ ประวัติการเชื่อมถูกเก็บไว้ เชื่อมใหม่ได้ทุกเมื่อ',
      confirmLabel: rel.status === 'pending' ? 'ยกเลิกรอเชื่อม' : 'ยกเลิกการเชื่อม', danger: rel.status !== 'pending', reason: 'เหตุผล (ไม่บังคับ บันทึกไว้ในประวัติ)', reasonOptional: true,
    });
    if (!r.ok) return;
    setBusy(true);
    try { await lineApi.end(rel.id, r.reason.trim() || null); toast('success', rel.status === 'pending' ? 'ยกเลิกรอเชื่อมแล้ว' : 'ยกเลิกการเชื่อมแล้ว'); await refreshLine(); setHist(null); }
    catch (e) { toast('error', lineErrText((e as Error).message)); }
    finally { setBusy(false); }
  };
  const pending = async () => {
    setBusy(true);
    try { await lineApi.setPending(device, cardOf(c), true); toast('success', 'บันทึกว่ารอลูกค้าเชื่อม LINE แล้ว'); await refreshLine(); }
    catch (e) { toast('error', lineErrText((e as Error).message)); }
    finally { setBusy(false); }
  };
  const showHistory = async () => {
    try { setHist(await lineApi.history({ device, localId: c.id })); } catch (e) { toast('error', lineErrText((e as Error).message)); }
  };

  return (
    <Card title="บัญชี LINE ที่เชื่อม" actions={<LineTag kind={kind} />}>
      <div className="col gap-12" data-testid="customer-line-section">
        {status === 'missing' && <Banner tone="warn">ส่วนเชื่อมลูกค้ากับ LINE ยังไม่ได้ติดตั้งบนฐานข้อมูล ตอนนี้แสดงจากข้อมูลในเครื่องนี้เท่านั้น</Banner>}
        {status === 'error' && <Banner tone="bad">{err}</Banner>}
        {status === 'off' && <div className="muted" style={{ fontSize: 12.5 }}>เฉพาะผู้จัดการและเจ้าของที่เชื่อมลูกค้ากับ LINE ได้</div>}
        {rel?.status === 'linked' && rel.member && (
          <>
            <MemberFacts m={rel.member} />
            <div className="muted" style={{ fontSize: 12.5 }}>เชื่อมเมื่อ {dateTimeFmt(rel.linked_at)}{rel.linked_by_name ? ` โดย ${rel.linked_by_name}` : ''}{rel.source === 'device' ? ' (พบว่าเชื่อมไว้แล้วในเครื่องนี้)' : ''}</div>
            {rel.member.status !== 'active' && <Banner tone="warn">บัญชี LINE นี้ถูกปิดอยู่ ลูกค้ายังซื้อขายได้ตามปกติ แต่สมาชิกเข้าแอปไม่ได้</Banner>}
          </>
        )}
        {rel?.status === 'linked' && !rel.member && <Banner tone="warn">บัญชี LINE ที่เคยเชื่อมถูกลบไปแล้ว ยกเลิกการเชื่อมแล้วเชื่อมคนใหม่ได้</Banner>}
        {rel?.status === 'pending' && <div className="row gap-8"><Clock size={16} /> <span>รอลูกค้าเพิ่ม LINE ของร้าน ตั้งไว้เมื่อ {dateTimeFmt(rel.linked_at)}{rel.linked_by_name ? ` โดย ${rel.linked_by_name}` : ''}</span></div>}
        {!rel && kind === 'linked' && <div className="muted">เชื่อมกับ LINE ในเครื่องนี้ <span className="mono">{maskLineId(c.lineUserId)}</span></div>}
        {!rel && kind === 'none' && <div className="muted">ลูกค้ารายนี้ยังไม่ได้เชื่อมบัญชี LINE ซื้อขาย ชำระเงิน และติดหนี้ได้ตามปกติ</div>}
        {canEdit && (status === 'ready') && (
          <div className="row gap-6 wrap">
            {rel?.status !== 'linked' && <Button variant="primary" size="sm" data-testid="line-connect" onClick={() => setPicking(true)} disabled={busy}><Link2 size={14} /> เชื่อมสมาชิก LINE</Button>}
            {rel?.status === 'linked' && <Button size="sm" data-testid="line-change" onClick={() => setPicking(true)} disabled={busy}><Link2 size={14} /> เปลี่ยนสมาชิก LINE</Button>}
            {rel?.status === 'linked' && rel.member && <Link to={`/members?m=${rel.member.id}`}><Button size="sm">ดูหน้าสมาชิก</Button></Link>}
            {!rel && <Button size="sm" data-testid="line-pending" onClick={() => void pending()} disabled={busy}><Clock size={14} /> รอลูกค้าเชื่อม LINE</Button>}
            {rel && <Button size="sm" variant={rel.status === 'linked' ? 'danger' : undefined} data-testid="line-unlink" onClick={() => void unlink()} disabled={busy}><Link2Off size={14} /> {rel.status === 'pending' ? 'ยกเลิกรอเชื่อม' : 'ยกเลิกการเชื่อม'}</Button>}
            <Button size="sm" variant="ghost" onClick={() => void showHistory()}><History size={14} /> ประวัติ</Button>
          </div>
        )}
        {hist && <RelHistory rows={hist} what="customer" />}
      </div>
      {picking && <MemberPickerModal customer={c} current={rel?.status === 'linked' ? rel : undefined} onClose={() => setPicking(false)} />}
    </Card>
  );
}

export function RelHistory({ rows, what }: { rows: LineRel[]; what: 'customer' | 'member' }) {
  if (!rows.length) return <div className="muted" style={{ fontSize: 12.5 }}>ยังไม่มีประวัติการเชื่อม</div>;
  return (
    <div className="col gap-6" style={{ fontSize: 12.5 }} data-testid="line-history">
      {rows.map((r) => (
        <div key={r.id} className="row gap-8" style={{ alignItems: 'flex-start' }}>
          <span>{r.status === 'ended' ? '○' : '●'}</span>
          <div>
            <b>{what === 'customer' ? (r.member ? r.member.display_name ?? '—' : r.member_removed ? 'สมาชิกที่ถูกลบ' : 'รอเชื่อม LINE') : relLabel(r)}</b>
            <div className="muted">ตั้งแต่ {dateTimeFmt(r.linked_at)}{r.linked_by_name ? ` (${r.linked_by_name})` : ''}{r.ended_at ? ` ถึง ${dateTimeFmt(r.ended_at)}${r.ended_by_name ? ` (${r.ended_by_name})` : ''}` : ' ถึงปัจจุบัน'}{r.end_reason ? ` · ${r.end_reason}` : ''}</div>
          </div>
        </div>
      ))}
    </div>
  );
}

// ------------------------------------------------------------------------------------------------ choose a LINE member for a customer
export function MemberPickerModal({ customer, current, onClose, onDone }: { customer: Customer; current?: LineRel; onClose: () => void; onDone?: () => void }) {
  const { device } = useLineLinks();
  const confirm = useConfirm();
  const [members, setMembers] = useState<LineMember[] | null>(null);
  const [taken, setTaken] = useState<Record<string, LineRel>>({});
  const [loadErr, setLoadErr] = useState<string | null>(null);
  const [q, setQ] = useState('');
  const [sel, setSel] = useState<LineMember | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let on = true;
    Promise.all([lineApi.members(), lineApi.overview()]).then(([ms, ov]) => {
      if (!on) return;
      setMembers(ms);
      setTaken(Object.fromEntries(ov.filter((r) => r.status === 'linked' && r.member).map((r) => [r.member!.id, r])));
    }, (e: Error) => { if (on) setLoadErr(lineErrText(e.message)); });
    return () => { on = false; };
  }, []);
  const list = useMemo(() => (members ?? []).filter((m) => memberMatches(m, q)).slice(0, 60), [members, q]);
  const elsewhere = sel ? taken[sel.id] : undefined;
  const takenByOther = !!elsewhere && !(elsewhere.device_id === device && elsewhere.local_id === customer.id);
  const same = !!current && sel?.id === current.member?.id;

  const go = async () => {
    if (!sel) return;
    let move = false; let reason: string | null = null;
    if (takenByOther || current) {
      const r = await confirm({
        title: takenByOther ? `ย้าย ${sel.display_name ?? 'สมาชิกคนนี้'} มาเชื่อมกับ ${customer.name}?` : `เปลี่ยนสมาชิก LINE ของ ${customer.name}?`,
        body: [
          takenByOther ? `ตอนนี้สมาชิกคนนี้เชื่อมกับ ${relLabel(elsewhere!)} อยู่ ถ้ายืนยัน ${elsewhere!.local_name ?? 'ลูกค้ารายนั้น'} จะกลายเป็นลูกค้าที่ไม่มี LINE` : '',
          current ? `ลูกค้ารายนี้เชื่อมกับ ${current.member?.display_name ?? 'สมาชิกคนเดิม'} อยู่ จะเปลี่ยนเป็น ${sel.display_name ?? 'คนใหม่'}` : '',
          'ออเดอร์ ยอดค้าง แต้ม และประวัติของทุกฝ่ายยังอยู่ครบ ระบบเก็บประวัติการเปลี่ยนไว้',
        ].filter(Boolean).join(' '),
        confirmLabel: 'ยืนยันการเปลี่ยน', danger: true, reason: 'เหตุผล (ไม่บังคับ บันทึกไว้ในประวัติ)', reasonOptional: true,
      });
      if (!r.ok) return;
      move = true; reason = r.reason.trim() || null;
    }
    setBusy(true);
    try { await done(await lineApi.link(device, cardOf(customer), sel.id, move, reason)); }
    catch (e) { toast('error', lineErrText((e as Error).message)); }
    finally { setBusy(false); }
  };
  const done = async (res: { link: LineRel }) => {
    toast('success', `เชื่อม ${customer.name} กับ LINE ${res.link.member?.display_name ?? ''} แล้ว`);
    await refreshLine();
    onDone?.();
    onClose();
  };

  return (
    <Modal title={current ? 'เปลี่ยนสมาชิก LINE' : 'เชื่อมสมาชิก LINE'} desc={`ลูกค้า: ${customer.name} (${customer.code})`} onClose={onClose} size="lg"
      footer={<><Button onClick={onClose}>ยกเลิก</Button><Button variant="primary" data-testid="line-confirm" disabled={!sel || busy || same || sel.status !== 'active'} loading={busy} onClick={() => void go()}>
        {takenByOther ? 'ย้ายมาเชื่อมกับลูกค้านี้' : current ? 'เปลี่ยนเป็นคนนี้' : 'ยืนยันการเชื่อม'}</Button></>}>
      <div className="col gap-12">
        <SearchBox value={q} onChange={setQ} placeholder="ค้นหาชื่อ LINE เบอร์โทร LINE ID หรือรหัสสมาชิก" />
        {loadErr && <Banner tone="bad">{loadErr}</Banner>}
        <div className="col gap-4" style={{ maxHeight: 320, overflow: 'auto' }} role="listbox" aria-label="สมาชิก LINE">
          {!members && !loadErr && <div className="muted">กำลังโหลดสมาชิก LINE…</div>}
          {members && !list.length && <Empty title="ไม่พบสมาชิก LINE" hint="ลองค้นด้วยชื่อ LINE เบอร์โทร หรือรหัสสมาชิก ลูกค้าต้องเคยเข้าร้านผ่าน LINE ก่อนจึงจะมีชื่อในรายการ" />}
          {list.map((m) => {
            const t = taken[m.id];
            const mine = t && t.device_id === device && t.local_id === customer.id;
            return (
              <button key={m.id} type="button" role="option" aria-selected={sel?.id === m.id} className={`menu-item${sel?.id === m.id ? ' active' : ''}`} data-testid="line-member-option"
                onClick={() => setSel(m)} disabled={m.status !== 'active'} style={{ opacity: m.status === 'active' ? 1 : 0.55 }}>
                <MemberAvatar m={m} size={32} />
                <div className="grow" style={{ textAlign: 'left' }}>
                  <div style={{ fontWeight: 600 }}>{m.display_name ?? '—'}</div>
                  <div className="muted" style={{ fontSize: 12 }}>{fmtPhone(m.phone)} · {memberNo(m.id)}</div>
                </div>
                {m.status !== 'active' ? <Badge tone="bad">ปิดบัญชี</Badge> : mine ? <Badge tone="good">ลูกค้านี้</Badge> : t ? <Badge tone="warn">เชื่อมกับ {t.local_name ?? 'ลูกค้าอื่น'}</Badge> : <Badge>ยังไม่เชื่อม</Badge>}
              </button>
            );
          })}
        </div>
        {sel && (
          <Card title="ตรวจสอบก่อนยืนยัน">
            <div className="col gap-8">
              <MemberFacts m={sel} />
              {same && <Banner tone="info">ลูกค้ารายนี้เชื่อมกับสมาชิกคนนี้อยู่แล้ว</Banner>}
              {takenByOther && <Banner tone="warn"><AlertTriangle size={14} /> สมาชิกคนนี้เชื่อมกับ {relLabel(elsewhere!)} อยู่แล้ว{elsewhere!.device_id !== device ? ' (บันทึกจากเครื่องอื่น)' : ''} ถ้าย้ายมา ลูกค้ารายนั้นจะไม่มี LINE</Banner>}
            </div>
          </Card>
        )}
      </div>
    </Modal>
  );
}

// ------------------------------------------------------------------------------------------------ choose a customer for a LINE member
export function CustomerPickerModal({ member, current, onClose, onCreate }: { member: LineMember; current?: LineRel; onClose: () => void; onCreate: () => void }) {
  const db = useDB();
  const { st, device } = useLineLinks();
  const confirm = useConfirm();
  const [q, setQ] = useState(member.phone ?? '');
  const [busy, setBusy] = useState(false);
  const list = useMemo(() => db.customers.filter((c) => customerMatches(c, q)).slice(0, 60), [db.customers, q]);
  const samePhone = member.phone ? db.customers.filter((c) => c.phone && c.phone.replace(/\D/g, '') === member.phone) : [];

  const pick = useCallback(async (c: Customer) => {
    const cur = st?.current[c.id];
    const otherMember = cur?.status === 'linked' && cur.member?.id !== member.id ? cur : undefined;
    let move = false; let reason: string | null = null;
    if (otherMember || current) {
      const r = await confirm({
        title: `เชื่อม ${member.display_name ?? 'สมาชิกคนนี้'} กับ ${c.name}?`,
        body: [
          current ? `ตอนนี้สมาชิกคนนี้เชื่อมกับ ${relLabel(current)} อยู่ ลูกค้ารายนั้นจะกลายเป็นลูกค้าที่ไม่มี LINE` : '',
          otherMember ? `${c.name} เชื่อมกับ LINE ${otherMember.member?.display_name ?? 'คนอื่น'} อยู่ จะถูกแทนที่ด้วยคนนี้` : '',
          'ออเดอร์ ยอดค้าง แต้ม และประวัติยังอยู่ครบ ระบบเก็บประวัติการเปลี่ยนไว้',
        ].filter(Boolean).join(' '),
        confirmLabel: 'ยืนยันการเปลี่ยน', danger: true, reason: 'เหตุผล (ไม่บังคับ บันทึกไว้ในประวัติ)', reasonOptional: true,
      });
      if (!r.ok) return;
      move = true; reason = r.reason.trim() || null;
    }
    setBusy(true);
    try {
      await lineApi.link(device, cardOf(c), member.id, move, reason);
      toast('success', `เชื่อม ${member.display_name ?? 'สมาชิก'} กับลูกค้า ${c.name} แล้ว`);
      await refreshLine();
      onClose();
    } catch (e) { toast('error', lineErrText((e as Error).message)); } finally { setBusy(false); }
  }, [st, member, current, device, confirm, onClose]);

  return (
    <Modal title={current ? 'เปลี่ยนลูกค้าที่เชื่อม' : 'เชื่อมกับลูกค้า'} desc={`สมาชิก LINE: ${member.display_name ?? '—'}`} onClose={onClose} size="lg"
      footer={<><Button onClick={onClose}>ยกเลิก</Button><Button variant="primary" data-testid="create-and-link" onClick={onCreate} disabled={busy}><UserPlus size={15} /> สร้างลูกค้าใหม่แล้วเชื่อม</Button></>}>
      <div className="col gap-12">
        {samePhone.length > 0 && <Banner tone="info">พบลูกค้าที่ใช้เบอร์เดียวกับสมาชิกคนนี้ เลือกรายนี้แทนการสร้างใหม่ เพื่อไม่ให้มีลูกค้าซ้ำ</Banner>}
        <SearchBox value={q} onChange={setQ} placeholder="ค้นหาชื่อลูกค้า รหัส หรือเบอร์โทร" />
        <div className="col gap-4" style={{ maxHeight: 360, overflow: 'auto' }}>
          {!list.length && <Empty title="ไม่พบลูกค้าในเครื่องนี้" hint="ล้างคำค้นหา หรือกด สร้างลูกค้าใหม่แล้วเชื่อม" />}
          {list.map((c) => {
            const k = lineKind(c, st);
            const cur = st?.current[c.id];
            const mine = cur?.member?.id === member.id;
            return (
              <button key={c.id} type="button" className="menu-item" data-testid="customer-option" disabled={busy || mine} onClick={() => void pick(c)}>
                <div className="grow" style={{ textAlign: 'left' }}>
                  <div style={{ fontWeight: 600 }}>{c.name}</div>
                  <div className="muted" style={{ fontSize: 12 }}>{c.code} · {fmtPhone(c.phone)}{cur?.status === 'linked' && cur.member && !mine ? ` · LINE: ${cur.member.display_name ?? '—'}` : ''}</div>
                </div>
                {mine ? <Badge tone="good">เชื่อมกับคนนี้อยู่</Badge> : <LineTag kind={k} />}
              </button>
            );
          })}
        </div>
        <div className="muted" style={{ fontSize: 12 }}>รายการนี้คือลูกค้าในหน้า "ลูกค้า" ของเครื่องนี้ ({db.customers.length} ราย)</div>
      </div>
    </Modal>
  );
}

