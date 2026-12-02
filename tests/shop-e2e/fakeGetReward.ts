// The Get Reward part of the fake backend. It mirrors the CONTRACT of supabase/migrations/20261203120000_get_reward.sql, which is tested for real (on the live project,
// in a transaction that always rolls back) by supabase/tests/get_reward.sql. This file proves the SCREENS only.
// Kept the way the database does it: the switch needs the rewards master switch; points come from the one balance (shop.rw.points) minus what pending transfers hold
// (shop.tr.held); a redemption checks status, dates, stock, the per-customer limit, the price the customer was shown and the available points, then deducts once;
// the same key returns the same redemption; reject (pending only) and cancel (any open status) refund once and put the stock back unless told not to.
// (no parameter properties: Playwright loads this file with Node's strip-only TypeScript)
import type { FakeShop } from './fakeBackend';
import { NOT_HANDLED } from './fakeWallet';

type RStatus = 'draft' | 'active' | 'inactive';
type DStatus = 'pending' | 'approved' | 'preparing' | 'ready' | 'completed' | 'rejected' | 'cancelled';
export interface FReward {
  id: string; code: string; name: string; description: string | null; image_path: string | null; category: string; type: string; points: number; stock_total: number | null; stock_used: number;
  max_per_customer: number | null; starts_at: string | null; ends_at: string | null; status: RStatus; instructions: string | null; sku_code: string | null; sort_order: number; created_at: string;
}
export interface FRedemption {
  id: string; no: string; who: 'me' | 'other'; reward_id: string; points: number; name: string; type: string; image_path: string | null; instructions: string | null; claim: string;
  status: DStatus; key: string; refunded: boolean; restored: boolean; reason: string | null; created: string; updated: string; completed: string | null; balance_before: number;
  timeline: { from: DStatus | null; status: DStatus; note: string | null; at: string }[];
}
const IMG = 'https://example.test/storage/v1/object/public/shop-products/';
const KEY = /^[A-Za-z0-9_-]{8,80}$/;
const OPEN: DStatus[] = ['pending', 'approved', 'preparing', 'ready'];
const fail = (message: string, details?: string): never => { throw Object.assign(new Error(message), details ? { details } : {}); };
const iso = () => new Date().toISOString();

export class FakeGetReward {
  /** rw_redeem_settings.enabled (ships false) */
  enabled = false;
  categories = [
    { code: 'product', name_th: 'สินค้า', name_en: 'Product', sort_order: 10, active: true }, { code: 'merchandise', name_th: 'ของที่ระลึก', name_en: 'Merchandise', sort_order: 20, active: true },
    { code: 'coupon', name_th: 'คูปอง', name_en: 'Coupon', sort_order: 30, active: true }, { code: 'gift', name_th: 'ของขวัญ', name_en: 'Gift', sort_order: 40, active: true },
    { code: 'discount', name_th: 'ส่วนลด', name_en: 'Discount', sort_order: 50, active: true }, { code: 'special', name_th: 'รางวัลพิเศษ', name_en: 'Special reward', sort_order: 60, active: true },
    { code: 'other', name_th: 'อื่น ๆ', name_en: 'Other', sort_order: 90, active: true },
  ];
  rewards: FReward[] = [];
  redemptions: FRedemption[] = [];
  notices: { id: string; kind: string; read: boolean }[] = [];
  /** every ledger row a redemption or a refund wrote for me (a double tap must not add one) */
  ledger: { kind: 'redeem' | 'refund'; points: number }[] = [];
  moves: { reward: string; kind: string; before: number | null; after: number | null; reason: string | null }[] = [];
  private seq = 0;
  private shop: FakeShop;
  constructor(shop: FakeShop) { this.shop = shop; }

