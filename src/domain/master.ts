import type { Customer, DB, ID, Org, Product, ProductKind, Supplier } from './types';
import { Ctx, audit, fail, nid, guard } from './core';
import { versionAt, bomForProduct } from './bom';
import { onHand } from './inventory';
import { r3 } from '../lib/util';
import { isStandardSku, skuCategoryOf, skuCategoryOfCode } from './sku';

export function addCustomer(d: DB, ctx: Ctx, p: { name: string; phone: string; email?: string; group?: Customer['group']; creditLimit?: number; creditDays?: number; address?: string; marketing?: boolean }): ID {
  if (!p.name.trim()) fail('INVALID', 'Name is required');
  if (p.phone && d.customers.some((c) => c.phone === p.phone)) fail('DUPLICATE', 'A customer with this phone number already exists');
  const n = d.customers.length + 1;
  const id = nid(d, 'C');
  d.customers.push({
    id, code: `${p.group === 'wholesale' ? 'W' : 'M'}-${String(n).padStart(4, '0')}`, name: p.name.trim(), phone: p.phone, email: p.email, group: p.group ?? 'retail',
    creditLimit: p.creditLimit ?? 0, creditDays: p.creditDays ?? 0, consent: { pdpa: true, marketing: !!p.marketing, at: ctx.now }, createdAt: ctx.now, address: p.address,
  });
  return id;
}
/**
 * Find or create the customer record for a LINE member (identity and phone come from Supabase `profiles`), and
 * refresh its name and phone. Used by the customer app (the member themself) and by POS lookup (staff).
 * The phone is assigned directly rather than through updateCustomer: a demo customer may already use the same
 * number, and that must not block the real member.
 */
export function linkLineMember(d: DB, ctx: Ctx, m: { lineUserId: string; name?: string | null; phone?: string | null }): ID {
  if (!m.lineUserId) fail('INVALID', 'LINE user ID is required');
  const name = m.name?.trim() || 'LINE member';
  const phone = m.phone ?? '';
  const found = d.customers.find((x) => x.lineUserId === m.lineUserId);
  if (found) { found.name = name; found.phone = phone; return found.id; }
  const id = addCustomer(d, ctx, { name, phone: '' });
  Object.assign(d.customers.find((x) => x.id === id)!, { lineUserId: m.lineUserId, phone });
  return id;
}
/**
 * Keep the LINE id on customer cards in step with the server's customer / LINE relationships (lib/customerLine.ts mirrorChanges): {customerId: lineUserId | null}.
 * One LINE id is on one card only, as on the server. Orders, points and balances are not touched.
 */
export function setCustomerLineIds(d: DB, ctx: Ctx, changes: Record<ID, string | null>) {
  for (const [id, line] of Object.entries(changes)) {
    const c = d.customers.find((x) => x.id === id);
    if (!c || (c.lineUserId ?? null) === line) continue;
    if (line) for (const o of d.customers) if (o.id !== id && o.lineUserId === line) { delete o.lineUserId; audit(d, ctx, 'customer.line_unlink', 'customer', o.id, `${o.name}: LINE moved to ${c.name}`); }
    if (line) c.lineUserId = line; else delete c.lineUserId;
    audit(d, ctx, line ? 'customer.line_link' : 'customer.line_unlink', 'customer', id, line ? `${c.name}: linked to a LINE member` : `${c.name}: LINE unlinked`);
  }
}
export function updateCustomer(d: DB, ctx: Ctx, id: ID, patch: Partial<Customer>) {
  const c = d.customers.find((x) => x.id === id) || fail('NOT_FOUND', 'Customer not found');
  if (patch.phone && patch.phone !== c.phone && d.customers.some((x) => x.phone === patch.phone && x.id !== id)) fail('DUPLICATE', 'Another customer already uses this phone number');
  const credit = patch.creditLimit != null && patch.creditLimit !== c.creditLimit;
  Object.assign(c, patch);
  if (credit) audit(d, ctx, 'customer.credit_limit', 'customer', id, `Credit limit → ${patch.creditLimit}`, 'warn');
}

/**
 * Create or update a product. SKU codes are issued by the central database (see lib/skuApi.ts) and passed in here:
 * a NEW product must arrive with a standard code (FG-/RM-/WIP- + number) that matches its product type, and the code of an
 * existing product can never be edited. Legacy (pre-automatic) codes live in `legacySku` and are only set on create/import.
 */
