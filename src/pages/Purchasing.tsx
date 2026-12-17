import { useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Eye, Pencil, Plus, Printer, Send, Truck, Undo2 } from 'lucide-react';
import { toast, useDB, useLang, useStore } from '../domain/store';
import { bankUnsent, syncBank } from '../finance/bankSync';
import { apOpen, approvePO, cancelPO, closePO, createPO, lineNet, paySupplier, poTotal, priceHistory, receiveGoods, returnToSupplier, reverseGoodsReceipt, supplierDeposit, updatePO, voidSupplierPayment } from '../domain/purchasing';
import { saveSupplier } from '../domain/master';
import { globalAvgCost, bkey } from '../domain/inventory';
import { Badge, Banner, Button, Card, DataTable, Drawer, Empty, Field, Input, Kpi, Modal, NumInput, PageHead, Select, Tabs, Textarea, useConfirm, useHas, useRun, Check, Tx } from '../ui/kit';
import { usePrintDoc } from '../ui/shared';
import { addDays, dateFmt, dateTimeFmt, daysBetween, money, money0, qtyFmt, r2 } from '../lib/util';
import type { DB, ID, PurchaseOrder, Supplier } from '../domain/types';
import { t as tl } from '../lib/i18n';
import { PayFromPicker, useMoneyAccounts, type PayChoice } from '../finance/moneyUi';
import { moneyRows } from '../finance/moneyMap';
import { purchaseVatRate, roleCode } from '../domain/accounting';
import { DateInput } from '../ui/DateInput';

type Tab = 'orders' | 'suppliers' | 'payables' | 'returns';
const newKey = () => (typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : 'k' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10));
/** where goods are delivered by default: the central warehouse, else the first one (never a fixed id that this book may not have) */
const defaultWarehouse = (db: DB) => (db.warehouses.find((w) => w.kind === 'central') ?? db.warehouses[0])?.id ?? '';
const PO_TONE: Record<PurchaseOrder['status'], 'good' | 'warn' | 'bad' | 'info' | ''> = { draft: '', sent: 'info', partial: 'warn', received: 'good', closed: '', cancelled: 'bad' };

export default function Purchasing() {
  const db = useDB();
  const [sp, setSp] = useSearchParams();
  const tab = (sp.get('tab') as Tab) || 'orders';
  const canCreate = useHas('purchasing:create');
  const canCost = useHas('finance:cost');
  const [newPO, setNewPO] = useState(false);
  const open = db.apInvoices.filter((i) => apOpen(i) > 0.004);
  const overdue = open.filter((i) => daysBetween(i.dueDate, new Date()) > 0);
  return (
    <>
      <PageHead title="Purchasing & suppliers" desc="Purchase orders → partial goods receipts (with landed cost) → supplier invoices → payments, deposits and returns. Receipts feed inventory and the BOM costs."
        actions={canCreate && <Button variant="primary" onClick={() => setNewPO(true)}><Plus size={15} />{' '}<Tx>New purchase order</Tx></Button>} />
      <div className="grid g4 mb16">
        <Kpi label="Open POs" value={db.purchaseOrders.filter((p) => ['sent', 'partial', 'draft'].includes(p.status)).length} sub={<Tx vars={{ n: db.purchaseOrders.length }}>{'{n} total'}</Tx>} />
        <Kpi label="Payables" value={money0(open.reduce((s, i) => s + apOpen(i), 0))} sub={<Tx vars={{ n: open.length }}>{'{n} open invoices'}</Tx>} />
        <Kpi label="Overdue" value={money0(overdue.reduce((s, i) => s + apOpen(i), 0))} tone={overdue.length ? 'bad' : 'good'} sub={<Tx vars={{ n: overdue.length }}>{'{n} invoices past due'}</Tx>} />
        <Kpi label="Supplier deposits" value={money0(db.suppliers.reduce((s, x) => s + supplierDeposit(db, x.id), 0))} sub="prepayments held" />
      </div>
      <Tabs value={tab} onChange={(t) => setSp({ tab: t })} tabs={[{ v: 'orders', label: 'Purchase orders' }, { v: 'suppliers', label: 'Suppliers', count: db.suppliers.length }, { v: 'payables', label: 'Payables', count: open.length || '' }, { v: 'returns', label: 'Returns' }]} />
      {tab === 'orders' && <Orders canCost={canCost} />}
      {tab === 'suppliers' && <Suppliers />}
      {tab === 'payables' && <Payables />}
      {tab === 'returns' && <Returns />}
      {newPO && <POModal onClose={() => setNewPO(false)} onGoSuppliers={() => { setNewPO(false); setSp({ tab: 'suppliers' }); }} />}
    </>
  );
}

function NoSuppliers({ onGo }: { onGo?: () => void }) {
  return (
    <div data-testid="no-suppliers"><Banner tone="warn"><b><Tx>There is no supplier yet.</Tx></b>{' '}<Tx>Add the supplier you buy from first (Suppliers tab), then make the order.</Tx>{onGo && <>{' '}<Button size="sm" onClick={onGo}><Tx>Go to Suppliers</Tx></Button></>}</Banner></div>
  );
}

