// M13: the back office keeps its working data in this browser (IndexedDB key "db"). A failed read at start must never be taken for "no data yet"
// (which wrote a fresh, empty database over the real one), and a failed save must never look like a saved one.
// Failures are made in the real browser: the test switches them on with a localStorage flag read by an init script that runs before the app.
import { expect, test, type Page } from '@playwright/test';
import { FakeShop } from './fakeBackend';

test.setTimeout(180_000);

/** Runs before every page load. While localStorage "test.idbFail" = get, reading the key "db" fails with an error event; = put, saving "db" aborts its
 *  transaction. The flag is read at each call, so a test can turn a failure off inside the open page. */
function failureSwitch() {
  const mode = () => { try { return localStorage.getItem('test.idbFail'); } catch { return null; } };
  {
    const get = IDBObjectStore.prototype.get;
    IDBObjectStore.prototype.get = function (this: IDBObjectStore, key: IDBValidKey | IDBKeyRange) {
      const r = get.call(this, key);
      if (key !== 'db' || mode() !== 'get') return r;
      // the browser reports a read error (Chrome does this for large values it cannot read back: "UnknownError: Failed to read large IndexedDB value")
      let onerror: ((e: Event) => void) | null = null;
      Object.defineProperty(r, 'onsuccess', { configurable: true, set() { /* swallowed: this read fails */ }, get() { return null; } });
      Object.defineProperty(r, 'onerror', { configurable: true, set(f) { onerror = f; }, get() { return onerror; } });
      Object.defineProperty(r, 'error', { configurable: true, get() { return new DOMException('Failed to read large IndexedDB value', 'UnknownError'); } });
      r.addEventListener('success', () => { onerror?.(new Event('error')); });
      return r;
    };
  }
  {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (this: IDBObjectStore, value: unknown, key?: IDBValidKey) {
      const r = put.call(this, value, key);
      if (key === 'db' && mode() === 'put') this.transaction.abort(); // e.g. the disk is full (QuotaExceededError ends the transaction)
      return r;
    };
  }
}

/** Reads (or writes) the saved database straight from IndexedDB, outside the app. */
const readSaved = (page: Page) => page.evaluate(() => new Promise<{ seededAt?: string; meta?: { seededAt?: string }; org?: { name?: string } } | undefined>((resolve, reject) => {
  const o = indexedDB.open('bizops-platform', 1);
  o.onerror = () => reject(o.error);
  o.onsuccess = () => { const r = o.result.transaction('kv', 'readonly').objectStore('kv').get('db'); r.onsuccess = () => { resolve(r.result); o.result.close(); }; r.onerror = () => reject(r.error); };
}));
const writeSaved = (page: Page, mark: string) => page.evaluate((m) => new Promise<void>((resolve, reject) => {
  const o = indexedDB.open('bizops-platform', 1);
  o.onerror = () => reject(o.error);
  o.onsuccess = () => {
    const s = o.result.transaction('kv', 'readwrite').objectStore('kv');
    const g = s.get('db');
    g.onsuccess = () => { const db = g.result; db.meta.seededAt = m; const p = s.put(db, 'db'); p.onsuccess = () => { resolve(); o.result.close(); }; p.onerror = () => reject(p.error); };
  };
}), mark);

async function open(page: Page, path = '/settings') {
  const fake = new FakeShop(); fake.profile.role = 'SUPER_ADMIN'; fake.profile.display_name = 'Owner'; fake.w.role = 'manager';
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await fake.install(page);
  await page.addInitScript(() => { try { localStorage.setItem('bizops.lang', 'en'); } catch { /* ignore */ } });
  await page.addInitScript(failureSwitch);
  await page.goto('/#' + path);
  return { errors };
}
const setFail = (page: Page, mode: 'get' | 'put' | null) => page.evaluate((m) => { if (m) localStorage.setItem('test.idbFail', m); else localStorage.removeItem('test.idbFail'); }, mode);

test('a failed read at start changes nothing on disk: the back office stops and explains, and opens normally once the read works', async ({ page }) => {
  await open(page);
  await expect(page.getByRole('heading', { name: 'Settings' })).toBeVisible({ timeout: 30_000 });
  await writeSaved(page, 'REAL-DATA-2026');                                   // the computer holds real data
  await setFail(page, 'get');
  await page.reload();
  const stop = page.getByTestId('local-db-blocked');
  await expect(stop).toBeVisible({ timeout: 30_000 });
  await expect(stop).toContainText('Nothing was changed');
  await expect(page.getByRole('heading', { name: 'Settings' })).toHaveCount(0);  // no work can be typed into a database that will not be kept
  await setFail(page, null);
  expect((await readSaved(page))?.meta?.seededAt).toBe('REAL-DATA-2026');      // the real data is still there, untouched
  await stop.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByRole('heading', { name: 'Settings' })).toBeVisible({ timeout: 30_000 });
  expect((await readSaved(page))?.meta?.seededAt).toBe('REAL-DATA-2026');
});

test('a save that fails is reported and stays reported until a save works; leaving the page warns', async ({ page }) => {
  await open(page);
  await expect(page.getByRole('heading', { name: 'Settings' })).toBeVisible({ timeout: 30_000 });
  await setFail(page, 'put');
  await page.reload();                                                        // the switch is read when the page loads
  await expect(page.getByRole('heading', { name: 'Settings' })).toBeVisible({ timeout: 30_000 });
  const name = page.getByLabel('Trading name');
  await name.fill('Name that is not saved');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  const warn = page.getByTestId('local-db-save-failed');
  await expect(warn).toBeVisible();
  await expect(warn).toContainText('NOT saved');
  expect((await readSaved(page))?.org?.name).not.toBe('Name that is not saved');
  // closing or reloading the tab now asks first (the browser's own "Leave site?" question: the page cancels beforeunload)
  const asks = () => page.evaluate(() => { const e = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(e); return e.defaultPrevented; });
  expect(await asks()).toBe(true);
  // the next action that saves fine clears it as well; here: "Try again" saves the current data and the warning goes
  await setFail(page, null);
  await warn.getByRole('button', { name: 'Try again' }).click();
  await expect(warn).toHaveCount(0);
  expect((await readSaved(page))?.org?.name).toBe('Name that is not saved');
  expect(await asks()).toBe(false);                                           // no question any more: nothing is waiting to be saved
  await page.reload();
  await expect(page.getByLabel('Trading name')).toHaveValue('Name that is not saved', { timeout: 30_000 });
});
