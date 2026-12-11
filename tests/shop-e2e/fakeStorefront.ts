// The "Customer app design" part of the fake backend: layouts (draft → published → history), templates, who may do what, and the picture bucket. It mirrors the CONTRACT of
// supabase/migrations/*_customer_app_designer.sql and 20261212120000_storefront_builder.sql, which are tested for real by supabase/tests/storefront_builder.sql.
// This file proves the SCREENS only. Kept the way the database does it: the role decides (viewer < designer < approver < publisher < admin, a SUPER_ADMIN is always admin),
// only drafts can be changed, a save names the moment it was read, a publish of a draft somebody changed is refused.
// (no parameter properties: Playwright loads this file with Node's strip-only TypeScript)
import type { Request, Route } from '@playwright/test';
import type { FakeShop } from './fakeBackend';
import { NOT_HANDLED } from './fakeWallet';

type Role = 'viewer' | 'designer' | 'approver' | 'publisher' | 'admin';
const RANK: Record<Role, number> = { viewer: 1, designer: 2, approver: 3, publisher: 4, admin: 5 };
type Row = Record<string, unknown> & { id: string };
export interface FLayout extends Row { app_id: string; version_no: number; status: string; name: string; note: string | null; config: Record<string, unknown>; based_on: string | null; created_by: string; created_by_email: string; created_at: string; updated_at: string; updated_by_email: string | null; applied_at: string | null; reviewed_at: string | null; review_note: string | null; published_at: string | null }
const fail = (message: string): never => { throw new Error(message); };
const BUCKET = 'customer-app-assets', APP = 'line-liff';

export class FakeStorefront {
  shop: FakeShop;
  /** the app role of the signed-in person (a SUPER_ADMIN profile is always 'admin') */
  role: Role | null = null;
  layouts: FLayout[] = [];
  templates: Row[] = [];
  deployments: Row[] = [];
  published: string | null = null;
  staff: { user_id: string; email: string; display_name: string | null; profile_role: string; app_role: Role | null }[] = [];
  files = new Map<string, { type: string; body: Buffer | null; at: string }>();
  /** saves of the draft are refused (no connection to the database) */
  down = false;
  saves = 0;
  private seq = 0;
  private clock = 0;
  constructor(shop: FakeShop) { this.shop = shop; }

  private my(): Role | null { return this.shop.profile.role === 'SUPER_ADMIN' ? 'admin' : this.shop.profile.role === 'ADMIN' ? this.role : null; }
  can(need: Role) { const r = this.my(); return !!r && RANK[r] >= RANK[need]; }
  /** always later than the one before, like the trigger of the table */
  private now() { this.clock = Math.max(Date.now(), this.clock + 1); return new Date(this.clock).toISOString(); }
  private id() { const n = String(++this.seq).padStart(12, '0'); return `5f000000-0000-4000-8000-${n}`; }
  config(home: unknown[], look: Record<string, unknown> = { brand: '', corners: 'soft' }) { return { version: 1, kind: 'storefront', look, home, theme: {}, nav: [], pages: {} } as Record<string, unknown>; }

  /** a layout straight in the fake, as if staff had made it earlier */
  seed(home: unknown[], over: Partial<FLayout> = {}): FLayout {
    const at = this.now(), l: FLayout = { id: this.id(), app_id: APP, version_no: this.layouts.length + 1, status: 'draft', name: 'Home', note: null, config: this.config(home), based_on: null, created_by: 'u-1', created_by_email: 'owner@example.test', created_at: at, updated_at: at,
      updated_by_email: null, applied_at: null, reviewed_at: null, review_note: null, published_at: null, ...over };
    this.layouts.push(l);
    if (l.status === 'published') { l.published_at ??= at; this.published = l.id; this.log(l.id, null, 'deploy', null, 'owner@example.test'); }
    return l;
  }
  /** somebody else saves the draft at this moment */
  touch(id: string, home?: unknown[]) { const l = this.layouts.find((x) => x.id === id)!; l.updated_at = this.now(); l.updated_by_email = 'other@example.test'; if (home) l.config = this.config(home); }
  live() { return this.layouts.find((x) => x.id === this.published) ?? null; }
  draft() { return this.layouts.find((x) => x.status === 'draft') ?? null; }
  private log(version: string | null, from: string | null, action: string, message: string | null, email = this.shop.profile.email) {
    const d = { id: this.id(), app_id: APP, version_id: version, from_version_id: from, action, status: 'succeeded', message, error: null, actor_email: email, created_at: this.now() }; this.deployments.unshift(d); return d;
  }
  private go(v: FLayout | null, action: string, message: string | null) {
    const from = this.published; this.layouts.forEach((x) => { if (x.status === 'published') x.status = 'superseded'; });
    if (v) { v.status = 'published'; v.published_at = this.now(); }
    this.published = v?.id ?? null; return this.log(this.published, from, action, message);
  }

