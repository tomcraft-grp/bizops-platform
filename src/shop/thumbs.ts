// The first online-shop picture of every finished-goods SKU, for small pictures in back-office lists (the BOM product picker).
// Read once with shop_admin_products (100 a page, staff only) and kept for a few minutes; when it cannot be read (demo build,
// not staff, offline) the lists simply show the picture or emoji kept in this browser.
import { useEffect, useState } from 'react';
import { DEMO_SEED } from '../domain/demo';
import { shopAdmin } from './api';

export type ShopThumbs = Record<string, string>;
const KEEP_MS = 5 * 60_000, PAGE = 100, MAX_PAGES = 20;
let cache: { at: number; job: Promise<ShopThumbs> } | null = null;

async function readAll(): Promise<ShopThumbs> {
  const out: ShopThumbs = {};
  for (let page = 0; page < MAX_PAGES; page++) {
    const r = await shopAdmin.products({ limit: PAGE, offset: page * PAGE });
    for (const p of r.items) { const u = p.image_urls.find((x) => /^https:\/\//.test(x)); if (u) out[p.sku_code] = u; }
    if (r.items.length < PAGE || (page + 1) * PAGE >= r.total) break;
  }
  return out;
}

export function loadShopThumbs(): Promise<ShopThumbs> {
  if (DEMO_SEED) return Promise.resolve({});
  if (!cache || Date.now() - cache.at > KEEP_MS) {
    const job = readAll().catch(() => { if (cache?.job === job) cache = null; return {}; });   // a failure is not kept: the next opening tries again
    cache = { at: Date.now(), job };
  }
  return cache.job;
}

/** SKU → picture URL; empty until read, and stays empty when `enabled` is false. */
export function useShopThumbs(enabled: boolean): ShopThumbs {
  const [thumbs, setThumbs] = useState<ShopThumbs>({});
  useEffect(() => {
    if (!enabled) return undefined;
    let on = true;
    loadShopThumbs().then((t) => { if (on) setThumbs(t); });
    return () => { on = false; };
  }, [enabled]);
  return thumbs;
}
