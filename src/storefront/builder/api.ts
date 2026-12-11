// What the page builder reads and writes. The database decides what each person may do (RLS and the customer_app_* functions); `can` below only hides buttons.
import { supabase } from '../../lib/supabase';
import { devapp, type AppRole, type Deployment } from '../../devapp/api';
import { CUSTOMER_APP_ID } from '../../devapp/useCustomerLayout';
import { isStorefront, readStorefront, type Storefront, toConfig } from '../model';

const APP = CUSTOMER_APP_ID, BUCKET = 'customer-app-assets';
export type { AppRole, Deployment };
export { devapp };

export interface Draft { id: string; no: number; at: string; by: string | null; sf: Storefront }
export interface VersionRow { id: string; version_no: number; status: string; name: string; note: string | null; created_by_email: string | null; created_at: string; updated_by_email: string | null; updated_at: string; published_at: string | null; kind: string | null }
export interface OwnTemplate { id: string; name: string; by: string | null; at: string; sf: Storefront }
export interface Start { role: AppRole | null; draft: Draft | null; /** what customers see: null = the original page */ live: { id: string; no: number; sf: Storefront } | null; /** a layout of the advanced mode is live */ advanced: boolean }

/** Somebody else saved, published or threw away the draft meanwhile. */
export class Changed extends Error { constructor() { super('CHANGED_MEANWHILE'); } }
const isChanged = (m: string) => /CHANGED_MEANWHILE/.test(m);
function must<T>(r: { data: T | null; error: { message: string } | null }): T {
  if (r.error) throw isChanged(r.error.message) ? new Changed() : new Error(r.error.message);
  return r.data as T;
}
type Row = { id: string; version_no: number; updated_at: string; updated_by_email?: string | null; created_by_email: string | null; config: unknown };
const toDraft = (r: Row): Draft | null => { const sf = readStorefront(r.config); return sf && { id: r.id, no: r.version_no, at: r.updated_at, by: r.updated_by_email ?? r.created_by_email, sf }; };

export const builder = {
  async draft(): Promise<Draft | null> {
    const rows = must(await supabase.from('customer_app_layouts').select('*').eq('app_id', APP).eq('status', 'draft').eq('config->>kind', 'storefront').order('version_no', { ascending: false }).limit(1)) as Row[];
    return rows[0] ? toDraft(rows[0]) : null;
  },
  async start(): Promise<Start> {
    const role = await devapp.myRole();
    if (!role) return { role, draft: null, live: null, advanced: false };
    const [draft, live] = await Promise.all([builder.draft(), supabase.rpc('get_published_customer_layout', { p_app: APP })]);
    const l = must(live) as { version_id: string; version_no: number; config: unknown } | null, sf = l && readStorefront(l.config);
    return { role, draft, live: l && sf ? { id: l.version_id, no: l.version_no, sf } : null, advanced: !!l && !isStorefront(l.config) };
  },
  /** Saves the draft. With `cur`: only if nobody changed it since (`cur.at`). */
  async save(sf: Storefront, cur: { id: string; at: string } | null, basedOn: string | null, name: string): Promise<Draft> {
    const config = toConfig(sf);
    if (!cur) return toDraft(must(await supabase.from('customer_app_layouts').insert({ app_id: APP, version_no: 0, config, name, based_on: basedOn }).select('*').single()) as Row)!;
    const rows = must(await supabase.from('customer_app_layouts').update({ config }).eq('id', cur.id).eq('status', 'draft').eq('updated_at', cur.at).select('*')) as Row[];
    if (!rows.length) throw new Changed();
    return toDraft(rows[0])!;
  },
  async discard(id: string) { must(await supabase.from('customer_app_layouts').delete().eq('id', id).eq('status', 'draft')); },
  async publish(d: { id: string; at: string }, message: string): Promise<Deployment> { return must(await supabase.rpc('customer_app_publish', { p_version: d.id, p_message: message || null, p_expected: d.at })) as Deployment; },
  async unpublish(): Promise<Deployment> { return must(await supabase.rpc('customer_app_unpublish', { p_app: APP, p_message: null })) as Deployment; },
  async restore(id: string): Promise<Deployment> { return must(await supabase.rpc('customer_app_rollback', { p_version: id, p_message: null })) as Deployment; },
  async history(): Promise<{ versions: VersionRow[]; log: Deployment[] }> {
    const [v, log] = await Promise.all([
      supabase.from('customer_app_layouts').select('id,version_no,status,name,note,created_by_email,created_at,updated_by_email,updated_at,published_at,kind:config->>kind').eq('app_id', APP).not('published_at', 'is', null).order('published_at', { ascending: false }).limit(60),
      devapp.deployments(APP)]);
    return { versions: (must(v) as unknown as VersionRow[]).filter((x) => x.kind === 'storefront'), log: log.filter((x) => x.status === 'succeeded') };
  },
  async version(id: string): Promise<Storefront | null> { const v = await devapp.version(id); return v && readStorefront(v.config); },
  async templates(): Promise<OwnTemplate[]> {
    const rows = await devapp.templates();
    return rows.flatMap((r) => { const sf = readStorefront(r.config); return sf ? [{ id: r.id, name: r.name, by: r.created_by_email, at: r.created_at, sf }] : []; });
  },
  async saveTemplate(name: string, sf: Storefront) { must(await supabase.from('customer_app_templates').insert({ name, description: null, config: toConfig(sf) }).select('id').single()); },
};

// ---------------------------------------------------------------- pictures in the storage bucket
export interface Asset { path: string; url: string; at: string; size: number }
const urlOf = (path: string) => supabase.storage.from(BUCKET).getPublicUrl(path).data.publicUrl;
export const PAGE = 40;
export const assets = {
  async list(page = 0): Promise<Asset[]> {
    const rows = must(await supabase.storage.from(BUCKET).list('library', { limit: PAGE, offset: page * PAGE, sortBy: { column: 'created_at', order: 'desc' } }));
    return rows.filter((r) => r.id).map((r) => ({ path: `library/${r.name}`, url: urlOf(`library/${r.name}`), at: r.created_at ?? '', size: Number((r.metadata as { size?: number } | null)?.size ?? 0) }));
  },
  async put(folder: 'library' | 'crop', blob: Blob): Promise<string> {
    const path = `${folder}/${crypto.randomUUID()}.${blob.type === 'image/webp' ? 'webp' : blob.type === 'image/png' ? 'png' : 'jpg'}`;
    must(await supabase.storage.from(BUCKET).upload(path, blob, { contentType: blob.type, upsert: false, cacheControl: '31536000' }));
    return urlOf(path);
  },
  /** false = it is on a page (a draft, the live one or an earlier version) or in a template, so it stays */
  async remove(path: string): Promise<boolean> {
    if (must(await supabase.rpc('customer_app_asset_used', { p_name: path })) as unknown as boolean) return false;
    return (must(await supabase.storage.from(BUCKET).remove([path])) as unknown[]).length > 0;
  },
};
