// How a member signs in (LINE, e-mail) and the history of every link and unlink (round 2, migration 20261215100000). Read only.
import { useEffect, useState } from 'react';
import { Banner, Button, Modal, Skeleton } from './kit';
import { IDENTITY_REASON, memberAccessApi, type MemberIdentity } from '../lib/memberAccess';
import { dateTimeFmt } from '../lib/util';

export function MemberIdentities({ member, onClose }: { member: { id: string; name: string }; onClose: () => void }) {
  const [rows, setRows] = useState<MemberIdentity[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { memberAccessApi.identities(member.id).then(setRows, (e: Error) => setErr(e.message)); }, [member.id]);
  const by = (name: string | null) => (name ? ` โดย ${name}` : '');
  return (
    <Modal size="sm" title={`ประวัติการเข้า: ${member.name}`} desc="วิธีที่บัญชีนี้ใช้เข้าระบบ และประวัติการเพิ่ม ย้าย หรือเลิกใช้" onClose={onClose}
      footer={<Button onClick={onClose}>ปิด</Button>}>
      {err ? <Banner tone="bad">{err}</Banner> : !rows ? <Skeleton h={80} /> : rows.length === 0 ? <div className="muted">ยังไม่มีประวัติ</div> : (
        <table className="table"><thead><tr><th>วิธีเข้า</th><th>ค่า</th><th>เหตุการณ์</th></tr></thead>
          <tbody>{rows.map((r, i) => (
            <tr key={i}>
              <td>{r.kind === 'line' ? 'LINE' : 'อีเมล'}</td>
              <td className="mono">{r.value}</td>
              <td>
                <div>เริ่มใช้ {dateTimeFmt(r.linked_at)} · {IDENTITY_REASON[r.reason] ?? r.reason}{by(r.linked_by)}</div>
                {r.unlinked_at ? <div className="muted">เลิกใช้ {dateTimeFmt(r.unlinked_at)} · {IDENTITY_REASON[r.unlink_reason ?? ''] ?? r.unlink_reason}{by(r.unlinked_by)}</div> : <div className="muted">ใช้อยู่</div>}
              </td>
            </tr>))}</tbody>
        </table>
      )}
    </Modal>
  );
}