  rpc(fn: string, a: Record<string, unknown>): unknown {
    switch (fn) {
      case 'get_published_customer_layout': { const l = this.live(); return l ? { version_id: l.id, version_no: l.version_no, config: l.config } : this.shop.layout; }
      case 'customer_app_my_role': return this.my();
      case 'customer_app_publish': {
        if (!this.can('publisher')) fail('Only a publisher or administrator can publish');
        const v = this.layouts.find((x) => x.id === a.p_version) ?? fail('CHANGED_MEANWHILE: this draft does not exist any more');
        if (v.config.kind !== 'storefront') fail('This version is published in the advanced mode');
        if (v.status !== 'draft') fail(`CHANGED_MEANWHILE: this version is already ${v.status}`);
        if (a.p_expected && a.p_expected !== v.updated_at) fail('CHANGED_MEANWHILE: somebody changed this draft');
        return this.go(v, 'deploy', (a.p_message as string) ?? null);
      }
      case 'customer_app_unpublish': {
        if (!this.can('publisher')) fail('Only a publisher or administrator can publish');
        if (!this.published) fail('The original page is already live');
        return this.go(null, 'rollback', null);
      }
      case 'customer_app_rollback': {
        if (!this.can('publisher')) fail('Only a publisher or administrator can roll back');
        const v = this.layouts.find((x) => x.id === a.p_version) ?? fail('Version not found');
        if (v.id === this.published) fail('This version is already live');
        if (!v.published_at) fail('Only a version that was published before can be restored');
        return this.go(v, 'rollback', null);
      }
      case 'customer_app_staff': if (!this.can('admin')) fail('Only an administrator can manage DEV APP access'); return this.staff;
      case 'customer_app_set_role': {
        if (!this.can('admin')) fail('Only an administrator can manage DEV APP access');
        const s = this.staff.find((x) => x.user_id === a.p_user) ?? fail('User not found'); s.app_role = (a.p_role as Role) ?? null; return null;
      }
      case 'customer_app_asset_used': return [...this.layouts.map((x) => x.config), ...this.templates.map((x) => x.config)].some((c) => JSON.stringify(c).includes(String(a.p_name)));
      case 'customer_app_available_views': return [];
      default: return NOT_HANDLED;
    }
  }