export function saveProduct(d: DB, ctx: Ctx, p: Partial<Product> & { name: string; sku: string; kind: ProductKind }): ID {
  guard(d, ctx, 'catalog:edit');
  if (!p.name.trim() || !p.sku.trim()) fail('INVALID', 'Name and SKU are required');
  const dup = d.products.find((x) => x.sku.toLowerCase() === p.sku.toLowerCase() && x.id !== p.id);
  if (dup) fail('DUPLICATE', `SKU ${p.sku} is already used by ${dup.name}`);
  if (p.barcode && d.products.some((x) => x.barcode === p.barcode && x.id !== p.id)) fail('DUPLICATE', 'Barcode is already used by another product');
  if (p.id) {
    const cur = d.products.find((x) => x.id === p.id) || fail('NOT_FOUND', 'Product not found');
    if (p.sku !== cur.sku) fail('IMMUTABLE', 'SKU codes are assigned automatically and cannot be edited');
    if (skuCategoryOf(p.kind) !== skuCategoryOf(cur.kind)) fail('IMMUTABLE', 'A product cannot move between FG, RM and WIP: its SKU code is tied to the type');
    if (p.legacySku !== undefined && p.legacySku !== cur.legacySku) fail('IMMUTABLE', 'The legacy SKU code is a historical record and cannot be edited');
    if (p.price != null && p.price !== cur.price) audit(d, ctx, 'product.price', 'product', cur.id, `${cur.name}: price ${cur.price} → ${p.price}`, 'info');
    if (p.active != null && p.active !== cur.active) audit(d, ctx, 'product.status', 'product', cur.id, `${cur.name}: ${cur.active ? 'active' : 'inactive'} → ${p.active ? 'active' : 'inactive'}`, 'info');
    // sku and legacySku are never part of an edit (checked above); leaving them out also stops an `undefined` from erasing the legacy code.
    const { sku: _sku, legacySku: _legacy, ...patch } = p; // eslint-disable-line @typescript-eslint/no-unused-vars
    Object.assign(cur, patch);
    return cur.id;
  }
  if (!isStandardSku(p.sku)) fail('INVALID', 'SKU codes are generated automatically (FG-, RM- or WIP- plus a number) and cannot be typed in');
  if (skuCategoryOfCode(p.sku) !== skuCategoryOf(p.kind)) fail('INVALID', `SKU ${p.sku} does not belong to product type ${skuCategoryOf(p.kind)}`);
  const id = nid(d, 'PX');
  d.products.push({
    id: 'N' + id, sku: p.sku, legacySku: p.legacySku || undefined, brand: p.brand?.trim() || undefined, createdAt: ctx.now, name: p.name, category: p.category ?? 'General', kind: p.kind, unit: p.unit ?? 'pcs', price: p.price ?? 0, channelPrices: p.channelPrices ?? {},
    barcode: p.barcode, active: true, emoji: p.emoji ?? '📦', color: p.color ?? '#2a78d6', stdCost: p.stdCost ?? 0, levels: p.levels ?? {}, station: p.station ?? null,
    supplierId: p.supplierId, mediaIds: [], description: p.description, modifiers: p.modifiers, categoryId: p.categoryId,
  });
  return 'N' + id;
}

/**
 * Switch products between Active and Inactive. Inactive products are never deleted: they disappear from POS, the LINE app
 * and new orders/purchases, while orders, movements, journals and reports that already reference them are untouched.
 * Returns how many products actually changed (already-in-state products are skipped and not audited).
 */
export function setProductActive(d: DB, ctx: Ctx, ids: ID | ID[], active: boolean): number {
  guard(d, ctx, 'catalog:edit');
  const list = Array.isArray(ids) ? ids : [ids];
  const found = list.map((id) => d.products.find((x) => x.id === id) || fail('NOT_FOUND', `Product ${id} not found`));
  let changed = 0;
  for (const p of found) {
    if (p.active === active) continue;
    audit(d, ctx, 'product.status', 'product', p.id, `${p.name}: ${p.active ? 'active' : 'inactive'} → ${active ? 'active' : 'inactive'}`, 'info');
    p.active = active;
    changed++;
  }
  return changed;
}

