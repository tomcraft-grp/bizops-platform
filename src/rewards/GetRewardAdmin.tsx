// Back office > "Get Reward": the reward catalogue (create, edit, publish, stock with a reason), every customer redemption (status, hand-over, reject / cancel with a refund)
// and the categories. Everything talks to the server (rewards/getRewardApi.ts); nothing is kept in this browser. The database checks every role on every call
// (ADMIN / SUPER_ADMIN manage, only a SUPER_ADMIN switches the feature on); what this file offers only follows that.
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Award, Clock, Gift, ImagePlus, PackageCheck, Plus, RefreshCw, Trash2, Undo2 } from 'lucide-react';
import { useAuth } from '../auth/AuthProvider';
import { toast } from '../domain/store';
import { dateTimeFmt } from '../lib/util';
import { shopAdmin } from '../shop/api';
import { Badge, Banner, Button, Card, Check, DataTable, Drawer, Empty, ErrText, Field, Input, Kpi, Modal, PageHead, Seg, Select, Skeleton, Switch, Tabs, Textarea, Tx } from '../ui/kit';
import { useT } from './RuleEditor';
import {
  getRewardAdmin, REWARD_TYPES, type AdminCategory, type AdminRedemption, type AdminRedemptionPage, type AdminReward, type AdminRewardDetail, type RedemptionStatus,
  type RewardFilter, type RewardOverview,
} from './getRewardApi';
import * as AV from './getRewardAdminView';

type Tab = 'rewards' | 'redemptions' | 'categories';

function Thumb({ src, size = 40 }: { src: string | null; size?: number }) {
  const [bad, setBad] = useState(false);
  useEffect(() => setBad(false), [src]);
  return src && !bad
    ? <img src={src} alt="" width={size} height={size} style={{ width: size, height: size, objectFit: 'cover', borderRadius: 8, flex: 'none' }} onError={() => setBad(true)} />
    : <span aria-hidden style={{ width: size, height: size, borderRadius: 8, flex: 'none', display: 'grid', placeItems: 'center', background: 'var(--surface-3)', color: 'var(--muted)' }}><Gift size={size * 0.45} /></span>;
}
const Err = ({ m }: { m: AV.Msg | null }) => { const { say } = useT(); return m ? <div role="alert" className="bo-err"><ErrText>{say(m)}</ErrText></div> : null; };

