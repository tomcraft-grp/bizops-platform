// Stock counts made easy: start for a warehouse (all items or one category), search the sheet, Enter goes to the next box,
// what was typed is kept when the sheet is closed, an item missing from the sheet can be added, and posting shows what changes.
import { useMemo, useRef, useState } from 'react';
import { ClipboardList } from 'lucide-react';
import { useDB } from '../domain/store';
import { addCountLine, bkey, postCount, saveCountProgress, startCount } from '../domain/inventory';
import type { ID, Product } from '../domain/types';
import { Badge, Button, Card, DataTable, Empty, Field, Modal, SearchBox, Seg, Select, useConfirm, useHas, useRun } from '../ui/kit';
import { cx, dateTimeFmt, qtyFmt, r3 } from '../lib/util';
import { Pic, ProductPicker } from '../production/ProductPicker';
import { useT } from '../production/parts';
import { useShopThumbs } from '../shop/thumbs';

export function Counts() {
  const db = useDB(), run = useRun(), T = useT();
  const canStart = useHas('inventory:edit');
  const [open, setOpen] = useState<ID | null>(null);
  const [wh, setWh] = useState(db.warehouses[0]?.id ?? '');
  const [cat, setCat] = useState('');
  const cats = useMemo(() => Array.from(new Set(db.products.filter((p) => p.kind !== 'menu').map((p) => p.category))).sort((a, b) => a.localeCompare(b)), [db.products]);
  const rows = useMemo(() => [...db.counts].sort((a, b) => (a.status === b.status ? b.createdAt.localeCompare(a.createdAt) : a.status === 'open' ? -1 : 1)), [db.counts]);
  return (
    <div className="col gap-16">
      {canStart && <Card title="Start a stock count" sub="Count a whole warehouse, or only one category to keep it short.">
        <div className="row wrap inv-start" data-testid="count-start">
          <Field label="Warehouse"><Select value={wh} onChange={(e) => setWh(e.target.value)} aria-label={T('Warehouse')}>{db.warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}</Select></Field>
          <Field label="What to count"><Select value={cat} onChange={(e) => setCat(e.target.value)} aria-label={T('What to count')}><option value="">{T('Every item in the warehouse')}</option>{cats.map((c) => <option key={c} value={c}>{T('Only {c}', { c })}</option>)}</Select></Field>
          <Button variant="primary" onClick={() => run((d, c) => startCount(d, c, wh, undefined, { category: cat || undefined }), { ok: T('Count sheet ready: type what you find'), perm: 'inventory:edit', onOk: (id) => setOpen(id) })}><ClipboardList size={15} />{' '}{T('Start counting')}</Button>
        </div>
      </Card>}
      <Card flush><DataTable rows={rows} rowKey={(c) => c.id} empty={<Empty title="No counts yet" hint="Start one above: you can stop and finish it later." />}
        cols={[
          { key: 'no', header: 'Count', render: (c) => <b>{c.no}</b> },
          { key: 'w', header: 'Warehouse', render: (c) => db.warehouses.find((w) => w.id === c.warehouseId)?.name },
          { key: 'd', header: 'Started', hideSm: true, render: (c) => dateTimeFmt(c.createdAt) },
          { key: 'p', header: 'Counted', num: true, render: (c) => `${c.lines.filter((l) => l.countedQty != null).length} / ${c.lines.length}` },
          { key: 's', header: 'Status', render: (c) => <Badge tone={c.status === 'posted' ? 'good' : 'warn'} dot>{c.status === 'posted' ? T('Posted') : T('In progress')}</Badge> },
          { key: 'a', header: '', render: (c) => <Button size="sm" variant={c.status === 'open' ? 'primary' : undefined} onClick={() => setOpen(c.id)}>{c.status === 'open' ? T('Continue counting') : T('View')}</Button> },
        ]} /></Card>
      {open && <CountSheet id={open} onClose={() => setOpen(null)} />}
    </div>
  );
}

type Filter = 'all' | 'todo' | 'diff';

