// The two everyday windows of the inventory page: Adjust stock (I counted it / waste / add or remove) and Move stock.
// The item is picked by typing (name, SKU, barcode) with its picture; the warehouse starts where the item is.
import { useMemo, useState } from 'react';
import { ArrowLeftRight, Plus, Trash2 } from 'lucide-react';
import { useDB } from '../domain/store';
import { adjustStock, bkey, createTransfer, moveNow, setActualStock } from '../domain/inventory';
import type { ID, Product } from '../domain/types';
import { Button, Check, Field, Input, Modal, NumInput, Seg, Select, useRun } from '../ui/kit';
import { cx, qtyFmt, r3 } from '../lib/util';
import { ProductPicker } from '../production/ProductPicker';
import { useT } from '../production/parts';
import { REASONS, bestWarehouse, otherWarehouse } from './model';

type Mode = 'count' | 'waste' | 'adjust';
const recipeBlocked = (p: Product) => (p.kind === 'menu' ? 'A recipe holds no stock' : null);

export function AdjustSheet({ productId, warehouseId, mode: mode0 = 'count', onClose }: { productId?: ID; warehouseId?: ID; mode?: Mode; onClose: () => void }) {
  const db = useDB(), run = useRun(), T = useT();
  const [pid, setPid] = useState<ID | undefined>(productId);
  const [wh, setWh] = useState<ID>(() => bestWarehouse(db, productId, warehouseId));
  const [whTouched, setWhTouched] = useState(!!warehouseId);
  const [mode, setMode] = useState<Mode>(mode0);
  const [qty, setQty] = useState<number | ''>('');
  const [reason, setReason] = useState('');
  const p = pid ? db.products.find((x) => x.id === pid) : undefined;
  const have = p ? db.balances[bkey(wh, p.id)]?.qty ?? 0 : 0;
  const n = qty === '' || isNaN(qty) ? null : qty;
  const after = n == null ? null : mode === 'count' ? r3(n) : mode === 'waste' ? r3(have - Math.abs(n)) : r3(have + n);
  const change = after == null ? null : r3(after - have);
  const problem = !p ? null
    : n == null ? null
    : mode === 'count' && n < 0 ? 'A counted quantity cannot be negative'
    : mode === 'count' && change === 0 ? 'The count equals the stock in the system: nothing to change'
    : mode === 'waste' && Math.abs(n) > have + 1e-9 ? 'You cannot throw away more than there is'
    : mode === 'adjust' && after! < -1e-9 ? 'This would leave less than nothing'
    : n === 0 ? 'Type a quantity' : null;
  const needReason = mode !== 'count' && !reason.trim();
  const ready = !!p && n != null && !problem && !needReason;
  const save = (again: boolean) => {
    if (!p || n == null) return;
    run((d, c) => (mode === 'count'
      ? setActualStock(d, c, { productId: p.id, warehouseId: wh, actual: n, reason })
      : adjustStock(d, c, { productId: p.id, warehouseId: wh, qty: mode === 'waste' ? -Math.abs(n) : n, kind: mode === 'waste' ? 'waste' : 'adjust', reason: reason.trim() })),
    { ok: T('Saved: {name} is now {q} {u}', { name: p.name, q: qtyFmt(after ?? 0), u: p.unit }), perm: 'inventory:create', onOk: () => { if (again) { setPid(undefined); setQty(''); } else onClose(); } });
  };
  return (
    <Modal title="Adjust stock" desc="Count one item, throw away waste, or correct a quantity" onClose={onClose}
      footer={<><Button onClick={onClose}>{T('Cancel')}</Button><Button disabled={!ready} onClick={() => save(true)} data-testid="adj-save-next">{T('Save and do another')}</Button><Button variant="primary" disabled={!ready} onClick={() => save(false)} data-testid="adj-save">{T('Save')}</Button></>}>
      <div className="col inv-sheet" data-testid="adjust-sheet">
        <Seg label={T('What happened')} value={mode} onChange={(v) => { setMode(v); setQty(''); setReason(''); }} options={[{ v: 'count', label: T('I counted it') }, { v: 'waste', label: T('Waste / spoiled') }, { v: 'adjust', label: T('Add / remove') }]} />
        <Field label="Item"><ProductPicker label="Item" value={pid} onPick={(x) => { setPid(x.id); if (!whTouched) setWh(bestWarehouse(db, x.id)); }} blocked={recipeBlocked} testid="adj-item" /></Field>
        <Field label="Warehouse"><Select value={wh} onChange={(e) => { setWh(e.target.value); setWhTouched(true); }} aria-label={T('Warehouse')}>{db.warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}</Select></Field>
        <Field label={mode === 'count' ? 'How many are really there?' : mode === 'waste' ? 'How many to throw away?' : 'How many to add (+) or remove (−)?'}
          hint={p ? T('In the system: {q} {u}', { q: qtyFmt(have), u: p.unit }) : undefined}>
          <div className="row"><NumInput className="inv-qty" value={qty} min={mode === 'adjust' ? undefined : 0} onChange={(v) => setQty(isNaN(v) ? '' : v)} aria-label={T('Quantity')} data-testid="adj-qty" /><span className="muted">{p?.unit}</span></div>
        </Field>
        {p && after != null && !problem && change != null && (
          <div className="inv-preview" data-testid="adj-preview">
            <span>{qtyFmt(have)} {p.unit}</span><span aria-hidden>→</span><b>{qtyFmt(after)} {p.unit}</b>
            <span className={cx('badge', change < 0 ? 'bad' : 'good')}>{change > 0 ? '+' : ''}{qtyFmt(change)}</span>
          </div>
        )}
        {problem && <div className="inv-problem" role="alert">{T(problem)}</div>}
        <Field label={mode === 'count' ? 'Note (optional)' : 'Reason (required)'}>
          <div className="inv-chips" role="group" aria-label={T('Quick reasons')}>{REASONS[mode].map((r) => <button key={r} type="button" className={cx('inv-chip', reason === T(r) && 'on')} aria-pressed={reason === T(r)} onClick={() => setReason(T(r))}>{T(r)}</button>)}</div>
          <Input value={reason} onChange={(e) => setReason(e.target.value)} placeholder={T('Or type your own')} aria-label={T(mode === 'count' ? 'Note (optional)' : 'Reason (required)')} data-testid="adj-reason" />
        </Field>
      </div>
    </Modal>
  );
}

