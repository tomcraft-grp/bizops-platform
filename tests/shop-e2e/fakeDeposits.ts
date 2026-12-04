// The goods deposit part of the fake backend ("ฝากสินค้า"). It mirrors the CONTRACT of supabase/migrations/20261204140000_goods_deposits.sql, which is tested
// for real (on the live project, in a transaction that always rolls back) by supabase/tests/goods_deposits.sql. This file proves the SCREENS only.
// Kept the way the database does it: only staff record and list; a customer sees and ends only their own; ending twice is refused; a product line takes its
// name and unit from the catalogue when they are left empty.
// (no parameter properties: Playwright loads this file with Node's strip-only TypeScript)
import type { FakeShop } from './fakeBackend';
import { NOT_HANDLED } from './fakeWallet';

export interface FDepositLine { line_no: number; sku_code: string | null; item_name: string; unit: string | null; qty: number }
export interface FDeposit {
  id: string; deposit_no: string; status: 'active' | 'closed'; profile_id: string; customer_name: string; customer_phone: string | null; note: string | null;
  created_at: string; created_by_name: string | null; closed_at: string | null; closed_as: 'customer' | 'staff' | null; closed_by_name: string | null; close_note: string | null;
  lines: FDepositLine[];
}
const fail = (message: string): never => { throw new Error(message); };

export class FakeDeposits {
  shop: FakeShop;
  items: FDeposit[] = [];
  private seq = 0;
  constructor(shop: FakeShop) { this.shop = shop; }

  private staff() { return this.shop.profile.role === 'ADMIN' || this.shop.profile.role === 'SUPER_ADMIN'; }
  private people() {
    const me = this.shop.profile;
    return [{ id: me.id, name: me.display_name, phone: me.phone, role: me.role }, ...this.shop.members.filter((m) => m.status === 'active' && m.id !== me.id).map((m) => ({ id: m.id, name: m.display_name, phone: m.phone, role: m.role }))];
  }
  /** a deposit straight in the fake (as if staff had recorded it earlier) */
  seed(over: Partial<FDeposit> & { lines?: Partial<FDepositLine>[] } = {}): FDeposit {
    const me = this.shop.profile; const n = ++this.seq;
    const d: FDeposit = {
      id: `gd-${n}-${Math.random().toString(36).slice(2, 8)}`, deposit_no: `GD-${String(n).padStart(6, '0')}`, status: 'active', profile_id: me.id, customer_name: me.display_name, customer_phone: me.phone,
      note: null, created_at: new Date(Date.now() - 86_400_000).toISOString(), created_by_name: 'Staff', closed_at: null, closed_as: null, closed_by_name: null, close_note: null,
      ...over, lines: (over.lines ?? [{ item_name: 'น้ำดื่ม 600 มล.', qty: 12, unit: 'แพ็ก' }]).map((l, i) => ({ line_no: i + 1, sku_code: null, unit: null, item_name: '', qty: 1, ...l })),
    };
    this.items.unshift(d); return d;
  }

  rpc(fn: string, a: Record<string, unknown>): unknown {
    switch (fn) {
      case 'gd_list': {
        if (!this.staff()) fail('Only staff can do this');
        const st = (a.p_status as string) ?? 'active'; const q = ((a.p_q as string | null) ?? '').toLowerCase();
        const hit = (d: FDeposit) => !q || d.deposit_no.toLowerCase().includes(q) || d.customer_name.toLowerCase().includes(q) || (d.customer_phone ?? '').includes(q) || d.lines.some((l) => l.item_name.toLowerCase().includes(q));
        const pool = this.items.filter(hit);
        return { counts: { active: pool.filter((d) => d.status === 'active').length, closed: pool.filter((d) => d.status === 'closed').length }, items: pool.filter((d) => st === 'all' || d.status === (st === 'closed' ? 'closed' : 'active')) };
      }
      case 'gd_choices': {
        if (!this.staff()) fail('Only staff can do this');
        return { customers: this.people(), products: this.shop.items.map((p) => ({ sku_code: p.sku_code, name: p.name, unit: p.unit, active: true })) };
      }
      case 'gd_create': {
        if (!this.staff()) fail('Only staff can do this');
        const who = this.people().find((p) => p.id === a.p_profile) ?? fail('GD_CUSTOMER_NOT_FOUND: choose an existing customer');
        const raw = (a.p_lines as { sku_code?: string | null; item_name?: string | null; qty: number; unit?: string | null }[]) ?? [];
        if (!raw.length) fail('GD_NO_ITEMS: add at least one item');
        const lines = raw.map((l, i) => {
          const p = l.sku_code ? (this.shop.items.find((c) => c.sku_code === l.sku_code) ?? fail('GD_UNKNOWN_PRODUCT: this product is not in the catalogue')) : null;
          const name = (l.item_name ?? '').trim() || p?.name || fail('GD_ITEM_NAME_REQUIRED: each item needs a name');
          if (!(Number(l.qty) > 0)) fail('GD_BAD_QTY: the quantity must be above 0');
          return { line_no: i + 1, sku_code: p?.sku_code ?? null, item_name: name, unit: (l.unit ?? '').trim() || p?.unit || null, qty: Number(l.qty) };
        });
        const d = this.seed({ profile_id: who.id, customer_name: who.name, customer_phone: who.phone, note: (a.p_note as string | null) ?? null, created_at: new Date().toISOString(), created_by_name: this.shop.profile.display_name, lines });
        return d;
      }
      case 'gd_my': return this.items.filter((d) => d.profile_id === this.shop.profile.id).sort((x, y) => (x.status === y.status ? y.created_at.localeCompare(x.created_at) : x.status === 'active' ? -1 : 1));
      case 'gd_close': {
        const d = this.items.find((x) => x.id === a.p_id) ?? fail('GD_NOT_FOUND: this deposit was not found');
        const as = this.staff() ? 'staff' : d.profile_id === this.shop.profile.id ? 'customer' : fail('GD_NOT_FOUND: this deposit was not found');
        if (d.status === 'closed') fail('GD_ALREADY_CLOSED: this deposit has already been ended');
        Object.assign(d, { status: 'closed', closed_at: new Date().toISOString(), closed_as: as, closed_by_name: this.shop.profile.display_name, close_note: ((a.p_note as string | null) ?? '').trim() || null });
        return d;
      }
      default: return NOT_HANDLED;
    }
  }
}
