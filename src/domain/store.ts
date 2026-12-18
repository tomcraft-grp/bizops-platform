import { create } from 'zustand';
import { produce, setAutoFreeze } from 'immer';
import type { DB } from './types';
import { Ctx, AppError, currentUser, hasPerm, userPerms } from './core';
import { ensureProductionAccounts } from './accounting';
import { buildSeed } from './seed';
import { buildLiveDB, LIVE_DB_VERSION } from './seedData';
import { DEMO_SEED } from './demo';
import { kvDel, kvRead, kvSave, type KvRead } from '../lib/idb';
import { t, type Lang } from '../lib/i18n';
import { customerErrorText, errorToastText } from '../lib/errorText';

// Structural sharing needs frozen state: with auto-freeze OFF immer re-walks the whole (multi-MB) ledger on every transaction.
// Measured (qa/PERFORMANCE_TEST_REPORT.md): posting one POS sale ≈195 ms with freeze OFF vs ≈20 ms with freeze ON on the seeded dataset.
// Consequence: state is read-only outside act() — any accidental in-place mutation now throws instead of silently corrupting the ledger.
setAutoFreeze(true);
const KEY = 'db';
const VERSION = DEMO_SEED ? 6 : LIVE_DB_VERSION;

export type Theme = 'light' | 'dark' | 'system';
interface UIState {
  theme: Theme; lang: Lang; branchScope: string; sidebarOpen: boolean; collapsed: boolean; searchOpen: boolean;
  toasts: { id: number; kind: 'success' | 'error' | 'info'; text: string }[];
}
/** Why the back office will not run on the saved data: it could not be read, it was saved by a newer app, or an old copy could not be backed up. */
export interface LocalDbBlock { reason: 'read' | 'newer' | 'backup'; detail: string }
interface LocalDbState { blocked: LocalDbBlock | null; saveFailed: { at: string; detail: string } | null }
/** the last automatic ledger posting on this device (wallet/glAutoPost.ts): when, how many, what is left, why it stopped */
export interface GlAutoState { at: string; posted: number; left: number; error?: string }
interface Store {
  db: DB; ready: boolean; seedErrors: string[]; ui: UIState; localDb: LocalDbState; glAuto: GlAutoState | null;
}

const savedTheme = (() => { try { return (localStorage.getItem('bizops.theme') as Theme) || 'system'; } catch { return 'system' as Theme; } })();
const savedLang = (() => { try { return (localStorage.getItem('bizops.lang') as Lang) || 'en'; } catch { return 'en' as Lang; } })();
const savedCollapsed = (() => { try { return localStorage.getItem('bizops.collapsed') === '1'; } catch { return false; } })();

export const useStore = create<Store>(() => ({
  db: null as unknown as DB, ready: false, seedErrors: [], localDb: { blocked: null, saveFailed: null }, glAuto: null,
  ui: { theme: savedTheme, lang: savedLang, branchScope: 'all', sidebarOpen: false, collapsed: savedCollapsed, searchOpen: false, toasts: [] },
}));

// Persist immediately, not debounced: a debounced write was found (E2E) to lose the last action
// if the tab is refreshed right after it, before the timer fired. act() calls are discrete user
// actions (button clicks, form submits), not per-keystroke, so writing on every one is cheap enough
// (serialize ≈35ms on the seeded dataset — qa/PERFORMANCE_TEST_REPORT.md).
//
// M13: a save counts only when the browser confirms it (kvSave). A failed save is shown on screen until a later save works (each save writes the
// whole database, so the next good one also holds the change that failed), and closing the tab asks first. Nothing is written until boot() has
// read the saved database or learned for certain that there is none.
let writable = false;
let writeSeq = 0, lastFailSeq = 0;
const setLocalDb = (patch: Partial<LocalDbState>) => useStore.setState((s) => ({ localDb: { ...s.localDb, ...patch } }));
async function save(db: DB): Promise<boolean> {
  if (!writable) return false;
  const seq = ++writeSeq;
  let ok = false, detail = '';
  try { const r = await kvSave(KEY, db); ok = r.ok; if (!r.ok) detail = r.reason; } catch (e) { detail = String(e); }
  if (ok) { if (seq > lastFailSeq && useStore.getState().localDb.saveFailed) setLocalDb({ saveFailed: null }); }
  else {
    lastFailSeq = Math.max(lastFailSeq, seq);
    // the first failure also pops up beside the "Saved" toast of the action itself (that one only means the change was made on screen)
    if (!useStore.getState().localDb.saveFailed) toast('error', 'The last change was NOT saved on this computer.\nการเปลี่ยนแปลงล่าสุดยังไม่ได้บันทึกลงเครื่องนี้');
    setLocalDb({ saveFailed: { at: new Date().toISOString(), detail } });
  }
  return ok;
}
const persist = (db: DB) => { void save(db); };
/** Saves what is on screen now (the "Try again" of the not-saved warning). */
export const retrySave = () => save(useStore.getState().db);
let unloadGuard = false;
function guardUnload() {
  if (unloadGuard || typeof window === 'undefined') return;
  unloadGuard = true;
  window.addEventListener('beforeunload', (e) => { if (useStore.getState().localDb.saveFailed) { e.preventDefault(); e.returnValue = ''; } });
}

