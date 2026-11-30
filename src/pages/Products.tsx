import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Boxes, ChefHat, EyeOff, ImagePlus, Package, Plus, ShoppingBag, Star, Trash2, X } from 'lucide-react';
import { useDB, useLang } from '../domain/store';
import { saveProduct, setProductActive } from '../domain/master';
import { newSkuDetails, pushSkuDetails, saveProductEdit, setSkuActive, syncAgeLabel, syncSkusIfStale, useSkuSync } from '../domain/skuSync';
import { rewardsAdmin } from '../rewards/api';
import { DEMO_SEED } from '../domain/demo';
import { PRODUCT_KIND_LABEL, CHANNEL_LIST } from '../domain/meta';
import { globalAvgCost, lotsFor } from '../domain/inventory';
import { sellable } from '../domain/orders';
import { EMPTY_PRODUCT_FILTER, PRODUCT_CARDS, STATUS_LABEL, cardCounts, filterProducts, pressProductCard, selectedCard, type ProductCardId, type ProductFilter } from '../domain/productFilters';
import { bomForProduct, rollup, versionAt } from '../domain/bom';
import { priceHistory } from '../domain/purchasing';
import { Badge, Button, Card, ChannelChip, Check, DataTable, Drawer, Empty, Field, Input, KV, Kpi, Modal, NumInput, PageHead, Select, Switch, Tabs, Textarea, useConfirm, useHas, useRun, Tx } from '../ui/kit';
import { LineChart } from '../ui/charts';
import { MediaImg, ProductEmoji } from '../ui/shared';
import { uploadMedia } from '../ui/upload';
import { isShopSku, MAX_PICTURES, sendPictures } from '../shop/productPictures';
import { LocalShopStatus, ShopPictures, useShopPictures } from '../shop/PicturePanel';
import { toast, useStore } from '../domain/store';
import { cx, dateFmt, money, money0, pct, qtyFmt, shortDay, dayKey } from '../lib/util';
import type { DB, ID, Product, ProductKind } from '../domain/types';
import { t as tl } from '../lib/i18n';
import { SkuCodesButton } from '../ui/SkuCodesButton';
import { KINDS_OF_CATEGORY, SKU_CATEGORIES, SKU_CATEGORY_LABEL, isStandardSku, skuCategoryOf, type SkuCategory } from '../domain/sku';
import { newClientRef, peekSku, reserveSku, voidSku } from '../lib/skuApi';
import { categoryChoices, categoryName, useCategories, useCategoryStore } from '../lib/categoryApi';
import { ProductAccounts, ProductCodesHint } from '../finance/moneyUi';

/** The marketplace prices the central registry owns (its e-commerce price, see importSkuMaster): read-only on this device for products that have a registry code. */
const REGISTRY_MARKET: string[] = ['SHOPEE', 'LAZADA', 'TIKTOK'];