  // ------------------------------------------------------------ test controls
  /** switch redemption (and the rewards it needs) on and give me points */
  enable(points?: number) { this.enabled = true; this.shop.rw.enabled = true; if (points !== undefined) this.shop.rw.points = points; }
  add(o: Partial<FReward> & { name: string; points: number }): FReward {
    const n = ++this.seq;
    const r: FReward = { id: `rw-${n}`, code: `RW-${String(n).padStart(4, '0')}`, description: null, image_path: null, category: 'product', type: 'physical_product', stock_total: null, stock_used: 0,
      max_per_customer: null, starts_at: null, ends_at: null, status: 'active', instructions: null, sku_code: null, sort_order: 100, created_at: iso(), ...o };
    this.rewards.push(r); this.moves.push({ reward: r.id, kind: 'create', before: null, after: r.stock_total, reason: null });
    return r;
  }
  byName(name: string): FReward { const r = this.rewards.find((x) => x.name === name); if (!r) throw new Error(`no reward ${name}`); return r; }
  points() { return this.shop.rw.points; }
  available() { return this.shop.rw.points - this.shop.tr.held('me'); }
  /** another customer redeems (e.g. takes the last one while my screen still shows it) */
  otherRedeems(name: string) { const r = this.byName(name); r.stock_used += 1; this.redemptions.push(this.rec(r, 'other', `other-${++this.seq}`, 0)); }
  /** staff move one of my redemptions on (as the staff screen would) */
  staffSets(no: string, status: DStatus, note: string | null = null) { const d = this.redemptions.find((x) => x.no === no)!; return this.setStatus(d, status, note, true); }

  // ------------------------------------------------------------ the database rules
  private state(r: FReward): string {
    const now = Date.now();
    if (r.status !== 'active') return 'off';
    if (r.starts_at && Date.parse(r.starts_at) > now) return 'not_started';
    if (r.ends_at && Date.parse(r.ends_at) <= now) return 'expired';
    if (r.stock_total != null && r.stock_used >= r.stock_total) return 'sold_out';
    return 'available';
  }
  private mine(r: FReward) { return this.redemptions.filter((d) => d.who === 'me' && d.reward_id === r.id && d.status !== 'rejected' && d.status !== 'cancelled').length; }
  private url = (p: string | null) => (p ? IMG + p : null);
  private customerJson(r: FReward) {
    const s = this.state(r); const m = this.mine(r);
    return { id: r.id, code: r.code, name: r.name, description: r.description, image_url: this.url(r.image_path), category: r.category, type: r.type, points: r.points, unlimited: r.stock_total == null,
      stock_left: r.stock_total == null ? null : Math.max(r.stock_total - r.stock_used, 0), max_per_customer: r.max_per_customer, my_count: m, starts_at: r.starts_at, ends_at: r.ends_at,
      instructions: r.instructions, state: s === 'available' && r.max_per_customer != null && m >= r.max_per_customer ? 'limit_reached' : s };
  }
  private adminJson(r: FReward) {
    return { id: r.id, code: r.code, name: r.name, description: r.description, image_path: r.image_path, image_url: this.url(r.image_path), category: r.category, type: r.type, points: r.points,
      stock_total: r.stock_total, stock_used: r.stock_used, stock_left: r.stock_total == null ? null : Math.max(r.stock_total - r.stock_used, 0), max_per_customer: r.max_per_customer,
      starts_at: r.starts_at, ends_at: r.ends_at, status: r.status, state: this.state(r), instructions: r.instructions, sku_code: r.sku_code, sort_order: r.sort_order, created_at: r.created_at, updated_at: r.created_at,
      redeemed: this.redemptions.filter((d) => d.reward_id === r.id && d.status !== 'rejected' && d.status !== 'cancelled').length,
      open: this.redemptions.filter((d) => d.reward_id === r.id && OPEN.includes(d.status)).length };
  }
  private rec(r: FReward, who: 'me' | 'other', key: string, before: number): FRedemption {
    const n = this.redemptions.length + 1;
    return { id: `rd-${n}`, no: `RD-${String(n).padStart(6, '0')}`, who, reward_id: r.id, points: r.points, name: r.name, type: r.type, image_path: r.image_path, instructions: r.instructions,
      claim: `K${String(n).padStart(3, '0')}XQ7M`.slice(0, 8).replace(/[01IO]/g, 'Z'), status: 'pending', key, refunded: false, restored: false, reason: null, created: iso(), updated: iso(), completed: null, balance_before: before,
      timeline: [{ from: null, status: 'pending', note: null, at: iso() }] };
  }
  private dJson(d: FRedemption, staff: boolean) {
    const r = this.rewards.find((x) => x.id === d.reward_id)!;
    const j: Record<string, unknown> = { id: d.id, redemption_no: d.no, status: d.status, points: d.points, claim_code: d.claim, created_at: d.created, updated_at: d.updated, completed_at: d.completed,
      reason: d.reason, refunded: d.refunded, reward: { id: d.reward_id, name: d.name, type: d.type, image_url: this.url(d.image_path), instructions: d.instructions } };
    if (staff) Object.assign(j, { customer: d.who === 'me' ? { id: '11111111-1111-4111-8111-111111111111', name: 'สมชาย ใจดี', phone: '0812345678', member_code: 'ME7K-4PQ2' } : { id: '22222222-2222-4222-8222-222222222222', name: 'Maria Suwan', phone: null, member_code: null },
      redeem_ledger_id: 1, refund_ledger_id: d.refunded ? 2 : null, balance_before: d.balance_before, stock_restored: d.restored, reward_code: r.code });
    return j;
  }
  private note(d: FRedemption, kind: string) { if (d.who === 'me' && !this.notices.some((n) => n.id === d.id && n.kind === kind)) this.notices.push({ id: d.id, kind, read: false }); }
  private setStatus(d: FRedemption, status: DStatus, note: string | null, restore: boolean) {
    if (d.status === status) return { ...this.dJson(d, true), replay: true };
    const ok: Record<string, DStatus[]> = { pending: ['approved', 'preparing', 'ready', 'completed', 'rejected', 'cancelled'], approved: ['preparing', 'ready', 'completed', 'cancelled'], preparing: ['ready', 'completed', 'cancelled'], ready: ['completed', 'cancelled'] };
    if (!(ok[d.status] ?? []).includes(status)) fail(`BAD_STATUS_CHANGE: a ${d.status} redemption cannot become ${status}`);
    if (status === 'rejected' || status === 'cancelled') {
      if (!note || note.trim().length < 3) fail('REASON_REQUIRED');
      if (d.who === 'me') { this.shop.rw.points += d.points; this.ledger.push({ kind: 'refund', points: d.points }); }
      if (restore) { const r = this.rewards.find((x) => x.id === d.reward_id)!; r.stock_used = Math.max(0, r.stock_used - 1); }
      d.refunded = true; d.restored = restore; d.reason = note!.trim();
    }
    if (status === 'completed') d.completed = iso();
    d.timeline.push({ from: d.status, status, note, at: iso() }); d.status = status; d.updated = iso();
    if (status !== 'preparing') this.note(d, status);
    return { ...this.dJson(d, true), replay: false };
  }
  private on() { return this.enabled && this.shop.rw.enabled; }
  private staff() { if (!['ADMIN', 'SUPER_ADMIN'].includes(this.shop.profile.role)) fail('You are not allowed to see the reward catalogue'); }