/** Can this product be picked for a NEW transaction? Inactive ones cannot, except `keepId` (the value already selected on an existing document). */
export const isUsable = (p: Pick<Product, 'id' | 'active'>, keepId?: ID | null) => p.active || (keepId != null && p.id === keepId);

/**
 * A row of the central SKU registry (Supabase public.sku_registry). `sku_code` is the NEW automatic code. `origin` is 'import' (the original workbook) or 'app'
 * (issued by the app); a RegistryRow of src/rewards/api.ts (the sync feed) is accepted as it is, so `source_code` and `origin` are optional.
 */
export interface SkuMasterRow {
  sku_code: string; legacy_sku_code?: string | null; sku_category?: string | null; origin?: string | null;
  source_code?: string | null; domain: string; brand: string | null; name_full: string; product_type: string | null;
  pack_qty: number | null; unit_en: string | null; unit_th: string | null; barcode: string | null; status: string;
  cost_price: number | null; retail_price: number | null; selling_price: number | null; friend_price: number | null;
  wholesale_price: number | null; ecommerce_price: number | null; needs_review: boolean; review_notes: string | null;
  category_id?: string | null; category_name?: string | null; category_code?: string | null;
}
export interface SkuImportResult { created: number; updated: number; inactive: number; recoded: number; failed: { sku: string; error: string }[] }
export interface SkuImportOptions {
  /**
   * Used by the automatic sync (domain/skuSync.ts). For a product that already exists, only the fields the registry owns are written (name, brand, price, cost,
   * barcode, marketplace prices, active); category, unit, emoji and the description stay as this device has them. A value the registry does not have (no price, no
   * cost, no barcode, no marketplace price) never wipes what the device already holds. Without it (the default) every field is rewritten, as before.
   */
  preserveLocal?: boolean;
}

/**
 * Give an existing product its standard code. The old code is kept in `legacySku` (never overwritten once set) and the change
 * is audited. This is the ONLY way a product's SKU changes; saveProduct refuses edits. Callers must have checked permissions.
 */
function recodeProduct(d: DB, ctx: Ctx, p: Product, sku: string, legacy?: string | null) {
  if (!isStandardSku(sku)) fail('INVALID', `${sku} is not a standard SKU code`);
  if (skuCategoryOfCode(sku) !== skuCategoryOf(p.kind)) fail('INVALID', `SKU ${sku} does not belong to product type ${skuCategoryOf(p.kind)}`);
  const clash = d.products.find((x) => x.id !== p.id && x.sku.toLowerCase() === sku.toLowerCase());
  if (clash) fail('DUPLICATE', `SKU ${sku} is already used by ${clash.name}`);
  const old = p.sku;
  if (old === sku) return false;
  p.legacySku = p.legacySku ?? (legacy || (old && !isStandardSku(old) ? old : undefined));
  p.sku = sku;
  audit(d, ctx, 'product.sku', 'product', p.id, `${p.name}: SKU ${old || '(none)'} → ${sku}`, 'info');
  return true;
}

/**
 * Local promotions and loyalty multipliers name a category by its text. When the sync gives products their central category name ("POD · Puff" -> "Puff"),
 * re-key them so they keep matching the same products. Only when the old text became exactly ONE new name and no product still carries the old text;
 * anything ambiguous is left as it was and logged for staff to check.
 */
function rekeyCategories(d: DB, ctx: Ctx, renamed: Map<string, Set<string>>) {
  for (const [from, set] of renamed) {
    const uses = (d.promotions ?? []).filter((p) => p.categories?.includes(from)).length + (from in (d.loyalty?.categoryMultipliers ?? {}) ? 1 : 0);
    if (!uses) continue;
    if (set.size !== 1 || d.products.some((p) => p.category === from)) {
      audit(d, ctx, 'category.rekey_skipped', 'category', from, `Promotions / loyalty still name "${from}": it maps to ${[...set].join(', ')}. Check them.`, 'warn');
      continue;
    }
    const to = [...set][0];
    for (const p of d.promotions ?? []) if (p.categories?.includes(from)) p.categories = [...new Set(p.categories.map((c) => (c === from ? to : c)))];
    const m = d.loyalty?.categoryMultipliers;
    if (m && from in m) { if (!(to in m)) m[to] = m[from]; delete m[from]; }
    audit(d, ctx, 'category.rekey', 'category', from, `Promotions and loyalty multipliers: category "${from}" -> "${to}" (central category)`, 'info');
  }
}

