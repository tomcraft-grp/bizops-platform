// Back office: Goods deposits ("ฝากสินค้า", owner 2026-12-04). Staff record what a customer leaves with the shop and how much, see what is kept, and end a deposit
// when the goods are handed over (the customer can end it from the app too). Data is real (Supabase functions gd_*), read only when the page is opened or used.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { PackageCheck, Plus, RefreshCw, Trash2 } from 'lucide-react';
import { toast, useLang } from '../domain/store';
import { t } from '../lib/i18n';
import { errorToastText } from '../lib/errorText';
import { dateTimeFmt } from '../lib/util';
import { Badge, Banner, Button, DataTable, Drawer, Empty, Field, Input, PageHead, Select, Tabs, Textarea, Tx, useConfirm } from '../ui/kit';
import { deposits, type DepositChoices, type DepositFilter, type DepositList, type GoodsDeposit } from './api';
import { draftToLines, emptyDraft, itemsSummary, lineText, type DraftLine, type DraftProblem } from './view';

const PROBLEM: Record<DraftProblem, string> = {
  no_customer: 'Choose the customer.',
  no_items: 'Add at least one item.',
  item_name: 'Choose a product or type a name on row {n}.',
  item_qty: 'Enter a quantity above 0 on row {n}.',
};

export default function DepositsPage() {
  const lang = useLang();
  const ask = useConfirm();
  const [filter, setFilter] = useState<DepositFilter>('active');
  const [q, setQ] = useState('');
  const [data, setData] = useState<DepositList | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const [busy, setBusy] = useState('');

  const load = useCallback(() => {
    setErr(null);
    deposits.list(filter, q).then(setData).catch((e) => setErr(errorToastText(lang, (e as Error).message)));
  }, [filter, q, lang]);
  useEffect(() => { const h = setTimeout(load, q ? 300 : 0); return () => clearTimeout(h); }, [load, q]);

  const open = data?.items.find((d) => d.id === openId) ?? null;
  const end = async (d: GoodsDeposit) => {
    const r = await ask({ title: t(lang, 'End deposit {no}?', { no: d.deposit_no }), body: t(lang, 'Do this when {name} has received all of it. It cannot be undone.', { name: d.customer_name }),
      confirmLabel: t(lang, 'End deposit'), reason: t(lang, 'Note (optional)'), reasonOptional: true });
    if (!r.ok) return;
    setBusy(d.id);
    try { await deposits.close(d.id, r.reason); toast('success', t(lang, 'Deposit {no} ended', { no: d.deposit_no })); setOpenId(null); load(); }
    catch (e) { toast('error', errorToastText(lang, (e as Error).message)); load(); }
    finally { setBusy(''); }
  };

  return (
    <div className="page" data-testid="deposits-page">
      <PageHead title={<Tx>Goods deposits</Tx>} desc={<Tx>Goods a customer leaves with the shop: what and how much. The customer or staff end it when the goods are handed over.</Tx>}
        actions={<>
          <Button onClick={load}><RefreshCw size={14} />{' '}<Tx>Refresh</Tx></Button>
          <Button variant="primary" onClick={() => setCreating(true)} data-testid="deposit-new"><Plus size={14} />{' '}<Tx>New deposit</Tx></Button>
        </>} />
      <div className="row gap-8 wrap mb16" style={{ alignItems: 'center' }}>
        <Tabs value={filter} onChange={setFilter} label={t(lang, 'Status')} tabs={[
          { v: 'active', label: <Tx>Kept now</Tx>, count: data?.counts.active },
          { v: 'closed', label: <Tx>Ended</Tx>, count: data?.counts.closed },
          { v: 'all', label: <Tx>All</Tx> },
        ]} />
        <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t(lang, 'Search number, customer or item')} aria-label={t(lang, 'Search number, customer or item')} style={{ maxWidth: 320 }} />
      </div>
      {err && <Banner tone="bad">{err}</Banner>}
      {!data && !err ? <div className="spinner" /> : data && (
        <DataTable rows={data.items} rowKey={(d) => d.id} onRow={(d) => setOpenId(d.id)} pageSize={20}
          empty={<Empty icon={<PackageCheck />} title={t(lang, filter === 'active' ? 'Nothing is kept for a customer now' : 'No deposits')} hint={filter === 'active' ? <Tx>Record one with New deposit.</Tx> : undefined} />}
          cols={[
            { key: 'no', header: <Tx>No.</Tx>, render: (d) => <b className="mono">{d.deposit_no}</b>, sort: (d) => d.deposit_no },
            { key: 'cust', header: <Tx>Customer</Tx>, render: (d) => <div><div>{d.customer_name}</div>{d.customer_phone && <div className="muted" style={{ fontSize: 12 }}>{d.customer_phone}</div>}</div>, sort: (d) => d.customer_name },
            { key: 'items', header: <Tx>Items kept</Tx>, render: (d) => <span data-testid="deposit-items">{itemsSummary(d.lines, (n) => t(lang, 'and {n} more', { n }))}</span> },
            { key: 'at', header: <Tx>Recorded</Tx>, render: (d) => <span className="muted">{dateTimeFmt(d.created_at)}</span>, sort: (d) => d.created_at, hideSm: true },
            { key: 'st', header: <Tx>Status</Tx>, render: (d) => <StatusBadge d={d} /> },
            { key: 'act', header: '', right: true, render: (d) => d.status === 'active'
              ? <Button size="sm" loading={busy === d.id} disabled={!!busy} onClick={(e) => { e.stopPropagation(); void end(d); }} data-testid="deposit-end">{t(lang, 'End deposit')}</Button> : null },
          ]} />
      )}
      {open && <DepositDrawer d={open} busy={busy === open.id} onEnd={() => void end(open)} onClose={() => setOpenId(null)} />}
      {creating && <NewDeposit onClose={() => setCreating(false)} onSaved={(d) => { setCreating(false); setFilter('active'); setQ(''); load(); toast('success', t(lang, 'Deposit {no} recorded', { no: d.deposit_no })); }} />}
    </div>
  );
}