export default function Products() {
  const db = useDB();
  const lang = useLang();
  const [sp, setSp] = useSearchParams();
  const canCreate = useHas('catalog:create');
  const canEdit = useHas('catalog:edit');
  const canCost = useHas('finance:cost');
  const [f, setF] = useState<ProductFilter>(EMPTY_PRODUCT_FILTER);
  const set = (patch: Partial<ProductFilter>) => setF((x) => ({ ...x, ...patch }));
  const listRef = useRef<HTMLDivElement>(null);
  const [adding, setAdding] = useState(false);
  const sync = useSkuSync();
  const packs = usePackCodes();
  const cats = useCategories(!DEMO_SEED);
  const catsOn = cats.status === 'ready';
  const catById = useMemo(() => new Map(cats.items.map((c) => [c.id, c])), [cats.items]);
  const catLabel = (p: Product) => { const c = p.categoryId ? catById.get(p.categoryId) : undefined; return c ? categoryName(c, lang === 'en' ? 'en' : 'th') : p.category; };
  // Opening the page brings in what changed in the central registry (one small call when nothing did), unless that already happened within the last 5 minutes.
  useEffect(() => { if (canEdit && !DEMO_SEED) void syncSkusIfStale(); }, [canEdit]);
  const openId = sp.get('p');
  const stock = useMemo(() => { const m: Record<ID, number> = {}; for (const k in db.balances) { const pid = k.split('|')[1]; m[pid] = (m[pid] || 0) + db.balances[k].qty; } return m; }, [db.balances]);
  // "Not synced yet": no registry code (the product exists only on this device), or its price and details are still waiting to be uploaded.
  const notSynced = (p: Product) => !isStandardSku(p.sku) || sync.waiting.includes(p.sku);
  const inCategory = (p: Product, c: string) => (c === '__none__' ? !p.categoryId : p.categoryId === c || catById.get(p.categoryId ?? '')?.parent_id === c);
  const text = (p: Product) => `${p.name} ${p.sku} ${p.legacySku ?? ''} ${p.barcode ?? ''} ${p.brand ?? ''} ${p.category} ${catLabel(p)} ${p.description ?? ''}`;
  const rows = filterProducts(db.products, f, { notSynced, inCategory, text });
  const counts = useMemo(() => cardCounts(db.products), [db.products]);
  const card = selectedCard(f);
  const key = JSON.stringify(f);
  const pickCard = (id: ProductCardId) => {
    setF((x) => pressProductCard(x, id));
    if (window.matchMedia('(max-width: 900px)').matches) setTimeout(() => listRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50);   // the cards fill a phone: show what was filtered
  };
  return (
    <>
      <PageHead title="Products" desc="One catalog for resale goods, manufactured goods, menu items (recipes), raw materials and packaging — with channel prices, images and cost history."
        actions={<>{canEdit && <SkuCodesButton />}{canCreate && <Button variant="primary" onClick={() => setAdding(true)}><Plus size={15} />{' '}<Tx>New product</Tx></Button>}</>} />
      {canEdit && !DEMO_SEED && <SyncBanner sync={sync} />}
      <div className="grid prod-cards mb16" role="group" aria-label={tl(lang, 'Filter by summary card')} data-testid="product-cards">
        {PRODUCT_CARDS.map((c) => (
          <Kpi key={c.id} label={c.label} icon={CARD_ICON[c.id]} value={counts[c.id]} active={card === c.id} onClick={() => pickCard(c.id)}
            sub={c.id === 'all' ? <Tx vars={{ n: db.products.filter(sellable).length }}>{'{n} sellable'}</Tx> : c.sub} />
        ))}
      </div>
      <div ref={listRef} style={{ scrollMarginTop: 70 }}>
      <div className="row between wrap mb8" style={{ gap: 8, minHeight: 30 }} role="status" data-testid="products-showing">
        <span>{tl(lang, 'Showing')}: <b>{tl(lang, !card ? 'Filtered products' : card === 'all' ? 'All products' : PRODUCT_CARDS.find((c) => c.id === card)!.label)}</b> · {tl(lang, '{n} of {m} products', { n: rows.length, m: db.products.length })}</span>
        {key !== JSON.stringify(EMPTY_PRODUCT_FILTER) && <Button size="sm" onClick={() => setF(EMPTY_PRODUCT_FILTER)}><X size={13} />{' '}<Tx>Show all products</Tx></Button>}
      </div>
      <Card flush>
        <DataTable rows={rows} rowKey={(p) => p.id} pageSize={14} onRow={(p) => setSp({ p: p.id })} query={f.q} onQuery={(q) => set({ q })} resetKey={key}
          empty={!db.products.length ? undefined : <Empty title="No products match" hint="Clear the search or choose another card." />}
          toolbar={<><Select sm style={{ width: 'auto' }} value={f.skuType} onChange={(e) => set({ skuType: e.target.value as ProductFilter['skuType'] })} aria-label={tl(lang, 'SKU type')}><option value="">All SKU types</option>{SKU_CATEGORIES.map((c) => <option key={c} value={c}>{SKU_CATEGORY_LABEL[c]}</option>)}</Select><Select sm style={{ width: 'auto' }} value={f.kind} onChange={(e) => set({ kind: e.target.value as ProductFilter['kind'] })} aria-label={tl(lang, 'Type')}><option value="">All types</option>{Object.entries(PRODUCT_KIND_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}<option value="raw">Raw & packaging</option></Select><Select sm style={{ width: 'auto' }} value={f.status} onChange={(e) => set({ status: e.target.value as ProductFilter['status'] })} aria-label={tl(lang, 'Status')}><option value="">All statuses</option>{Object.entries(STATUS_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select>{catsOn && <Select sm style={{ width: 'auto' }} value={f.category} onChange={(e) => set({ category: e.target.value })} aria-label={tl(lang, 'Category')}><option value="">{tl(lang, 'All categories')}</option>{cats.items.filter((c) => c.is_group || c.product_count > 0 || c.is_active).map((c) => <option key={c.id} value={c.id}>{c.is_group ? '▸ ' : c.parent_id ? '\u00a0\u00a0' : ''}{categoryName(c, lang === 'en' ? 'en' : 'th')}{c.is_active ? '' : ` (${tl(lang, 'inactive')})`}</option>)}<option value="__none__">{tl(lang, 'No category yet')}</option></Select>}</>}
          cols={[
            { key: 'n', header: 'Product', sort: (p) => p.name, render: (p) => <div className="row"><ProductEmoji p={p} size={36} /><div><b>{p.name}</b>{packs.has(p.sku) && <>{' '}<span title={tl(lang, 'Promotion pack')}><Badge tone="info">Pack</Badge></span></>}<div className="sub">{p.sku}{p.barcode ? ` · ${p.barcode}` : ''}</div></div></div> },
            { key: 'k', header: 'Type', hideSm: true, render: (p) => <Badge><Tx>{PRODUCT_KIND_LABEL[p.kind]}</Tx></Badge> },
            { key: 'c', header: 'Category', hideSm: true, sort: (p) => catLabel(p), render: (p) => catLabel(p) },
            { key: 'p', header: 'Price', num: true, sort: (p) => p.price, render: (p) => (p.price ? money(p.price) : <span className="muted">–</span>) },
            ...(canCost ? [{ key: 'cost', header: 'Avg cost', num: true, render: (p: Product) => money(p.kind === 'menu' ? (bomForProduct(db, p.id) ? rollupPerUnit(db, p.id) : p.stdCost) : globalAvgCost(db, p.id)) }, { key: 'm', header: 'Margin', num: true, render: (p: Product) => { if (!p.price) return <span className="muted">–</span>; const c = p.kind === 'menu' ? rollupPerUnit(db, p.id) : globalAvgCost(db, p.id); return pct((p.price / 1.07 - c) / (p.price / 1.07), 0); } }] : []),
            { key: 's', header: 'On hand', num: true, sort: (p) => stock[p.id] || 0, render: (p) => (p.kind === 'menu' ? <span className="muted"><Tx>recipe</Tx></span> : `${qtyFmt(stock[p.id] || 0)} ${p.unit}`) },
            { key: 'a', header: 'Status', sort: (p) => (p.active ? 1 : 0), render: (p) => <ProductStatus p={p} /> },
          ]} />
      </Card>
      </div>
      {adding && <NewProduct onClose={() => setAdding(false)} onCreated={(id) => { setAdding(false); setSp({ p: id }); }} />}
      {openId && <ProductDrawer id={openId} onClose={() => setSp({})} />}
    </>
  );
}
const CARD_ICON: Record<ProductCardId, ReactNode> = { all: <Package size={15} />, onsale: <ShoppingBag size={15} />, menu: <ChefHat size={15} />, raw: <Boxes size={15} />, inactive: <EyeOff size={15} /> };
/** Products that are packs of the online shop's promotions (rewardsAdmin.packs). Failure-silent: without the list there is simply no badge. */
function usePackCodes(): Set<string> {
  const [codes, setCodes] = useState<Set<string>>(() => new Set());
  useEffect(() => {
    if (DEMO_SEED) return undefined;                  // the demo build has no online shop and must not call the real project
    let live = true;
    rewardsAdmin.packs().then((ps) => { if (live && Array.isArray(ps)) setCodes(new Set(ps.map((x) => x.pack_sku_code))); }).catch(() => undefined);
    return () => { live = false; };
  }, []);
  return codes;
}

/** "Synced 2 min ago" / "Sync failed - retry", plus the SKUs the device could not apply and the details still waiting to be uploaded. */
function SyncBanner({ sync }: { sync: ReturnType<typeof useSkuSync> }) {
  const lang = useLang();
  const [now, setNow] = useState(() => Date.now());
  const [open, setOpen] = useState(false);
  useEffect(() => { const i = setInterval(() => setNow(Date.now()), 30_000); return () => clearInterval(i); }, []);
  const age = syncAgeLabel(sync.lastOkAt, now);
  const syncing = sync.state === 'syncing';
  const failed = sync.state === 'error';
  const unapplied = !failed && sync.failed.length > 0;
  return (
    <div className={cx('banner mb16', failed ? 'bad' : unapplied ? 'warn' : '')} role="status">
      <div className="grow">
        <div>
          {syncing ? tl(lang, 'Syncing SKUs…') : failed ? tl(lang, sync.error ?? 'The SKU service returned an error.') : age ? tl(lang, age.text, age.vars) : tl(lang, 'Not synced on this device yet')}
          {unapplied && <> · {tl(lang, '{n} SKUs could not be applied', { n: sync.failed.length })}{' '}<Button size="sm" variant="ghost" onClick={() => setOpen(!open)}>{tl(lang, open ? 'Hide details' : 'Show details')}</Button></>}
          {sync.waiting.length > 0 && <> · {tl(lang, '{n} waiting to upload', { n: sync.waiting.length })}</>}
        </div>
        {unapplied && open && (
          <div className="sub mt8">
            {sync.failed.slice(0, 10).map((f) => <div key={f.sku}><span className="mono">{f.sku}</span>{' '}{f.error}</div>)}
            {sync.failed.length > 10 && <div>…</div>}
            <div>{tl(lang, 'They are tried again at every sync.')}</div>
          </div>
        )}
      </div>
      {failed
        ? <Button size="sm" onClick={() => sync.run()}>{tl(lang, 'Sync failed - retry')}</Button>
        : null}
    </div>
  );
}

/**
 * Status badge (always visible) + on/off switch (only for people who can edit the catalogue; others just see the badge).
 * A product that has a registry code is switched in the central registry (it owns the status; the device is then re-synced), so the next sync cannot flip it back and
 * other devices follow. A product without a registry code (it exists only on this device) is switched locally, as before.
 */
function ProductStatus({ p }: { p: Product }) {
  const lang = useLang();
  const run = useRun();
  const canEdit = useHas('catalog:edit');
  const [busy, setBusy] = useState(false);
  // The switch takes effect at once (FB-001005): no confirmation dialog. It is fully reversible (nothing is deleted; past orders, stock and reports keep
  // the product), and the toast says what happened, so a wrong tap is one tap to undo.
  const toggle = async (next: boolean) => {
    if (!isStandardSku(p.sku)) { run((d, c) => setProductActive(d, c, p.id, next), { ok: next ? 'Product activated' : 'Product deactivated', perm: 'catalog:edit' }); return; }
    if (busy) return;
    setBusy(true);
    try {
      const r = await setSkuActive(p, next);
      if (!r.ok) toast('error', tl(lang, 'Could not change the status of {sku}: {e}', { sku: p.sku, e: tl(lang, r.error) }));
      else if (next && r.localActive === false) toast('info', tl(lang, 'Activated in the central database, but it has no price there, so it stays inactive on this device until a price is set.'));
      else toast('success', tl(lang, next ? 'Product activated' : 'Product deactivated'));
    } finally { setBusy(false); }
  };
  return (
    <div className="row gap-8">
      <Badge tone={p.active ? 'good' : 'warn'} dot>{p.active ? 'Active' : 'Inactive'}</Badge>
      {canEdit && <Switch checked={p.active} onChange={toggle} label={p.active ? 'Deactivate product' : 'Activate product'} />}
    </div>
  );
}
/** Registered categories only (never free text), under their group. `keep` shows the product's current category even if it was deactivated. */
function CategorySelect({ value, onChange, disabled, keep }: { value: string; onChange: (id: string) => void; disabled?: boolean; keep?: string | null }) {
  const lang = useLang();
  const { items } = useCategoryStore();
  const l = lang === 'en' ? 'en' : 'th';
  const opt = (c: (typeof items)[number]) => <option key={c.id} value={c.id}>{categoryName(c, l)}{c.is_active ? '' : ` (${tl(lang, 'inactive')})`}</option>;
  return (
    <Select value={value} disabled={disabled} onChange={(e) => e.target.value && onChange(e.target.value)} data-testid="category-select">
      <option value="" disabled>{tl(lang, 'Choose a category…')}</option>
      {categoryChoices(items, keep).map((g) => (g.group ? <optgroup key={g.group.id} label={categoryName(g.group, l)}>{g.items.map(opt)}</optgroup> : g.items.map(opt)))}
    </Select>
  );
}
function rollupPerUnit(db: DB, pid: ID) {
  const b = bomForProduct(db, pid);
  const v = b && versionAt(b, new Date().toISOString());
  return v ? rollup(db, v).perUnit : 0;
}

/**
 * New product. Employees only pick FG / RM / WIP: the code is issued by the central database (never typed or built here).
 * The code shown while filling in is a PREVIEW; the real number is reserved when the product is saved, as the last step
 * after local validation, with a request id so a retry or double click can never consume a second number.
 */
function NewProduct({ onClose, onCreated }: { onClose: () => void; onCreated: (id: ID) => void }) {
  const lang = useLang();
  const db = useDB();
  const run = useRun();
  const canSave = useHas('catalog:create') && useHas('catalog:edit');
  const [f, setF] = useState({ name: '', cat: 'FG' as SkuCategory, kind: 'resale' as ProductKind, category: 'General', categoryId: '', brand: '', unit: 'pcs', price: 0, stdCost: 0, barcode: '' });
  const catStore = useCategoryStore();
  const catsOn = catStore.status === 'ready';
  const [preview, setPreview] = useState<string | null>(null);
  const [previewErr, setPreviewErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const ref = useRef(newClientRef());
  useEffect(() => {
    let live = true;
    setPreview(null); setPreviewErr(null);
    peekSku(f.cat).then((c) => live && setPreview(c)).catch((e) => live && setPreviewErr((e as Error).message));
    return () => { live = false; };
  }, [f.cat]);
  const setCat = (cat: SkuCategory) => setF({ ...f, cat, kind: KINDS_OF_CATEGORY[cat][0] });
  const create = async () => {
    if (busy) return;
    if (!canSave) { toast('error', tl(lang, 'You do not have permission to create products')); return; }
    if (!f.name.trim()) { toast('error', tl(lang, 'Name is required')); return; }
    if (catsOn && !f.categoryId) { toast('error', tl(lang, 'Choose a category from the list')); return; }
    const chosen = catsOn ? catStore.items.find((c) => c.id === f.categoryId && c.is_active && !c.is_group) : undefined;
    if (catsOn && !chosen) { toast('error', tl(lang, 'That category is no longer available. Choose another one.')); return; }
    if (f.barcode && db.products.some((x) => x.barcode === f.barcode)) { toast('error', tl(lang, 'Barcode is already used by another product')); return; }
    setBusy(true);
    try {
      const sku = await reserveSku(f.cat, f.name.trim(), ref.current);
      const id = run((d, c) => saveProduct(d, c, { name: f.name.trim(), sku: sku.code, kind: f.kind, category: chosen ? chosen.name_th : f.category, categoryId: chosen?.id, brand: f.brand.trim() || undefined, unit: f.unit, price: f.price, stdCost: f.stdCost, barcode: f.barcode || undefined }), { perm: 'catalog:create' });
      if (!id) { // saved nowhere: void the reserved code (it is never reused) and use a fresh request id next time
        await voidSku(sku.code, 'product could not be saved on this device').catch(() => undefined);
        ref.current = newClientRef();
        return;
      }
      toast('success', tl(lang, 'Product created — SKU code {code} was generated automatically', { code: sku.code }));
      // The registry only knows the name so far: send the price, cost, barcode, brand and unit too, so the shop and the other devices have them. The product is
      // already saved here; if the upload fails it is kept and re-sent by the next sync, and the person is told.
      const up = await pushSkuDetails(sku.code, newSkuDetails({ name: f.name, price: f.price, stdCost: f.stdCost, barcode: f.barcode, brand: f.brand, unit: f.unit, categoryId: chosen?.id }));
      if (!up.ok) toast('error', tl(lang, 'The product is saved on this device, but its price and details could not be sent to the central database ({e}). They will be sent again at the next sync.', { e: tl(lang, up.error) }));
      onCreated(id);
    } catch (e) {
      toast('error', (e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal title="New product" onClose={onClose} footer={<><Button onClick={onClose}><Tx>Cancel</Tx></Button><Button variant="primary" onClick={create}>{busy ? <Tx>Creating…</Tx> : <Tx>Create</Tx>}</Button></>}>
      <div className="form-grid">
        <Field label="SKU type"><Select value={f.cat} onChange={(e) => setCat(e.target.value as SkuCategory)}>{SKU_CATEGORIES.map((c) => <option key={c} value={c}>{SKU_CATEGORY_LABEL[c]}</option>)}</Select></Field>
        <Field label="SKU code" hint={previewErr ?? 'Generated automatically. The final number is reserved when you save.'}><Input className="mono" readOnly aria-readonly="true" value={preview ?? (previewErr ? '–' : '…')} /></Field>
        <Field label="Name" full><Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
        <Field label="Barcode"><Input value={f.barcode} onChange={(e) => setF({ ...f, barcode: e.target.value })} /></Field>
        <Field label="Brand"><Input value={f.brand} onChange={(e) => setF({ ...f, brand: e.target.value })} /></Field>
        <Field label="Kind"><Select value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value as ProductKind })}>{KINDS_OF_CATEGORY[f.cat].map((k) => <option key={k} value={k}>{PRODUCT_KIND_LABEL[k]}</option>)}</Select></Field>
        <Field label="Category" hint={catsOn ? 'Choose from the registered categories. New categories are added on the Categories page.' : undefined}>{catsOn ? <CategorySelect value={f.categoryId} onChange={(id) => setF({ ...f, categoryId: id })} /> : <Input value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })} />}</Field>
        <Field label="Unit"><Input value={f.unit} onChange={(e) => setF({ ...f, unit: e.target.value })} /></Field>
        <Field label="Selling price (฿, incl. VAT)"><NumInput value={f.price} onChange={(n) => setF({ ...f, price: n || 0 })} /></Field>
        <Field label="Standard cost (฿)"><NumInput value={f.stdCost} onChange={(n) => setF({ ...f, stdCost: n || 0 })} /></Field>
        <ProductCodesHint kind={f.kind} />
      </div>
    </Modal>
  );
}

function ProductDrawer({ id, onClose }: { id: ID; onClose: () => void }) {
  const lang = useLang();
  const db = useDB();
  const run = useRun();
  const confirm = useConfirm();
  const canEdit = useHas('catalog:edit');
  const canCost = useHas('finance:cost');
  const canMedia = useHas('media:create') || canEdit;
  const [tab, setTab] = useState<'details' | 'images' | 'stock' | 'channels' | 'accounts'>('details');
  const catStore = useCategoryStore();
  const catsOn = catStore.status === 'ready';
  const p = db.products.find((x) => x.id === id);
  const [f, setF] = useState<Product | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const onShop = !DEMO_SEED && isShopSku(p?.sku);
  const pics = useShopPictures(onShop && tab === 'images' ? p!.sku : null);
  if (!p) return null;
  const cur = f ?? p;
  const set = (patch: Partial<Product>) => setF({ ...cur, ...patch });
  const imgs = p.mediaIds.map((m) => db.media.find((x) => x.id === m)).filter(Boolean);
  const hist = priceHistory(db, p.id);
  const bom = bomForProduct(db, p.id);
  const ver = bom && versionAt(bom, new Date().toISOString());
  const roll = ver ? rollup(db, ver) : null;
  const lots = lotsFor(db, p.id);
  const balances = db.warehouses.map((w) => ({ w, b: db.balances[`${w.id}|${p.id}`] })).filter((x) => x.b && Math.abs(x.b.qty) > 0.0005);
  const avg = globalAvgCost(db, p.id);
  // The registry owns name, price, cost, barcode, brand, unit and status: for a product with a registry code those go to the registry first and are saved here only once it
  // accepted them. On a refusal the error is shown, nothing is changed on this device, and the drawer stays open with the edits (see saveProductEdit).
  const saveDetails = async () => {
    if (!f || saving) return;
    setSaving(true);
    try {
      const r = await saveProductEdit(p, { ...f, mediaIds: p.mediaIds });      // pictures are saved on their own: an edit begun before one was added must not take it away again
      if (!r.ok) { toast('error', tl(lang, r.error)); return; }
      toast('success', tl(lang, 'Product saved'));
      if (f.active && !p.active && r.localActive === false) toast('info', tl(lang, 'Activated in the central database, but it has no price there, so it stays inactive on this device until a price is set.'));
      setF(null);
    } finally { setSaving(false); }
  };

  return (
    <Drawer title={<span className="row gap-6"><ProductEmoji p={p} size={32} />{p.name}</span>} sub={<>{p.sku} · <Tx>{PRODUCT_KIND_LABEL[p.kind]}</Tx></>} onClose={onClose}
      footer={tab === 'details' && canEdit ? <><Button onClick={() => setF(null)} disabled={!f}><Tx>Reset</Tx></Button><Button variant="primary" disabled={!f || saving} onClick={saveDetails}><Tx>Save changes</Tx></Button></> : undefined}>
      <Tabs value={tab} onChange={setTab} tabs={[{ v: 'details', label: 'Details' }, { v: 'images', label: 'Images', count: imgs.length || '' }, { v: 'stock', label: 'Stock & cost' }, { v: 'channels', label: 'Channels' }, { v: 'accounts', label: 'Accounts' }]} />
      {tab === 'accounts' && <ProductAccounts kind={p.kind} />}
      {tab === 'details' && (
        <div className="form-grid">
          <Field label="Name" full><Input value={cur.name} disabled={!canEdit} onChange={(e) => set({ name: e.target.value })} /></Field>
          <Field label="SKU code" hint={cur.legacySku ? tl(lang, 'Legacy code: {c}', { c: cur.legacySku }) : isStandardSku(cur.sku) ? 'Assigned automatically; it cannot be edited.' : 'Old-style code. Use “Assign standard SKU codes” on the Products page to give it a standard one.'}><Input className="mono" readOnly aria-readonly="true" value={cur.sku} /></Field>
          <Field label="Barcode"><Input value={cur.barcode ?? ''} disabled={!canEdit} onChange={(e) => set({ barcode: e.target.value || undefined })} /></Field>
          <Field label="Category" hint={catsOn && p.categoryId && !catStore.items.find((c) => c.id === p.categoryId)?.is_active ? 'This category is inactive. The product keeps it until you choose another one.' : undefined}>{catsOn
            ? <CategorySelect value={cur.categoryId ?? ''} keep={p.categoryId} disabled={!canEdit} onChange={(id) => { const c = catStore.items.find((x) => x.id === id); if (c) set({ categoryId: c.id, category: c.name_th }); }} />
            : <Input value={cur.category} disabled={!canEdit} onChange={(e) => set({ category: e.target.value })} />}</Field>
          <Field label="Brand"><Input value={cur.brand ?? ''} disabled={!canEdit} onChange={(e) => set({ brand: e.target.value || undefined })} /></Field>
          <Field label="Unit"><Input value={cur.unit} disabled={!canEdit} onChange={(e) => set({ unit: e.target.value })} /></Field>
          <Field label="Price (฿, incl. VAT)"><NumInput value={cur.price} disabled={!canEdit} onChange={(n) => set({ price: n || 0 })} /></Field>
          {canCost && <Field label="Standard cost (฿)"><NumInput value={cur.stdCost} disabled={!canEdit} onChange={(n) => set({ stdCost: n || 0 })} /></Field>}
          <Field label="Prep station"><Select value={cur.station ?? ''} disabled={!canEdit} onChange={(e) => set({ station: (e.target.value || null) as Product['station'] })}><option value="">None</option><option value="kitchen">Kitchen</option><option value="beverage">Beverage</option></Select></Field>
          <Field label="Description" full><Textarea value={cur.description ?? ''} disabled={!canEdit} onChange={(e) => set({ description: e.target.value })} /></Field>
          <div className="full"><Check checked={cur.active} onChange={(v) => canEdit && set({ active: v })}><Tx>Active (available for sale)</Tx></Check></div>
          {['resale', 'finished', 'menu'].includes(cur.kind) && (
            <div className="full"><div className="lbl-s mb8"><Tx>Channel-specific prices (blank = default)</Tx></div>
              {isStandardSku(cur.sku) && <div className="muted mb8" style={{ fontSize: 12 }}><Tx>Marketplace prices (Shopee, Lazada, TikTok) are set in the central registry and cannot be changed here.</Tx></div>}
              <div className="grid g3" style={{ gap: 10 }}>{CHANNEL_LIST.filter((c) => c.code !== 'POS').map((c) => <Field key={c.code} label={c.short}><NumInput value={cur.channelPrices[c.code] ?? ''} disabled={!canEdit || (isStandardSku(cur.sku) && REGISTRY_MARKET.includes(c.code))} onChange={(n) => set({ channelPrices: { ...cur.channelPrices, [c.code]: isNaN(n) ? undefined : n } })} /></Field>)}</div></div>
          )}
          <div className="full"><div className="lbl-s mb8"><Tx>Reorder levels per warehouse</Tx></div>
            {db.warehouses.map((w) => <div key={w.id} className="row mb8"><span style={{ width: 190 }}>{w.name}</span><NumInput style={{ width: 90 }} placeholder={tl(lang, 'min')} disabled={!canEdit} value={cur.levels[w.id]?.min ?? ''} onChange={(n) => set({ levels: { ...cur.levels, [w.id]: { min: n || 0, max: cur.levels[w.id]?.max ?? 0 } } })} /><NumInput style={{ width: 90 }} placeholder={tl(lang, 'max')} disabled={!canEdit} value={cur.levels[w.id]?.max ?? ''} onChange={(n) => set({ levels: { ...cur.levels, [w.id]: { min: cur.levels[w.id]?.min ?? 0, max: n || 0 } } })} /></div>)}</div>
        </div>
      )}
      {tab === 'images' && (
        <div className="col">
          <input ref={fileRef} type="file" accept="image/jpeg,image/png,image/webp" multiple hidden onChange={async (e) => {
            const files = Array.from(e.target.files ?? []);
            e.target.value = '';
            setBusy(true);
            const added: string[] = [];
            for (const file of files) {
              try { const mid = await uploadMedia(file, 'product_image', { type: 'product', id: p.id }); added.push(mid); run((d) => { d.products.find((x) => x.id === p.id)!.mediaIds.push(mid); }, { ok: `${file.name} uploaded — thumbnails generated` }); } catch (err) { toast('error', (err as Error).message); }
            }
            // customers see the pictures of the online shop, not the ones of this browser: put them there too, and say so when that did not work
            if (onShop && added.length) {
              try {
                const r = await sendPictures(p.sku, useStore.getState().db.media.filter((m) => added.includes(m.id)));
                if (r.added) toast('success', tl(lang, '{n} pictures are now in the online shop', { n: r.added }));
                if (r.full) toast('error', tl(lang, 'The online shop keeps at most {n} pictures for a product: the rest stay in this browser', { n: MAX_PICTURES }));
              } catch (err) { toast('error', tl(lang, 'Saved in this browser only. The online shop did not take the picture: {e}', { e: (err as Error).message })); }
            }
            setBusy(false);
          }} />
          {onShop ? <ShopPictures sku={p.sku} pics={pics} canEdit={canEdit} /> : !DEMO_SEED && <div className="muted" style={{ fontSize: 12.5 }}><Tx>This product has no finished-goods SKU code, so it is not in the online shop: pictures stay in this browser.</Tx></div>}
          {canMedia && <div className="dropzone" onClick={() => fileRef.current?.click()}><ImagePlus size={26} /><div><b>{busy ? <Tx>{'Processing…'}</Tx> : <Tx>{'Add images'}</Tx>}</b></div><div className="muted" style={{ fontSize: 12 }}><Tx>JPEG / PNG / WebP · max 8 MB · content type is verified, thumbnails & optimised WebP are generated automatically</Tx></div></div>}
          {onShop && imgs.length > 0 && <b className="mt8"><Tx>Pictures in this browser (POS and back office)</Tx></b>}
          {imgs.length === 0 && !onShop && <Empty title="No images yet" hint="The product shows its emoji until a picture is uploaded." />}
          <div className="grid g2" style={{ gap: 10 }}>
            {imgs.map((m, i) => m && (
              <div key={m.id} className="card card-b">
                <MediaImg m={m} variant="web" size={140} />
                <div className="row between mt8"><span style={{ fontSize: 12 }}>{m.name}<div className="muted">{(m.size / 1024).toFixed(0)}{' '}<Tx>KB ·</Tx>{' '}{m.width}×{m.height} · <Badge tone={m.status === 'available' ? 'good' : m.status === 'scanning' ? 'warn' : 'bad'}>{m.status}</Badge></div></span></div>
                {onShop && <LocalShopStatus m={m} pics={pics} canEdit={canEdit} />}
                <div className="row mt8">{i === 0 ? <Badge tone="info"><Star size={11} />{' '}<Tx>main</Tx></Badge> : canEdit && <Button size="sm" onClick={() => run((d) => { const pr = d.products.find((x) => x.id === p.id)!; pr.mediaIds = [m.id, ...pr.mediaIds.filter((x) => x !== m.id)]; }, { ok: 'Main image changed' })}><Tx>Make main</Tx></Button>}
                  {canEdit && <Button size="sm" variant="ghost" onClick={async () => { const x = await confirm({ title: 'Remove image?', body: 'The file record is kept in Media & documents for audit; it is just unlinked from this product.', danger: true }); if (x.ok) run((d) => { const pr = d.products.find((y) => y.id === p.id)!; pr.mediaIds = pr.mediaIds.filter((y) => y !== m.id); }, { ok: 'Image unlinked' }); }}><Trash2 size={14} /></Button>}</div>
              </div>))}
          </div>
        </div>
      )}
      {tab === 'stock' && (
        <div className="col gap-16">
          {p.kind !== 'menu' && <Card title="On hand by warehouse" flush>{balances.length ? <table className="t compact"><thead><tr><th><Tx>Warehouse</Tx></th><th className="num"><Tx>Qty</Tx></th>{canCost && <th className="num"><Tx>Value</Tx></th>}{canCost && <th className="num"><Tx>Avg cost</Tx></th>}</tr></thead><tbody>{balances.map(({ w, b }) => <tr key={w.id}><td>{w.name}</td><td className="num">{qtyFmt(b.qty)} {p.unit}</td>{canCost && <td className="num">{money(b.value)}</td>}{canCost && <td className="num">{money(b.qty ? b.value / b.qty : 0)}</td>}</tr>)}</tbody></table> : <Empty title="No stock on hand" />}</Card>}
          {canCost && roll && <Card title="BOM cost roll-up" sub={`v${ver!.version} · batch yield ${ver!.yieldQty} ${p.unit}`}><KV items={[['Materials & packaging / unit', money(roll.materialsPerUnit)], ['Labor & overhead / unit', money(roll.conversionPerUnit)], [<b key="u"><Tx>Cost per unit</Tx></b>, <b key="uu">{money(roll.perUnit)}</b>], ['Standard cost', money(p.stdCost)], ['Variance vs standard', <span key="v" className={roll.perUnit > p.stdCost ? 'bad' : 'good'}>{money(roll.perUnit - p.stdCost)}</span>]]} /></Card>}
          {canCost && p.kind !== 'menu' && <Card title="Cost" sub="weighted average across warehouses"><KV items={[['Average cost', money(avg)], ['Standard cost', money(p.stdCost)], ['Latest purchase', hist.length ? money(hist[hist.length - 1].unitCost + hist[hist.length - 1].landed) : '–']]} /></Card>}
          {canCost && hist.length > 1 && <Card title="Purchase price history" sub="unit cost incl. landed"><LineChart height={170} fmt={(n) => money(n)} data={hist.map((h) => ({ label: shortDay(dayKey(h.ts)), values: { c: h.unitCost + h.landed } }))} series={[{ key: 'c', label: 'Unit cost', color: 'var(--s1)' }]} /></Card>}
          {lots.length > 0 && <Card title="Lots & expiry (FEFO)" flush><table className="t compact"><thead><tr><th><Tx>Lot</Tx></th><th><Tx>Expiry</Tx></th><th className="num"><Tx>Remaining</Tx></th></tr></thead><tbody>{lots.slice(0, 8).map((l, i) => <tr key={i}><td className="mono">{l.lot}</td><td>{l.expiry ? dateFmt(l.expiry) : '–'}</td><td className="num">{qtyFmt(l.remaining)}</td></tr>)}</tbody></table></Card>}
        </div>
      )}
      {tab === 'channels' && (
        <div className="col">
          <div className="muted"><Tx>Listings that map to this product (edit in Channels → SKU mapping).</Tx></div>
          {db.mappings.filter((m) => m.productId === p.id).map((m) => <div key={m.id} className="row between card card-b"><span className="row"><ChannelChip c={m.channel} /><span className="mono">{m.externalSku}</span></span><span className="muted">{m.externalName}</span></div>)}
          {!db.mappings.some((m) => m.productId === p.id) && <Empty title="Not listed on any marketplace" />}
        </div>
      )}
    </Drawer>
  );
}
export const _p = money0;