export function CountSheet({ id, onClose }: { id: ID; onClose: () => void }) {
  const db = useDB(), run = useRun(), T = useT(), confirm = useConfirm();
  const canSave = useHas('inventory:edit'), canPost = useHas('inventory:approve');
  const c = db.counts.find((x) => x.id === id);
  const thumbs = useShopThumbs(true);
  const [v, setV] = useState<Record<ID, number | null>>(() => Object.fromEntries((c?.lines ?? []).map((l) => [l.productId, l.countedQty])));
  const [dirty, setDirty] = useState(false);
  const [q, setQ] = useState('');
  const [flt, setFlt] = useState<Filter>('all');
  const box = useRef<HTMLDivElement>(null);
  if (!c) return null;
  const open = c.status === 'open';
  const prod = (pid: ID) => db.products.find((p) => p.id === pid);
  const sys = (pid: ID) => (open ? db.balances[bkey(c.warehouseId, pid)]?.qty ?? 0 : c.lines.find((l) => l.productId === pid)!.systemQty);
  const diffOf = (pid: ID) => { const x = v[pid]; return x == null ? null : r3(x - sys(pid)); };
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const lines = c.lines.filter((l) => {
    const p = prod(l.productId); if (!p) return false;
    const hay = `${p.name} ${p.sku} ${p.barcode ?? ''} ${p.brand ?? ''} ${p.category}`.toLowerCase();
    if (!words.every((w) => hay.includes(w))) return false;
    if (flt === 'todo') return v[l.productId] == null;
    if (flt === 'diff') { const d = diffOf(l.productId); return d != null && Math.abs(d) > 0.0005; }
    return true;
  });
  const counted = c.lines.filter((l) => v[l.productId] != null).length;
  const diffs = c.lines.filter((l) => { const d = diffOf(l.productId); return d != null && Math.abs(d) > 0.0005; });
  const typed = (pid: ID, s: string) => { const n = s === '' ? null : Number(s); setV((cur) => ({ ...cur, [pid]: n != null && isNaN(n) ? cur[pid] : n })); setDirty(true); };
  const next = (i: number) => { const inputs = box.current?.querySelectorAll<HTMLInputElement>('input[data-count]'); inputs?.[i + 1]?.focus(); inputs?.[i + 1]?.select(); };
  const save = (then?: () => void) => run((d, ctx) => saveCountProgress(d, ctx, id, v), { ok: T('Saved: {n} of {m} counted. You can finish later.', { n: counted, m: c.lines.length }), perm: 'inventory:edit', onOk: () => { setDirty(false); then?.(); } });
  const close = () => { if (open && dirty && canSave) save(onClose); else onClose(); };
  const post = async () => {
    const x = await confirm({ title: T('Post this count?'), body: diffs.length ? T('{n} items change to what you counted. Items not counted stay as they are.', { n: diffs.length }) : T('Everything you counted matches the system. The count is closed without changes.'), confirmLabel: T('Post count') });
    if (!x.ok) return;
    run((d, ctx) => { saveCountProgress(d, ctx, id, v); return postCount(d, ctx, id, {}); }, { ok: T('Count posted: {n} items changed', { n: diffs.length }), perm: 'inventory:approve', onOk: onClose });
  };
  const blocked = (p: Product) => (p.kind === 'menu' ? 'A recipe holds no stock' : c.lines.some((l) => l.productId === p.id) ? 'This item is already on the count sheet' : null);
  return (
    <Modal title={T('Stock count {no}', { no: c.no })} desc={db.warehouses.find((w) => w.id === c.warehouseId)?.name} size="xl" onClose={close}
      footer={open ? <>
        <span className="muted grow" role="status">{T('{n} of {m} counted · {d} different', { n: counted, m: c.lines.length, d: diffs.length })}</span>
        <Button onClick={close}>{T('Close')}</Button>
        {canSave && <Button disabled={!dirty} onClick={() => save()} data-testid="count-save">{T('Save and continue later')}</Button>}
        {canPost && <Button variant="primary" disabled={!counted} onClick={post} data-testid="count-post">{T('Post count')}</Button>}
      </> : <Button onClick={onClose}>{T('Close')}</Button>}>
      <div className="col" data-testid="count-sheet">
        {open && <div className="inv-count-bar"><span className="inv-progress" aria-hidden><span style={{ width: `${c.lines.length ? Math.round((counted / c.lines.length) * 100) : 0}%` }} /></span></div>}
        <div className="row wrap">
          <div className="grow"><SearchBox value={q} onChange={setQ} placeholder="Find an item on the sheet" /></div>
          <Seg label={T('Show')} value={flt} onChange={setFlt} options={[{ v: 'all', label: T('All ({n})', { n: c.lines.length }) }, { v: 'todo', label: T('Not counted ({n})', { n: c.lines.length - counted }) }, { v: 'diff', label: T('Different ({n})', { n: diffs.length }) }]} />
        </div>
        {open && canSave && <div className="inv-add"><ProductPicker label="Add an item that is not on the sheet" onPick={(p) => run((d, ctx) => addCountLine(d, ctx, id, p.id), { ok: T('{name} added to the sheet', { name: p.name }), perm: 'inventory:edit' })} blocked={blocked} placeholder="Add an item that is not on the sheet" testid="count-add" /></div>}
        {!open && <div className="muted">{T('Posted {d}. The quantities are what the system had when the count was started.', { d: c.postedAt ? dateTimeFmt(c.postedAt) : '' })}</div>}
        <div className="table-wrap max" ref={box} role="region" aria-label={T('Count sheet')} tabIndex={0}><table className="t compact inv-count">
          <thead><tr><th>{T('Item')}</th><th className="num">{T('In the system')}</th><th className="num">{T('Counted')}</th><th className="num">{T('Difference')}</th></tr></thead>
          <tbody>{lines.map((l, i) => {
            const p = prod(l.productId)!; const d = diffOf(l.productId);
            return (
              <tr key={l.productId} className={cx(v[l.productId] != null && 'done')}>
                <td><div className="row inv-item"><Pic p={p} url={thumbs[p.sku]} size={32} /><div><b>{p.name}</b><div className="sub mono">{p.sku}</div></div></div></td>
                <td className="num">{qtyFmt(sys(l.productId))} {p.unit}</td>
                <td className="num">{open
                  ? <input className="input inv-count-in" data-count type="number" inputMode="decimal" min={0} step="any" value={v[l.productId] ?? ''} aria-label={T('Counted {name}', { name: p.name })}
                      onChange={(e) => typed(l.productId, e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); next(i); } }} />
                  : qtyFmt(l.countedQty ?? 0)}</td>
                <td className={cx('num', d ? (d < 0 ? 'bad' : 'good') : '')}>{d == null ? '' : Math.abs(d) < 0.0005 ? '✓' : (d > 0 ? '+' : '') + qtyFmt(d)}</td>
              </tr>
            );
          })}</tbody>
        </table>
        {!lines.length && <Empty title={c.lines.length ? 'Nothing matches' : 'This sheet is empty'} hint={c.lines.length ? 'Clear the search or show all.' : 'Add the items you find with the box above.'} />}</div>
        <div className="muted" style={{ fontSize: 12 }}>{T('Tip: type a number and press Enter to go to the next item. A blank box means not counted: that item is left as it is.')}</div>
      </div>
    </Modal>
  );
}