  // ---------------------------------------------------------------- tables, the way PostgREST answers
  private pass(row: Row, url: URL) {
    for (const [k, v] of url.searchParams) {
      if (['select', 'order', 'limit', 'offset', 'columns'].includes(k)) continue;
      const path = k.split('->>'), have = path.length > 1 ? (row[path[0]] as Record<string, unknown> | undefined)?.[path[1]] : row[k];
      if (v.startsWith('eq.')) { if (String(have ?? '') !== v.slice(3)) return false; } else if (v === 'not.is.null') { if (have == null) return false; } else if (v === 'is.null' && have != null) return false;
    }
    return true;
  }
  /** true = this request was one of ours and is answered */
  async handle(route: Route, req: Request, url: URL, json: (route: Route, body: unknown, status?: number) => Promise<void>, cors: Record<string, string>): Promise<boolean> {
    const p = url.pathname, m = req.method();
    const table = ({ '/rest/v1/customer_app_layouts': 'layouts', '/rest/v1/customer_app_templates': 'templates', '/rest/v1/customer_app_deployments': 'deployments', '/rest/v1/customer_apps': 'apps', '/rest/v1/customer_app_data_sources': 'sources' } as const)[p];
    const no = (message: string, status = 400) => json(route, { code: status === 403 ? '42501' : 'P0001', message, details: null, hint: null }, status);
    if (table) {
      const one = (req.headers().accept ?? '').includes('pgrst.object');
      const out = async (rows: Row[]) => { if (!one) await json(route, rows); else if (rows[0]) await json(route, rows[0]); else await json(route, { code: 'PGRST116', message: 'JSON object requested, multiple (or no) rows returned', details: null, hint: null }, 406); return true; };
      const all = (table === 'apps' ? [{ id: APP, name: 'LINE LIFF', description: null, published_version_id: this.published }] : table === 'sources' ? [] : this[table]) as Row[];
      let rows = this.can('viewer') ? all.filter((r) => this.pass(r, url)) : [];
      if (m === 'GET') {
        const [by, dir] = (url.searchParams.get('order') ?? '').split('.');
        if (by) rows = [...rows].sort((x, y) => (dir === 'desc' ? -1 : 1) * (typeof x[by] === 'number' ? Number(x[by]) - Number(y[by]) : String(x[by] ?? '').localeCompare(String(y[by] ?? ''))));
        rows = rows.slice(0, Number(url.searchParams.get('limit') ?? 1000)).map((r) => ({ ...r, ...('config' in r ? { kind: (r.config as Record<string, unknown>).kind ?? null } : {}) }));
        return out(rows);
      }
      if (this.down) { await route.abort('connectionfailed'); return true; }
      if (!this.can('designer')) { await no('new row violates row-level security policy for table "customer_app_layouts"', 403); return true; }
      const body = (() => { try { const b = req.postDataJSON() as Row | Row[]; return Array.isArray(b) ? b[0] : b; } catch { return {} as Row; } })();
      const me = this.shop.profile.email;
      if (m === 'POST') {
        const at = this.now();
        const row: Row = table === 'templates' ? { ...body, id: this.id(), created_by_email: me, created_at: at }
          : { name: 'Home', note: null, based_on: null, updated_by_email: null, applied_at: null, reviewed_at: null, review_note: null, published_at: null, ...body, id: this.id(), version_no: Math.max(0, ...this.layouts.map((x) => x.version_no)) + 1, status: 'draft', created_by: this.shop.profile.id, created_by_email: me, created_at: at, updated_at: at };
        if (table === 'templates') this.templates.unshift(row); else { this.layouts.push(row as FLayout); this.saves++; }
        return out([row]);
      }
      if (m === 'PATCH') { rows.forEach((r) => Object.assign(r, body, { updated_at: this.now(), updated_by_email: me })); if (rows.length) this.saves++; return out(rows); }
      if (m === 'DELETE') { if (table === 'layouts') this.layouts = this.layouts.filter((x) => !rows.includes(x)); else this.templates = this.templates.filter((x) => !rows.includes(x)); await route.fulfill({ status: 204, headers: cors }); return true; }
      return false;
    }
    if (p === `/storage/v1/object/list/${BUCKET}`) {
      const q = req.postDataJSON() as { prefix: string; limit?: number; offset?: number }, pre = q.prefix.replace(/\/?$/, '/');
      const list = [...this.files].filter(([k]) => k.startsWith(pre)).sort((a, b) => b[1].at.localeCompare(a[1].at)).slice(q.offset ?? 0, (q.offset ?? 0) + (q.limit ?? 100));
      await json(route, list.map(([k, f]) => ({ name: k.slice(pre.length), id: k, created_at: f.at, updated_at: f.at, last_accessed_at: f.at, metadata: { size: f.body?.length ?? 1000, mimetype: f.type } }))); return true;
    }
    const open = `/storage/v1/object/public/${BUCKET}/`, put = `/storage/v1/object/${BUCKET}`;
    if (p.startsWith(open)) {
      const f = this.files.get(decodeURIComponent(p.slice(open.length)));
      await route.fulfill(f ? { status: 200, contentType: f.body ? f.type : 'image/svg+xml', headers: cors, body: f.body ?? '<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="600"><rect width="1200" height="600" fill="#f2a65a"/><circle cx="900" cy="300" r="180" fill="#fff"/></svg>' } : { status: 404, headers: cors, body: '' }); return true;
    }
    if (p.startsWith(put + '/') && m === 'POST') {
      if (!this.can('designer')) { await no('new row violates row-level security policy', 403); return true; }
      const key = decodeURIComponent(p.slice(put.length + 1)), raw = req.postDataBuffer(), file = raw && part(raw, req.headers()['content-type'] ?? '');
      this.files.set(key, { type: file?.type ?? 'image/webp', body: file?.body.length ? file.body : null, at: this.now() });
      await json(route, { Key: `${BUCKET}/${key}`, Id: key }); return true;
    }
    if (p === put && m === 'DELETE') {
      const gone = (req.postDataJSON() as { prefixes: string[] }).prefixes.filter((k) => this.can('designer') && this.files.delete(k));
      await json(route, gone.map((name) => ({ name }))); return true;
    }
    return false;
  }
}

/** the file inside a multipart upload (storage-js sends the picture as the form field '') */
function part(raw: Buffer, type: string): { type: string; body: Buffer } | null {
  const b = /boundary=([^;]+)/.exec(type)?.[1]; if (!b) return { type, body: raw };
  for (let at = raw.indexOf(`--${b}`); at >= 0;) {
    const head = raw.indexOf('\r\n\r\n', at), end = raw.indexOf(`\r\n--${b}`, at + 1); if (head < 0 || end < 0) return null;
    const h = raw.subarray(at, head).toString('latin1');
    if (/filename=/.test(h)) return { type: /content-type: *(\S+)/i.exec(h)?.[1] ?? 'image/webp', body: raw.subarray(head + 4, end) };
    at = end + 2;
  }
  return null;
}
