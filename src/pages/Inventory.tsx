// Inventory, the easy version: three everyday actions, status cards that filter the list, a warehouse switch, pictures,
// and an item card behind every row. Every change is still a movement in the ledger with its journal (src/domain/inventory.ts).
import { useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { AlertTriangle, ArrowLeftRight, Boxes, CalendarClock, ClipboardCheck, PackageX, SlidersHorizontal, Truck, TrendingDown, Wallet } from 'lucide-react';
import { useDB } from '../domain/store';
import { bkey, closeTransferShort, inTransitValue, lotsFor, receiveTransfer, reconcileStock, reservedMap, stockValue } from '../domain/inventory';
import type { ID } from '../domain/types';
import { Badge, Banner, Button, Card, DataTable, Empty, Kpi, Modal, NumInput, PageHead, Seg, Select, Tabs, useConfirm, useHas, useRun } from '../ui/kit';
import { HBars } from '../ui/charts';
import { cx, dateFmt, dateTimeFmt, daysBetween, money, money0, qtyFmt, r3 } from '../lib/util';
import { StockFilterBar } from '../ui/StockFilterBar';
import { EMPTY_STOCK_FILTERS, activeFilterCount, filterOptions, matchingProducts, type StockFilters } from '../domain/stockFilters';
import { engineText } from '../production/forms';
import { Pic } from '../production/ProductPicker';
import { useT } from '../production/parts';
import { useShopThumbs } from '../shop/thumbs';
import { MOVE_LABEL, MOVE_TONE, STOCK_VIEWS, expiringMap, stockNote, transitMap, viewRows, type StockView } from '../inventory/model';
import { AdjustSheet, MoveSheet } from '../inventory/Sheets';
import { ItemCard, LevelBar, StatusBadge, type ItemAction } from '../inventory/ItemCard';
import { Counts } from '../inventory/Counts';

type Tab = 'stock' | 'movements' | 'transfers' | 'counts' | 'lots' | 'valuation';
const VIEW_ICON: Record<StockView, JSX.Element> = { all: <Boxes size={16} />, low: <TrendingDown size={16} />, out: <PackageX size={16} />, transit: <Truck size={16} />, expiring: <CalendarClock size={16} /> };
type Sheet = ItemAction | { kind: 'count'; productId?: ID; warehouseId?: ID } | { kind: 'move'; productId?: ID; warehouseId?: ID } | null;

export default function Inventory() {
  const db = useDB(), T = useT();
  const [sp, setSp] = useSearchParams();
  const tab = (sp.get('tab') as Tab) || 'stock';
  const view = (STOCK_VIEWS.some((v) => v.id === sp.get('view')) ? sp.get('view') : 'all') as StockView;
  const setView = (v: StockView) => setSp(v === 'all' ? { tab: 'stock' } : { tab: 'stock', view: v });
  const canCreate = useHas('inventory:create'), canCost = useHas('finance:cost'), canCount = useHas('inventory:edit');
  const [flt, setFlt] = useState<StockFilters>(EMPTY_STOCK_FILTERS);
  const [sheet, setSheet] = useState<Sheet>(null);
  const [card, setCard] = useState<ID | null>(null);
  const thumbs = useShopThumbs(tab === 'stock');
  const reserved = useMemo(() => reservedMap(db), [db.orders]); // eslint-disable-line react-hooks/exhaustive-deps
  const transit = useMemo(() => transitMap(db), [db.transfers]); // eslint-disable-line react-hooks/exhaustive-deps
  const expiring = useMemo(() => expiringMap(db, new Date()), [db.movements]); // eslint-disable-line react-hooks/exhaustive-deps
  const all = useMemo(() => Object.fromEntries(STOCK_VIEWS.map((v) => [v.id, viewRows(db, flt, reserved, v.id, transit, expiring)])) as Record<StockView, ReturnType<typeof viewRows>>,
    [db.balances, db.products, db.warehouses, reserved, transit, expiring, flt]); // eslint-disable-line react-hooks/exhaustive-deps
  const rows = all[view];
  const fOptions = useMemo(() => filterOptions(db), [db.products]); // eslint-disable-line react-hooks/exhaustive-deps
  const stockedProducts = useMemo(() => db.products.filter((p) => p.kind !== 'menu').length, [db.products]);
  const recon = useMemo(() => reconcileStock(db), [db.movements, db.balances]); // eslint-disable-line react-hooks/exhaustive-deps
  const openTransfers = db.transfers.filter((t) => t.status === 'in_transit' || t.status === 'partial').length;
  const openCounts = db.counts.filter((c) => c.status === 'open').length;
  const act = (a: ItemAction) => setSheet(a);

  return (
    <>
      <PageHead title="Inventory & warehouses" desc="See what you have, adjust it, move it between warehouses and count it."
        actions={<>
          {canCreate && <Button onClick={() => setSheet({ kind: 'count' })} data-testid="act-adjust"><SlidersHorizontal size={15} />{' '}{T('Adjust stock')}</Button>}
          {canCreate && <Button onClick={() => setSheet({ kind: 'move' })} data-testid="act-move"><ArrowLeftRight size={15} />{' '}{T('Move stock')}</Button>}
          {canCount && <Button variant="primary" onClick={() => setSp({ tab: 'counts' })} data-testid="act-count"><ClipboardCheck size={15} />{' '}{T('Count stock')}{openCounts ? ` (${openCounts})` : ''}</Button>}
        </>} />
      {recon.diffs.length > 0 && <Banner tone="bad"><AlertTriangle size={15} />{' '}{T('{n} stock balances do not match their movements. Open Value & check and tell the person who looks after the system.', { n: recon.diffs.length })}</Banner>}
      <Tabs value={tab} onChange={(t) => setSp({ tab: t })} tabs={[{ v: 'stock', label: 'Stock' }, { v: 'movements', label: 'History' }, { v: 'transfers', label: 'Moves', count: openTransfers || '' }, { v: 'counts', label: 'Stock counts', count: openCounts || '' }, { v: 'lots', label: 'Lots & expiry' }, { v: 'valuation', label: 'Value & check' }]} />

      {tab === 'stock' && (
        <>
          <div className="grid inv-cards mb16" role="group" aria-label={T('Filter by summary card')} data-testid="inv-cards">
            {STOCK_VIEWS.map((v) => {
              const n = matchingProducts(all[v.id]);
              return <Kpi key={v.id} label={v.label} icon={VIEW_ICON[v.id]} value={n} active={view === v.id} onClick={() => setView(v.id)}
                tone={v.id === 'low' || v.id === 'out' || v.id === 'expiring' ? (n ? 'bad' : 'good') : undefined}
                sub={v.id === 'all' ? T('{r} stock rows', { r: all.all.length }) : v.id === 'expiring' ? T('within {d} days or expired', { d: 7 }) : v.id === 'transit' ? T('sent, not received yet') : v.id === 'low' ? T('below the minimum') : T('nothing left')} />;
            })}
            {canCost && <Kpi label="Stock value" icon={<Wallet size={16} />} value={money0(stockValue(db))} sub={T('+ {v} on the way', { v: money0(inTransitValue(db)) })} />}
          </div>
          {db.warehouses.length > 1 && <div className="inv-wh mb8" data-testid="inv-wh"><Seg label={T('Warehouse')} value={flt.warehouse || 'all'} onChange={(w) => setFlt((f) => ({ ...f, warehouse: w === 'all' ? '' : w }))} options={[{ v: 'all', label: T('All warehouses') }, ...db.warehouses.map((w) => ({ v: w.id, label: w.name }))]} /></div>}
          <Card flush>
            <StockFilterBar f={flt} onChange={(patch) => setFlt((cur) => ({ ...cur, ...patch }))} onClear={() => setFlt(EMPTY_STOCK_FILTERS)} warehouses={db.warehouses} options={fOptions} products={matchingProducts(rows)} totalProducts={stockedProducts} rows={rows.length} folded />
            <DataTable rows={rows} rowKey={(r) => r.p.id + (r.w?.id ?? '-')} pageSize={16} resetKey={view}
              empty={<Empty title={view === 'all' ? 'No items match these filters' : 'Nothing here right now'} hint={view === 'all' ? 'Try removing a filter or searching with fewer words.' : 'Good news, or try All items.'} action={activeFilterCount(flt) > 0 ? <Button onClick={() => setFlt(EMPTY_STOCK_FILTERS)}>{T('Clear filters')}</Button> : view !== 'all' ? <Button onClick={() => setView('all')}>{T('All items')}</Button> : undefined} />}
              cols={[
                { key: 'p', header: 'Item', sort: (r) => r.p.name, render: (r) => (
                  <button type="button" className="inv-item linkish" onClick={() => setCard(r.p.id)} data-testid="inv-item">
                    <Pic p={r.p} url={thumbs[r.p.sku]} size={40} />
                    <span><b>{r.p.name}</b>{!r.p.active && <> <Badge tone="warn">{T('Inactive')}</Badge></>}<span className="sub mono">{r.p.sku}{r.p.brand ? ` · ${r.p.brand}` : ''}</span><span className="inv-sm-only"><StatusBadge qty={r.qty} min={r.min} /></span></span>
                  </button>) },
                { key: 'w', header: 'Warehouse', hideSm: true, sort: (r) => r.w?.name ?? '', render: (r) => r.w?.name ?? '–' },
                { key: 'q', header: 'On hand', num: true, sort: (r) => r.qty, render: (r) => <span className="inv-qty-cell"><span><b className={cx(r.qty <= 0 && 'bad')}>{qtyFmt(r.qty)}</b> {r.p.unit}</span><LevelBar qty={r.qty} min={r.min} max={r.max} /></span> },
                { key: 'a', header: 'Available', num: true, hideSm: true, render: (r) => qtyFmt(r3(r.qty - r.res)) },
                ...(view === 'transit' ? [{ key: 't', header: 'On the way', num: true, render: (r: (typeof rows)[number]) => <b>{qtyFmt(r.w ? transit[bkey(r.w.id, r.p.id)] ?? 0 : 0)}</b> }] : []),
                ...(view === 'expiring' ? [{ key: 'e', header: 'Expires', render: (r: (typeof rows)[number]) => { const e = r.w ? expiring[bkey(r.w.id, r.p.id)] : undefined; return e ? <Badge tone={e.slice(0, 10) < new Date().toISOString().slice(0, 10) ? 'bad' : 'warn'}>{dateFmt(e)}</Badge> : '–'; } }] : []),
                ...(canCost ? [{ key: 'v', header: 'Value', num: true, hideSm: true, sort: (r: { value: number }) => r.value, render: (r: { value: number }) => money(r.value) }] : []),
                { key: 's', header: 'Status', hideSm: true, sort: (r) => (r.qty <= 0 ? 0 : r.min != null && r.qty < r.min ? 1 : 2), render: (r) => <StatusBadge qty={r.qty} min={r.min} /> },
                ...(canCreate ? [{ key: 'x', header: '', render: (r: (typeof rows)[number]) => (
                  <div className="row gap-4 inv-row-acts">
                    <Button size="sm" onClick={() => act({ kind: 'count', productId: r.p.id, warehouseId: r.w?.id })} aria-label={T('Adjust {name}', { name: r.p.name })}><SlidersHorizontal size={13} /><span className="inv-act-txt">{' '}{T('Adjust')}</span></Button>
                    {db.warehouses.length > 1 && r.qty > 0 && <Button size="sm" onClick={() => act({ kind: 'move', productId: r.p.id, warehouseId: r.w?.id })} aria-label={T('Move {name}', { name: r.p.name })}><ArrowLeftRight size={13} /><span className="inv-act-txt">{' '}{T('Move')}</span></Button>}
                  </div>) }] : []),
              ]} />
          </Card>
          <div className="muted mt8" style={{ fontSize: 12.5 }}>{T('Goods from a supplier are received in')}{' '}<Link to="/purchasing?tab=orders">{T('Purchasing')}</Link>.</div>
        </>
      )}
      {tab === 'movements' && <Movements />}
      {tab === 'transfers' && <Transfers onNew={canCreate ? () => setSheet({ kind: 'move' }) : undefined} />}
      {tab === 'counts' && <Counts />}
      {tab === 'lots' && <Lots />}
      {tab === 'valuation' && (
        <div className="grid g2">
          <Card title="Value by warehouse"><HBars items={db.warehouses.map((w) => ({ label: w.name, value: stockValue(db, w.id) }))} fmt={money0} /></Card>
          <Card title="Ledger ↔ balance reconciliation">
            {recon.diffs.length === 0 ? <Banner tone="good">{T('All {n} balances equal the sum of their movements (quantity and value).', { n: recon.checked })}</Banner> : <Banner tone="bad">{T('{n} differences found.', { n: recon.diffs.length })}</Banner>}
            <div className="muted mt8" style={{ fontSize: 13 }}>{T('Costing method: weighted average per product and warehouse. Moves carry their cost; production output absorbs materials, labour and overhead; waste is an expense.')}</div>
          </Card>
        </div>
      )}
      {card && <ItemCard productId={card} thumb={thumbs[db.products.find((p) => p.id === card)?.sku ?? '']} onClose={() => setCard(null)} onAction={act} />}
      {sheet && sheet.kind !== 'move' && <AdjustSheet productId={sheet.productId} warehouseId={sheet.warehouseId} mode={sheet.kind} onClose={() => setSheet(null)} />}
      {sheet && sheet.kind === 'move' && <MoveSheet productId={sheet.productId} fromWh={sheet.warehouseId} onClose={() => setSheet(null)} />}
    </>
  );
}

function Movements() {
  const db = useDB(), T = useT();
  const [type, setType] = useState('');
  const [pid, setPid] = useState('');
  const canCost = useHas('finance:cost');
  const rows = useMemo(() => db.movements.filter((m) => (!type || m.type === type) && (!pid || m.productId === pid)).slice().reverse(), [db.movements, type, pid]);
  // a production movement names its order: by number, so that it can be searched and followed
  const orderNo = (m: (typeof rows)[number]) => (m.refType === 'production' ? db.productionOrders.find((o) => o.id === m.refId)?.no : undefined);
  const who = (id: ID) => db.users.find((u) => u.id === id)?.name ?? '';
  const types = Array.from(new Set(db.movements.map((m) => m.type)));
  const prod = (id: ID) => db.products.find((p) => p.id === id);
  return (
    <Card flush>
      <DataTable rows={rows} rowKey={(m) => m.id} pageSize={16} search={(m) => `${prod(m.productId)?.name ?? ''} ${prod(m.productId)?.sku ?? ''} ${orderNo(m) ?? ''} ${m.refType} ${T(MOVE_LABEL[m.type])} ${m.note ?? ''} ${who(m.userId)}`}
        toolbar={<><Select sm style={{ width: 'auto' }} value={pid} onChange={(e) => setPid(e.target.value)} aria-label={T('Item')}><option value="">{T('All products')}</option>{db.products.filter((p) => p.kind !== 'menu').map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</Select><Select sm style={{ width: 'auto' }} value={type} onChange={(e) => setType(e.target.value)} aria-label={T('What happened')}><option value="">{T('Everything')}</option>{types.map((t) => <option key={t} value={t}>{T(MOVE_LABEL[t])}</option>)}</Select></>}
        cols={[
          { key: 'd', header: 'Time', render: (m) => dateTimeFmt(m.ts) },
          { key: 'p', header: 'Item', render: (m) => <><b>{prod(m.productId)?.name}</b><div className="sub">{db.warehouses.find((w) => w.id === m.warehouseId)?.name}</div></> },
          { key: 't', header: 'What happened', render: (m) => <Badge tone={MOVE_TONE[m.type]}>{T(MOVE_LABEL[m.type])}</Badge> },
          { key: 'q', header: 'Qty', num: true, render: (m) => <b className={m.qty > 0 ? 'good' : 'bad'}>{m.qty > 0 ? '+' : ''}{qtyFmt(m.qty)} {prod(m.productId)?.unit ?? ''}</b> },
          ...(canCost ? [{ key: 'v', header: 'Value', num: true, render: (m: { value: number }) => money(m.value) }] : []),
          { key: 'r', header: 'Reference', hideSm: true, render: (m) => <span className="muted">{orderNo(m) ? <b>{orderNo(m)}</b> : null} {m.note ? stockNote(T, m.note, engineText) : ''}{m.lot ? <> · {T('lot {lot}', { lot: m.lot })}</> : ''}</span> },
          { key: 'u', header: 'By', hideSm: true, render: (m) => who(m.userId) },
        ]} />
    </Card>
  );
}

const TRANSFER_STATUS: Record<string, string> = { in_transit: 'On the way', partial: 'Partly received', received: 'Received', closed_short: 'Closed short' };

function Transfers({ onNew }: { onNew?: () => void }) {
  const db = useDB(), run = useRun(), confirm = useConfirm(), T = useT();
  const canEdit = useHas('inventory:edit');
  const [recv, setRecv] = useState<ID | null>(null);
  const wName = (id: ID) => db.warehouses.find((w) => w.id === id)?.name ?? id;
  return (
    <Card flush>
      <DataTable rows={[...db.transfers].reverse()} rowKey={(t) => t.id} pageSize={10}
        toolbar={onNew && <Button size="sm" variant="primary" onClick={onNew}><ArrowLeftRight size={14} />{' '}{T('Move stock')}</Button>}
        empty={<Empty icon={<Truck size={22} />} title="No moves yet" hint="Move stock between warehouses: in one step when it has arrived, or with an On the way stage." />}
        cols={[
          { key: 'no', header: 'Move', render: (t) => <><b>{t.no}</b><div className="sub">{dateTimeFmt(t.createdAt)}</div></> },
          { key: 'r', header: 'Route', render: (t) => <>{wName(t.fromWh)} → {wName(t.toWh)}</> },
          { key: 'l', header: 'Items', render: (t) => t.lines.map((l) => `${qtyFmt(l.receivedQty)}/${qtyFmt(l.qty)} ${db.products.find((p) => p.id === l.productId)?.name}`).slice(0, 2).join(', ') + (t.lines.length > 2 ? ` +${t.lines.length - 2}` : '') },
          { key: 's', header: 'Status', render: (t) => <Badge tone={t.status === 'received' ? 'good' : t.status === 'closed_short' ? 'bad' : 'warn'} dot>{T(TRANSFER_STATUS[t.status] ?? t.status)}</Badge> },
          { key: 'a', header: '', render: (t) => (t.status === 'in_transit' || t.status === 'partial') && canEdit ? <div className="row gap-4"><Button size="sm" variant="primary" onClick={() => setRecv(t.id)}>{T('Receive')}</Button><Button size="sm" variant="ghost" onClick={async () => { const x = await confirm({ title: 'Close short?', body: 'Remaining quantities are written off as inventory loss.', reason: true, danger: true, confirmLabel: 'Close short' }); if (x.ok) run((d, c) => closeTransferShort(d, c, t.id, x.reason), { ok: T('Closed short — loss posted') }); }}>{T('Close short')}</Button></div> : null },
        ]} />
      {recv && <ReceiveTransfer id={recv} onClose={() => setRecv(null)} />}
    </Card>
  );
}
function ReceiveTransfer({ id, onClose }: { id: ID; onClose: () => void }) {
  const db = useDB(), run = useRun(), T = useT();
  const t = db.transfers.find((x) => x.id === id)!;
  const [q, setQ] = useState<Record<ID, number>>(() => Object.fromEntries(t.lines.map((l) => [l.productId, r3(l.qty - l.receivedQty - (l.shortClosed || 0))])));
  return (
    <Modal title={T('Receive {no}', { no: t.no })} onClose={onClose} footer={<><Button onClick={onClose}>{T('Cancel')}</Button><Button variant="primary" onClick={() => run((d, c) => receiveTransfer(d, c, id, Object.entries(q).map(([productId, qty]) => ({ productId, qty }))), { ok: T('Stock received'), perm: 'inventory:edit', onOk: onClose })}>{T('Confirm receipt')}</Button></>}>
      <div className="muted mb8">{T('Enter what actually arrived. A partial receipt leaves the rest in transit.')}</div>
      <table className="t compact"><thead><tr><th>{T('Item')}</th><th className="num">{T('Sent')}</th><th className="num">{T('Outstanding')}</th><th className="num">{T('Receive now')}</th></tr></thead>
        <tbody>{t.lines.map((l) => { const out = r3(l.qty - l.receivedQty - (l.shortClosed || 0)); const p = db.products.find((x) => x.id === l.productId)!; return <tr key={l.productId}><td>{p.name}</td><td className="num">{qtyFmt(l.qty)}</td><td className="num">{qtyFmt(out)}</td><td className="num"><NumInput style={{ width: 90 }} value={q[l.productId] ?? 0} disabled={out <= 0} aria-label={T('Receive now')} onChange={(n) => setQ({ ...q, [l.productId]: Math.min(out, Math.max(0, n || 0)) })} /> {p.unit}</td></tr>; })}</tbody></table>
    </Modal>
  );
}

function Lots() {
  const db = useDB(), T = useT();
  const lots = useMemo(() => lotsFor(db), [db.movements]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <Card flush title="Lots & expiry (first-expired-first-out)" sub="Derived from receipts with a lot number; consumption is allocated to the earliest expiry first.">
      <DataTable rows={lots} rowKey={(l) => l.productId + l.warehouseId + l.lot} pageSize={14} empty={<Empty title="No lot-tracked stock" />}
        cols={[
          { key: 'p', header: 'Item', render: (l) => <b>{db.products.find((p) => p.id === l.productId)?.name}</b> }, { key: 'w', header: 'Warehouse', render: (l) => db.warehouses.find((w) => w.id === l.warehouseId)?.name }, { key: 'l', header: 'Lot', render: (l) => <span className="mono">{l.lot}</span> },
          { key: 'e', header: 'Expiry', render: (l) => (l.expiry ? dateFmt(l.expiry) : '–') }, { key: 'r', header: 'Remaining', num: true, render: (l) => qtyFmt(l.remaining) },
          { key: 's', header: '', render: (l) => { if (!l.expiry) return null; const d = daysBetween(new Date(), l.expiry); return d < 0 ? <Badge tone="bad">{T('expired')}</Badge> : d <= 5 ? <Badge tone="warn">{T('{n} days left', { n: d })}</Badge> : <Badge tone="good">{T('{n} days', { n: d })}</Badge>; } },
        ]} />
    </Card>
  );
}