function StatusBadge({ d }: { d: GoodsDeposit }) {
  return d.status === 'active' ? <Badge tone="info" dot><Tx>Kept</Tx></Badge>
    : <Badge><Tx>{d.closed_as === 'customer' ? 'Ended by the customer' : 'Ended by staff'}</Tx></Badge>;
}

function DepositDrawer({ d, busy, onEnd, onClose }: { d: GoodsDeposit; busy: boolean; onEnd: () => void; onClose: () => void }) {
  const lang = useLang();
  return (
    <Drawer title={`${t(lang, 'Goods deposit')} ${d.deposit_no}`} sub={d.customer_name} onClose={onClose}
      footer={d.status === 'active' ? <Button variant="primary" loading={busy} onClick={onEnd} data-testid="deposit-end-drawer">{t(lang, 'End deposit')}</Button> : undefined}>
      <div className="col gap-12" data-testid="deposit-detail">
        <div className="row gap-8"><StatusBadge d={d} />{d.customer_phone && <span className="muted">{d.customer_phone}</span>}</div>
        <table className="table compact"><thead><tr><th><Tx>Item</Tx></th><th className="num"><Tx>Quantity</Tx></th></tr></thead>
          <tbody>{d.lines.map((l) => <tr key={l.line_no}><td>{l.item_name}{l.sku_code && <div className="muted mono" style={{ fontSize: 11 }}>{l.sku_code}</div>}</td><td className="num">{lineText(l).split(' × ')[1]}</td></tr>)}</tbody></table>
        {d.note && <div><b><Tx>Note</Tx></b><div>{d.note}</div></div>}
        <div className="muted" style={{ fontSize: 12 }}>{t(lang, 'Recorded {at} by {who}', { at: dateTimeFmt(d.created_at), who: d.created_by_name ?? '—' })}</div>
        {d.status === 'closed' && <div className="muted" style={{ fontSize: 12 }} data-testid="deposit-ended-info">
          {t(lang, d.closed_as === 'customer' ? 'Ended by the customer {at}' : 'Ended {at} by {who}', { at: dateTimeFmt(d.closed_at ?? undefined), who: d.closed_by_name ?? '—' })}
          {d.close_note && <div>“{d.close_note}”</div>}</div>}
      </div>
    </Drawer>
  );
}