/**
 * Bring the central SKU registry into this device's catalogue so POS can sell the real products. A product is matched by its
 * new code, or by the legacy code it was pulled with before the automatic system (it is then re-coded, never duplicated).
 * Main price = actual selling price (else the sticker price); cost = cost price; e-commerce price becomes the marketplace
 * channel price. A SKU with no price, or marked inactive centrally, is imported as inactive (not sellable).
 * Friend and wholesale prices are kept in the description for the cashier.
 */
export function importSkuMaster(d: DB, ctx: Ctx, rows: SkuMasterRow[], opts: SkuImportOptions = {}): SkuImportResult {
  guard(d, ctx, 'catalog:edit');
  const res: SkuImportResult = { created: 0, updated: 0, inactive: 0, recoded: 0, failed: [] };
  const bySku = (code?: string | null) => (code ? d.products.find((p) => p.sku.toLowerCase() === code.toLowerCase()) : undefined);
  const renamed = new Map<string, Set<string>>();   // old local category text -> the central category names it became (to re-key promotions and loyalty)
  for (const r of rows) {
    const cat = r.sku_category ?? skuCategoryOfCode(r.sku_code) ?? 'FG';
    const kratom = /kratom/i.test(r.domain ?? '');
    const app = r.origin === 'app'; // issued by the app: its name is exactly what was typed (the workbook's row number is only stripped from imported names)
    const kind: ProductKind = cat === 'RM' ? 'material' : cat === 'WIP' ? 'wip' : kratom ? 'finished' : 'resale';
    const existing = bySku(r.sku_code) ?? bySku(r.legacy_sku_code);
    const keep = !!existing && !!opts.preserveLocal; // sync of a product this device already has: device-owned fields are left alone
    const regPrice = r.selling_price ?? r.retail_price ?? 0;
    const price = keep && !(regPrice > 0) ? existing!.price : regPrice;
    const active = r.status === 'active' && price > 0;
    const tiers = [r.friend_price != null && `ราคาเพื่อน ${r.friend_price}`, r.wholesale_price != null && `ราคาส่ง ${r.wholesale_price}`, r.retail_price != null && r.retail_price !== price && `ราคาป้าย ${r.retail_price}`].filter(Boolean);
    const market = r.ecommerce_price != null ? { SHOPEE: r.ecommerce_price, LAZADA: r.ecommerce_price, TIKTOK: r.ecommerce_price } : {};
    try {
      if (existing && existing.sku.toLowerCase() !== r.sku_code.toLowerCase()) { recodeProduct(d, ctx, existing, r.sku_code, r.legacy_sku_code); res.recoded++; }
      const name = (app ? r.name_full.trim() : r.name_full.replace(/^\s*\d+\s+/, '').trim()) || r.sku_code;
      const owned = {
        name, brand: r.brand?.trim() || existing?.brand, price, active,
        stdCost: keep && r.cost_price == null ? existing!.stdCost : r.cost_price ?? 0,
        barcode: r.barcode ?? (keep ? existing!.barcode : undefined),
        channelPrices: keep ? { ...existing!.channelPrices, ...market } : market,
        // the central category is registry-owned once the registry has one: every device shows the same category
        ...(r.category_id ? { categoryId: r.category_id, category: (r.category_name || r.category_code || existing?.category || 'General').trim() } : {}),
      };
      if (existing && owned.category && existing.category !== owned.category) {
        if (!renamed.has(existing.category)) renamed.set(existing.category, new Set());
        renamed.get(existing.category)!.add(owned.category);
      }
      const device = keep ? {} : {
        ...(r.category_id ? {} : { category: kratom ? 'Kratom drink' : app ? r.product_type || 'General' : (r.product_type ? `POD · ${r.product_type}` : 'POD') }),
        unit: kratom ? 'bottle' : app ? r.unit_th || r.unit_en || 'pcs' : 'pcs',
        emoji: kratom ? '🍃' : app ? undefined : '💨',
        description: [r.brand, tiers.join(' · '), r.needs_review ? `ต้องตรวจสอบ: ${r.review_notes ?? ''}` : null, r.source_code && r.source_code !== r.legacy_sku_code ? `รหัสต้นฉบับ ${r.source_code}` : null].filter(Boolean).join('\n') || undefined,
      };
      // The registry allows one holder per barcode. If it says this SKU has the barcode, a product that still holds it locally AND has a registry code is stale (the barcode moved,
      // and that product's own registry row may not carry the change yet or was cleared to null, which never wipes a device value): free it, or this row would fail with
      // "barcode already used" at every sync. A product WITHOUT a registry code is the device's own data: it is never touched (the clash is reported).
      if (owned.barcode) {
        for (const o of d.products) {
          if (o.id !== existing?.id && o.barcode === owned.barcode && isStandardSku(o.sku)) {
            audit(d, ctx, 'product.barcode', 'product', o.id, `${o.name}: barcode ${o.barcode} moved to ${r.sku_code} in the central registry`, 'info');
            o.barcode = undefined;
          }
        }
      }
      const id = saveProduct(d, ctx, { id: existing?.id, sku: r.sku_code, legacySku: existing ? undefined : r.legacy_sku_code || undefined, kind: existing?.kind ?? kind, ...owned, ...device });
      // saveProduct always creates products as active; a SKU without a price must not be sellable at ฿0.
      d.products.find((p) => p.id === id)!.active = active;
      if (existing) res.updated++; else res.created++;
      if (!active) res.inactive++;
    } catch (e) {
      res.failed.push({ sku: r.sku_code, error: (e as Error).message });
    }
  }
  rekeyCategories(d, ctx, renamed);
  if (res.created || res.updated) audit(d, ctx, 'product.import', 'product', 'sku_registry', `SKU registry: ${res.created} created, ${res.updated} updated (${res.recoded} re-coded), ${res.inactive} inactive`, 'info');
  return res;
}

