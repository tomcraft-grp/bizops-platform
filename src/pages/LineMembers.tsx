// Real LINE members (Supabase `profiles` rows created by the line-auth Edge Function), unlike the rest of the
// back office which still runs on the local demo store. Reading is allowed to ADMIN/SUPER_ADMIN by RLS;
// disabling/enabling a member is enforced server-side as SUPER_ADMIN-only (protect_profile_columns trigger). Giving or taking back back-office access (the ADMIN role) is a SUPER_ADMIN-only
// database function that also writes the audit log (line_member_set_access, src/lib/lineMemberAccess.ts).
// The customer each member is tied to (docs/customer-line-links.md): customer_line_overview (every device), linked / changed / unlinked through the database functions.
// Members without LINE (e-mail accounts) are listed too, with the approval of new members and where each came from (docs/multichannel.md, migration 20261214100000);
// on a database without that migration the page reads and shows exactly what it did before.
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { RefreshCw, Link2, Link2Off, History } from 'lucide-react';
import { supabase } from '../lib/supabase';
import { useAuth } from '../auth/AuthProvider';
import { toast, useStore } from '../domain/store';
import { Badge, Banner, Button, Card, DataTable, Drawer, PageHead, Select, useConfirm, useHas } from '../ui/kit';
import { dateTimeFmt, shortDateFmt } from '../lib/util';
import type { ProfileRole } from '../auth/AuthProvider';
import { accessAction, accessMissing, ROLE_LABEL } from '../lib/lineMemberAccess';
import { useVisibility } from '../lib/memberVisibility';
import { VisibilityTags } from '../ui/VisibilityTags';
import { CustomerPickerModal, MemberAvatar, RelHistory, refreshLine, useLineLinks } from '../ui/CustomerLine';
import { fmtPhone, lineApi, lineErrText, lineMissing, maskLineId, memberNo, type LineMember, type LineRel } from '../lib/customerLine';
import { CustomerForm } from './Customers';
import { ApproveMember } from '../ui/ApproveMember';
import { ACCESS_LABEL, channelLabel, foundLabel, memberAccessApi, realEmail, resetCustomerPassword, type DuplicatePair, type MemberChannel, type ShopAccess } from '../lib/memberAccess';
import { MemberIdentities } from '../ui/MemberIdentities';
import { MergeMembers } from '../ui/MergeMembers';
import { Modal } from '../ui/kit';

interface Member { id: string; display_name: string | null; phone: string | null; status: 'active' | 'disabled'; created_at: string; pdpa_consent_at: string | null; role: ProfileRole; line_user_id?: string | null; email?: string | null; shop_access?: ShopAccess }
type LinkFilter = '' | 'linked' | 'unlinked';
type AccessFilter = '' | ShopAccess;
type WayFilter = '' | 'line' | 'email';
/** has an e-mail sign-in: an e-mail member, or (round 2) a LINE member who added one */
const isEmailMember = (m: Member) => m.role === 'USER' && (!m.line_user_id || realEmail(m.email));
const WHY: Record<DuplicatePair['why'], string> = { phone: 'เบอร์โทรเดียวกัน', email: 'อีเมลเดียวกัน' };

const asLineMember = (m: Member): LineMember => ({ id: m.id, display_name: m.display_name, phone: m.phone, line_user_id: m.line_user_id ?? null, status: m.status, role: m.role, created_at: m.created_at });