function NewDeposit({ onClose, onSaved }: { onClose: () => void; onSaved: (d: GoodsDeposit) => void }) {
  const lang = useLang();
  const [choices, setChoices] = useState<DepositChoices | null>(null);
  const [loadErr, setLoadErr] = useState<string | null>(null);
  const [customer, setCustomer] = useState('');
  const [rows, setRows] = useState<DraftLine[]>([emptyDraft()]);
  const [note, setNote] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  useEffect(() => { deposits.choices().then(setChoices).catch((e) => setLoadErr(errorToastText(lang, (e as Error).message))); }, [lang]);
  const products = useMemo(() => new Map((choices?.products ?? []).map((p) => [p.sku_code, p])), [choices]);

  const set = (i: number, p: Partial<DraftLine>) => setRows((rs) => {
    const next = rs.map((r, j) => (j === i ? { ...r, ...p } : r));
    const last = next[next.length - 1];
    return last.sku || last.name || last.qty ? [...next, emptyDraft()] : next;      // a waiting empty row, like the other line grids
  });
  const pickProduct = (i: number, sku: string) => { const p = products.get(sku); set(i, { sku, name: '', unit: rows[i].unit || p?.unit || '' }); };
  const save = async () => {
    const r = draftToLines(customer, rows);
    if (!r.ok) { setProblem(t(lang, PROBLEM[r.problem], { n: (r.row ?? 0) + 1 })); return; }
    setProblem(null); setSaving(true);
    try { onSaved(await deposits.create(customer, r.lines, note)); }
    catch (e) { setProblem(errorToastText(lang, (e as Error).message)); }
    finally { setSaving(false); }
  };

  return (
    <Drawer title={t(lang, 'New deposit')} onClose={onClose}
      footer={<><Button onClick={onClose}><Tx>Cancel</Tx></Button><Button variant="primary" loading={saving} disabled={saving || !choices} onClick={() => void save()} data-testid="deposit-save"><Tx>Save deposit</Tx></Button></>}>
      <div className="col gap-12" data-testid="deposit-form">
        {loadErr && <Banner tone="bad">{loadErr}</Banner>}
        <Field label={`${t(lang, 'Customer')} *`}>
          <Select value={customer} onChange={(e) => setCustomer(e.target.value)} aria-label={t(lang, 'Customer')} data-testid="deposit-customer" disabled={!choices}>
            <option value="">{choices ? t(lang, 'Choose a customer') : t(lang, 'Loading…')}</option>
            {choices?.customers.map((c) => <option key={c.id} value={c.id}>{c.name}{c.phone ? ` · ${c.phone}` : ''}</option>)}
          </Select>
        </Field>
        <div>
          <b><Tx>Items kept</Tx></b>
          <table className="lgrid" data-testid="deposit-lines" style={{ width: '100%', marginTop: 6 }}>
            <thead><tr><th style={{ width: 28 }}>#</th><th><Tx>Product</Tx></th><th><Tx>Or type a name</Tx></th><th style={{ width: 90 }}><Tx>Quantity</Tx></th><th style={{ width: 90 }}><Tx>Unit</Tx></th><th style={{ width: 32 }} /></tr></thead>
            <tbody>{rows.map((r, i) => (
              <tr key={i} data-row={i}>
                <td className="muted">{i + 1}</td>
                <td><select className="select sm" value={r.sku} onChange={(e) => pickProduct(i, e.target.value)} aria-label={t(lang, 'Product row {n}', { n: i + 1 })} disabled={!choices}>
                  <option value="">—</option>
                  {choices?.products.map((p) => <option key={p.sku_code} value={p.sku_code}>{p.name}{p.active ? '' : ` (${t(lang, 'inactive')})`}</option>)}
                </select></td>
                <td><input className="input sm" value={r.name} disabled={!!r.sku} maxLength={200} onChange={(e) => set(i, { name: e.target.value })} aria-label={t(lang, 'Item name row {n}', { n: i + 1 })} placeholder={r.sku ? products.get(r.sku)?.name : t(lang, 'e.g. drinking water')} /></td>
                <td><input className="input sm num" inputMode="decimal" value={r.qty} onChange={(e) => set(i, { qty: e.target.value })} aria-label={t(lang, 'Quantity row {n}', { n: i + 1 })} /></td>
                <td><input className="input sm" value={r.unit} maxLength={30} onChange={(e) => set(i, { unit: e.target.value })} aria-label={t(lang, 'Unit row {n}', { n: i + 1 })} /></td>
                <td>{rows.length > 1 && i < rows.length - 1 && <button type="button" className="btn ghost sm icon" aria-label={t(lang, 'Remove row {n}', { n: i + 1 })} onClick={() => setRows((rs) => rs.filter((_, j) => j !== i))}><Trash2 size={14} /></button>}</td>
              </tr>))}</tbody>
          </table>
        </div>
        <Field label={t(lang, 'Note (optional)')}><Textarea rows={2} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
        {problem && <div role="alert" data-testid="deposit-problem"><Banner tone="bad">{problem}</Banner></div>}
      </div>
    </Drawer>
  );
}
