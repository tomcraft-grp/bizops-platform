import { useCallback, useEffect, useState } from 'react';
import { useFreshOnReturn } from '../shop/hooks';
import { readStorefront, type Storefront } from '../storefront/model';
import { devapp, fetchPublishedLayout, type PublishedLayout } from './api';
import { LayoutConfig, normalizeLayout, validateLayout } from './schema';

export const CUSTOMER_APP_ID = 'line-liff';

/** `storefront`: the Home page made in the builder; the rest of the app stays the built-in one. `config`: a whole-app layout of the advanced designer. One of the two is set. */
export interface LoadedLayout { config: LayoutConfig | null; storefront: Storefront | null; versionNo: number; preview: boolean; status?: string }

/** null = nothing usable: the app then shows its built-in pages, so a bad or missing layout can never blank it. */
function use(config: unknown, x: Pick<LoadedLayout, 'versionNo' | 'preview' | 'status'>): LoadedLayout | null {
  const storefront = readStorefront(config);
  if (storefront) return { ...x, config: null, storefront };
  return validateLayout(config).length ? null : { ...x, storefront: null, config: normalizeLayout(config as LayoutConfig) };
}

// The layout seen last is kept on the phone, so the next opening shows the right Home at once instead of the built-in one first. It holds nothing personal.
const KEEP = 'tc.layout.v1';
function kept(appId: string): { p: PublishedLayout | null } | null {
  try { const v = JSON.parse(localStorage.getItem(`${KEEP}.${appId}`) ?? 'null'); return v && typeof v === 'object' && 'p' in v ? v : null; } catch { return null; }
}
const keep = (appId: string, p: PublishedLayout | null) => { try { localStorage.setItem(`${KEEP}.${appId}`, JSON.stringify({ p })); } catch { /* private mode or full: read again next time */ } };
/** How long the first opening ever waits for the layout before it shows the built-in Home. */
const PATIENCE_MS = 2500;

/**
 * The layout the customer app should use: the published one, or (staff only, via ?layout=<version id>) a not-yet-published version for preview. Read when the app opens and
 * again when the customer comes back to an app left open. A failed read keeps what is on screen.
 */
export function useCustomerLayout(appId: string, previewId: string | null): { layout: LoadedLayout | null; loading: boolean } {
  const [state, setState] = useState<{ layout: LoadedLayout | null; loading: boolean }>(() => {
    const k = previewId ? null : kept(appId);
    return k ? { layout: k.p && use(k.p.config, { versionNo: k.p.versionNo, preview: false }), loading: false } : { layout: null, loading: true };
  });
  const [n, setN] = useState(0);
  useEffect(() => {
    let on = true;
    const give = setTimeout(() => { if (on) setState((s) => (s.loading ? { ...s, loading: false } : s)); }, PATIENCE_MS);
    (async () => {
      let out: LoadedLayout | null | undefined;                    // undefined = not known (a failed read)
      try {
        if (previewId) {
          const v = await devapp.version(previewId).catch(() => null); // RLS: only DEV APP staff can read it
          if (v && v.app_id === appId) out = use(v.config, { versionNo: v.version_no, preview: true, status: v.status }) ?? undefined;
        }
        if (!out) {
          const p = await fetchPublishedLayout(appId);
          if (!previewId) keep(appId, p);
          out = p && use(p.config, { versionNo: p.versionNo, preview: false });
        }
      } catch { /* offline or a server error: the app keeps what it has */ }
      if (!on) return;
      clearTimeout(give);
      setState((s) => {
        const layout = out === undefined ? s.layout : out;
        // the same version again: the same object, so nothing on screen is drawn anew
        const same = !!layout && !!s.layout && layout.versionNo === s.layout.versionNo && layout.preview === s.layout.preview && !layout.preview;
        return { layout: same ? s.layout : layout, loading: false };
      });
    })();
    return () => { on = false; clearTimeout(give); };
  }, [appId, previewId, n]);
  useFreshOnReturn(useCallback(() => setN((x) => x + 1), []), 60_000, 15 * 60_000);
  return state;
}