/** A read can fail for a moment (the browser busy, a large value): try again before giving up. Never turns a failure into "no data". */
async function readSaved(): Promise<KvRead<DB>> {
  let r: KvRead<DB> = { ok: false, reason: 'not read' };
  for (const wait of [0, 300, 1000]) {
    if (wait) await new Promise((res) => setTimeout(res, wait));
    try { r = await kvRead<DB>(KEY); } catch (e) { r = { ok: false, reason: String(e) }; }
    if (r.ok) return r;
  }
  return r;
}
/** The back office stops (Shell shows why); the saved data is never touched. An empty working copy keeps the customer screens running. */
function stop(block: LocalDbBlock) {
  writable = false;
  useStore.setState({ db: buildLiveDB(new Date().toISOString()), ready: true, seedErrors: [], localDb: { blocked: block, saveFailed: null } });
}

export async function boot() {
  writable = false;
  guardUnload();
  const read = await readSaved();
  if (!read.ok) return stop({ reason: 'read', detail: read.reason });
  let db: DB | undefined = read.value;
  if (db && typeof db.version === 'number' && db.version > VERSION) return stop({ reason: 'newer', detail: `saved by version ${db.version}, this app is version ${VERSION}` });
  useStore.setState({ localDb: { blocked: null, saveFailed: null } });
  let seedErrors: string[] = [];
  if (!db || db.version !== VERSION || !db.orders) {
    // A database from an older build (it held generated demo data) is replaced by a clean one. Keep a copy first so
    // nothing typed into the old prototype is lost; it is only a local browser copy, never sent anywhere. No copy, no replacement.
    if (db && !DEMO_SEED) {
      const b = await kvSave(`db.backup.v${db.version ?? 'x'}`, db).catch((e: unknown) => ({ ok: false as const, reason: String(e) }));
      if (!b.ok) return stop({ reason: 'backup', detail: b.reason });
    }
    writable = true;
    if (!DEMO_SEED) {
      db = buildLiveDB(new Date().toISOString());
      useStore.setState({ db, ready: true, seedErrors: [] });
      await save(db);
      return;
    }
    await new Promise((r) => setTimeout(r, 30));
    const t0 = performance.now();
    const seeded = buildSeed(new Date());
    seedErrors = seeded._seedErrors ?? [];
    delete (seeded as { _seedErrors?: unknown })._seedErrors;
    db = seeded;
    // eslint-disable-next-line no-console
    console.info(`[bizops] demo data generated in ${Math.round(performance.now() - t0)} ms · ${db.orders.length} orders · ${db.journals.length} journals · seed warnings: ${seedErrors.length}`);
    if (seedErrors.length) console.warn('[bizops] seed warnings', seedErrors.slice(0, 20));
    useStore.setState({ db });
    await save(db);
  }
  writable = true;
  const ready = withNewAccounts(db);
  useStore.setState({ db: ready, ready: true, seedErrors });
  if (ready !== db) persist(ready);
}
/** A database saved by an earlier build opens as it is; only the accounts added since then are put beside the existing ones (see ensureProductionAccounts). */
function withNewAccounts(db: DB): DB {
  if (!db.accounts || !db.postingMap || !db.audit) return db; // a backup older than the accounting setup: left as it is
  // copies of just the parts that can change, not produce(): that would deep-freeze the whole database at every start (and the loaded one is not in the store yet)
  const next: DB = { ...db, accounts: [...db.accounts], postingMap: { ...db.postingMap }, audit: [...db.audit], meta: { ...db.meta, seq: { ...db.meta.seq } } };
  ensureProductionAccounts(next);
  return Object.keys(next.postingMap).some((k) => next.postingMap[k] !== db.postingMap[k]) ? next : db;
}