export default function GetRewardAdmin() {
  const { T, say } = useT();
  const { profile } = useAuth();
  const canEdit = profile?.role === 'ADMIN' || profile?.role === 'SUPER_ADMIN';
  const isSuper = profile?.role === 'SUPER_ADMIN';
  const [tab, setTab] = useState<Tab>('rewards');
  const [ov, setOv] = useState<RewardOverview | null>(null);
  const [ovErr, setOvErr] = useState<AV.Msg | null>(null);
  const [edit, setEdit] = useState<{ reward: AdminReward | null } | null>(null);
  const [redFilter, setRedFilter] = useState<RedemptionStatus | 'open' | ''>('open');
  const [rewardsKey, setRewardsKey] = useState(0);
  const [switchBusy, setSwitchBusy] = useState(false);
  const [askOn, setAskOn] = useState(false);

  const loadOv = useCallback(async () => {
    try { setOv(await getRewardAdmin.overview()); setOvErr(null); } catch (e) { setOvErr(AV.adminError(e)); }
  }, []);
  useEffect(() => { void loadOv(); }, [loadOv]);
  const changed = () => { void loadOv(); setRewardsKey((k) => k + 1); };

  const setEnabled = async (on: boolean) => {
    setSwitchBusy(true);
    try { await getRewardAdmin.setEnabled(on); toast('success', T(on ? 'Get Reward is on for customers' : 'Get Reward is off')); setAskOn(false); void loadOv(); }
    catch (e) { toast('error', say(AV.adminError(e))); } finally { setSwitchBusy(false); }
  };

  const c = ov?.counts;
  return (
    <div className="col gap-12" data-testid="getreward-admin">
      <PageHead title="Get Reward" desc="Rewards customers can redeem with their loyalty points, and every redemption."
        actions={<>
          <Button variant="ghost" onClick={changed} aria-label={T('Refresh')}><RefreshCw size={15} /></Button>
          {canEdit && <Button variant="primary" onClick={() => setEdit({ reward: null })} data-testid="gr-new"><Plus size={15} /> <Tx>New reward</Tx></Button>}
        </>} />
      {ovErr && <Banner tone="bad">{say(ovErr)}</Banner>}

      {ov && (
        <Card>
          <div className="row wrap" style={{ alignItems: 'center', gap: 12 }}>
            <Award size={22} aria-hidden />
            <div className="grow" style={{ minWidth: 220 }}>
              <b><Tx>Customers can redeem rewards</Tx></b>
              <div className="muted"><Tx>{ov.settings.enabled ? 'On: customers see "Get Reward" in their account.' : 'Off: customers see nothing. Set up rewards first, then switch on.'}</Tx></div>
            </div>
            <Badge tone={ov.settings.enabled ? 'good' : ''} dot><Tx>{ov.settings.enabled ? 'On' : 'Off'}</Tx></Badge>
            {isSuper ? <Switch checked={ov.settings.enabled} label="Customers can redeem rewards" onChange={(v) => (v ? setAskOn(true) : void setEnabled(false))} />
              : <span className="muted"><Tx>Only a Super Admin switches this.</Tx></span>}
          </div>
          {ov.settings.enabled && !ov.settings.rewards_enabled && <div style={{ marginTop: 10 }}><Banner tone="warn"><Tx>The points master switch (Promotions → Online shop) is off, so customers still cannot redeem.</Tx></Banner></div>}
        </Card>
      )}

      <div className="grid-kpi" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 10 }}>
        {!c ? Array.from({ length: 6 }, (_, i) => <Skeleton key={i} h={78} />) : <>
          <Kpi label={<Tx>Total rewards</Tx>} value={c.total} icon={<Gift size={18} />} onClick={() => setTab('rewards')} />
          <Kpi label={<Tx>Active rewards</Tx>} value={c.active} tone="good" onClick={() => setTab('rewards')} />
          <Kpi label={<Tx>Inactive rewards</Tx>} value={c.inactive + c.draft} sub={c.draft ? T('{n} drafts', { n: c.draft }) : undefined} onClick={() => setTab('rewards')} />
          <Kpi label={<Tx>Redemptions</Tx>} value={c.redemptions} sub={T('{n} points used', { n: c.points_used.toLocaleString('en-US') })} onClick={() => { setRedFilter(''); setTab('redemptions'); }} />
          <Kpi label={<Tx>Pending requests</Tx>} value={c.pending} tone={c.pending > 0 ? 'bad' : undefined} icon={<Clock size={18} />} active={tab === 'redemptions' && redFilter === 'pending'}
            onClick={() => { setRedFilter('pending'); setTab('redemptions'); }} />
          <Kpi label={<Tx>Completed</Tx>} value={c.completed} icon={<PackageCheck size={18} />} onClick={() => { setRedFilter('completed'); setTab('redemptions'); }} />
        </>}
      </div>

      <Tabs value={tab} onChange={setTab} tabs={[{ v: 'rewards', label: 'Rewards', count: c?.total }, { v: 'redemptions', label: 'Redemptions', count: c?.open || undefined }, { v: 'categories', label: 'Categories' }]} />
      {tab === 'rewards' && <RewardsTab key={rewardsKey} categories={ov?.categories ?? []} canEdit={canEdit} onOpen={(r) => setEdit({ reward: r })} />}
      {tab === 'redemptions' && <RedemptionsTab filter={redFilter} setFilter={setRedFilter} canEdit={canEdit} onChanged={() => void loadOv()} />}
      {tab === 'categories' && <CategoriesTab categories={ov?.categories ?? []} canEdit={canEdit} onChanged={() => void loadOv()} />}

      {edit && <RewardEditor reward={edit.reward} categories={ov?.categories ?? []} canEdit={canEdit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); changed(); }} />}
      {askOn && (
        <Modal title="Switch Get Reward on?" onClose={() => setAskOn(false)} size="sm"
          footer={<><Button onClick={() => setAskOn(false)} disabled={switchBusy}><Tx>Cancel</Tx></Button><Button variant="primary" onClick={() => void setEnabled(true)} disabled={switchBusy} data-testid="gr-switch-on">{switchBusy ? T('Working…') : T('Switch on')}</Button></>}>
          <p><Tx>Every signed-in customer will see "Get Reward" in their account and can spend their points on the active rewards. Points are deducted only when a customer confirms.</Tx></p>
        </Modal>
      )}
    </div>
  );
}

