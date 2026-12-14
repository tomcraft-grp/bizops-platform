// Merge an EMPTY duplicate into the main account (round 2). Staff choose which account stays; the server decides whether it is allowed (customer-admin +
// customer_merge_check): the account that is closed must have no orders, points or money, and the two must not both have LINE or both have an e-mail sign-in.
import { useState } from 'react';
import { Banner, Button, Modal } from './kit';
import { foundLabel, mergeMembers, type DuplicatePair, type DuplicateSide } from '../lib/memberAccess';

const WAY: Record<DuplicateSide['way'], string> = { line: 'LINE', email: 'อีเมล', both: 'LINE + อีเมล' };
/** the account with history stays; when neither has any, the LINE account stays */
export function defaultMain(p: DuplicatePair): DuplicateSide {
  if (!p.a.empty) return p.a;
  if (!p.b.empty) return p.b;
  return p.a.way !== 'email' ? p.a : p.b.way !== 'email' ? p.b : p.a;
}

export function MergeMembers({ pair, onClose, onDone }: { pair: DuplicatePair; onClose: () => void; onDone: () => void }) {
  const [mainId, setMainId] = useState(defaultMain(pair).id);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [done, setDone] = useState<{ tempPassword: string | null } | null>(null);
  const main = mainId === pair.a.id ? pair.a : pair.b;
  const dup = mainId === pair.a.id ? pair.b : pair.a;
  const name = (s: DuplicateSide) => s.name ?? 'ไม่มีชื่อ';

  const run = async () => {
    setErr(null); setBusy(true);
    try { const r = await mergeMembers(main.id, dup.id); setDone({ tempPassword: r.tempPassword }); window.dispatchEvent(new Event('members-changed')); }
    catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  const close = () => { if (done) onDone(); onClose(); };

  const choice = (s: DuplicateSide) => (
    <label key={s.id} className="row gap-6" style={{ alignItems: 'flex-start' }}>
      <input type="radio" name="merge-main" checked={mainId === s.id} disabled={!!done || !(s === pair.a ? pair.b : pair.a).empty} onChange={() => setMainId(s.id)}
        aria-label={`เก็บ ${name(s)} ไว้`} />
      <span><b>เก็บ {name(s)} ไว้</b> <span className="muted">· {WAY[s.way]} · {s.empty ? 'ยังไม่มีข้อมูล' : foundLabel(s.found).join(', ')}</span></span>
    </label>
  );

  return (
    <Modal size="sm" title="รวมบัญชี" desc={pair.why === 'phone' ? 'สองบัญชีนี้ใช้เบอร์โทรเดียวกัน' : 'สองบัญชีนี้ใช้อีเมลเดียวกัน'} onClose={close}
      footer={done ? <Button variant="primary" onClick={close}>ปิด</Button>
        : <><Button onClick={close}>ยกเลิก</Button><Button variant="danger" loading={busy} disabled={busy || !dup.empty} onClick={() => void run()}>รวมบัญชี</Button></>}>
      <div className="col gap-12">
        {err && <Banner tone="bad">{err}</Banner>}
        {done ? (
          <Banner tone="good">
            รวมแล้ว {name(dup)} ถูกปิด และวิธีเข้าของบัญชีนั้นย้ายมาที่ {name(main)}
            {done.tempPassword && <div style={{ marginTop: 8 }}>อีเมลย้ายมาแล้ว รหัสผ่านชั่วคราว: <b className="mono" style={{ fontSize: 18 }}>{done.tempPassword}</b><br />แจ้งลูกค้า ลูกค้าต้องตั้งรหัสผ่านใหม่เมื่อเข้าระบบครั้งถัดไป</div>}
          </Banner>
        ) : (
          <>
            <div className="col gap-8" role="radiogroup" aria-label="บัญชีที่เก็บไว้">{choice(pair.a)}{choice(pair.b)}</div>
            {!dup.empty && <Banner tone="warn">บัญชีที่จะปิดมีข้อมูลอยู่แล้ว ({foundLabel(dup.found).join(', ')}) จึงรวมไม่ได้ในตอนนี้</Banner>}
            <div className="muted">{name(dup)} จะถูกปิด วิธีเข้า (LINE หรืออีเมล) และที่อยู่จัดส่งของบัญชีนั้นย้ายไปที่ {name(main)} ทุกขั้นถูกบันทึกในประวัติ ทำย้อนกลับจากหน้าจอไม่ได้</div>
          </>
        )}
      </div>
    </Modal>
  );
}
