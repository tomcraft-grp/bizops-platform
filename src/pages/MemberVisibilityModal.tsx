// LINE members → "สินค้าที่เห็น": choose which product groups one member sees in the customer shop. Everything is decided by the database (src/lib/memberVisibility.ts).
import { useState } from 'react';
import { Banner, Button, Check, Modal } from '../ui/kit';
import { toast, useLang } from '../domain/store';
import { t } from '../lib/i18n';
import { choiceTree, onSaleCount, toggleChoice, visibilityApi, type Visibility, type VisibilityChoice } from '../lib/memberVisibility';

export function MemberVisibilityModal({ member, data, onClose, onSaved }: { member: { id: string; name: string; staff: boolean }; data: Visibility; onClose: () => void; onSaved: () => void }) {
  const lang = useLang();
  const before = data.members[member.id] ?? [];
  const [limited, setLimited] = useState(before.length > 0);
  const [selected, setSelected] = useState<string[]>(before);
  const [busy, setBusy] = useState(false);
  const count = onSaleCount(selected, data.choices);
  const next = limited ? selected : [];
  const same = next.length === before.length && next.every((x) => before.includes(x));

  const save = async () => {
    setBusy(true);
    try {
      await visibilityApi.save(member.id, next);
      toast('success', limited ? `บันทึกแล้ว ${member.name} จะเห็นเฉพาะกลุ่มที่เลือก` : `บันทึกแล้ว ${member.name} เห็นสินค้าทั้งหมด`);
      onSaved();
    } catch (e) { toast('error', (e as Error).message); setBusy(false); }
  };
  const label = (c: VisibilityChoice) => `${t(lang, c.name_th)} (${c.on_sale})`;      // the same words as the members table
  const box = (c: VisibilityChoice, covered: boolean) => (
    covered
      ? <label className="check muted"><input type="checkbox" checked disabled readOnly />{label(c)}</label>
      : <Check checked={selected.includes(c.id)} onChange={() => setSelected((s) => toggleChoice(s, c, data.choices))}>{label(c)}</Check>
  );
  return (
    <Modal title={`สินค้าที่ ${member.name} เห็น`} desc="มีผลกับหน้าร้านของคนนี้เท่านั้น" onClose={onClose}
      footer={<><Button onClick={onClose}>ยกเลิก</Button><Button variant="primary" loading={busy} disabled={busy || same || (limited && !selected.length)} data-testid="visibility-save" onClick={() => void save()}>บันทึก</Button></>}>
      <div className="col gap-12">
        <div className="col gap-6" role="radiogroup" aria-label="สินค้าที่เห็น">
          <label className="check"><input type="radio" name="vis" checked={!limited} onChange={() => setLimited(false)} />เห็นสินค้าทั้งหมด ({data.total})</label>
          <label className="check"><input type="radio" name="vis" checked={limited} onChange={() => setLimited(true)} />เห็นเฉพาะกลุ่มที่เลือก</label>
        </div>
        {limited && (
          <div className="col gap-6" data-testid="visibility-choices" style={{ paddingLeft: 24 }}>
            {choiceTree(data.choices).map(({ head, children }) => (
              <div key={head.id} className="col gap-6">
                {box(head, false)}
                {children.length > 0 && <div className="col gap-6" style={{ paddingLeft: 24 }}>{children.map((c) => <div key={c.id}>{box(c, selected.includes(head.id))}</div>)}</div>}
              </div>
            ))}
            <div className="muted">ตัวเลขในวงเล็บคือสินค้าที่เปิดขายอยู่ เลือกทั้งกลุ่มแล้ว หมวดที่เพิ่มในกลุ่มภายหลังจะเห็นด้วย</div>
          </div>
        )}
        {limited && selected.length > 0 && count > 0 && <Banner tone="info">{`จะเห็น ${count} จาก ${data.total} สินค้าที่เปิดขายอยู่ สินค้าอื่นค้นหาไม่พบและสั่งซื้อไม่ได้`}</Banner>}
        {limited && selected.length > 0 && count === 0 && <Banner tone="warn">กลุ่มที่เลือกยังไม่มีสินค้าเปิดขาย หน้าร้านของคนนี้จะว่าง</Banner>}
        {member.staff && <Banner tone="info">คนนี้เข้าหลังบ้านได้ ในหลังบ้านยังเห็นสินค้าทุกตัว</Banner>}
      </div>
    </Modal>
  );
}
