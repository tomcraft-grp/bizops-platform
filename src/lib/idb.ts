// Minimal IndexedDB key-value wrapper (state + media blobs).
// kvRead / kvSave tell the truth (M13): a read that fails is not "no value", and a save counts only once its transaction has completed (a request can
// succeed and its transaction still abort, e.g. a full disk). kvGet / kvSet keep the old, forgiving behaviour (memory fallback) for small caches.
const DB_NAME = 'bizops-platform';
let dbp: Promise<IDBDatabase | null> | null = null;
const mem = new Map<string, unknown>();

function open(): Promise<IDBDatabase | null> {
  if (dbp) return dbp;
  const p: Promise<IDBDatabase | null> = new Promise((resolve) => {
    try {
      if (typeof indexedDB === 'undefined') return resolve(null);
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        req.result.createObjectStore('kv');
        req.result.createObjectStore('blobs');
      };
      req.onsuccess = () => {
        const db = req.result;
        // the browser can close the connection (storage cleared, another tab upgrading): open a new one next time instead of failing forever
        const forget = () => { if (dbp === p) dbp = null; };
        db.onversionchange = () => { db.close(); forget(); };
        db.onclose = forget;
        resolve(db);
      };
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  dbp = p;
  void p.then((db) => { if (!db && dbp === p) dbp = null; }); // a failed open is not remembered: the next call tries again
  return p;
}

const why = (e: unknown) => (e instanceof DOMException || e instanceof Error ? `${e.name}: ${e.message}` : String(e ?? 'unknown error'));

export type KvRead<T> = { ok: true; value: T | undefined } | { ok: false; reason: string };
/** Reads a key. ok + undefined = the key is really not there; ok: false = the read failed (nothing is known about the key). No memory fallback. */
export async function kvRead<T>(key: string): Promise<KvRead<T>> {
  const db = await open();
  if (!db) return { ok: false, reason: 'IndexedDB is not available in this browser' };
  return new Promise((resolve) => {
    try {
      const r = db.transaction('kv', 'readonly').objectStore('kv').get(key);
      r.onsuccess = () => resolve({ ok: true, value: r.result as T | undefined });
      r.onerror = () => resolve({ ok: false, reason: why(r.error) });
    } catch (e) {
      if (dbp) void dbp.then((d) => { if (d === db) dbp = null; }); // a closed connection throws here: reopen next time
      resolve({ ok: false, reason: why(e) });
    }
  });
}

export type KvSave = { ok: true } | { ok: false; reason: string };
/** Saves a key; ok only when the transaction has completed (the data is on disk). */
export async function kvSave(key: string, value: unknown): Promise<KvSave> {
  const db = await open();
  if (!db) return { ok: false, reason: 'IndexedDB is not available in this browser' };
  return new Promise((resolve) => {
    let done = false;
    const end = (r: KvSave) => { if (!done) { done = true; resolve(r); } };
    try {
      const t = db.transaction('kv', 'readwrite');
      const r = t.objectStore('kv').put(value, key);
      r.onerror = () => end({ ok: false, reason: why(r.error) });
      t.oncomplete = () => end({ ok: true });
      t.onabort = () => end({ ok: false, reason: why(t.error ?? r.error ?? 'the save was cancelled') });
      t.onerror = () => end({ ok: false, reason: why(t.error ?? r.error) });
    } catch (e) {
      if (dbp) void dbp.then((d) => { if (d === db) dbp = null; });
      end({ ok: false, reason: why(e) });
    }
  });
}

function tx<T>(store: 'kv' | 'blobs', mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T | undefined> {
  return open().then(
    (db) =>
      new Promise<T | undefined>((resolve) => {
        if (!db) return resolve(undefined);
        try {
          const t = db.transaction(store, mode);
          const r = fn(t.objectStore(store));
          r.onsuccess = () => resolve(r.result);
          r.onerror = () => resolve(undefined);
        } catch {
          resolve(undefined);
        }
      }),
  );
}

export async function kvGet<T>(key: string): Promise<T | undefined> {
  const v = await tx<T>('kv', 'readonly', (s) => s.get(key));
  return v === undefined ? (mem.get(key) as T | undefined) : v;
}
/** Forgiving save for small caches: kept in memory as well; true only when the browser really stored it. */
export async function kvSet(key: string, value: unknown): Promise<boolean> {
  mem.set(key, value);
  return (await kvSave(key, value)).ok;
}
export async function kvDel(key: string) {
  mem.delete(key);
  await tx('kv', 'readwrite', (s) => s.delete(key));
}
export async function blobPut(key: string, blob: Blob) {
  mem.set('blob:' + key, blob);
  await tx('blobs', 'readwrite', (s) => s.put(blob, key));
}
export async function blobGet(key: string): Promise<Blob | undefined> {
  const v = await tx<Blob>('blobs', 'readonly', (s) => s.get(key));
  return v ?? (mem.get('blob:' + key) as Blob | undefined);
}
export async function blobDel(key: string) {
  mem.delete('blob:' + key);
  await tx('blobs', 'readwrite', (s) => s.delete(key));
}