export default function LineMembers() {
  const { profile } = useAuth();
  const confirm = useConfirm();
  const [sp, setSp] = useSearchParams();
  const [rows, setRows] = useState<Member[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const isSuper = profile?.role === 'SUPER_ADMIN';
  const { vis, reload: loadVis } = useVisibility();
  const { device, staff } = useLineLinks();
  const canLink = useHas('customers:edit') && staff;
  const [links, setLinks] = useState<Record<string, LineRel> | null>(null);
  const [linkErr, setLinkErr] = useState<{ missing: boolean; text: string } | null>(null);
  const [filter, setFilter] = useState<LinkFilter>('');
  const [picking, setPicking] = useState<Member | null>(null);
  const [creating, setCreating] = useState<Member | null>(null);
  const openId = sp.get('m');
  const isStaff = profile?.role === 'ADMIN' || profile?.role === 'SUPER_ADMIN';
  const [hasAccess, setHasAccess] = useState(false);                     // the database has the approval column (migration 20261214100000)
  const [channels, setChannels] = useState<Record<string, MemberChannel> | null>(null);
  const [accessFilter, setAccessFilter] = useState<AccessFilter>('');
  const [wayFilter, setWayFilter] = useState<WayFilter>('');
  const [approving, setApproving] = useState<{ m: Member; mode: 'approve' | 'refuse' } | null>(null);
  const [resetting, setResetting] = useState<{ m: Member; pw: string | null; busy: boolean; err: string | null } | null>(null);
  const firstLoad = useRef(true);
  // round 2 (migration 20261215100000): accounts that may be the same person, sign-in history, merging an empty duplicate
  const [dups, setDups] = useState<DuplicatePair[] | null>(null);
  const [historyOf, setHistoryOf] = useState<Member | null>(null);
  const [merging, setMerging] = useState<DuplicatePair | null>(null);
  const loadDups = () => { memberAccessApi.duplicates().then(setDups, () => setDups(null)); };

  const loadLinks = async () => {
    if (!staff) return;
    try {
      await refreshLine();                    // this device's cards first: the names kept for them follow the Customers page
      const ov = await lineApi.overview();
      setLinks(Object.fromEntries(ov.filter((r) => r.status === 'linked' && r.member).map((r) => [r.member!.id, r]))); setLinkErr(null);
    } catch (e) { const m = (e as Error).message; setLinks(null); setLinkErr({ missing: lineMissing(m), text: lineErrText(m) }); }
  };
  const load = async () => {
    setErr(null);
    // every customer (LINE or e-mail) with the approval state; a database without the migration has no such column: read the LINE members as before
    const wide = await supabase.from('profiles')
      .select('id, display_name, phone, status, created_at, pdpa_consent_at, role, line_user_id, email, shop_access')
      .or('line_user_id.not.is.null,role.eq.USER')
      .order('created_at', { ascending: false });
    let data = wide.data as Member[] | null; let error = wide.error;
    if (error && /shop_access|42703|column/i.test(error.message)) {
      const old = await supabase.from('profiles').select('id, display_name, phone, status, created_at, pdpa_consent_at, role, line_user_id')
        .not('line_user_id', 'is', null).order('created_at', { ascending: false });
      data = old.data as Member[] | null; error = old.error;
    }
    if (error) { setErr(error.message); return; }
    const list = (data ?? []) as Member[];
    const withAccess = list.some((r) => r.shop_access !== undefined);
    setRows(list); setHasAccess(withAccess);
    if (firstLoad.current) { firstLoad.current = false; if (withAccess && list.some((r) => r.shop_access === 'pending' && r.role === 'USER')) setAccessFilter('pending'); }
  };
  const loadChannels = () => { memberAccessApi.channels().then(setChannels, () => setChannels(null)); };
  useEffect(() => { void load(); loadChannels(); loadDups(); }, []);
  useEffect(() => { void loadLinks(); }, [staff]); // eslint-disable-line react-hooks/exhaustive-deps

  const setStatus = async (m: Member, status: Member['status']) => {
    if (status === 'disabled') {
      const r = await confirm({ title: `ปิดบัญชี ${m.display_name ?? ''}?`, body: 'สมาชิกจะถูกออกจากระบบทุกเครื่อง และเข้าแอปผ่าน LINE ไม่ได้จนกว่าจะเปิดกลับ', confirmLabel: 'ปิดบัญชี', danger: true });
      if (!r.ok) return;
    }
    const { error } = await supabase.from('profiles').update({ status }).eq('id', m.id);
    if (error) { toast('error', error.message); return; }
    toast('success', status === 'disabled' ? 'ปิดบัญชีแล้ว' : 'เปิดบัญชีแล้ว');
    void load();
  };

  const setAccess = async (m: Member, grant: boolean) => {
    const name = m.display_name ?? 'สมาชิกคนนี้';
    const r = await confirm({
      title: grant ? `ให้สิทธิ์หลังบ้านแก่ ${name}?` : `ถอนสิทธิ์หลังบ้านของ ${name}?`,
      body: grant
        ? 'บัญชี LINE นี้จะเข้าหลังบ้านได้ในระดับผู้จัดการ (ADMIN) ทั้งชุด เห็นออเดอร์ ลูกค้า และข้อมูลการเงินตามเมนูที่ผู้จัดการเข้าถึงได้ ประวัติการสั่งซื้อและแต้มเดิมของเขายังอยู่ ถอนสิทธิ์ได้ทุกเมื่อ'
        : 'เขาจะกลับเป็นลูกค้าธรรมดาและเข้าหลังบ้านไม่ได้ทันที บทบาทการเงิน ค่าใช้จ่าย และผู้ออกแบบแอปถูกถอนไปด้วย ถ้าให้สิทธิ์ใหม่ภายหลังต้องตั้งบทบาทใหม่ ประวัติการสั่งซื้อและแต้มของเขายังอยู่',
      confirmLabel: grant ? 'ให้สิทธิ์หลังบ้าน' : 'ถอนสิทธิ์', danger: !grant, reason: 'เหตุผล (ไม่บังคับ บันทึกไว้ในประวัติ)', reasonOptional: true,
    });
    if (!r.ok) return;
    const { error } = await supabase.rpc('line_member_set_access', { p_profile: m.id, p_grant: grant, p_reason: r.reason.trim() || null });
    if (error) { toast('error', accessMissing(error.message) ? 'ฐานข้อมูลส่วนให้สิทธิ์หลังบ้านยังไม่ได้ติดตั้ง' : error.message); return; }
    toast('success', grant ? `ให้สิทธิ์แล้ว ให้ ${name} ปิดแล้วเปิดลิงก์หลังบ้านใหม่อีกครั้ง` : 'ถอนสิทธิ์แล้ว');
    void load();
  };

  const unlink = async (m: Member, rel: LineRel) => {
    const r = await confirm({
      title: `ยกเลิกการเชื่อม ${m.display_name ?? 'สมาชิก'} กับ ${rel.local_name ?? 'ลูกค้า'}?`,
      body: 'ยกเลิกเฉพาะการเชื่อมเท่านั้น ข้อมูลลูกค้า ออเดอร์ ยอดค้าง แต้ม และบัญชี LINE ยังอยู่ครบ ประวัติการเชื่อมถูกเก็บไว้ เชื่อมใหม่ได้ทุกเมื่อ',
      confirmLabel: 'ยกเลิกการเชื่อม', danger: true, reason: 'เหตุผล (ไม่บังคับ บันทึกไว้ในประวัติ)', reasonOptional: true,
    });
    if (!r.ok) return;
    try { await lineApi.end(rel.id, r.reason.trim() || null); toast('success', 'ยกเลิกการเชื่อมแล้ว'); await loadLinks(); }
    catch (e) { toast('error', lineErrText((e as Error).message)); }
  };

  // "create a new customer and link": the customer form, then the link (a member already linked elsewhere is moved only after a confirmation)
  const linkNew = async (m: Member, customerId: string) => {
    const c = useStore.getState().db.customers.find((x) => x.id === customerId);     // just saved: read the store, not this render's copy
    if (!c) return;
    const cur = links?.[m.id];
    let move = false;
    if (cur) {
      const r = await confirm({ title: `ย้าย ${m.display_name ?? 'สมาชิก'} มาเชื่อมกับ ${c.name}?`, body: `ตอนนี้เชื่อมกับ ${cur.local_name ?? 'ลูกค้าอื่น'} อยู่ ลูกค้ารายนั้นจะกลายเป็นลูกค้าที่ไม่มี LINE ข้อมูลทั้งหมดยังอยู่ครบ`, confirmLabel: 'ยืนยันการเปลี่ยน', danger: true });
      if (!r.ok) { toast('info', `สร้างลูกค้า ${c.name} แล้ว แต่ยังไม่ได้เชื่อม LINE`); return; }
      move = true;
    }
    try { await lineApi.link(device, c, m.id, move); toast('success', `สร้างลูกค้า ${c.name} และเชื่อมกับ LINE แล้ว`); await loadLinks(); }
    catch (e) { toast('error', `สร้างลูกค้า ${c.name} แล้ว แต่เชื่อม LINE ไม่สำเร็จ: ${lineErrText((e as Error).message)}`); }
  };

  const doReset = async () => {
    if (!resetting) return;
    setResetting({ ...resetting, busy: true, err: null });
    try { const pw = await resetCustomerPassword(resetting.m.id); setResetting({ ...resetting, pw, busy: false, err: null }); }
    catch (e) { setResetting({ ...resetting, busy: false, err: (e as Error).message }); }
  };

  const shown = useMemo(() => (rows ?? []).filter((r) => (!filter || !links || (filter === 'linked' ? !!links[r.id] : !links[r.id]))
    && (!accessFilter || (r.shop_access ?? 'approved') === accessFilter)
    && (!wayFilter || (wayFilter === 'email' ? isEmailMember(r) : !!r.line_user_id))), [rows, links, filter, accessFilter, wayFilter]);
  const active = rows?.filter((r) => r.status === 'active').length ?? 0;
  const staffCount = rows?.filter((r) => r.role !== 'USER').length ?? 0;
  const linkedCount = links && rows ? rows.filter((r) => links[r.id]).length : null;
  const open = openId ? rows?.find((r) => r.id === openId) : undefined;
  const reloadAll = () => { void load(); void loadVis(); void loadLinks(); loadChannels(); loadDups(); };

  return (
    <>
      <PageHead title="สมาชิก" desc="ลูกค้าที่สมัครผ่าน LINE หรืออีเมล (ข้อมูลจริงจากฐานข้อมูลกลาง) การอนุมัติสมาชิกใหม่ ช่องทางที่มา และลูกค้าในระบบที่เชื่อมกับแต่ละคน"
        actions={<Button onClick={reloadAll}><RefreshCw size={15} /> รีเฟรช</Button>} />
      {err && <Banner tone="bad">{err}</Banner>}
      {linkErr && <Banner tone={linkErr.missing ? 'warn' : 'bad'}>{linkErr.text}</Banner>}
      {isSuper && <Banner tone="info">ปุ่ม "ให้สิทธิ์หลังบ้าน" ให้บัญชี LINE ของคนนั้นเข้าหลังบ้านได้จากลิงก์เดียวกับที่ลูกค้าใช้ (เฉพาะ SUPER_ADMIN เห็นปุ่มนี้ ทุกครั้งที่ให้หรือถอนสิทธิ์มีบันทึกไว้ในประวัติ)</Banner>}
      {isStaff && dups && dups.length > 0 && (
        <div data-testid="member-duplicates">
          <Card title={`บัญชีที่อาจซ้ำ (${dups.length})`}>
            <div className="col gap-8">
              <div className="muted">บัญชีที่ใช้เบอร์โทรหรืออีเมลเดียวกัน (ไม่ดูจากชื่อ) ตรวจกับลูกค้าก่อนรวม รวมได้เมื่อบัญชีที่จะปิดยังไม่มีข้อมูล</div>
              {dups.map((p) => (
                <div key={`${p.a.id}-${p.b.id}`} className="row gap-10 wrap" data-testid="dup-pair" style={{ alignItems: 'center', borderTop: '1px solid var(--line)', paddingTop: 8 }}>
                  <Badge>{WHY[p.why]}</Badge>
                  {[p.a, p.b].map((s) => (
                    <span key={s.id}><b>{s.name ?? '—'}</b> <span className="muted">({s.way === 'both' ? 'LINE + อีเมล' : s.way === 'line' ? 'LINE' : 'อีเมล'}) · {s.empty ? 'ยังไม่มีข้อมูล' : foundLabel(s.found).join(', ')}</span></span>
                  ))}
                  <Button size="sm" onClick={() => setMerging(p)} disabled={!p.a.empty && !p.b.empty}>รวมบัญชี</Button>
                </div>
              ))}
            </div>
          </Card>
        </div>
      )}
      <Card title={rows ? `${rows.length} คน · ใช้งาน ${active} · มีสิทธิ์หลังบ้าน ${staffCount}${linkedCount != null ? ` · เชื่อมกับลูกค้าแล้ว ${linkedCount}` : ''}` : 'กำลังโหลด…'}>
        <DataTable<Member>
          rows={shown}
          rowKey={(r) => r.id}
          onRow={(r) => setSp({ m: r.id })}
          search={(r) => `${r.display_name ?? ''} ${r.phone ?? ''} ${r.line_user_id ?? ''} ${isEmailMember(r) ? r.email ?? '' : ''} ${memberNo(r.id)} ${links?.[r.id]?.local_name ?? ''} ${links?.[r.id]?.local_code ?? ''}`}
          initialSort={{ key: 'joined', dir: 'desc' }}
          empty={rows ? (filter ? 'ไม่มีสมาชิกในตัวกรองนี้' : 'ยังไม่มีสมาชิก') : 'กำลังโหลด…'}
          toolbar={links || hasAccess ? (
            <span className="row gap-6">
              {hasAccess && (
                <Select sm style={{ width: 'auto' }} aria-label="การอนุมัติ" data-testid="member-access-filter" value={accessFilter} onChange={(e) => setAccessFilter(e.target.value as AccessFilter)}>
                  <option value="">ทุกสถานะการอนุมัติ</option><option value="pending">รออนุมัติ</option><option value="approved">อนุมัติแล้ว</option><option value="refused">ปฏิเสธ</option>
                </Select>
              )}
              {hasAccess && (
                <Select sm style={{ width: 'auto' }} aria-label="เข้าด้วย" data-testid="member-way-filter" value={wayFilter} onChange={(e) => setWayFilter(e.target.value as WayFilter)}>
                  <option value="">LINE และอีเมล</option><option value="line">LINE</option><option value="email">อีเมล</option>
                </Select>
              )}
              {links && (
                <Select sm style={{ width: 'auto' }} aria-label="การเชื่อมกับลูกค้า" data-testid="member-link-filter" value={filter} onChange={(e) => setFilter(e.target.value as LinkFilter)}>
                  <option value="">สมาชิกทั้งหมด</option><option value="linked">เชื่อมกับลูกค้าแล้ว</option><option value="unlinked">ยังไม่เชื่อมกับลูกค้า</option>
                </Select>
              )}
            </span>
          ) : undefined}
          cols={[
            { key: 'name', header: 'ชื่อ', render: (r) => <div style={{ minWidth: 150 }}><b>{r.display_name ?? '—'}</b>{isEmailMember(r) && realEmail(r.email) && <div className="sub">{r.email}</div>}</div>, sort: (r) => r.display_name ?? '' },
            ...(hasAccess ? [{ key: 'way', header: 'เข้าด้วย / มาจาก', sort: (r: Member) => channels?.[r.id]?.source ?? '', render: (r: Member) => {
              const c = channels?.[r.id];
              return <div><Badge>{r.line_user_id ? (realEmail(r.email) ? 'LINE + อีเมล' : 'LINE') : 'อีเมล'}</Badge>{c && !c.backfilled && <div className="sub" data-testid="member-source">{channelLabel(c.source, c.campaign)}</div>}</div>;
            } }] : []),
            { key: 'phone', header: 'เบอร์โทร', render: (r) => <span className="mono nowrap">{fmtPhone(r.phone)}</span>, sort: (r) => r.phone ?? '' },
            // the approval comes early: it is the main work of this page and must be in view without scrolling sideways
            ...(hasAccess ? [{ key: 'access', header: 'การอนุมัติ', sort: (r: Member) => r.shop_access ?? '', render: (r: Member) => {
              if (r.role !== 'USER') return <span className="muted">—</span>;
              const a = r.shop_access ?? 'approved';
              return (
                <div onClick={(e) => e.stopPropagation()}>
                  {/* the state and its two answers on one line; the less used actions on the line under it */}
                  <span className="row gap-6" style={{ flexWrap: 'nowrap' }}>
                    <Badge tone={a === 'approved' ? 'good' : a === 'pending' ? 'warn' : 'bad'} dot>{ACCESS_LABEL[a]}</Badge>
                    {isStaff && a !== 'approved' && r.status === 'active' && <Button size="sm" variant="primary" onClick={() => setApproving({ m: r, mode: 'approve' })}>อนุมัติ</Button>}
                    {isStaff && a === 'pending' && r.status === 'active' && <Button size="sm" onClick={() => setApproving({ m: r, mode: 'refuse' })}>ปฏิเสธ</Button>}
                  </span>
                  <span className="row gap-6" style={{ flexWrap: 'nowrap' }}>
                    {isStaff && isEmailMember(r) && r.status === 'active' && <Button size="sm" variant="ghost" onClick={() => setResetting({ m: r, pw: null, busy: false, err: null })}>ตั้งรหัสผ่านชั่วคราว</Button>}
                    {isStaff && dups && <Button size="sm" variant="ghost" onClick={() => setHistoryOf(r)}>ประวัติการเข้า</Button>}
                  </span>
                </div>
              );
            } }] : []),
            ...(links ? [{ key: 'cust', header: 'ลูกค้าที่เชื่อม', sort: (r: Member) => links[r.id]?.local_name ?? '', render: (r: Member) => {
              const l = links[r.id];
              if (!l) return <span className="row gap-6">{!(canLink && r.status === 'active') && <Badge>ยังไม่เชื่อม</Badge>}{canLink && r.status === 'active' && <Button size="sm" data-testid="member-link" onClick={(e) => { e.stopPropagation(); setPicking(r); }}><Link2 size={13} /> เชื่อมลูกค้า</Button>}</span>;
              return <div data-testid="member-customer"><Badge tone="good" dot>เชื่อมแล้ว</Badge> <b>{l.local_name ?? '—'}</b><div className="sub">{l.local_code ?? ''}{l.device_id !== device ? ' · บันทึกจากเครื่องอื่น' : ''}</div></div>;
            } }] : []),
            { key: 'joined', header: 'สมัครเมื่อ', render: (r) => <span className="nowrap" title={dateTimeFmt(r.created_at)}>{shortDateFmt(r.created_at)}</span>, sort: (r) => r.created_at, hideSm: true },
            { key: 'pdpa', header: 'PDPA', render: (r) => (r.pdpa_consent_at ? <Badge tone="good">ยินยอม</Badge> : <Badge tone="warn">ยังไม่กรอกข้อมูล</Badge>), hideSm: true },
            { key: 'role', header: 'สิทธิ์', render: (r) => (r.role === 'USER' ? <span className="muted">{ROLE_LABEL.USER}</span> : <Badge tone={r.role === 'SUPER_ADMIN' ? 'info' : 'good'}>{ROLE_LABEL[r.role]}</Badge>), sort: (r) => r.role },
            ...(vis ? [{ key: 'sees', header: 'สินค้าที่เห็น', render: (r: Member) => <span onClick={(e) => e.stopPropagation()}><VisibilityTags member={{ id: r.id, name: r.display_name ?? 'สมาชิกคนนี้' }} data={vis} canEdit={isSuper} onSaved={loadVis} /></span> }] : []),
            { key: 'status', header: 'สถานะ', render: (r) => (r.status === 'active' ? <Badge tone="good" dot>ใช้งาน</Badge> : <Badge tone="bad" dot>ปิดบัญชี</Badge>), sort: (r) => r.status },
            ...(isSuper ? [{ key: 'act', header: 'จัดการ', right: true, render: (r: Member) => {
              const a = accessAction(r, profile);
              return (
                <span className="row gap-6" style={{ justifyContent: 'flex-end' }} onClick={(e) => e.stopPropagation()}>
                  {a === 'grant' && <Button size="sm" variant="primary" data-testid="grant-access" onClick={() => void setAccess(r, true)}>ให้สิทธิ์หลังบ้าน</Button>}
                  {a === 'revoke' && <Button size="sm" variant="danger" data-testid="revoke-access" onClick={() => void setAccess(r, false)}>ถอนสิทธิ์หลังบ้าน</Button>}
                  {r.role !== 'SUPER_ADMIN' && (r.status === 'active'
                    ? <Button size="sm" onClick={() => void setStatus(r, 'disabled')}>ปิดบัญชี</Button>
                    : <Button size="sm" onClick={() => void setStatus(r, 'active')}>เปิดบัญชี</Button>)}
                </span>
              );
            } }] : []),
          ]}
        />
      </Card>
      {historyOf && <MemberIdentities member={{ id: historyOf.id, name: historyOf.display_name ?? 'สมาชิกคนนี้' }} onClose={() => setHistoryOf(null)} />}
      {merging && <MergeMembers pair={merging} onClose={() => setMerging(null)} onDone={() => { void load(); loadDups(); }} />}
      {open && <MemberDrawer m={open} rel={links?.[open.id]} linksReady={!!links} canLink={canLink} device={device} onClose={() => setSp({})}
        onLink={() => setPicking(open)} onUnlink={(rel) => void unlink(open, rel)} />}
      {picking && <CustomerPickerModal member={asLineMember(picking)} current={links?.[picking.id]} onClose={() => { setPicking(null); void loadLinks(); }}
        onCreate={() => { setCreating(picking); setPicking(null); }} />}
      {approving && <ApproveMember member={{ id: approving.m.id, name: approving.m.display_name ?? 'สมาชิกคนนี้' }} mode={approving.mode} vis={vis}
        onClose={() => setApproving(null)} onDone={() => { toast('success', approving.mode === 'approve' ? 'อนุมัติแล้ว' : 'ปฏิเสธแล้ว'); setApproving(null); void load(); void loadVis(); }} />}
      {resetting && (
        <Modal size="sm" title="ตั้งรหัสผ่านชั่วคราว" desc={resetting.m.display_name ?? undefined} onClose={() => setResetting(null)}
          footer={resetting.pw ? <Button variant="primary" onClick={() => setResetting(null)}>เสร็จ</Button>
            : <><Button onClick={() => setResetting(null)}>ยกเลิก</Button><Button variant="primary" loading={resetting.busy} disabled={resetting.busy} onClick={() => void doReset()}>ตั้งรหัสผ่านชั่วคราว</Button></>}>
          <div className="col gap-12">
            {resetting.err && <Banner tone="bad">{resetting.err}</Banner>}
            {resetting.pw ? (
              <>
                <div className="row gap-6"><b className="mono" style={{ fontSize: 22, letterSpacing: 1 }} data-testid="temp-password">{resetting.pw}</b>
                  <Button size="sm" onClick={() => { void navigator.clipboard?.writeText(resetting.pw ?? '').then(() => toast('success', 'คัดลอกแล้ว'), () => undefined); }}>คัดลอก</Button></div>
                <Banner tone="info">แจ้งรหัสนี้กับลูกค้า ลูกค้าจะต้องตั้งรหัสใหม่เมื่อเข้าสู่ระบบ รหัสนี้แสดงครั้งเดียว</Banner>
              </>
            ) : <div>ใช้เมื่อลูกค้าลืมรหัสผ่าน ระบบจะสร้างรหัสใหม่ให้ แล้วคุณแจ้งรหัสนั้นกับลูกค้า รหัสเดิมจะใช้ไม่ได้อีก</div>}
          </div>
        </Modal>
      )}
      {creating && <CustomerForm lineFixed initial={{ name: creating.display_name ?? '', phone: creating.phone ?? '' }} onClose={() => setCreating(null)}
        onSaved={(id) => void linkNew(creating, id)} />}
    </>
  );
}

/** One member: the LINE account, the customer tied to it, what can be done, and the history of the relationship. */
function MemberDrawer({ m, rel, linksReady, canLink, device, onClose, onLink, onUnlink }: {
  m: Member; rel?: LineRel; linksReady: boolean; canLink: boolean; device: string; onClose: () => void; onLink: () => void; onUnlink: (rel: LineRel) => void;
}) {
  const [hist, setHist] = useState<LineRel[] | null>(null);
  useEffect(() => { setHist(null); }, [m.id, rel?.id]);
  const showHistory = async () => { try { setHist(await lineApi.history({ member: m.id })); } catch (e) { toast('error', lineErrText((e as Error).message)); } };
  const here = rel && rel.device_id === device;
  return (
    <Drawer title={m.display_name ?? 'สมาชิก LINE'} sub={`รหัสสมาชิก ${memberNo(m.id)}`} onClose={onClose}>
      <div className="col gap-16" data-testid="member-drawer">
        <Card title="บัญชี LINE">
          <div className="row gap-12" style={{ alignItems: 'flex-start' }}>
            <MemberAvatar m={m} size={52} />
            <div className="col gap-4">
              <div className="row gap-6 wrap"><b>{m.display_name ?? '—'}</b>{m.status === 'active' ? <Badge tone="good" dot>ใช้งาน</Badge> : <Badge tone="bad" dot>ปิดบัญชี</Badge>}</div>
              <div className="muted">เบอร์ <span className="mono">{fmtPhone(m.phone)}</span> · รหัสสมาชิก <span className="mono">{memberNo(m.id)}</span></div>
              <div className="muted mono" style={{ fontSize: 12 }} title="LINE User ID">LINE ID {maskLineId(m.line_user_id)}</div>
              <div className="muted" style={{ fontSize: 12 }}>สมัครเมื่อ {dateTimeFmt(m.created_at)} · {ROLE_LABEL[m.role]}</div>
            </div>
          </div>
        </Card>
        {linksReady && (
          <Card title="ลูกค้าที่เชื่อม">
            <div className="col gap-10">
              {rel ? (
                <>
                  <div><b>{rel.local_name ?? '—'}</b> <span className="muted">{rel.local_code ?? ''}</span>{rel.local_phone && <div className="muted">เบอร์ในระบบลูกค้า {fmtPhone(rel.local_phone)}</div>}</div>
                  <div className="muted" style={{ fontSize: 12.5 }}>เชื่อมเมื่อ {dateTimeFmt(rel.linked_at)}{rel.linked_by_name ? ` โดย ${rel.linked_by_name}` : ''}{here ? '' : ' · ลูกค้ารายนี้บันทึกไว้ในเครื่องอื่น'}</div>
                </>
              ) : <div className="muted">สมาชิกคนนี้ยังไม่ได้เชื่อมกับลูกค้าในระบบ</div>}
              <div className="row gap-6 wrap">
                {rel && here && <Link to={`/customers?c=${rel.local_id}`}><Button size="sm">ดูข้อมูลลูกค้า</Button></Link>}
                {canLink && m.status === 'active' && <Button size="sm" variant={rel ? undefined : 'primary'} data-testid="drawer-link" onClick={onLink}><Link2 size={14} /> {rel ? 'เปลี่ยนลูกค้า' : 'เชื่อมกับลูกค้า'}</Button>}
                {canLink && rel && <Button size="sm" variant="danger" data-testid="drawer-unlink" onClick={() => onUnlink(rel)}><Link2Off size={14} /> ยกเลิกการเชื่อม</Button>}
                <Button size="sm" variant="ghost" onClick={() => void showHistory()}><History size={14} /> ประวัติ</Button>
              </div>
              {m.status !== 'active' && <div className="muted" style={{ fontSize: 12.5 }}>บัญชีนี้ถูกปิดอยู่ ต้องเปิดบัญชีก่อนจึงจะเชื่อมกับลูกค้าได้</div>}
              {hist && <RelHistory rows={hist} what="member" />}
            </div>
          </Card>
        )}
      </div>
    </Drawer>
  );
}