// ================================================================================================ rewards
function RewardsTab({ categories, canEdit, onOpen }: { categories: AdminCategory[]; canEdit: boolean; onOpen: (r: AdminReward) => void }) {
  const { T, lang, say } = useT();
  const [filter, setFilter] = useState<RewardFilter>('all');
  const [typed, setTyped] = useState('');
  const [search, setSearch] = useState('');
  const [rows, setRows] = useState<AdminReward[] | null>(null);
  const [err, setErr] = useState<AV.Msg | null>(null);
  const seq = useRef(0);
  useEffect(() => { const h = setTimeout(() => setSearch(typed.trim()), 300); return () => clearTimeout(h); }, [typed]);
  useEffect(() => {
    const n = ++seq.current;
    getRewardAdmin.rewards(filter, search).then((r) => { if (n === seq.current) { setRows(r); setErr(null); } }).catch((e) => { if (n === seq.current) setErr(AV.adminError(e)); });
  }, [filter, search]);
  const catName = (code: string) => { const x = categories.find((k) => k.code === code); return x ? (lang === 'th' ? x.name_th : x.name_en) : code; };
  return (
    <Card flush>
      <div className="row wrap" style={{ padding: 12, gap: 10, alignItems: 'center' }}>
        <Seg value={filter} onChange={setFilter} label="Show" options={[{ v: 'all', label: 'All' }, { v: 'active', label: 'Active' }, { v: 'inactive', label: 'Inactive' }, { v: 'draft', label: 'Drafts' }, { v: 'out_of_stock', label: 'Out of stock' }, { v: 'expired', label: 'Expired' }]} />
        <Input sm value={typed} onChange={(e) => setTyped(e.target.value)} placeholder={T('Search name or reward code')} style={{ maxWidth: 260 }} data-testid="gr-search" />
      </div>
      {err && <div style={{ padding: 12 }}><Banner tone="bad">{say(err)}</Banner></div>}
      {!rows && !err && <div style={{ padding: 12 }}><Skeleton h={120} /></div>}
      {rows && rows.length === 0 && <Empty icon={<Gift />} title={T(filter === 'all' && !search ? 'No rewards yet' : 'Nothing matches')} hint={filter === 'all' && !search && canEdit ? T('Create the first one with "New reward".') : undefined} />}
      {rows && rows.length > 0 && (
        <DataTable rows={rows} rowKey={(r) => r.id} pageSize={15} onRow={onOpen} cols={[
          { key: 'name', header: T('Reward'), render: (r) => <span className="row" style={{ gap: 10, alignItems: 'center' }} data-testid="gr-row" data-code={r.code}><Thumb src={r.image_url} /><span className="col"><b>{r.name}</b><small className="muted">{r.code} · {T(AV.TYPE_LABEL[r.type])}</small></span></span>, sort: (r) => r.name },
          { key: 'cat', header: T('Category'), render: (r) => catName(r.category), hideSm: true, sort: (r) => r.category },
          { key: 'pts', header: T('Points'), num: true, render: (r) => r.points.toLocaleString('en-US'), sort: (r) => r.points },
          { key: 'stock', header: T('Stock left'), num: true, render: (r) => (r.stock_total == null ? <span title={T('Unlimited')}>∞</span> : <span>{r.stock_left} / {r.stock_total}</span>), sort: (r) => r.stock_left ?? 1e9 },
          { key: 'red', header: T('Redeemed'), num: true, render: (r) => <span>{r.redeemed}{r.open > 0 && <small className="muted"> · {T('{n} open', { n: r.open })}</small>}</span>, sort: (r) => r.redeemed, hideSm: true },
          { key: 'st', header: T('Status'), render: (r) => { const s = AV.stateLabel(r); return <Badge tone={s.tone}>{T(s.label)}</Badge>; }, sort: (r) => r.status },
          { key: 'end', header: T('Ends'), render: (r) => (r.ends_at ? dateTimeFmt(r.ends_at) : '—'), hideSm: true, sort: (r) => r.ends_at ?? '' },
        ]} />
      )}
    </Card>
  );
}