  rpc(fn: string, a: Record<string, unknown>): unknown {
    switch (fn) {
      case 'rw_reward_catalog': {
        if (!this.on()) return { enabled: false };
        const shown = this.rewards.filter((r) => ['available', 'sold_out'].includes(this.state(r))).sort((x, y) => x.sort_order - y.sort_order || x.points - y.points);
        return { enabled: true, balance: this.points(), reserved: this.shop.tr.held('me'), available: this.available(),
          categories: this.categories.filter((c) => c.active && shown.some((r) => r.category === c.code)).map(({ code, name_th, name_en }) => ({ code, name_th, name_en })),
          rewards: shown.map((r) => this.customerJson(r)), open: this.redemptions.filter((d) => d.who === 'me' && OPEN.includes(d.status)).length, unread: this.notices.filter((n) => !n.read).length };
      }
      case 'rw_reward_redeem': {
        if (!this.on()) fail('REDEEM_OFF: rewards cannot be redeemed right now');
        const key = String(a.p_key ?? ''); if (!KEY.test(key)) fail('INVALID_KEY');
        const old = this.redemptions.find((d) => d.who === 'me' && d.key === key);
        if (old) { if (old.reward_id !== a.p_reward) fail('KEY_REUSED'); return { ...this.dJson(old, false), replay: true, available: this.available() }; }
        const r = this.rewards.find((x) => x.id === a.p_reward);
        if (!r || r.status !== 'active') fail('REWARD_UNAVAILABLE: this reward is not available');
        const s = this.state(r!);
        if (s === 'not_started') fail('REWARD_NOT_STARTED: this reward opens on later');
        if (s === 'expired') fail('REWARD_EXPIRED: this reward has ended');
        if (s === 'sold_out') fail('OUT_OF_STOCK: this reward is sold out');
        if (r!.max_per_customer != null && this.mine(r!) >= r!.max_per_customer) fail(`LIMIT_REACHED: ${r!.max_per_customer} per customer`, String(r!.max_per_customer));
        if (a.p_expected_points !== r!.points) fail(`POINTS_CHANGED: this reward now needs ${r!.points} points`, String(r!.points));
        const avail = this.available();
        if (avail < r!.points) fail(`INSUFFICIENT_POINTS: ${r!.points - avail} more points needed (available ${Math.max(avail, 0)})`, String(r!.points - avail));
        const before = this.points();
        this.shop.rw.points -= r!.points; this.ledger.push({ kind: 'redeem', points: -r!.points });
        this.shop.rw.history.unshift({ at: iso(), points: -r!.points, kind: 'redeem', note: r!.name, order_no: null });
        r!.stock_used += 1; this.moves.push({ reward: r!.id, kind: 'redeem', before: r!.stock_total, after: r!.stock_total, reason: null });
        const d = this.rec(r!, 'me', key, before); this.redemptions.push(d); this.note(d, 'redeemed');
        return { ...this.dJson(d, false), replay: false, available: this.available() };
      }
      case 'rw_my_redemptions': {
        const mine = this.redemptions.filter((d) => d.who === 'me').slice().reverse();
        const off = Number(a.p_offset ?? 0); const lim = Number(a.p_limit ?? 30);
        return { total: mine.length, items: mine.slice(off, off + lim).map((d) => this.dJson(d, false)) };
      }
      case 'rw_my_redemption': {
        const d = this.redemptions.find((x) => x.id === a.p_id && x.who === 'me'); if (!d) fail('NOT_FOUND: redemption');
        return { ...this.dJson(d!, false), timeline: d!.timeline.map((e) => ({ status: e.status, at: e.at })) };
      }
      case 'rw_redemption_mark_read': { const n = this.notices.filter((x) => !x.read); n.forEach((x) => { x.read = true; }); return n.length; }
      // staff
      case 'rw_admin_reward_overview': {
        this.staff();
        const R = this.rewards; const D = this.redemptions;
        return { settings: { enabled: this.enabled, rewards_enabled: this.shop.rw.enabled },
          counts: { total: R.length, active: R.filter((r) => r.status === 'active').length, inactive: R.filter((r) => r.status === 'inactive').length, draft: R.filter((r) => r.status === 'draft').length,
            out_of_stock: R.filter((r) => r.stock_total != null && r.stock_used >= r.stock_total).length, expired: R.filter((r) => r.ends_at && Date.parse(r.ends_at) <= Date.now()).length,
            redemptions: D.length, pending: D.filter((d) => d.status === 'pending').length, open: D.filter((d) => OPEN.includes(d.status)).length, completed: D.filter((d) => d.status === 'completed').length,
            points_used: D.filter((d) => d.status !== 'rejected' && d.status !== 'cancelled').reduce((s, d) => s + d.points, 0) },
          categories: this.categories.map((c) => ({ ...c, rewards: R.filter((r) => r.category === c.code).length })) };
      }
      case 'rw_admin_rewards': {
        this.staff();
        const f = String(a.p_filter ?? 'all'); const q = String(a.p_search ?? '').toLowerCase();
        return this.rewards.filter((r) => (f === 'all' || (['active', 'inactive', 'draft'].includes(f) && r.status === f) || (f === 'out_of_stock' && r.stock_total != null && r.stock_used >= r.stock_total)
          || (f === 'expired' && !!r.ends_at && Date.parse(r.ends_at) <= Date.now())) && (!q || r.name.toLowerCase().includes(q) || r.code.toLowerCase().includes(q))).map((r) => this.adminJson(r));
      }
      case 'rw_admin_reward': {
        this.staff(); const r = this.rewards.find((x) => x.id === a.p_id); if (!r) fail('NOT_FOUND: reward');
        return { ...this.adminJson(r!), moves: this.moves.filter((m) => m.reward === r!.id).map((m, i) => ({ id: i + 1, kind: m.kind, total_before: m.before, total_after: m.after, used_before: 0, used_after: 0, reason: m.reason, at: iso(), by: 'Staff', redemption_no: null })).reverse() };
      }
      case 'rw_admin_save_reward': {
        this.staff();
        const p = (a.p_patch ?? {}) as Record<string, unknown>;
        const allowed = ['name', 'description', 'image_path', 'category', 'type', 'points', 'stock_total', 'max_per_customer', 'starts_at', 'ends_at', 'status', 'instructions', 'sku_code', 'sort_order'];
        for (const k of Object.keys(p)) if (!allowed.includes(k)) fail(`BAD_FIELD: ${k} cannot be changed here`);
        if (p.points !== undefined && (!Number.isInteger(p.points) || (p.points as number) < 1)) fail('BAD_VALUE: the points must be a whole number, at least 1');
        if (p.category !== undefined && !this.categories.some((c) => c.code === p.category)) fail(`CATEGORY_UNKNOWN: ${p.category}`);
        if (!a.p_id) {
          if (!p.name || p.points === undefined) fail('BAD_VALUE: a reward needs a name and the points it costs');
          const r = this.add({ name: String(p.name), points: p.points as number, status: (p.status as RStatus) ?? 'draft', category: (p.category as string) ?? 'other', type: (p.type as string) ?? 'custom',
            description: (p.description as string) ?? null, image_path: (p.image_path as string) ?? null, stock_total: (p.stock_total as number | null) ?? null, max_per_customer: (p.max_per_customer as number | null) ?? null,
            starts_at: (p.starts_at as string | null) ?? null, ends_at: (p.ends_at as string | null) ?? null, instructions: (p.instructions as string | null) ?? null, sku_code: (p.sku_code as string | null) ?? null });
          return this.adminJson(r);
        }
        const r = this.rewards.find((x) => x.id === a.p_id); if (!r) fail('NOT_FOUND: reward');
        if ('stock_total' in p) fail('BAD_FIELD: change the stock with its own button (it needs a reason)');
        const m: Record<string, keyof FReward> = { category: 'category', type: 'type', points: 'points' };
        for (const [k, v] of Object.entries(p)) (r as unknown as Record<string, unknown>)[m[k] ?? k] = v;
        return this.adminJson(r!);
      }
      case 'rw_admin_set_reward_stock': {
        this.staff();
        const reason = String(a.p_reason ?? '').trim(); if (reason.length < 3) fail('REASON_REQUIRED');
        const r = this.rewards.find((x) => x.id === a.p_id); if (!r) fail('NOT_FOUND: reward');
        const total = a.p_total as number | null;
        if (total != null && total < r!.stock_used) fail(`STOCK_BELOW_COMMITTED: ${r!.stock_used} already redeemed, the quantity cannot be lower`, String(r!.stock_used));
        this.moves.push({ reward: r!.id, kind: 'set_total', before: r!.stock_total, after: total, reason }); r!.stock_total = total;
        return this.adminJson(r!);
      }
      case 'rw_admin_save_reward_category': {
        this.staff();
        const code = String(a.p_code); const p = (a.p_patch ?? {}) as Record<string, unknown>;
        if (!/^[a-z0-9_]{2,30}$/.test(code)) fail('BAD_VALUE: a category code is 2 to 30 small letters, digits or _');
        let c = this.categories.find((x) => x.code === code);
        if (!c) { c = { code, name_th: String(p.name_th ?? ''), name_en: String(p.name_en ?? ''), sort_order: Number(p.sort_order ?? 100), active: true }; this.categories.push(c); }
        else Object.assign(c, p);
        return c;
      }
      case 'rw_admin_redemptions': {
        this.staff();
        const st = a.p_status ? String(a.p_status) : null; const q = String(a.p_search ?? '').trim().toLowerCase().replace(/-/g, '');
        const rows = this.redemptions.slice().reverse().filter((d) => (!st || (st === 'open' ? OPEN.includes(d.status) : d.status === st)) && (!a.p_reward || d.reward_id === a.p_reward)
          && (!q || `${d.no} ${d.claim} ${d.name} ${d.who === 'me' ? 'สมชาย' : 'maria'}`.toLowerCase().replace(/-/g, '').includes(q)));
        return { total: rows.length, items: rows.slice(0, Number(a.p_limit ?? 50)).map((d) => this.dJson(d, true)) };
      }
      case 'rw_admin_redemption': {
        this.staff(); const d = this.redemptions.find((x) => x.id === a.p_id); if (!d) fail('NOT_FOUND: redemption');
        return { ...this.dJson(d!, true), timeline: d!.timeline.map((e) => ({ ...e, by: e.from ? 'Staff' : null })), balance_now: d!.who === 'me' ? this.points() : 0 };
      }
      case 'rw_admin_set_redemption_status': {
        this.staff();
        const d = this.redemptions.find((x) => x.id === a.p_id); if (!d) fail('NOT_FOUND: redemption');
        return this.setStatus(d!, String(a.p_status) as DStatus, (a.p_note as string | null) ?? null, a.p_restore_stock !== false);
      }
      case 'rw_admin_save_redeem_settings': {
        if (this.shop.profile.role !== 'SUPER_ADMIN') fail('You are not allowed to switch reward redemption on or off (Super Admin only)');
        this.enabled = !!a.p_enabled; return { enabled: this.enabled, rewards_enabled: this.shop.rw.enabled };
      }
      default: return NOT_HANDLED;
    }
  }
}