interface Line { key: number; productId?: ID; qty: number | '' }
let lineKey = 0;

export function MoveSheet({ productId, fromWh, onClose }: { productId?: ID; fromWh?: ID; onClose: () => void }) {
  const db = useDB(), run = useRun(), T = useT();
  const [from, setFrom] = useState<ID>(() => bestWarehouse(db, productId, fromWh));
  const [to, setTo] = useState<ID>(() => otherWarehouse(db, bestWarehouse(db, productId, fromWh)));
  const [lines, setLines] = useState<Line[]>(() => [{ key: ++lineKey, productId, qty: '' }]);
  const [arrived, setArrived] = useState(true);
  const [whTouched, setWhTouched] = useState(!!productId || !!fromWh);
  const [note, setNote] = useState('');
  const haveIn = (pid?: ID) => (pid ? db.balances[bkey(from, pid)]?.qty ?? 0 : 0);
  const blocked = useMemo(() => (p: Product) => recipeBlocked(p) ?? ((db.balances[bkey(from, p.id)]?.qty ?? 0) <= 0 ? 'Nothing of this item in the warehouse it leaves from' : null), [db.balances, from]);
  const set = (key: number, patch: Partial<Line>) => setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  // the first item chosen decides where the move starts, until a warehouse is chosen by hand
  const pickLine = (key: number, x: Product) => {
    if (!whTouched) { const f = bestWarehouse(db, x.id); setFrom(f); if (f === to) setTo(otherWarehouse(db, f)); }
    setWhTouched(true); set(key, { productId: x.id });
  };
  const good = lines.filter((l) => l.productId && typeof l.qty === 'number' && l.qty > 0);
  const over = lines.some((l) => l.productId && typeof l.qty === 'number' && l.qty > haveIn(l.productId) + 1e-9);
  const dup = new Set(good.map((l) => l.productId)).size !== good.length;
  const problem = from === to ? 'Source and destination warehouses must differ' : over ? 'You cannot move more than there is' : dup ? 'Each item once, please: put the whole quantity on one line' : null;
  const ready = good.length > 0 && !problem;
  const save = () => {
    const ls = good.map((l) => ({ productId: l.productId!, qty: l.qty as number }));
    run((d, c) => (arrived ? moveNow(d, c, { fromWh: from, toWh: to, lines: ls, note: note.trim() || undefined }) : createTransfer(d, c, { fromWh: from, toWh: to, lines: ls, note: note.trim() || undefined })),
      { ok: arrived ? T('Moved: the stock is in {w} now', { w: db.warehouses.find((w) => w.id === to)?.name ?? '' }) : T('Sent: the stock is on the way until it is received'), perm: arrived ? 'inventory:edit' : 'inventory:create', onOk: onClose });
  };
  const wName = (id: ID) => db.warehouses.find((w) => w.id === id)?.name ?? id;
  return (
    <Modal title="Move stock" desc="Between your warehouses" size="lg" onClose={onClose}
      footer={<><Button onClick={onClose}>{T('Cancel')}</Button><Button variant="primary" disabled={!ready} onClick={save} data-testid="move-save">{arrived ? T('Move now') : T('Send')}</Button></>}>
      <div className="col inv-sheet" data-testid="move-sheet">
        <div className="inv-route">
          <Field label="From"><Select value={from} onChange={(e) => { setFrom(e.target.value); setWhTouched(true); if (e.target.value === to) setTo(otherWarehouse(db, e.target.value)); }} aria-label={T('From')}>{db.warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}</Select></Field>
          <Button variant="ghost" icon onClick={() => { setFrom(to); setTo(from); setWhTouched(true); }} aria-label={T('Swap the warehouses')} title={T('Swap the warehouses')}><ArrowLeftRight size={16} /></Button>
          <Field label="To"><Select value={to} onChange={(e) => setTo(e.target.value)} aria-label={T('To')}>{db.warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}</Select></Field>
        </div>
        <div className="col inv-lines">
          {lines.map((l, i) => {
            const p = l.productId ? db.products.find((x) => x.id === l.productId) : undefined, have = haveIn(l.productId);
            return (
              <div key={l.key} className="inv-line" data-testid="move-line">
                <div className="grow"><ProductPicker label={T('Item {n}', { n: i + 1 })} value={l.productId} onPick={(x) => pickLine(l.key, x)} blocked={(p) => (whTouched ? blocked(p) : recipeBlocked(p))} /></div>
                <NumInput className="inv-qty" value={l.qty} min={0} max={have || undefined} onChange={(v) => set(l.key, { qty: isNaN(v) ? '' : v })} aria-label={T('Quantity of item {n}', { n: i + 1 })} />
                <span className="muted inv-have">{p ? T('of {q} {u}', { q: qtyFmt(have), u: p.unit }) : ''}</span>
                <Button variant="ghost" icon disabled={lines.length === 1} onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))} aria-label={T('Remove item {n}', { n: i + 1 })}><Trash2 size={15} /></Button>
              </div>
            );
          })}
          <div><Button size="sm" onClick={() => setLines((ls) => [...ls, { key: ++lineKey, qty: '' }])}><Plus size={14} />{' '}{T('Add an item')}</Button></div>
        </div>
        {problem && <div className="inv-problem" role="alert">{T(problem)}</div>}
        <Check checked={arrived} onChange={setArrived}>{T('It has arrived: receive it in {w} now', { w: wName(to) })}</Check>
        <div className="muted" style={{ fontSize: 12.5 }}>{arrived ? T('One step: the stock leaves {a} and is in {b} at once.', { a: wName(from), b: wName(to) }) : T('The stock leaves {a} now and waits under "On the way" until {b} receives it.', { a: wName(from), b: wName(to) })}</div>
        <Field label="Note (optional)"><Input value={note} onChange={(e) => setNote(e.target.value)} aria-label={T('Note (optional)')} /></Field>
      </div>
    </Modal>
  );
}