// ------------------------------------------------------------------------------------------------ the reward form
function RewardEditor({ reward, categories, canEdit, onClose, onSaved }: { reward: AdminReward | null; categories: AdminCategory[]; canEdit: boolean; onClose: () => void; onSaved: () => void }) {
  const { T, lang, say } = useT();
  const isNew = !reward;
  const [d, setD] = useState<AV.RewardDraft>(() => (reward ? AV.toDraft(reward) : AV.emptyDraft(categories.find((c) => c.active)?.code ?? 'other')));
  const [preview, setPreview] = useState<string | null>(reward?.image_url ?? null);
  const [uploading, setUploading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<AV.Msg | null>(null);
  const [detail, setDetail] = useState<AdminRewardDetail | null>(null);
  const [stockOpen, setStockOpen] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const set = <K extends keyof AV.RewardDraft>(k: K, v: AV.RewardDraft[K]) => { setD((x) => ({ ...x, [k]: v })); setErr(null); };
  const loadDetail = useCallback(() => { if (reward) getRewardAdmin.reward(reward.id).then(setDetail).catch(() => undefined); }, [reward]);
  useEffect(() => { loadDetail(); }, [loadDetail]);
  useEffect(() => () => { if (preview?.startsWith('blob:')) URL.revokeObjectURL(preview); }, [preview]);

  const pick = async (f: File | undefined) => {
    if (!f) return;
    setUploading(true); setErr(null);
    try {
      const path = await shopAdmin.uploadRewardImage(f);
      set('image_path', path); setPreview(URL.createObjectURL(f));
    } catch (e) { setErr({ key: 'The picture was not uploaded: {detail}', vars: { detail: e instanceof Error ? T(e.message) : '' } }); }
    finally { setUploading(false); if (fileRef.current) fileRef.current.value = ''; }
  };
  const save = async (status?: AV.RewardDraft['status']) => {
    const draft = status ? { ...d, status } : d;
    const bad = AV.checkDraft(draft, isNew);
    if (bad) { setErr(bad); return; }
    const patch = AV.draftPatch(draft, reward);
    if (!isNew && Object.keys(patch).length === 0) { toast('info', T('Nothing changed.')); return; }
    setBusy(true); setErr(null);
    try {
      const r = await getRewardAdmin.save(reward?.id ?? null, patch);
      toast('success', T(isNew ? (r.status === 'active' ? 'Reward published: customers can redeem it now' : 'Saved as a draft') : 'Reward saved'));
      onSaved();
    } catch (e) { setErr(AV.adminError(e)); } finally { setBusy(false); }
  };
  const ro = !canEdit;
  const cats = categories.filter((c) => c.active || c.code === d.category);
  return (
    <Modal title={isNew ? 'New reward' : reward!.name} desc={isNew ? 'Any reward: a product, merchandise, a coupon, a gift. It does not need to be a SKU.' : `${reward!.code} · ${T(AV.TYPE_LABEL[reward!.type])}`} size="lg" onClose={onClose}
      footer={ro ? <Button onClick={onClose}><Tx>Close</Tx></Button> : <>
        <Button onClick={onClose} disabled={busy}><Tx>Cancel</Tx></Button>
        {isNew ? <>
          <Button onClick={() => void save('draft')} disabled={busy || uploading} data-testid="gr-save-draft">{T('Save as draft')}</Button>
          <Button variant="primary" onClick={() => void save('active')} disabled={busy || uploading} data-testid="gr-publish">{busy ? T('Working…') : T('Publish now')}</Button>
        </> : <Button variant="primary" onClick={() => void save()} disabled={busy || uploading} data-testid="gr-save">{busy ? T('Working…') : T('Save')}</Button>}
      </>}>
      <div className="col gap-12">
        <div className="row wrap" style={{ gap: 16, alignItems: 'flex-start' }}>
          <div className="col" style={{ gap: 6, alignItems: 'center', width: 150 }}>
            <Thumb src={preview} size={150} />
            {!ro && <div className="row" style={{ gap: 6 }}>
              <Button size="sm" onClick={() => fileRef.current?.click()} disabled={uploading} data-testid="gr-pick-image"><ImagePlus size={14} /> {uploading ? T('Uploading…') : T(preview ? 'Change' : 'Add picture')}</Button>
              {preview && <Button size="sm" variant="ghost" aria-label={T('Remove picture')} onClick={() => { set('image_path', null); setPreview(null); }}><Trash2 size={14} /></Button>}
            </div>}
            <input ref={fileRef} type="file" accept="image/jpeg,image/png,image/webp" hidden onChange={(e) => void pick(e.target.files?.[0])} data-testid="gr-image-input" />
            <small className="muted" style={{ textAlign: 'center' }}><Tx>JPG, PNG or WebP. Shrunk automatically.</Tx></small>
          </div>
          <div className="col gap-8 grow" style={{ minWidth: 260 }}>
            <Field label={T('Reward name (customers see this)')}><Input value={d.name} maxLength={120} disabled={ro} onChange={(e) => set('name', e.target.value)} data-testid="gr-f-name" placeholder={T('e.g. Free Tom-Craft Drink')} /></Field>
            <div className="row wrap" style={{ gap: 10 }}>
              <Field label={T('Points required')}><Input inputMode="numeric" value={d.points} disabled={ro} onChange={(e) => set('points', e.target.value.replace(/[^0-9]/g, ''))} data-testid="gr-f-points" placeholder="100" /></Field>
              <Field label={T('Category')}>
                <Select value={d.category} disabled={ro} onChange={(e) => set('category', e.target.value)} data-testid="gr-f-category">
                  {cats.map((c) => <option key={c.code} value={c.code}>{lang === 'th' ? c.name_th : c.name_en}</option>)}
                </Select>
              </Field>
              <Field label={T('Reward type')}>
                <Select value={d.type} disabled={ro} onChange={(e) => set('type', e.target.value as AV.RewardDraft['type'])} data-testid="gr-f-type">
                  {REWARD_TYPES.map((x) => <option key={x} value={x}>{T(AV.TYPE_LABEL[x])}</option>)}
                </Select>
              </Field>
            </div>
          </div>
        </div>
        <Field label={T('Description (what the customer receives)')}><Textarea rows={3} value={d.description} maxLength={2000} disabled={ro} onChange={(e) => set('description', e.target.value)} data-testid="gr-f-desc" /></Field>
        <Field label={T('Redemption instructions (shown after redeeming)')} hint={T('e.g. Show the claim code at the counter within 30 days.')}><Textarea rows={2} value={d.instructions} maxLength={2000} disabled={ro} onChange={(e) => set('instructions', e.target.value)} data-testid="gr-f-instr" /></Field>
        <div className="row wrap" style={{ gap: 10, alignItems: 'flex-end' }}>
          {isNew ? <>
            <Field label={T('Available quantity')}><Input inputMode="numeric" value={d.unlimited ? '' : d.stock} disabled={ro || d.unlimited} onChange={(e) => set('stock', e.target.value.replace(/[^0-9]/g, ''))} data-testid="gr-f-stock" placeholder={d.unlimited ? '∞' : '20'} /></Field>
            <div style={{ paddingBottom: 8 }}><Check checked={d.unlimited} onChange={(v) => set('unlimited', v)}><Tx>Unlimited quantity</Tx></Check></div>
          </> : (
            <Field label={T('Stock')}>
              <div className="row" style={{ gap: 8, alignItems: 'center' }}>
                <b data-testid="gr-f-stock-now">{reward!.stock_total == null ? T('Unlimited') : T('{left} left of {total}', { left: reward!.stock_left ?? 0, total: reward!.stock_total })}</b>
                <span className="muted">· {T('{n} redeemed', { n: reward!.stock_used })}</span>
                {!ro && <Button size="sm" onClick={() => setStockOpen(true)} data-testid="gr-stock-btn"><Tx>Change stock</Tx></Button>}
              </div>
            </Field>
          )}
          <Field label={T('Max per customer (empty = no limit)')}><Input inputMode="numeric" value={d.maxPer} disabled={ro} onChange={(e) => set('maxPer', e.target.value.replace(/[^0-9]/g, ''))} data-testid="gr-f-max" /></Field>
        </div>
        <div className="row wrap" style={{ gap: 10 }}>
          <Field label={T('Start (optional)')}><Input type="datetime-local" value={d.starts} disabled={ro} onChange={(e) => set('starts', e.target.value)} data-testid="gr-f-start" /></Field>
          <Field label={T('End (optional)')}><Input type="datetime-local" value={d.ends} disabled={ro} onChange={(e) => set('ends', e.target.value)} data-testid="gr-f-end" /></Field>
          <Field label={T('Linked SKU (optional, information only)')}><Input value={d.sku} maxLength={40} disabled={ro} onChange={(e) => set('sku', e.target.value.toUpperCase())} placeholder="FG-000123" /></Field>
        </div>
        {!isNew && (
          <Field label={T('Status')}>
            <Seg value={d.status} onChange={(v) => set('status', v)} label="Status" options={[{ v: 'draft', label: 'Draft' }, { v: 'active', label: 'Active' }, { v: 'inactive', label: 'Inactive' }]} />
          </Field>
        )}
        <Err m={err} />
        {detail && detail.moves.length > 0 && (
          <details>
            <summary className="muted" style={{ cursor: 'pointer' }}><Tx>Stock history</Tx> ({detail.moves.length})</summary>
            <ul className="col gap-4" style={{ listStyle: 'none', padding: 0, margin: '8px 0 0' }} data-testid="gr-moves">
              {detail.moves.map((m) => (
                <li key={m.id} className="row wrap" style={{ gap: 8, fontSize: 13 }}>
                  <span className="muted">{dateTimeFmt(m.at)}</span>
                  <b>{T(m.kind === 'create' ? 'Created' : m.kind === 'set_total' ? 'Quantity changed' : m.kind === 'redeem' ? 'Redeemed' : 'Put back')}</b>
                  <span>{m.kind === 'set_total' || m.kind === 'create' ? `${m.total_before ?? '∞'} → ${m.total_after ?? '∞'}` : `${T('used')} ${m.used_before} → ${m.used_after}`}</span>
                  {m.redemption_no && <span className="muted">{m.redemption_no}</span>}
                  {m.reason && <span>“{m.reason}”</span>}
                  {m.by && <span className="muted">· {m.by}</span>}
                </li>
              ))}
            </ul>
          </details>
        )}
        {ro && <Banner tone="info"><Tx>Read only: only ADMIN and SUPER_ADMIN staff change rewards.</Tx></Banner>}
      </div>
      {stockOpen && reward && <StockDialog reward={reward} onClose={() => setStockOpen(false)} onSaved={() => { setStockOpen(false); onSaved(); }} />}
    </Modal>
  );
}

function StockDialog({ reward, onClose, onSaved }: { reward: AdminReward; onClose: () => void; onSaved: () => void }) {
  const { T } = useT();
  const [unlimited, setUnlimited] = useState(reward.stock_total == null);
  const [total, setTotal] = useState(reward.stock_total == null ? '' : String(reward.stock_total));
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<AV.Msg | null>(null);
  const low = !unlimited && /^\d+$/.test(total) && Number(total) < reward.stock_used;
  const save = async () => {
    const bad = AV.checkStock(unlimited, total, reward.stock_used, reason);
    if (bad) { setErr(bad); return; }
    setBusy(true); setErr(null);
    try { await getRewardAdmin.setStock(reward.id, unlimited ? null : Number(total), reason.trim()); toast('success', T('Stock saved')); onSaved(); }
    catch (e) { setErr(AV.adminError(e)); } finally { setBusy(false); }
  };
  return (
    <Modal title="Change stock" desc={reward.name} size="sm" onClose={onClose}
      footer={<><Button onClick={onClose} disabled={busy}><Tx>Cancel</Tx></Button><Button variant="primary" onClick={() => void save()} disabled={busy} data-testid="gr-stock-save">{busy ? T('Working…') : T('Save')}</Button></>}>
      <div className="col gap-8">
        <p className="muted" style={{ margin: 0 }}>{T('{n} already redeemed (they stay counted).', { n: reward.stock_used })}</p>
        <Check checked={unlimited} onChange={setUnlimited}><Tx>Unlimited quantity</Tx></Check>
        {!unlimited && <Field label={T('Total quantity (including the ones already redeemed)')}><Input inputMode="numeric" value={total} onChange={(e) => { setTotal(e.target.value.replace(/[^0-9]/g, '')); setErr(null); }} data-testid="gr-stock-total" /></Field>}
        {low && <Banner tone="warn">{T('{used} have already been redeemed, so the quantity cannot be lower than {used}.', { used: reward.stock_used })}</Banner>}
        <Field label={T('Reason (required, recorded in the stock history)')}><Input value={reason} maxLength={300} onChange={(e) => { setReason(e.target.value); setErr(null); }} data-testid="gr-stock-reason" /></Field>
        <Err m={err} />
      </div>
    </Modal>
  );
}

// ================================================================================================ redemptions
const PAGE = 50;
function RedemptionsTab({ filter, setFilter, canEdit, onChanged }: { filter: RedemptionStatus | 'open' | ''; setFilter: (f: RedemptionStatus | 'open' | '') => void; canEdit: boolean; onChanged: () => void }) {
  const { T, say } = useT();
  const [typed, setTyped] = useState('');
  const [search, setSearch] = useState('');
  const [reward, setReward] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [limit, setLimit] = useState(PAGE);
  const [page, setPage] = useState<AdminRedemptionPage | null>(null);
  const [err, setErr] = useState<AV.Msg | null>(null);
  const [rewards, setRewards] = useState<AdminReward[]>([]);
  const [open, setOpen] = useState<string | null>(null);
  const seq = useRef(0);
  useEffect(() => { getRewardAdmin.rewards('all', '').then(setRewards).catch(() => undefined); }, []);
  useEffect(() => { const h = setTimeout(() => { setSearch(typed.trim()); setLimit(PAGE); }, 300); return () => clearTimeout(h); }, [typed]);
  const load = useCallback(async () => {
    const n = ++seq.current;
    try {
      const p = await getRewardAdmin.redemptions({ status: filter || null, search, reward: reward || null, from: from || null, to: to || null, limit, offset: 0 });
      if (n === seq.current) { setPage(p); setErr(null); }
    } catch (e) { if (n === seq.current) setErr(AV.adminError(e)); }
  }, [filter, search, reward, from, to, limit]);
  useEffect(() => { void load(); }, [load]);
  const statusOpts = useMemo(() => [{ v: 'open', label: 'Open' }, { v: '', label: 'All' }, ...(['pending', 'approved', 'preparing', 'ready', 'completed', 'rejected', 'cancelled'] as RedemptionStatus[]).map((s) => ({ v: s, label: AV.STATUS_LABEL[s] }))], []);
  return (
    <Card flush>
      <div className="row wrap" style={{ padding: 12, gap: 10, alignItems: 'flex-end' }}>
        <Field label={T('Status')}><Select sm value={filter} onChange={(e) => { setFilter(e.target.value as RedemptionStatus | 'open' | ''); setLimit(PAGE); }} data-testid="gr-red-status">
          {statusOpts.map((o) => <option key={o.v || 'all'} value={o.v}>{T(o.label)}</option>)}
        </Select></Field>
        <Field label={T('Reward')}><Select sm value={reward} onChange={(e) => setReward(e.target.value)}>
          <option value="">{T('All rewards')}</option>
          {rewards.map((r) => <option key={r.id} value={r.id}>{r.code} · {r.name}</option>)}
        </Select></Field>
        <Field label={T('From')}><Input sm type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></Field>
        <Field label={T('To')}><Input sm type="date" value={to} onChange={(e) => setTo(e.target.value)} /></Field>
        <Field label={T('Customer, number or claim code')}><Input sm value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="RD-000001 / ABCD-EFGH" data-testid="gr-red-search" /></Field>
      </div>
      {err && <div style={{ padding: 12 }}><Banner tone="bad">{say(err)}</Banner></div>}
      {!page && !err && <div style={{ padding: 12 }}><Skeleton h={120} /></div>}
      {page && page.items.length === 0 && <Empty icon={<Gift />} title={T('No redemptions here')} />}
      {page && page.items.length > 0 && (
        <>
          <DataTable rows={page.items} rowKey={(r) => r.id} pageSize={PAGE} onRow={(r) => setOpen(r.id)} cols={[
            { key: 'no', header: T('Redemption no.'), render: (r) => <b data-testid="gr-red-row" data-no={r.redemption_no}>{r.redemption_no}</b>, sort: (r) => r.redemption_no },
            { key: 'cust', header: T('Customer'), render: (r) => <span className="col"><span>{AV.customerLine(r)}</span><small className="muted">{r.customer.member_code ?? AV.shortId(r.customer.id)}</small></span>, sort: (r) => AV.customerLine(r) },
            { key: 'rw', header: T('Reward'), render: (r) => <span className="row" style={{ gap: 8, alignItems: 'center' }}><Thumb src={r.reward.image_url} size={32} />{r.reward.name}</span>, sort: (r) => r.reward.name },
            { key: 'pts', header: T('Points'), num: true, render: (r) => r.points.toLocaleString('en-US'), sort: (r) => r.points },
            { key: 'at', header: T('Date'), render: (r) => dateTimeFmt(r.created_at), sort: (r) => r.created_at, hideSm: true },
            { key: 'st', header: T('Status'), render: (r) => <Badge tone={AV.statusTone(r.status)}>{T(AV.STATUS_LABEL[r.status])}</Badge>, sort: (r) => r.status },
            { key: 'ff', header: T('Fulfilment'), render: (r) => <span className="muted">{T(AV.fulfilment(r.status))}</span>, hideSm: true },
          ]} />
          {page.total > page.items.length && <div style={{ padding: 12 }}><Button onClick={() => setLimit((l) => l + PAGE)}>{T('Show more ({n} of {total})', { n: page.items.length, total: page.total })}</Button></div>}
        </>
      )}
      {open && <RedemptionDrawer id={open} canEdit={canEdit} onClose={() => setOpen(null)} onChanged={() => { void load(); onChanged(); }} />}
    </Card>
  );
}

function RedemptionDrawer({ id, canEdit, onClose, onChanged }: { id: string; canEdit: boolean; onClose: () => void; onChanged: () => void }) {
  const { T, say } = useT();
  const [r, setR] = useState<AdminRedemption | null>(null);
  const [err, setErr] = useState<AV.Msg | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [stop, setStop] = useState<'rejected' | 'cancelled' | null>(null);
  const [reason, setReason] = useState('');
  const [restore, setRestore] = useState(true);
  const [note, setNote] = useState('');
  const load = useCallback(async () => { try { setR(await getRewardAdmin.redemption(id)); setErr(null); } catch (e) { setErr(AV.adminError(e)); } }, [id]);
  useEffect(() => { void load(); }, [load]);
  const step = async (s: Exclude<RedemptionStatus, 'pending'>, text: string | null, restoreStock = true) => {
    if (!r || busy) return;
    setBusy(s); setErr(null);
    try {
      const x = await getRewardAdmin.setStatus(r.id, s, text, restoreStock);
      toast('success', T(s === 'rejected' || s === 'cancelled' ? 'Done: the points were returned to the customer' : 'Status updated'));
      setStop(null); setReason(''); setNote(''); setR((cur) => (cur ? { ...cur, ...x } : x)); void load(); onChanged();
    } catch (e) { setErr(AV.adminError(e)); if (e instanceof Error && /BAD_STATUS_CHANGE|NOT_FOUND/.test(e.message)) { void load(); onChanged(); } }
    finally { setBusy(null); }
  };
  const kv = (k: string, v: ReactNode) => <div className="row" style={{ justifyContent: 'space-between', gap: 10, padding: '6px 0', borderBottom: '1px solid var(--border)' }}><span className="muted">{T(k)}</span><span style={{ textAlign: 'right' }}>{v}</span></div>;
  return (
    <Drawer title={r ? r.redemption_no : 'Redemption'} sub={r ? r.reward.name : undefined} onClose={onClose}>
      {!r && !err && <Skeleton h={200} />}
      <Err m={err} />
      {r && (
        <div className="col gap-12" data-testid="gr-red-drawer">
          <div className="row" style={{ gap: 12, alignItems: 'center' }}>
            <Thumb src={r.reward.image_url} size={64} />
            <div className="col"><b>{r.reward.name}</b><small className="muted">{r.reward_code} · {T(AV.TYPE_LABEL[r.reward.type])}</small>
              <span style={{ marginTop: 4 }}><Badge tone={AV.statusTone(r.status)}>{T(AV.STATUS_LABEL[r.status])}</Badge></span></div>
          </div>
          <div>
            {kv('Customer', <span className="col"><b>{r.customer.name ?? '—'}</b><small className="muted">{[r.customer.phone, r.customer.member_code].filter(Boolean).join(' · ')}</small></span>)}
            {kv('Customer ID', <code style={{ fontSize: 12 }}>{r.customer.id}</code>)}
            {kv('Points used', <b>{r.points.toLocaleString('en-US')}</b>)}
            {kv('Claim code', <b data-testid="gr-red-code" style={{ letterSpacing: '.1em' }}>{r.claim_code.slice(0, 4)}-{r.claim_code.slice(4)}</b>)}
            {kv('Redeemed on', dateTimeFmt(r.created_at))}
            {kv('Balance before', r.balance_before.toLocaleString('en-US'))}
            {r.balance_now != null && kv('Balance now', r.balance_now.toLocaleString('en-US'))}
            {kv('Fulfilment', T(AV.fulfilment(r.status)))}
            {r.refunded && kv('Refund', <span>{T('Points returned')}{r.stock_restored ? ` · ${T('put back in stock')}` : ` · ${T('kept out of stock')}`}</span>)}
            {r.reason && kv('Reason', r.reason)}
          </div>
          {r.reward.instructions && <div className="muted" style={{ fontSize: 13 }}><b><Tx>Instructions the customer sees</Tx>:</b> {r.reward.instructions}</div>}

          {canEdit && AV.nextSteps(r.status).length > 0 && !stop && (
            <div className="col gap-8">
              <Field label={T('Note for the history (optional)')}><Input value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} /></Field>
              <div className="row wrap" style={{ gap: 8 }}>
                {AV.nextSteps(r.status).map((s, i) => (
                  <Button key={s} variant={i === 0 ? 'primary' : undefined} disabled={!!busy} onClick={() => void step(s, note || null)} data-testid={`gr-step-${s}`}>
                    {busy === s ? T('Working…') : T(AV.STEP_LABEL[s as keyof typeof AV.STEP_LABEL])}
                  </Button>
                ))}
              </div>
              <div className="row wrap" style={{ gap: 8 }}>
                {AV.canReject(r.status) && <Button variant="danger" disabled={!!busy} onClick={() => setStop('rejected')} data-testid="gr-reject"><Undo2 size={14} /> <Tx>Reject</Tx></Button>}
                {AV.canCancel(r.status) && <Button disabled={!!busy} onClick={() => setStop('cancelled')} data-testid="gr-cancel"><Undo2 size={14} /> <Tx>Cancel redemption</Tx></Button>}
              </div>
            </div>
          )}
          {stop && (
            <Card title={T(stop === 'rejected' ? 'Reject this redemption' : 'Cancel this redemption')}>
              <div className="col gap-8">
                <p style={{ margin: 0 }}>{T('{n} points go back to the customer at once. This cannot be undone.', { n: r.points })}</p>
                <Field label={T('Reason (required, the customer sees it)')}><Input autoFocus value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} data-testid="gr-stop-reason" /></Field>
                <Check checked={restore} onChange={setRestore}><Tx>Put the item back in stock</Tx></Check>
                <div className="row wrap" style={{ gap: 8 }}>
                  <Button variant="danger" disabled={!!busy || reason.trim().length < 3} onClick={() => void step(stop, reason.trim(), restore)} data-testid="gr-stop-confirm">{busy ? T('Working…') : T(stop === 'rejected' ? 'Reject and return the points' : 'Cancel and return the points')}</Button>
                  <Button disabled={!!busy} onClick={() => setStop(null)}><Tx>Back</Tx></Button>
                </div>
              </div>
            </Card>
          )}

          {r.timeline && r.timeline.length > 0 && (
            <div>
              <b><Tx>History</Tx></b>
              <ol className="col gap-6" style={{ listStyle: 'none', padding: 0, margin: '8px 0 0' }} data-testid="gr-red-timeline">
                {r.timeline.map((e, i) => (
                  <li key={i} className="row wrap" style={{ gap: 8, fontSize: 13, alignItems: 'center' }}>
                    <Badge tone={AV.statusTone(e.status)}>{T(AV.STATUS_LABEL[e.status])}</Badge>
                    <span className="muted">{dateTimeFmt(e.at)}</span>
                    {e.by && <span>· {e.by}</span>}
                    {e.note && <span>“{e.note}”</span>}
                  </li>
                ))}
              </ol>
            </div>
          )}
        </div>
      )}
    </Drawer>
  );
}