function Orders({ canCost }: { canCost: boolean }) {
  const lang = useLang();
  const db = useDB();
  const run = useRun();
  const confirm = useConfirm();
  const print = usePrintDoc();
  const canEdit = useHas('purchasing:edit');
  const canCreate = useHas('purchasing:create');
  const [recv, setRecv] = useState<ID | null>(null);
  const [edit, setEdit] = useState<PurchaseOrder | null>(null);
  const [detail, setDetail] = useState<ID | null>(null);
  return (
    <Card flush>
      <DataTable rows={[...db.purchaseOrders].reverse()} rowKey={(p) => p.id} pageSize={12} search={(p) => p.no + (db.suppliers.find((s) => s.id === p.supplierId)?.name ?? '')}
        empty={<Empty title="No purchase orders yet" hint="Press “New purchase order” to order from a supplier." />}
        cols={[
          { key: 'no', header: 'PO', sort: (p) => p.no, render: (p) => <><b>{p.no}</b><div className="sub">{dateTimeFmt(p.createdAt)}</div></> },
          { key: 's', header: 'Supplier', render: (p) => db.suppliers.find((s) => s.id === p.supplierId)?.name },
          { key: 'w', header: 'Deliver to', hideSm: true, render: (p) => db.warehouses.find((w) => w.id === p.warehouseId)?.name },
          { key: 'l', header: 'Received', render: (p) => { const got = p.lines.reduce((s, l) => s + l.receivedQty, 0), all = p.lines.reduce((s, l) => s + l.qty, 0); return <>{got > 0 && all > 0 ? `${Math.round((got / all) * 100)}%` : '0%'}<div className="sub">{p.lines.length}{' '}<Tx>line(s)</Tx></div></>; } },
          ...(canCost ? [{ key: 't', header: 'Total (ex VAT)', num: true, render: (p: PurchaseOrder) => money(poTotal(p)) }] : []),
          { key: 'st', header: 'Status', render: (p) => <Badge tone={PO_TONE[p.status]} dot><Tx>{p.status}</Tx></Badge> },
          { key: 'a', header: '', render: (p) => (
            <div className="row gap-4 wrap">
              <Button size="sm" variant="ghost" icon title={tl(lang, 'Details')} aria-label={tl(lang, 'Details')} onClick={() => setDetail(p.id)}><Eye size={14} /></Button>
              <Button size="sm" variant="ghost" icon title={tl(lang, 'Print PO')} aria-label={tl(lang, 'Print PO')} onClick={() => print.open('purchase_order', p.id)}><Printer size={14} /></Button>
              {canCreate && p.status === 'draft' && <Button size="sm" onClick={() => setEdit(p)}><Pencil size={13} />{' '}<Tx>Edit</Tx></Button>}
              {canCreate && p.status === 'draft' && <Button size="sm" variant="primary" onClick={() => run((d, c) => approvePO(d, c, p.id), { ok: 'PO approved and sent to the supplier', perm: 'purchasing:create' })}><Send size={13} />{' '}<Tx>Approve & send</Tx></Button>}
              {canEdit && ['sent', 'partial'].includes(p.status) && <Button size="sm" variant="primary" onClick={() => setRecv(p.id)}><Truck size={13} />{' '}<Tx>Receive</Tx></Button>}
              {canEdit && p.status === 'partial' && <Button size="sm" variant="ghost" onClick={async () => { const x = await confirm({ title: `Close ${p.no}?`, body: 'The goods that have not arrived will not be received on this order. What is already received stays.', reason: 'Why is it closed? (for example the supplier cannot deliver the rest)', confirmLabel: 'Close the order' }); if (x.ok) run((d, c) => closePO(d, c, p.id, x.reason), { ok: 'PO closed' }); }}><Tx>Close</Tx></Button>}
              {canEdit && ['draft', 'sent'].includes(p.status) && !p.lines.some((l) => l.receivedQty) && <Button size="sm" variant="ghost" onClick={async () => { const x = await confirm({ title: `Cancel ${p.no}?`, danger: true, reason: 'Reason (optional)', reasonOptional: true, confirmLabel: 'Cancel the order' }); if (x.ok) run((d, c) => cancelPO(d, c, p.id, x.reason), { ok: 'PO cancelled' }); }}><Tx>Cancel</Tx></Button>}
            </div>) },
        ]} />
      {recv && <ReceiveModal id={recv} onClose={() => setRecv(null)} />}
      {edit && <POModal po={edit} onClose={() => setEdit(null)} />}
      {detail && <PODetail id={detail} onClose={() => setDetail(null)} canCost={canCost} />}
      {print.node}
    </Card>
  );
}

/** One order: what was ordered, received and is still to come, every receipt (with its supplier invoice, and a way to reverse a wrong one), and the history of the order. */
function PODetail({ id, onClose, canCost }: { id: ID; onClose: () => void; canCost: boolean }) {
  const db = useDB();
  const run = useRun();
  const confirm = useConfirm();
  const canApprove = useHas('purchasing:approve');
  const po = db.purchaseOrders.find((x) => x.id === id);
  if (!po) return <Drawer title="Order not found" onClose={onClose}><div className="muted"><Tx>This order no longer exists.</Tx></div></Drawer>;
  const sup = db.suppliers.find((s) => s.id === po.supplierId);
  const grns = db.grns.filter((g) => g.poId === po.id);
  const userName = (u?: ID) => db.users.find((x) => x.id === u)?.name ?? u ?? '';
  return (
    <Drawer title={<span className="row gap-6">{po.no} <Badge tone={PO_TONE[po.status]} dot><Tx>{po.status}</Tx></Badge></span>} sub={`${sup?.name ?? ''} · ${db.warehouses.find((w) => w.id === po.warehouseId)?.name ?? ''}`} onClose={onClose}>
      <div className="col gap-16" data-testid="po-detail">
        {po.approvedAt && <div className="muted"><Tx>Approved by</Tx>{' '}<b>{userName(po.approvedBy)}</b>{' · '}{dateTimeFmt(po.approvedAt)}</div>}
        {po.closedReason && <Banner tone="info"><Tx>Reason:</Tx>{' '}{po.closedReason}</Banner>}
        <table className="t compact"><thead><tr><th><Tx>Item</Tx></th><th className="num"><Tx>Ordered</Tx></th><th className="num"><Tx>Received</Tx></th><th className="num"><Tx>Still to come</Tx></th>{canCost && <th className="num"><Tx>Value</Tx></th>}</tr></thead>
          <tbody>{po.lines.map((l) => { const p = db.products.find((x) => x.id === l.productId); return (
            <tr key={l.productId}><td>{p?.name ?? l.productId}<div className="sub">{canCost ? `${money(l.unitCost)}${l.discountPct ? ` −${l.discountPct}%` : ''} / ${p?.unit ?? ''}` : p?.unit}</div></td><td className="num">{qtyFmt(l.qty)}</td><td className="num">{qtyFmt(l.receivedQty)}</td><td className="num">{qtyFmt(Math.max(0, r2(l.qty - l.receivedQty)))}</td>{canCost && <td className="num">{money(lineNet(l))}</td>}</tr>); })}</tbody></table>
        <div>
          <b><Tx>Goods receipts</Tx></b>
          {!grns.length ? <div className="muted"><Tx>Nothing received yet.</Tx></div> : (
            <table className="t compact mt8"><thead><tr><th><Tx>Receipt</Tx></th><th><Tx>Supplier invoice</Tx></th><th className="num"><Tx>Amount</Tx></th><th /></tr></thead>
              <tbody>{grns.map((g) => { const inv = db.apInvoices.find((i) => i.id === g.invoiceId); return (
                <tr key={g.id} data-testid="po-receipt"><td><b>{g.no}</b><div className="sub">{dateTimeFmt(g.ts)}</div></td>
                  <td>{inv?.invoiceNo ?? '–'}<div className="sub">{inv?.no}</div></td><td className="num">{inv ? money(inv.amount) : '–'}</td>
                  <td>{g.reversal ? <Badge tone="bad" dot><Tx>reversed</Tx></Badge>
                    : canApprove && <Button size="sm" variant="ghost" onClick={async () => { const x = await confirm({ title: `Reverse ${g.no}?`, body: 'The goods go back out of stock, the supplier invoice is voided and the entries are reversed. It is refused if the goods were used or sold, or if the invoice has a payment.', reason: 'Why is this receipt wrong?', danger: true, confirmLabel: 'Reverse the receipt' }); if (x.ok) run((d, c) => reverseGoodsReceipt(d, c, g.id, x.reason, newKey()), { ok: 'Goods receipt reversed', perm: 'purchasing:approve' }); }}><Undo2 size={13} />{' '}<Tx>Reverse</Tx></Button>}</td></tr>); })}</tbody></table>)}
        </div>
        <div>
          <b><Tx>History</Tx></b>
          <ul className="col gap-4 mt8" style={{ paddingLeft: 16 }}>{(po.history ?? []).map((h, i) => <li key={i}><span className="muted">{dateTimeFmt(h.ts)}</span>{' '}<Tx>{h.action.replace('_', ' ')}</Tx>{' · '}{userName(h.by)}{h.note ? ` · ${h.note}` : ''}</li>)}
            {!(po.history ?? []).length && <li className="muted"><Tx>No history recorded (an older order).</Tx></li>}</ul>
        </div>
      </div>
    </Drawer>
  );
}