/**
 * Give products that still carry a pre-automatic code their standard code (issued by the central database), keeping the old
 * code in `legacySku`. Inventory, orders and every other record reference products by id, so nothing else changes.
 */
export function applySkuCodes(d: DB, ctx: Ctx, items: { productId: ID; sku: string; legacy?: string | null }[]): number {
  guard(d, ctx, 'catalog:edit');
  let changed = 0;
  for (const it of items) {
    const p = d.products.find((x) => x.id === it.productId) || fail('NOT_FOUND', `Product ${it.productId} not found`);
    if (recodeProduct(d, ctx, p, it.sku, it.legacy)) changed++;
  }
  return changed;
}

export function saveSupplier(d: DB, ctx: Ctx, p: Partial<Supplier> & { name: string }): ID {
  guard(d, ctx, 'purchasing:edit');
  if (!p.name.trim()) fail('INVALID', 'Supplier name is required');
  if (p.id) { const s = d.suppliers.find((x) => x.id === p.id) || fail('NOT_FOUND', 'Supplier not found'); Object.assign(s!, p); if ('payFrom' in p && !p.payFrom) delete s!.payFrom; return p.id; }
  const id = 'S' + (d.suppliers.length + 1);
  d.suppliers.push({ id, code: p.name.slice(0, 3).toUpperCase(), name: p.name, contact: p.contact ?? '', phone: p.phone ?? '', email: p.email, termsDays: p.termsDays ?? 30, vatable: p.vatable ?? true, rating: 3, productIds: p.productIds ?? [], taxId: p.taxId, ...(p.payFrom ? { payFrom: p.payFrom } : {}) });
  return id;
}

export function updateOrg(d: DB, ctx: Ctx, patch: Partial<Org>) {
  guard(d, ctx, 'settings:edit');
  const before = JSON.stringify(d.org);
  Object.assign(d.org, patch);
  if (JSON.stringify(d.org) !== before) audit(d, ctx, 'settings.org', 'settings', undefined, `Organization settings changed: ${Object.keys(patch).join(', ')}`, 'warn');
}

/** How many servings of a menu item can be made from the stock on hand (min over recipe components) */
export function servingsPossible(d: DB, wh: ID, productId: ID, nowIso: string): number {
  const bom = bomForProduct(d, productId);
  const v = bom && versionAt(bom, nowIso);
  if (!v) return 0;
  let n = Infinity;
  for (const c of v.components) n = Math.min(n, onHand(d, wh, c.productId) / (c.qty / v.yieldQty));
  return Number.isFinite(n) ? Math.max(0, Math.floor(r3(n))) : 0;
}
