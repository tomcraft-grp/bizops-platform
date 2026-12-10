// The product groups one LINE member sees in the customer shop, as tags on the person: tap "+ แปะแท็ก" to add a group, ✕ to take it off. No tag = every product. Used on the LINE members
// page and in the customer's details. Every tap is saved at once; the database decides and filters (src/lib/memberVisibility.ts), and only a SUPER_ADMIN may change it.
import { useState } from 'react';
import { Plus, X } from 'lucide-react';
import { toast, useLang } from '../domain/store';
import { t } from '../lib/i18n';
import { choiceTree, onSaleCount, toggleChoice, visibilityApi, type Visibility, type VisibilityChoice } from '../lib/memberVisibility';
import { Badge, Button, Modal, useConfirm } from './kit';

export function VisibilityTags({ member, data, canEdit, onSaved }: { member: { id: string; name: string }; data: Visibility; canEdit: boolean; onSaved: () => Promise<void> }) {
  const lang = useLang();
  const confirm = useConfirm();
  const [picking, setPicking] = useState(false);
  const [busy, setBusy] = useState(false);
  const ids = data.members[member.id] ?? [];
  const tags = data.choices.filter((c) => ids.includes(c.id));
  const name = (c: VisibilityChoice) => t(lang, c.name_th);

  const save = async (next: string[], said: string) => {
    setBusy(true);
    try { await visibilityApi.save(member.id, next); await onSaved(); toast('success', said); } catch (e) { toast('error', (e as Error).message); }
    setBusy(false);
  };
  const add = (c: VisibilityChoice) => { setPicking(false); void save(toggleChoice(ids, c, data.choices), `แปะแท็ก ${name(c)} ให้ ${member.name} แล้ว`); };
  const remove = async (c: VisibilityChoice) => {
    const next = ids.filter((x) => x !== c.id);
    // the last tag gone means "everything" again: that shows MORE, so it is asked first
    if (!next.length && !(await confirm({ title: `เอาแท็กสุดท้ายของ ${member.name} ออก?`, body: `เมื่อไม่มีแท็ก ${member.name} จะกลับมาเห็นสินค้าทั้งหมด ถ้าต้องการเปลี่ยนกลุ่ม ให้แปะแท็กใหม่ก่อนแล้วค่อยเอาแท็กนี้ออก`, confirmLabel: 'เอาออก ให้เห็นทั้งหมด' })).ok) return;
    await save(next, next.length ? `เอาแท็ก ${name(c)} ของ ${member.name} ออกแล้ว` : `${member.name} เห็นสินค้าทั้งหมดแล้ว`);
  };
  const pick = (c: VisibilityChoice) => <Button key={c.id} size="sm" disabled={ids.includes(c.id)} onClick={() => add(c)}><Plus size={13} /> {`${name(c)} (${c.on_sale})`}</Button>;

  return (
    <div className="row gap-6" style={{ flexWrap: 'wrap' }} data-testid="visibility-tags" aria-busy={busy}>
      {!tags.length && <span className="muted">เห็นทั้งหมด</span>}
      {tags.map((c) => (
        <Badge key={c.id} tone="info">{name(c)}
          {canEdit && <button type="button" className="tag-x" disabled={busy} aria-label={`เอาแท็ก ${name(c)} ของ ${member.name} ออก`} onClick={() => void remove(c)}><X size={12} /></button>}
        </Badge>
      ))}
      {tags.length > 0 && onSaleCount(ids, data.choices) === 0 && <Badge tone="warn">ยังไม่มีสินค้าเปิดขาย หน้าร้านจะว่าง</Badge>}
      {canEdit && <Button size="sm" variant="ghost" disabled={busy} data-testid="add-tag" aria-label={`แปะแท็กให้ ${member.name}`} onClick={() => setPicking(true)}><Plus size={13} /> แปะแท็ก</Button>}
      {picking && (
        <Modal size="sm" title={`แปะแท็กให้ ${member.name}`} desc="มีแท็กแล้วจะเห็นและสั่งได้เฉพาะสินค้าในกลุ่มที่แปะ" onClose={() => setPicking(false)}>
          <div className="col gap-12">
            {choiceTree(data.choices).map(({ head, children }) => (
              <div key={head.id} className="col gap-6">
                <div>{pick(head)}</div>
                {children.length > 0 && !ids.includes(head.id) && <div className="row gap-6" style={{ flexWrap: 'wrap', paddingLeft: 20 }}>{children.map(pick)}</div>}
              </div>
            ))}
            <div className="muted">ตัวเลขคือสินค้าที่เปิดขายอยู่ แปะทั้งกลุ่มแล้ว หมวดที่เพิ่มในกลุ่มภายหลังจะเห็นด้วย</div>
          </div>
        </Modal>
      )}
    </div>
  );
}