// ================================================================================================ categories
function CategoriesTab({ categories, canEdit, onChanged }: { categories: AdminCategory[]; canEdit: boolean; onChanged: () => void }) {
  const { T, say } = useT();
  const [nameTh, setNameTh] = useState('');
  const [nameEn, setNameEn] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<AV.Msg | null>(null);
  const add = async () => {
    const code = AV.slug(nameEn);
    if (!nameTh.trim() || !nameEn.trim() || !code) { setErr({ key: 'Give the category a Thai and an English name (the English name makes its code).', vars: {} }); return; }
    if (categories.some((c) => c.code === code)) { setErr({ key: 'A category with this name already exists.', vars: {} }); return; }
    setBusy(true); setErr(null);
    try { await getRewardAdmin.saveCategory(code, { name_th: nameTh.trim(), name_en: nameEn.trim(), sort_order: 80 }); setNameTh(''); setNameEn(''); toast('success', T('Category added')); onChanged(); }
    catch (e) { setErr(AV.adminError(e)); } finally { setBusy(false); }
  };
  const toggle = async (c: AdminCategory) => {
    try { await getRewardAdmin.saveCategory(c.code, { active: !c.active }); onChanged(); } catch (e) { toast('error', say(AV.adminError(e))); }
  };
  return (
    <Card>
      <div className="col gap-12">
        <DataTable rows={categories} rowKey={(c) => c.code} pageSize={30} cols={[
          { key: 'th', header: T('Thai name'), render: (c) => <b>{c.name_th}</b> },
          { key: 'en', header: T('English name'), render: (c) => c.name_en },
          { key: 'code', header: T('Code'), render: (c) => <code>{c.code}</code>, hideSm: true },
          { key: 'n', header: T('Rewards'), num: true, render: (c) => c.rewards },
          { key: 'on', header: T('Shown'), render: (c) => (canEdit ? <Switch checked={c.active} label="Shown to customers" onChange={() => void toggle(c)} /> : <Badge tone={c.active ? 'good' : ''}>{T(c.active ? 'Yes' : 'No')}</Badge>) },
        ]} />
        {canEdit && (
          <div className="row wrap" style={{ gap: 10, alignItems: 'flex-end' }}>
            <Field label={T('Thai name')}><Input value={nameTh} maxLength={60} onChange={(e) => { setNameTh(e.target.value); setErr(null); }} data-testid="gr-cat-th" /></Field>
            <Field label={T('English name')}><Input value={nameEn} maxLength={60} onChange={(e) => { setNameEn(e.target.value); setErr(null); }} data-testid="gr-cat-en" /></Field>
            <Button variant="primary" disabled={busy} onClick={() => void add()} data-testid="gr-cat-add"><Plus size={14} /> {busy ? T('Working…') : T('Add category')}</Button>
          </div>
        )}
        <Err m={err} />
      </div>
    </Card>
  );
}
