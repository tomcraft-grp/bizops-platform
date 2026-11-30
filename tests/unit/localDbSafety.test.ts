// M13: the saved database is never replaced because a read failed, and a save that failed is never taken for a saved one.
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DB } from '../../src/domain/types';
import { buildLiveDB, LIVE_DB_VERSION } from '../../src/domain/seedData';

type Disk = { data: Record<string, unknown>; readFails: number; saveFails: boolean; reads: number; saves: string[] };
async function load(disk: Disk) {
  vi.resetModules();
  vi.doMock('../../src/lib/idb', () => ({
    kvRead: async (k: string) => { disk.reads++; if (disk.readFails > 0) { disk.readFails--; return { ok: false, reason: 'UnknownError: Failed to read large IndexedDB value' }; } return { ok: true, value: disk.data[k] }; },
    kvSave: async (k: string, v: unknown) => { if (disk.saveFails) return { ok: false, reason: 'QuotaExceededError: the disk is full' }; disk.data[k] = JSON.parse(JSON.stringify(v)); disk.saves.push(k); return { ok: true }; },
    kvDel: async (k: string) => { delete disk.data[k]; },
  }));
  return import('../../src/domain/store');
}
const real = (): DB => { const d = buildLiveDB('2026-01-01T00:00:00.000Z'); d.meta.seededAt = 'REAL-DATA'; d.org.name = 'Real shop'; return d; };
const disk = (o: Partial<Disk> = {}): Disk => ({ data: { db: real() }, readFails: 0, saveFails: false, reads: 0, saves: [], ...o });

afterEach(() => { vi.doUnmock('../../src/lib/idb'); vi.useRealTimers(); });

describe('starting the back office', () => {
  it('a read that fails for a moment is tried again and the real data opens', async () => {
    const d = disk({ readFails: 2 });
    const store = await load(d);
    vi.useFakeTimers(); const p = store.boot(); await vi.runAllTimersAsync(); await p;
    expect(d.reads).toBe(3);
    const s = store.useStore.getState();
    expect(s.localDb.blocked).toBeNull(); expect(s.db.meta.seededAt).toBe('REAL-DATA');
  });

  it('a read that keeps failing stops the back office and writes nothing, even after actions', async () => {
    const d = disk({ readFails: 99 });
    const store = await load(d);
    vi.useFakeTimers(); const p = store.boot(); await vi.runAllTimersAsync(); await p;
    const s = store.useStore.getState();
    expect(s.ready).toBe(true);
    expect(s.localDb.blocked).toMatchObject({ reason: 'read', detail: expect.stringContaining('Failed to read') });
    store.act((db) => { db.org.name = 'typed into the stand-in'; });   // e.g. a background job
    expect(await store.retrySave()).toBe(false);
    await vi.runAllTimersAsync();
    expect(d.saves).toEqual([]);                                       // the real data was never touched
    expect((d.data.db as DB).meta.seededAt).toBe('REAL-DATA');
  });

  it('data saved by a newer app is not replaced', async () => {
    const newer = real(); newer.version = LIVE_DB_VERSION + 1;
    const d = disk({ data: { db: newer } });
    const store = await load(d);
    await store.boot();
    expect(store.useStore.getState().localDb.blocked?.reason).toBe('newer');
    expect(d.saves).toEqual([]);
  });

  it('an old copy is replaced only after its backup is saved; no backup, no replacement', async () => {
    const old = real(); old.version = 3;
    const d = disk({ data: { db: old }, saveFails: true });
    let store = await load(d);
    await store.boot();
    expect(store.useStore.getState().localDb.blocked?.reason).toBe('backup');
    expect((d.data.db as DB).version).toBe(3);
    d.saveFails = false;
    store = await load(d);
    await store.boot();
    expect(d.saves).toEqual(['db.backup.v3', 'db']);
    expect((d.data['db.backup.v3'] as DB).meta.seededAt).toBe('REAL-DATA');
    expect(store.useStore.getState().localDb.blocked).toBeNull();
  });

  it('a computer with no saved data yet starts a new database and saves it', async () => {
    const d = disk({ data: {} });
    const store = await load(d);
    await store.boot();
    expect(d.saves).toEqual(['db']);
    expect(store.useStore.getState().localDb).toEqual({ blocked: null, saveFailed: null });
  });
});

describe('saving', () => {
  it('a failed save is shown until a save works; the next good save holds the change that failed', async () => {
    const d = disk();
    const store = await load(d);
    await store.boot();
    d.saveFails = true;
    store.act((db) => { db.org.name = 'Changed'; });
    await vi.waitFor(() => expect(store.useStore.getState().localDb.saveFailed).not.toBeNull());
    expect(store.useStore.getState().localDb.saveFailed?.detail).toContain('QuotaExceededError');
    expect((d.data.db as DB).org.name).toBe('Real shop');
    d.saveFails = false;
    expect(await store.retrySave()).toBe(true);
    expect(store.useStore.getState().localDb.saveFailed).toBeNull();
    expect((d.data.db as DB).org.name).toBe('Changed');
  });

  it('restoring a backup that cannot be saved says so', async () => {
    const d = disk();
    const store = await load(d);
    await store.boot();
    d.saveFails = true;
    await expect(store.importBackup(JSON.stringify(real()))).rejects.toThrow('could not be saved');
    expect(store.useStore.getState().localDb.saveFailed).not.toBeNull();
  });
});
