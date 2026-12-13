// Approve a waiting member (see everything, or only the chosen product groups) or refuse them with a reason. ADMIN or SUPER_ADMIN; the database checks it
// and writes the activity log (shop_member_set_access, migration 20261214100000).
import { useState } from 'react';
import { Banner, Button, Modal, Textarea } from './kit';
import { choiceTree, toggleChoice, type Visibility, type VisibilityChoice } from '../lib/memberVisibility';
import { memberAccessApi } from '../lib/memberAccess';
import { thaiForError } from '../lib/errorText';
import { toast } from '../domain/store';

export function ApproveMember({ member, mode, vis, onClose, onDone }: {
  member: { id: string; name: string }; mode: 'approve' | 'refuse'; vis: Visibility | null; onClose: () => void; onDone: () => void;
}) {
  const [scope, setScope] = useState<'all' | 'some'>('all');
  const [ids, setIds] = useState<string[]>([]);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const save = async () => {
    setErr(null);
    if (mode === 'refuse' && !reason.trim()) return setErr('กรุณาระบุเหตุผล');
    if (mode === 'approve' && scope === 'some' && ids.length === 0) return setErr('เลือกอย่างน้อย 1 กลุ่ม หรือเลือก "เห็นสินค้าทั้งหมด"');
    setBusy(true);
    try {
      await memberAccessApi.set(member.id, mode === 'approve' ? 'approved' : 'refused', mode === 'approve' && scope === 'some' ? ids : null, reason.trim() || null);
      window.dispatchEvent(new Event('members-changed'));
      toast('success', mode === 'approve' ? `อนุมัติแล้ว: ${member.name}` : `ปฏิเสธแล้ว: ${member.name}`);
      onDone();
    } catch (e) { setErr(thaiForError((e as Error).message) ?? (e as Error).message); } finally { setBusy(false); }
  };

  const pick = (c: VisibilityChoice) => (
    <label key={c.id} className="row gap-6" style={{ alignItems: 'center' }}>
      <input type="checkbox" checked={ids.includes(c.id)} onChange={() => setIds((s) => toggleChoice(s, c, vis?.choices ?? []))} />
      <span>{c.name_th}{c.is_group ? ' (ทั้งกลุ่ม)' : ''} <span className="muted">{c.on_sale}</span></span>
    </label>
  );

  return (
    <Modal size="sm" title={mode === 'approve' ? `อนุมัติ ${member.name}` : `ปฏิเสธ ${member.name}`}
      desc={mode === 'approve' ? 'อนุมัติแล้วสมาชิกจะเห็นสินค้าและสั่งซื้อได้ทันที' : 'สมาชิกจะเห็นข้อความให้ติดต่อร้าน และยังเห็นสินค้าไม่ได้'} onClose={onClose}
      footer={<><Button onClick={onClose}>ยกเลิก</Button><Button variant={mode === 'approve' ? 'primary' : 'danger'} loading={busy} disabled={busy} onClick={() => void save()}>{mode === 'approve' ? 'อนุมัติ' : 'ปฏิเสธ'}</Button></>}>
      <div className="col gap-12">
        {err && <Banner tone="bad">{err}</Banner>}
        {mode === 'approve' ? (
          <>
            <div className="col gap-6" role="radiogroup" aria-label="สินค้าที่เห็น">
              <label className="row gap-6"><input type="radio" name="scope" checked={scope === 'all'} onChange={() => setScope('all')} /> เห็นสินค้าทั้งหมด</label>
              <label className="row gap-6"><input type="radio" name="scope" checked={scope === 'some'} onChange={() => setScope('some')} disabled={!vis} /> เฉพาะกลุ่มที่เลือก</label>
            </div>
            {scope === 'some' && vis && (
              <div className="col gap-10" style={{ paddingLeft: 20 }}>
                {choiceTree(vis.choices).map(({ head, children }) => (
                  <div key={head.id} className="col gap-6">
                    {pick(head)}
                    {children.length > 0 && !ids.includes(head.id) && <div className="row gap-10" style={{ flexWrap: 'wrap', paddingLeft: 20 }}>{children.map(pick)}</div>}
                  </div>
                ))}
                <div className="muted" style={{ fontSize: 12.5 }}>ตัวเลขคือสินค้าที่เปิดขายอยู่ เลือกทั้งกลุ่มแล้ว หมวดที่เพิ่มในกลุ่มภายหลังจะเห็นด้วย</div>
              </div>
            )}
          </>
        ) : (
          <label className="col gap-6"><span>เหตุผล (บันทึกไว้ในประวัติ)</span><Textarea value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} rows={3} /></label>
        )}
      </div>
    </Modal>
  );
}
