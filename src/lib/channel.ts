// Where a customer came from (docs/multichannel.md). Links look like  …/?src=instagram&cmp=summer2026&p=TC-000123  (or &c=<category code>).
// An explicit src wins; otherwise the referrer, then the in-app browser's user agent as a last hint, never the only rule. Two values are kept on the device:
// the FIRST touch (for ever: the acquisition source) and the current VISIT (replaced by a new link, or after 30 minutes away). The database keeps its own copy
// (shop_note_visit / shop_note_landing) and checks every value again; this file only reads and remembers.

export interface Entry { source: string; campaign: string | null; referrer: string | null; landing: string | null; at: string }
export interface Target { product: string | null; category: string | null }

const WORD = (max: number) => new RegExp(`^[a-z0-9_-]{1,${max}}$`);
const SKU = /^[A-Za-z0-9_.-]{1,60}$/;
const CATEGORY = /^[^<>"'`]{1,60}$/;
const KEYS = { first: 'tc.entry.first', visit: 'tc.entry.visit', seen: 'tc.entry.seen', visitor: 'tc.visitor', target: 'tc.entry.target' };
const VISIT_GAP = 30 * 60_000;

const word = (v: string | null, max: number) => { const s = (v ?? '').trim().toLowerCase(); return WORD(max).test(s) ? s : null; };

function hostOf(referrer: string): string | null {
  try { const u = new URL(referrer); return /^https?:$/.test(u.protocol) ? u.hostname.toLowerCase() : null; } catch { return null; }
}
function fromHost(h: string): string | null {
  if (h === 'lm.facebook.com' || h.endsWith('messenger.com') || h === 'm.me') return 'messenger';
  if (h.endsWith('instagram.com')) return 'instagram';
  if (h.endsWith('facebook.com') || h === 'fb.com' || h === 'fb.me') return 'facebook';
  if (h === 'line.me' || h.endsWith('.line.me')) return 'line';
  return null;
}
function fromAgent(ua: string): string | null {
  if (/Instagram/i.test(ua)) return 'instagram';
  if (/Messenger|FB_IAB\/MESSENGER/i.test(ua)) return 'messenger';
  if (/FBAN|FBAV|FB_IAB/.test(ua)) return 'facebook';
  if (/\bLine\//i.test(ua)) return 'line';
  return null;
}

/** True when the address carries one of the link parameters (src, cmp, p, c). */
export function hasEntryParams(search: string): boolean {
  const q = new URLSearchParams(search);
  return ['src', 'cmp', 'p', 'c'].some((k) => q.has(k));
}

export function parseEntry(search: string, referrer: string, userAgent: string, inLiff: boolean): { entry: Entry; product: string | null; category: string | null; explicit: boolean } {
  const q = new URLSearchParams(search);
  const explicit = hasEntryParams(search);
  const rawHost = referrer ? hostOf(referrer) : null;
  const host = rawHost && typeof location !== 'undefined' && rawHost === location.hostname ? null : rawHost;      // our own pages are not a source
  const source = word(q.get('src'), 24) ?? (inLiff ? 'line' : null) ?? (host ? fromHost(host) : null) ?? fromAgent(userAgent) ?? (host ? 'website' : 'direct');
  const p = (q.get('p') ?? '').trim();
  const c = (q.get('c') ?? '').trim();
  const product = SKU.test(p) ? p : null;
  const category = !product && CATEGORY.test(c) ? c : null;
  const landing = product ?? (category ? `c:${category.replace(/[^A-Za-z0-9_.-]/g, '_')}`.slice(0, 60) : null);
  return { entry: { source, campaign: word(q.get('cmp'), 40), referrer: host, landing, at: new Date().toISOString() }, product, category, explicit };
}

const store = (): Storage | null => { try { return typeof localStorage === 'undefined' ? null : localStorage; } catch { return null; } };
const session = (): Storage | null => { try { return typeof sessionStorage === 'undefined' ? null : sessionStorage; } catch { return null; } };
function read<T>(s: Storage | null, k: string): T | null {
  try { const v = s?.getItem(k); return v ? (JSON.parse(v) as T) : null; } catch { return null; }
}
function write(s: Storage | null, k: string, v: unknown) { try { s?.setItem(k, JSON.stringify(v)); } catch { /* storage full or blocked: the app works without it */ } }
const isEntry = (e: unknown): e is Entry => !!e && typeof e === 'object' && typeof (e as Entry).source === 'string';

export function rememberEntry(e: Entry, explicit: boolean, now: number = Date.now(), s: Storage | null = store()): { first: Entry; visit: Entry; isNewVisit: boolean } {
  let first = read<Entry>(s, KEYS.first);
  if (!isEntry(first)) { first = e; write(s, KEYS.first, e); }
  const seen = read<number>(s, KEYS.seen);
  let visit = read<Entry>(s, KEYS.visit);
  const isNewVisit = explicit || !isEntry(visit) || typeof seen !== 'number' || now - seen > VISIT_GAP;
  if (isNewVisit) { visit = e; write(s, KEYS.visit, e); }
  write(s, KEYS.seen, now);
  return { first, visit: visit as Entry, isNewVisit };
}

export function currentEntry(s: Storage | null = store()): { first: Entry | null; visit: Entry | null } {
  const first = read<Entry>(s, KEYS.first); const visit = read<Entry>(s, KEYS.visit);
  return { first: isEntry(first) ? first : null, visit: isEntry(visit) ? visit : null };
}

/** A random key for this device (no person in it): lets the database count landings before anyone signs in. */
export function visitorKey(s: Storage | null = store()): string {
  const k = s?.getItem(KEYS.visitor);
  if (k && /^[0-9a-f]{32}$/.test(k)) return k;
  const b = new Uint8Array(16); crypto.getRandomValues(b);
  const v = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
  try { s?.setItem(KEYS.visitor, v); } catch { /* keep it for this page only */ }
  return v;
}

/** The product or category a link asked for: opened after signing in (and after the approval wait). */
export function storeTarget(t: Target, s: Storage | null = session()) { if (t.product || t.category) write(s, KEYS.target, t); }
export function pendingTarget(s: Storage | null = session()): Target {
  const t = read<Target>(s, KEYS.target);
  return { product: typeof t?.product === 'string' ? t.product : null, category: typeof t?.category === 'string' ? t.category : null };
}
export function takePendingTarget(s: Storage | null = session()): Target {
  const t = pendingTarget(s);
  try { s?.removeItem(KEYS.target); } catch { /* ignore */ }
  return t;
}

/** Facebook / Instagram / Messenger in-app browsers may forget a sign-in: the entry page suggests opening the link in the phone's browser. */
export const inAppBrowser = (ua: string = typeof navigator === 'undefined' ? '' : navigator.userAgent) => /FBAN|FBAV|FB_IAB|Instagram/i.test(ua);