type Line = { productId: ID; qty: number; unitCost: number; discountPct: number };
const blank = (): Line => ({ productId: '', qty: 0, unitCost: 0, discountPct: 0 });

/** New order, or (with `po`) a draft being edited. Any active item can be ordered; the supplier's usual items come first. */
function POModal({ po, onClose, onGoSuppliers }: { po?: PurchaseOrder; onClose: () => void; onGoSuppliers?: () => void }) {
  const lang = useLang();
  const db = useDB();
  const run = useRun();
  const [supplierId, setSupplierId] = useState(po?.supplierId ?? db.suppliers[0]?.id ?? '');
  const [warehouseId, setWarehouseId] = useState(po?.warehouseId ?? defaultWarehouse(db));
  const [note, setNote] = useState(po?.note ?? '');
  const [lines, setLines] = useState<Line[]>(po ? po.lines.map((l) => ({ productId: l.productId, qty: l.qty, unitCost: l.unitCost, discountPct: l.discountPct ?? 0 })) : [blank()]);
  const sup = db.suppliers.find((s) => s.id === supplierId);
  if (!db.suppliers.length || !sup) return <Modal title="New purchase order" onClose={onClose} footer={<Button onClick={onClose}><Tx>Close</Tx></Button>}><NoSuppliers onGo={onGoSuppliers} /></Modal>;
  const usual = db.products.filter((p) => sup.productIds.includes(p.id) && (p.active || lines.some((l) => l.productId === p.id)));
  const others = db.products.filter((p) => !sup.productIds.includes(p.id) && (p.active || lines.some((l) => l.productId === p.id)));
  const taken = (i: number) => new Set(lines.filter((_, k) => k !== i).map((l) => l.productId));
  const lastCost = (pid: ID) => { const h = priceHistory(db, pid); return h.length ? h[h.length - 1].unitCost : db.products.find((p) => p.id === pid)?.stdCost ?? 0; };
  const filled = lines.filter((l) => l.productId && l.qty > 0);
  const total = r2(filled.reduce((s, l) => s + lineNet(l), 0));
  const bad = !warehouseId || !filled.length || filled.some((l) => !(l.unitCost >= 0) || l.discountPct < 0 || l.discountPct > 100);
  const input = () => filled.map((l) => ({ productId: l.productId, qty: l.qty, unitCost: l.unitCost, discountPct: l.discountPct || undefined }));
  const save = (send: boolean) => run((d, c) => {
    if (po) { updatePO(d, c, po.id, { supplierId, warehouseId, lines: input(), note }); if (send) approvePO(d, c, po.id); return po.id; }
    return createPO(d, c, { supplierId, warehouseId, lines: input(), note, send, expectedAt: send ? addDays(new Date(), 3).toISOString() : undefined });
  }, { ok: send ? 'PO approved and sent to the supplier' : po ? 'Draft saved' : 'Saved as draft', perm: 'purchasing:create', onOk: onClose });
  const shown = lines.length && lines[lines.length - 1].productId ? [...lines, blank()] : lines;
  const set = (i: number, patch: Partial<Line>) => setLines((i >= lines.length ? [...lines, blank()] : lines).map((x, k) => (k === i ? { ...x, ...patch } : x)));
  return (
    <Modal title={po ? `Edit ${po.no}` : 'New purchase order'} size="lg" onClose={onClose}
      footer={<><div className="grow muted"><Tx>Total ex VAT:</Tx>{' '}<b data-testid="po-total">{money(total)}</b></div><Button onClick={onClose}><Tx>Cancel</Tx></Button>
        <Button disabled={bad} onClick={() => save(false)}><Tx>Save draft</Tx></Button><Button variant="primary" disabled={bad} onClick={() => save(true)}><Tx>Approve & send</Tx></Button></>}>
      <div className="form-grid">
        <Field label="Supplier"><Select value={supplierId} onChange={(e) => { setSupplierId(e.target.value); if (!po) setLines([blank()]); }} aria-label={tl(lang, 'Supplier')}>{db.suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</Select></Field>
        <Field label="Deliver to"><Select value={warehouseId} onChange={(e) => setWarehouseId(e.target.value)} aria-label={tl(lang, 'Deliver to')}>{!db.warehouses.length && <option value="">{tl(lang, 'No warehouse')}</option>}{db.warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}</Select></Field>
      </div>
      <div className="col mt16">
        <div className="lbl-s"><Tx>Lines — terms:</Tx>{' '}{sup.termsDays}{' '}<Tx>days ·</Tx>{' '}{sup.vatable ? <Tx>{'VAT 7% added at receipt'}</Tx> : <Tx>{'no VAT'}</Tx>}</div>
        {/* order lines as a grid, like the lines of a Business Central document: an empty line always waits at the end (it is never saved) */}
        <div className="lgrid-wrap">
          <table className="lgrid" aria-label={tl(lang, 'Order lines')}>
            <thead><tr><th className="n">#</th><th><Tx>Code</Tx></th><th><Tx>Item</Tx></th><th className="num"><Tx>Qty</Tx></th><th><Tx>Unit</Tx></th><th className="num"><Tx>Unit cost</Tx></th><th className="num"><Tx>Discount %</Tx></th><th className="num"><Tx>Line total</Tx></th><th className="act"><span className="sr-only"><Tx>Actions</Tx></span></th></tr></thead>
            <tbody>
        {shown.map((l, i) => { const p = db.products.find((x) => x.id === l.productId); const used = taken(i); const waiting = i >= lines.length; return (
          <tr key={i} data-testid="po-line" className={waiting ? 'waiting' : undefined}>
            <td className="n">{i + 1}</td>
            <td className="ro mono">{p?.sku ?? ''}</td>
            <td>
              <Select value={l.productId} aria-label={tl(lang, 'Item')} onChange={(e) => set(i, { productId: e.target.value, unitCost: e.target.value ? lastCost(e.target.value) : 0, discountPct: 0 })}>
                <option value="">{tl(lang, 'Select item…')}</option>
                {usual.length > 0 && <optgroup label={tl(lang, 'Usual items of this supplier')}>{usual.filter((x) => !used.has(x.id)).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</optgroup>}
                <optgroup label={tl(lang, usual.length ? 'All other items' : 'All items')}>{others.filter((x) => !used.has(x.id)).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</optgroup>
              </Select>
            </td>
            <td><NumInput className="num" placeholder={tl(lang, 'Qty')} aria-label={tl(lang, 'Qty')} value={l.qty || ''} onChange={(n) => set(i, { qty: n || 0 })} /></td><td className="ro">{p?.unit}</td>
            <td><NumInput className="num" placeholder={tl(lang, 'Unit cost')} aria-label={tl(lang, 'Unit cost')} value={l.unitCost || ''} onChange={(n) => set(i, { unitCost: n || 0 })} /></td>
            <td><NumInput className="num" placeholder="%" aria-label={tl(lang, 'Discount %')} value={l.discountPct || ''} onChange={(n) => set(i, { discountPct: Math.min(100, Math.max(0, n || 0)) })} /></td>
            <td className="ro num">{l.productId ? money(lineNet(l)) : ''}</td>
            <td className="act">{!waiting && <Button icon variant="ghost" aria-label={tl(lang, 'Remove line')} onClick={() => setLines(lines.length > 1 ? lines.filter((_, k) => k !== i) : [blank()])}>×</Button>}</td>
          </tr>); })}
            </tbody>
          </table>
        </div>
        <div><Button size="sm" onClick={() => setLines(lines.length && !lines[lines.length - 1].productId ? lines : [...lines, blank()])}><Plus size={14} />{' '}<Tx>Add line</Tx></Button></div>
        <Field label="Note"><Textarea style={{ minHeight: 50 }} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
      </div>
    </Modal>
  );
}

function ReceiveModal({ id, onClose }: { id: ID; onClose: () => void }) {
  const lang = useLang();
  const db = useDB();
  const run = useRun();
  const canPay = useHas('purchasing:approve');
  const po = db.purchaseOrders.find((p) => p.id === id)!;
  const key = useRef(newKey());                                                    // one request key per opened form: a double click or a retry is one receipt
  const [q, setQ] = useState<Record<ID, number>>(() => Object.fromEntries(po.lines.map((l) => [l.productId, r2(l.qty - l.receivedQty)])));
  const [lot, setLot] = useState<Record<ID, { lot: string; expiry: string }>>({});
  const [freight, setFreight] = useState(0);
  const [handling, setHandling] = useState(0);
  const [inv, setInv] = useState('');
  const [payNow, setPayNow] = useState(false);
  const [pay, setPay] = useState<PayChoice>({ method: 'transfer' });
  const sup = db.suppliers.find((s) => s.id === po.supplierId);
  const goods = po.lines.reduce((s, l) => s + lineNet(l, q[l.productId] || 0), 0);
  const any = po.lines.some((l) => (q[l.productId] || 0) > 0);
  const post = () => run((d, c) => {
    const gid = receiveGoods(d, c, { poId: id, lines: po.lines.map((l) => ({ productId: l.productId, qty: q[l.productId] || 0, lot: lot[l.productId]?.lot || undefined, expiry: lot[l.productId]?.expiry ? new Date(lot[l.productId].expiry).toISOString() : undefined })), freight, handling, invoiceNo: inv, key: key.current });
    // paid at once: the invoice of this receipt is paid in the same transaction (receive and pay, or neither)
    if (payNow) { const g = d.grns.find((x) => x.id === gid)!, i = d.apInvoices.find((x) => x.id === g.invoiceId)!; paySupplier(d, c, { supplierId: po.supplierId, amount: apOpen(i), method: pay.method, payFrom: pay.from, allocations: [{ invoiceId: i.id, amount: apOpen(i) }] }); }
    return gid;
  }, { ok: payNow ? 'Goods received and paid — stock, payable and cost updated' : 'Goods received — stock, payable and cost updated', perm: 'purchasing:edit', onOk: () => { onClose(); if (payNow) sendBank(); } });
  return (
    <Modal title={`Receive goods — ${po.no}`} size="lg" onClose={onClose} footer={<><Button onClick={onClose}><Tx>Cancel</Tx></Button><Button variant="primary" disabled={!any} onClick={post}><Tx>Post receipt</Tx></Button></>}>
      <div className="muted mb8"><Tx>Receive part of an order if only some goods arrived — the PO stays open for the rest.</Tx></div>
      <table className="t compact"><thead><tr><th><Tx>Item</Tx></th><th className="num"><Tx>Ordered</Tx></th><th className="num"><Tx>Received</Tx></th><th className="num"><Tx>Receive now</Tx></th><th><Tx>Lot / expiry</Tx></th></tr></thead>
        <tbody>{po.lines.map((l) => { const p = db.products.find((x) => x.id === l.productId)!; const out = r2(l.qty - l.receivedQty); return (
          <tr key={l.productId}><td>{p.name}<div className="sub">{money(l.unitCost)}{l.discountPct ? ` −${l.discountPct}%` : ''} / {p.unit}</div></td><td className="num">{qtyFmt(l.qty)}</td><td className="num">{qtyFmt(l.receivedQty)}</td>
            <td className="num"><NumInput style={{ width: 90 }} value={q[l.productId] ?? 0} disabled={out <= 0} aria-label={`${tl(lang, 'Receive now')} ${p.name}`} onChange={(n) => setQ({ ...q, [l.productId]: Math.min(out, Math.max(0, n || 0)) })} /></td>
            <td>{p.trackLot ? <div className="row gap-4"><Input sm style={{ width: 100 }} placeholder={tl(lang, 'Lot')} value={lot[l.productId]?.lot ?? ''} onChange={(e) => setLot({ ...lot, [l.productId]: { lot: e.target.value, expiry: lot[l.productId]?.expiry ?? '' } })} /><DateInput sm style={{ width: 140 }} value={lot[l.productId]?.expiry ?? ''} onChange={(v) => setLot({ ...lot, [l.productId]: { lot: lot[l.productId]?.lot ?? '', expiry: v } })} /></div> : <span className="muted">–</span>}</td></tr>); })}</tbody></table>
      <div className="form-grid mt16">
        <Field label="Supplier invoice no." hint="The same number cannot be recorded twice for one supplier. Left empty, one is made up."><Input value={inv} onChange={(e) => setInv(e.target.value)} /></Field><div />
        <Field label="Freight (landed cost)" hint="Allocated across the received lines by value"><NumInput value={freight || ''} onChange={(n) => setFreight(Math.max(0, n || 0))} /></Field>
        <Field label="Handling / duties"><NumInput value={handling || ''} onChange={(n) => setHandling(Math.max(0, n || 0))} /></Field>
      </div>
      <div className="muted mt8"><Tx>Goods value</Tx>{' '}{money(goods)}{' '}<Tx>+ landed</Tx>{' '}{money(freight + handling)}</div>
      {canPay && (
        <div className="col gap-8 mt8">
          <Check checked={payNow} onChange={setPayNow}><Tx>Paid now (the invoice of this receipt is paid at once)</Tx></Check>
          {payNow && <div className="pf-box"><div className="lbl-s mb8">{lang === 'th' ? 'จ่ายจากบัญชี' : 'Pay from'}</div><PayFromPicker db={db} value={pay} onChange={setPay} usual={sup?.payFrom} testId="grn-pay-from" /></div>}
        </div>
      )}
      <PostingPreview db={db} lines={po.lines.filter((l) => (q[l.productId] || 0) > 0).map((l) => ({ productId: l.productId, value: lineNet(l, q[l.productId] || 0) }))} landed={freight + handling} supplierName={sup?.name ?? ''} vatable={!!sup?.vatable} payNow={canPay && payNow} pay={pay} />
    </Modal>
  );
}

/** The supplier's usual bank account / cash wallet: offered first whenever this supplier is paid. */
function UsualPayFrom({ db, value, onChange }: { db: DB; value: Supplier['payFrom']; onChange: (v: Supplier['payFrom']) => void }) {
  const lang = useLang();
  const L = (en: string, th: string) => (lang === 'th' ? th : en);
  const { banks, wallets, failed } = useMoneyAccounts();
  const rows = banks && !failed ? moneyRows(db, banks, wallets) : [];
  if (!rows.length) return null;
  return (
    <Field label={L('Usually paid from', 'บัญชีที่ใช้จ่ายประจำ')} hint={L('Picked for you when you pay this supplier; you can still choose another account.', 'ระบบจะเลือกให้อัตโนมัติเมื่อจ่ายเงินซัพพลายเออร์รายนี้ และยังเปลี่ยนเป็นบัญชีอื่นได้')} full>
      <Select value={value ? `${value.kind}:${value.id}` : ''} onChange={(e) => { const r = rows.find((x) => `${x.kind}:${x.id}` === e.target.value); onChange(r ? { kind: r.kind, id: r.id } : undefined); }} data-testid="supplier-pay-from">
        <option value="">{L('Not set (the first bank account)', 'ยังไม่ระบุ (ใช้บัญชีธนาคารแรก)')}</option>
        {rows.map((r) => <option key={r.kind + r.id} value={`${r.kind}:${r.id}`}>{r.kind === 'bank' ? L('Bank', 'ธนาคาร') : L('Cash', 'เงินสด')} · {r.label}{r.code ? ` · ${r.code}` : ''}</option>)}
      </Select>
    </Field>
  );
}

/** What the receipt (and the payment, when paid now) will post: so the person sees each leg before pressing Post. */
function PostingPreview({ db, lines, landed, supplierName, vatable, payNow, pay }: { db: DB; lines: { productId: ID; value: number }[]; landed: number; supplierName: string; vatable: boolean; payNow: boolean; pay: PayChoice }) {
  const lang = useLang();
  const L = (en: string, th: string) => (lang === 'th' ? th : en);
  const canCost = useHas('finance:cost');
  if (!canCost || !lines.length) return null;
  const goods = lines.reduce((s, l) => s + l.value, 0);
  const byAcct: Record<string, number> = {};
  lines.forEach((l, i) => {
    const p = db.products.find((x) => x.id === l.productId);
    const role = p && (p.kind === 'material' || p.kind === 'packaging') ? 'inv_materials' : 'inv_goods';
    const share = goods > 0 ? (landed * l.value) / goods : i === 0 ? landed : 0;
    byAcct[role] = (byAcct[role] || 0) + l.value + share;
  });
  const vat = vatable ? r2(goods * purchaseVatRate(db, new Date().toISOString())) : 0;
  const total = r2(goods + landed + vat);
  const name = (code?: string) => { const a = code ? db.accounts.find((x) => x.code === code) : undefined; return a ? L(a.name, a.nameTh) : ''; };
  const row = (side: 'dr' | 'cr', code: string | undefined, amount: number, extra?: string) => amount > 0.004 && (
    <tr key={side + code + extra}><td className={side === 'dr' ? '' : 'pp-cr'}><span className="mono">{code ?? '—'}</span> {name(code)}{extra ? <span className="muted"> · {extra}</span> : null}</td><td className="num">{side === 'dr' ? money(amount) : ''}</td><td className="num">{side === 'cr' ? money(amount) : ''}</td></tr>);
  const ap = roleCode(db, 'ap');
  const payCode = pay.from?.code ?? roleCode(db, pay.method === 'cash' ? 'cash' : 'bank');
  return (
    <details className="pp mt16" data-testid="posting-preview">
      <summary><b>{L('How this posts to the ledger', 'การลงบัญชีของรายการนี้')}</b> <span className="muted">· {money(total)}</span></summary>
      <table className="t compact mt8"><thead><tr><th>{L('Account', 'บัญชี')}</th><th className="num">{L('Debit', 'เดบิต')}</th><th className="num">{L('Credit', 'เครดิต')}</th></tr></thead>
        <tbody>
          {Object.entries(byAcct).map(([role, v]) => row('dr', roleCode(db, role), r2(v)))}
          {row('dr', roleCode(db, 'input_vat'), vat)}
          {row('cr', ap, total, supplierName)}
          {payNow && row('dr', ap, total, supplierName)}
          {payNow && row('cr', payCode, total, pay.from?.label ?? L('main account', 'บัญชีหลัก'))}
        </tbody></table>
      <div className="muted" style={{ fontSize: 12 }}>{L('The payable is kept per supplier. VAT shown is the default purchase rate.', 'เจ้าหนี้แยกตามซัพพลายเออร์ ภาษีซื้อคำนวณตามอัตราปกติ')}</div>
    </details>
  );
}

function Suppliers() {
  const db = useDB();
  const canEdit = useHas('purchasing:edit');
  const [edit, setEdit] = useState<Supplier | 'new' | null>(null);
  return (
    <Card flush actions={undefined}>
      <DataTable rows={db.suppliers} rowKey={(s) => s.id} onRow={(s) => canEdit && setEdit(s)} toolbar={canEdit && <Button size="sm" onClick={() => setEdit('new')}><Plus size={14} />{' '}<Tx>New supplier</Tx></Button>}
        empty={<Empty title="No suppliers yet" hint={canEdit ? 'Add the suppliers you buy from.' : 'Ask someone with purchasing access to add them.'} />}
        cols={[
          { key: 'n', header: 'Supplier', render: (s) => <><b>{s.name}</b><div className="sub">{s.contact} · {s.phone}</div></> }, { key: 't', header: 'Terms', num: true, render: (s) => `${s.termsDays} days` },
          { key: 'p', header: 'Supplies', hideSm: true, render: (s) => s.productIds.slice(0, 3).map((id) => db.products.find((p) => p.id === id)?.name).join(', ') + (s.productIds.length > 3 ? ` +${s.productIds.length - 3}` : '') },
          { key: 'o', header: 'Owed', num: true, render: (s) => { const o = db.apInvoices.filter((i) => i.supplierId === s.id).reduce((a, i) => a + apOpen(i), 0); return o > 0 ? money(o) : '–'; } },
          { key: 'r', header: 'Rating', render: (s) => '★'.repeat(s.rating) + '☆'.repeat(5 - s.rating) },
        ]} />
      {edit && <SupplierModal s={edit === 'new' ? null : edit} onClose={() => setEdit(null)} />}
    </Card>
  );
}
function SupplierModal({ s, onClose }: { s: Supplier | null; onClose: () => void }) {
  const lang = useLang();
  const db = useDB();
  const run = useRun();
  const [f, setF] = useState({ name: s?.name ?? '', contact: s?.contact ?? '', phone: s?.phone ?? '', termsDays: s?.termsDays ?? 30, vatable: s?.vatable ?? true, taxId: s?.taxId ?? '' });
  const [usual, setUsual] = useState<Supplier['payFrom']>(s?.payFrom);
  const [items, setItems] = useState<ID[]>(s?.productIds ?? []);
  const [find, setFind] = useState('');
  const shown = db.products.filter((p) => (p.active || items.includes(p.id)) && (!find.trim() || `${p.name} ${p.sku}`.toLowerCase().includes(find.trim().toLowerCase()))).slice(0, 60);
  return (
    <Modal title={s ? 'Edit supplier' : 'New supplier'} onClose={onClose} footer={<><Button onClick={onClose}><Tx>Cancel</Tx></Button><Button variant="primary" disabled={!f.name.trim()} onClick={() => run((d, c) => saveSupplier(d, c, { id: s?.id, ...f, productIds: items, payFrom: usual }), { ok: 'Supplier saved', perm: 'purchasing:edit', onOk: onClose })}><Tx>Save</Tx></Button></>}>
      <div className="form-grid">
        <Field label="Name" full><Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
        <Field label="Contact"><Input value={f.contact} onChange={(e) => setF({ ...f, contact: e.target.value })} /></Field><Field label="Phone"><Input value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} /></Field>
        <Field label="Payment terms (days)"><NumInput value={f.termsDays} onChange={(n) => setF({ ...f, termsDays: n || 0 })} /></Field><Field label="Tax ID"><Input value={f.taxId} onChange={(e) => setF({ ...f, taxId: e.target.value })} /></Field>
        <div className="full"><Check checked={f.vatable} onChange={(v) => setF({ ...f, vatable: v })}><Tx>VAT-registered supplier (input VAT is claimed)</Tx></Check></div>
        <UsualPayFrom db={db} value={usual} onChange={setUsual} />
        <div className="full" data-testid="supplier-items">
          <div className="lbl-s"><Tx>Usual items (offered first on a purchase order; any item can still be ordered)</Tx>{' · '}{items.length}</div>
          <Input placeholder={tl(lang, 'Search items…')} aria-label={tl(lang, 'Search items…')} value={find} onChange={(e) => setFind(e.target.value)} />
          <div className="col gap-4 mt8" style={{ maxHeight: 180, overflow: 'auto' }}>{shown.map((p) => <Check key={p.id} checked={items.includes(p.id)} onChange={(v) => setItems(v ? [...items, p.id] : items.filter((x) => x !== p.id))}>{p.name} <span className="muted">{p.sku}</span></Check>)}
            {!shown.length && <div className="muted"><Tx>No item matches.</Tx></div>}</div>
        </div>
      </div>
    </Modal>
  );
}

function Payables() {
  const db = useDB();
  const run = useRun();
  const confirm = useConfirm();
  const canPay = useHas('purchasing:approve');
  const [pay, setPay] = useState<ID | null>(null);
  const rows = db.apInvoices.slice().reverse();
  const payments = db.supplierPayments.slice().reverse();
  // anything paid from a bank account that has not reached the central bank book yet (offline, an error) is sent again when this opens
  useEffect(() => { if (bankUnsent(db)) sendBank(true); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="col gap-16">
      <Card flush>
        <DataTable rows={rows} rowKey={(i) => i.id} pageSize={12} search={(i) => i.no + i.invoiceNo + (db.suppliers.find((s) => s.id === i.supplierId)?.name ?? '')}
          toolbar={canPay && <Button size="sm" variant="primary" onClick={() => setPay('')}><Tx>Pay supplier</Tx></Button>}
          empty={<Empty title="No supplier invoices yet" hint="An invoice is made for every goods receipt." />}
          cols={[
            { key: 'no', header: 'Invoice', render: (i) => <><b>{i.no}</b><div className="sub mono">{i.invoiceNo}</div></> }, { key: 's', header: 'Supplier', render: (i) => db.suppliers.find((s) => s.id === i.supplierId)?.name },
            { key: 'd', header: 'Due', sort: (i) => i.dueDate, render: (i) => { const late = daysBetween(i.dueDate, new Date()); return <>{dateFmt(i.dueDate)}{apOpen(i) > 0.004 && late > 0 && <div className="sub bad">{late}{' '}<Tx>days overdue</Tx></div>}</>; } },
            { key: 'a', header: 'Amount', num: true, render: (i) => <>{money(i.amount)}{i.landed > 0 && <div className="sub"><Tx>incl. landed</Tx>{' '}{money(i.landed)}</div>}</> }, { key: 'p', header: 'Paid', num: true, render: (i) => money(i.paid) },
            { key: 'o', header: 'Open', num: true, sort: (i) => apOpen(i), render: (i) => <b>{money(apOpen(i))}</b> },
            { key: 'st', header: 'Status', render: (i) => <Badge tone={i.status === 'paid' ? 'good' : i.status === 'partial' ? 'warn' : i.status === 'void' ? 'bad' : 'info'} dot><Tx>{i.status}</Tx></Badge> },
            { key: 'x', header: '', render: (i) => apOpen(i) > 0.004 && canPay ? <Button size="sm" onClick={() => setPay(i.supplierId)}><Tx>Pay</Tx></Button> : null },
          ]} />
        {pay != null && <PayModal supplierId={pay} onClose={() => setPay(null)} />}
      </Card>
      {payments.length > 0 && (
        <Card title="Supplier payments" flush>
          <DataTable rows={payments} rowKey={(p) => p.id} pageSize={8}
            cols={[
              { key: 'no', header: 'Payment', render: (p) => <><b>{p.no}</b><div className="sub">{dateTimeFmt(p.ts)}</div></> }, { key: 's', header: 'Supplier', render: (p) => db.suppliers.find((s) => s.id === p.supplierId)?.name },
              { key: 'm', header: 'Method', render: (p) => <Tx>{p.method}</Tx> }, { key: 'a', header: 'Amount', num: true, render: (p) => money(p.amount) },
              { key: 'st', header: 'Status', render: (p) => (p.reversal ? <Badge tone="bad" dot><Tx>cancelled</Tx></Badge> : <Badge tone="good" dot><Tx>posted</Tx></Badge>) },
              { key: 'bk', header: 'Bank / cash book', render: (p) => <BankState s={p.bank ?? p.cash} cash={!p.bank && !!p.cash} cancelled={!!p.reversal} /> },
              { key: 'x', header: '', render: (p) => !p.reversal && canPay ? <Button size="sm" variant="ghost" onClick={async () => { const x = await confirm({ title: `Cancel ${p.no}?`, body: 'The money is put back on the invoices it paid and the entry is reversed. The payment stays on record.', reason: 'Why is this payment wrong?', danger: true, confirmLabel: 'Cancel the payment' }); if (x.ok) run((d, c) => voidSupplierPayment(d, c, p.id, x.reason, newKey()), { ok: 'Supplier payment cancelled', perm: 'purchasing:approve', onOk: () => sendBank() }); }}><Tx>Cancel</Tx></Button> : p.reversal ? <span className="muted">{p.reversal.reason}</span> : null },
            ]} />
        </Card>
      )}
    </div>
  );
}
/** Sends what waits for the central bank book; says so when something could not be sent (it stays waiting and is sent again later). */
function sendBank(quiet = false) {
  void syncBank().then((r) => {
    const lang = useStore.getState().ui.lang;
    if (r.failed) toast('error', tl(lang, '{n} payment(s) could not be written to the bank book yet. They are sent again when Payables opens, or press Send again.', { n: r.failed }));
    else if (r.done && !quiet) toast('success', tl(lang, 'Written to the bank book'));
  });
}
/** Where a payment from a bank account stands in the central bank book. */
function BankState({ s, cancelled, cash }: { s?: import('../domain/types').BankSync; cancelled: boolean; cash?: boolean }) {
  if (!s) return <span className="muted">–</span>;
  const again = <Button size="sm" variant="ghost" onClick={() => sendBank()} data-testid="bank-send-again"><Tx>Send again</Tx></Button>;
  if (cancelled) {
    if (s.undo === 'done') return <Badge tone="info">{s.state === 'skipped' ? (cash ? <Tx>never in the cash book</Tx> : <Tx>never in the bank book</Tx>) : <Tx>taken back</Tx>}</Badge>;
    return <span className="row gap-4"><Badge tone={s.undo === 'failed' ? 'bad' : 'warn'} dot>{s.undo === 'failed' ? <Tx>not taken back yet</Tx> : <Tx>taking back…</Tx>}</Badge>{s.undo === 'failed' && again}</span>;
  }
  if (s.state === 'done') return <Badge tone="good" dot>{s.txnNo || (cash ? <Tx>in the cash book</Tx> : <Tx>in the bank book</Tx>)}</Badge>;
  return <span className="row gap-4" title={s.error}><Badge tone={s.state === 'failed' ? 'bad' : 'warn'} dot>{s.state === 'failed' ? (cash ? <Tx>not in the cash book yet</Tx> : <Tx>not in the bank book yet</Tx>) : <Tx>sending…</Tx>}</Badge>{s.state === 'failed' && again}</span>;
}
function PayModal({ supplierId, onClose }: { supplierId: ID; onClose: () => void }) {
  const db = useDB();
  const run = useRun();
  const [sid, setSid] = useState(supplierId || db.suppliers[0]?.id || '');
  const open = db.apInvoices.filter((i) => i.supplierId === sid && apOpen(i) > 0.004).sort((a, b) => a.date.localeCompare(b.date));
  const owed = open.reduce((s, i) => s + apOpen(i), 0);
  const dep = supplierDeposit(db, sid);
  const [amount, setAmount] = useState(0);
  const [useDeposit, setUseDeposit] = useState(false);
  const [pay, setPay] = useState<PayChoice>({ method: 'transfer' });
  const sup = db.suppliers.find((s) => s.id === sid);
  if (!db.suppliers.length) return <Modal title="Pay supplier" onClose={onClose} footer={<Button onClick={onClose}><Tx>Close</Tx></Button>}><NoSuppliers /></Modal>;
  return (
    <Modal title="Pay supplier" onClose={onClose} footer={<><Button onClick={onClose}><Tx>Cancel</Tx></Button><Button variant="primary" disabled={!(amount > 0)} onClick={() => run((d, c) => paySupplier(d, c, useDeposit ? { supplierId: sid, amount, method: 'deposit', allocations: 'fifo' } : { supplierId: sid, amount, method: pay.method, payFrom: pay.from, allocations: 'fifo' }), { ok: 'Payment posted', perm: 'purchasing:approve', onOk: () => { onClose(); sendBank(); } })}><Tx>Pay</Tx>{' '}{amount > 0 ? money(amount) : ''}</Button></>}>
      <div className="form-grid">
        <Field label="Supplier"><Select value={sid} onChange={(e) => { setSid(e.target.value); setAmount(0); setPay({ method: 'transfer' }); setUseDeposit(false); }}>{db.suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</Select></Field>
        <Field label="Pay from" full>{useDeposit ? <div className="muted"><Tx>Paid from the supplier deposit held</Tx> ({money(dep)})</div> : <PayFromPicker key={sid} db={db} value={pay} onChange={setPay} usual={sup?.payFrom} testId="pay-from" />}
          {dep > 0 && <div className="mt8"><Check checked={useDeposit} onChange={setUseDeposit}><Tx>Use deposit</Tx> ({money(dep)})</Check></div>}</Field>
        <Field label="Amount" hint={`Owed ${money(owed)}. Extra becomes a supplier deposit.`}><NumInput value={amount || ''} onChange={(n) => setAmount(n || 0)} /></Field>
        <div className="row" style={{ alignSelf: 'flex-end' }}><Button size="sm" onClick={() => setAmount(r2(owed))}><Tx>Pay all owed</Tx></Button></div>
      </div>
      <div className="mt16 muted"><Tx>Allocation: oldest invoices first —</Tx>{' '}{open.map((i) => i.no).join(', ') || <Tx>{'none open'}</Tx>}</div>
    </Modal>
  );
}

function Returns() {
  const db = useDB();
  const [open, setOpen] = useState(false);
  const canEdit = useHas('purchasing:edit');
  return (
    <Card flush>
      <DataTable rows={[...db.supplierReturns].reverse()} rowKey={(r) => r.id} toolbar={canEdit && <Button size="sm" onClick={() => setOpen(true)}><Undo2 size={14} />{' '}<Tx>New return</Tx></Button>} empty={<Empty title="No supplier returns" hint="Return damaged or wrong goods; a credit note reduces what you owe." />}
        cols={[{ key: 'no', header: 'Return', render: (r) => <b>{r.no}</b> }, { key: 'd', header: 'Date', render: (r) => dateFmt(r.ts) }, { key: 's', header: 'Supplier', render: (r) => db.suppliers.find((s) => s.id === r.supplierId)?.name }, { key: 'r', header: 'Reason', render: (r) => r.reason },
          { key: 'a', header: 'Credit note', num: true, render: (r) => <>{money(r.amount)}{(r.deposit ?? 0) > 0 && <div className="sub"><Tx>kept as supplier deposit</Tx>{' '}{money(r.deposit ?? 0)}</div>}</> }]} />
      {open && <ReturnModal onClose={() => setOpen(false)} />}
    </Card>
  );
}
function ReturnModal({ onClose }: { onClose: () => void }) {
  const db = useDB();
  const run = useRun();
  const [supplierId, setSupplierId] = useState(db.suppliers[0]?.id ?? '');
  const [warehouseId, setWarehouseId] = useState(defaultWarehouse(db));
  const [reason, setReason] = useState('');
  const [productId, setProductId] = useState('');
  const [qty, setQty] = useState(0);
  const [invoiceId, setInvoiceId] = useState('');
  const sup = db.suppliers.find((s) => s.id === supplierId);
  if (!sup) return <Modal title="Return goods to supplier" size="sm" onClose={onClose} footer={<Button onClick={onClose}><Tx>Close</Tx></Button>}><NoSuppliers /></Modal>;
  const have = productId ? db.balances[bkey(warehouseId, productId)]?.qty ?? 0 : 0;
  return (
    <Modal title="Return goods to supplier" size="sm" onClose={onClose} footer={<><Button onClick={onClose}><Tx>Cancel</Tx></Button><Button variant="primary" disabled={!productId || !(qty > 0) || !reason.trim()} onClick={() => run((d, c) => returnToSupplier(d, c, { supplierId, warehouseId, lines: [{ productId, qty }], invoiceId: invoiceId || undefined, reason }), { ok: 'Return posted — credit note applied', perm: 'purchasing:approve', onOk: onClose })}><Tx>Post return</Tx></Button></>}>
      <div className="col">
        <Field label="Supplier"><Select value={supplierId} onChange={(e) => { setSupplierId(e.target.value); setInvoiceId(''); }}>{db.suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</Select></Field>
        <Field label="From warehouse"><Select value={warehouseId} onChange={(e) => setWarehouseId(e.target.value)}>{db.warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}</Select></Field>
        <Field label="Item" hint={productId ? `On hand ${qtyFmt(have)} · avg cost ${money(globalAvgCost(db, productId))}` : undefined}><Select value={productId} onChange={(e) => setProductId(e.target.value)}><option value="">Select…</option>{db.products.filter((p) => p.id === productId || (db.balances[bkey(warehouseId, p.id)]?.qty ?? 0) > 0).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</Select></Field>
        <Field label="Quantity"><NumInput value={qty || ''} onChange={(n) => setQty(Math.min(have, n || 0))} /></Field>
        <Field label="Apply credit to invoice" hint="Empty: the oldest open invoices; what no open invoice can take is kept as a supplier deposit."><Select value={invoiceId} onChange={(e) => setInvoiceId(e.target.value)}><option value="">— none —</option>{db.apInvoices.filter((i) => i.supplierId === supplierId && apOpen(i) > 0.004).map((i) => <option key={i.id} value={i.id}>{i.no} ({money(apOpen(i))})</option>)}</Select></Field>
        <Field label="Reason"><Input value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
      </div>
    </Modal>
  );
}
export const _pu = [Banner, Truck, useMemo];