export async function resetDemoData() {
  if (!DEMO_SEED) throw new Error('Demo data is disabled in this build');
  useStore.setState({ ready: false });
  await kvDel(KEY);
  await boot();
}

export function exportBackup(): string {
  return JSON.stringify(useStore.getState().db);
}
export async function importBackup(json: string) {
  const file = JSON.parse(json) as DB;
  if (!file.version || !file.orders || !file.journals) throw new Error('This is not a valid backup file');
  const db = withNewAccounts(file);
  useStore.setState({ db });
  const saved = await save(db);
  // The SKU sync cursor belongs to the database that was just replaced: forget it (a dynamic import, because skuSync itself imports this store).
  // Also when the save failed: the restored data is the one on screen, and a full sync later is harmless.
  try { await (await import('./skuSync')).forgetSkuCursor(); } catch { /* the sync would only be a little late: the next automatic sync is a full one */ }
  if (!saved) throw new Error('The backup is on screen but could not be saved on this computer: do not close this page, and try again.');
}

/**
 * Run a business operation as ONE transaction: if it throws, nothing is changed
 * (the same guarantee a database transaction gives the production system).
 */
export function act<T>(fn: (d: DB, ctx: Ctx) => T, opts?: { perm?: string }): T {
  const s = useStore.getState();
  const ctx: Ctx = { now: new Date().toISOString(), userId: s.db.meta.currentUserId };
  let result!: T;
  const next = produce(s.db, (d) => {
    if (opts?.perm && !hasPerm(userPerms(d as DB, currentUser(d as DB)), opts.perm)) throw new AppError('FORBIDDEN', `Your role does not have permission: ${opts.perm}`);
    result = fn(d as DB, ctx);
  });
  useStore.setState({ db: next });
  persist(next);
  return result;
}

export const setUI = (patch: Partial<UIState>) => useStore.setState((s) => ({ ui: { ...s.ui, ...patch } }));
let toastId = 1;
export function toast(kind: 'success' | 'error' | 'info', text: string) {
  const id = toastId++;
  // errors show the Thai and the English message together, so staff can tell what went wrong in either language (FB-001004)
  const lang = useStore.getState().ui.lang;
  // the customer app keeps its own one-language sentences (shop/i18n.ts); everywhere else staff get both languages, and an unknown reason says in Thai that it failed
  const text2 = kind !== 'error' ? t(lang, text) : inCustomerApp() ? customerErrorText(lang, text) : errorToastText(lang, text, { unknownNote: true });
  setUI({ toasts: [...useStore.getState().ui.toasts, { id, kind, text: text2 }] });
  setTimeout(() => dismissToast(id), kind === 'error' ? errorToastMs(text2) : 3500);
}
export const dismissToast = (id: number) => setUI({ toasts: useStore.getState().ui.toasts.filter((x) => x.id !== id) });
export const inCustomerApp = () => typeof document !== 'undefined' && document.body.classList.contains('customer-app');
/** Two languages take longer to read: 7 s for a short error, up to 20 s for a long one (it can be closed at once with its X). */
export const errorToastMs = (text: string) => Math.min(20_000, Math.max(7_000, 4_000 + text.length * 70));
export function setTheme(th: Theme) {
  try { localStorage.setItem('bizops.theme', th); } catch { /* ignore */ }
  setUI({ theme: th });
  applyTheme(th);
}
export function setLang(l: Lang) {
  try { localStorage.setItem('bizops.lang', l); } catch { /* ignore */ }
  setUI({ lang: l });
}
export function applyTheme(t: Theme) {
  const r = document.documentElement;
  if (t === 'system') r.removeAttribute('data-theme');
  else r.setAttribute('data-theme', t);
}
export function toggleCollapsed() {
  const c = !useStore.getState().ui.collapsed;
  try { localStorage.setItem('bizops.collapsed', c ? '1' : '0'); } catch { /* ignore */ }
  setUI({ collapsed: c });
}

export const useDB = () => useStore((s) => s.db);
export const useUI = () => useStore((s) => s.ui);
export const useLang = () => useStore((s) => s.ui.lang);
