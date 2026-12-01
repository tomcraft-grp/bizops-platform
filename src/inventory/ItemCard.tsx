// The item card: one product, its stock in every warehouse, the latest movements in words, and the everyday actions.
import { useMemo } from 'react';
import { ArrowLeftRight, ClipboardCheck, SlidersHorizontal, Trash2 } from 'lucide-react';
import { useDB } from '../domain/store';
import { reservedMap } from '../domain/inventory';
import type { ID } from '../domain/types';
import { Badge, Button, Modal, useHas } from '../ui/kit';
import { cx, dateTimeFmt, money, qtyFmt } from '../lib/util';
import { Pic } from '../production/ProductPicker';
import { useT } from '../production/parts';
import { engineText } from '../production/forms';
import { MOVE_LABEL, MOVE_TONE, levelFill, perWarehouse, rowStatus, stockNote, transitMap } from './model';

export type ItemAction = { kind: 'count' | 'waste' | 'adjust' | 'move'; productId: ID; warehouseId?: ID };

export function LevelBar({ qty, min, max }: { qty: number; min?: number; max?: number }) {
  const fill = levelFill(qty, min, max);
  if (fill == null) return null;
  const st = rowStatus({ qty, min });
  return <span className={cx('inv-bar', st)} aria-hidden><span style={{ width: `${Math.round(fill * 100)}%` }} /></span>;
}

export function StatusBadge({ qty, min }: { qty: number; min?: number }) {
  const T = useT(), st = rowStatus({ qty, min });
  return st === 'out' ? <Badge tone="bad">{T('Out of stock')}</Badge> : st === 'low' ? <Badge tone="warn">{T('Reorder now')}</Badge> : <Badge tone="good">{T('Enough')}</Badge>;
}

export function ItemCard({ productId, thumb, onClose, onAction }: { productId: ID; thumb?: string; onClose: () => void; onAction: (a: ItemAction) => void }) {
  const db = useDB(), T = useT();
  const canCreate = useHas('inventory:create'), canCost = useHas('finance:cost');
  const p = db.products.find((x) => x.id === productId);
  const reserved = useMemo(() => reservedMap(db), [db]);
  const transit = useMemo(() => transitMap(db), [db.transfers]); // eslint-disable-line react-hooks/exhaustive-deps
  const moves = useMemo(() => db.movements.filter((m) => m.productId === productId).slice(-12).reverse(), [db.movements, productId]);
  if (!p) return null;
  const rows = perWarehouse(db, p, reserved, transit);
  const total = rows.reduce((s, r) => s + r.qty, 0);
  const wName = (id: ID) => db.warehouses.find((w) => w.id === id)?.name ?? id;
  const act = (kind: ItemAction['kind'], warehouseId?: ID) => { onClose(); onAction({ kind, productId: p.id, warehouseId }); };
  return (
    <Modal title={p.name} desc={`${p.sku}${p.brand ? ` · ${p.brand}` : ''} · ${p.category}`} size="lg" onClose={onClose}>
      <div className="col" data-testid="item-card">
        <div className="inv-card-top">
          <Pic p={p} url={thumb} size={72} />
          <div className="grow">
            <div className="inv-total"><b>{qtyFmt(total)}</b> {p.unit}</div>
            <div className="muted">{T('in all warehouses')}{!p.active && <> · <Badge tone="warn">{T('Inactive')}</Badge></>}</div>
          </div>
          {canCreate && <div className="inv-card-acts">
            <Button onClick={() => act('count')}><ClipboardCheck size={15} />{' '}{T('I counted it')}</Button>
            <Button onClick={() => act('waste')}><Trash2 size={15} />{' '}{T('Waste')}</Button>
            <Button onClick={() => act('adjust')}><SlidersHorizontal size={15} />{' '}{T('Add / remove')}</Button>
            <Button variant="primary" onClick={() => act('move')}><ArrowLeftRight size={15} />{' '}{T('Move')}</Button>
          </div>}
        </div>
        <div className="table-wrap"><table className="t compact" data-testid="item-card-stock">
          <thead><tr><th>{T('Warehouse')}</th><th className="num">{T('On hand')}</th><th className="num">{T('Reserved')}</th><th className="num">{T('Available')}</th><th className="num">{T('On the way')}</th><th className="num">{T('Min / Max')}</th>{canCost && <th className="num">{T('Value')}</th>}<th>{T('Status')}</th></tr></thead>
          <tbody>{rows.map((r) => (
            <tr key={r.w.id}>
              <td><b>{r.w.name}</b></td>
              <td className="num">{qtyFmt(r.qty)} <LevelBar qty={r.qty} min={r.min} max={r.max} /></td>
              <td className="num">{r.res ? qtyFmt(r.res) : '–'}</td>
              <td className="num">{qtyFmt(r.avail)}</td>
              <td className="num">{r.transit ? qtyFmt(r.transit) : '–'}</td>
              <td className="num">{r.min != null ? `${qtyFmt(r.min)} / ${qtyFmt(r.max ?? 0)}` : '–'}</td>
              {canCost && <td className="num">{money(r.value)}</td>}
              <td>{r.qty || r.min != null ? <StatusBadge qty={r.qty} min={r.min} /> : <span className="muted">–</span>}</td>
            </tr>
          ))}</tbody>
        </table></div>
        <b>{T('Latest movements')}</b>
        {moves.length === 0 ? <div className="muted">{T('Nothing has moved yet.')}</div> : (
          <ul className="inv-moves" data-testid="item-card-moves">{moves.map((m) => (
            <li key={m.id}>
              <span className="muted">{dateTimeFmt(m.ts)}</span>
              <Badge tone={MOVE_TONE[m.type]}>{T(MOVE_LABEL[m.type])}</Badge>
              <b className={m.qty > 0 ? 'good' : 'bad'}>{m.qty > 0 ? '+' : ''}{qtyFmt(m.qty)} {p.unit}</b>
              <span>{wName(m.warehouseId)}</span>
              {m.note && <span className="muted inv-note">{stockNote(T, m.note, engineText)}</span>}
            </li>
          ))}</ul>
        )}
      </div>
    </Modal>
  );
}
