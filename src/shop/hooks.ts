import { type RefObject, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Fulfilment, Quote, shop, ShopSettings } from './api';
import { CartLine, toQuoteItems } from './cart';

/** Reads something a screen cannot do without (settings, categories): a failed read is tried again after 3 s, 6 s, 12 s… (at most every 30 s) until it works. Returns a stop function. */
export function readUntilDone<T>(read: () => Promise<T>, done: (v: T) => void, failed?: () => void): () => void {
  let on = true, wait = 3000; let h: ReturnType<typeof setTimeout> | undefined;
  const go = () => { read().then((v) => { if (on) done(v); }).catch(() => { if (!on) return; failed?.(); h = setTimeout(go, wait); wait = Math.min(wait * 2, 30_000); }); };
  go();
  return () => { on = false; if (h) clearTimeout(h); };
}

/** Puts a screen that takes the place of another one (a product, an order, the checkout) at the top: the scroll position of the previous screen means nothing there. */
export function useOpenAtTop(box: RefObject<HTMLElement>, key: unknown) {
  useLayoutEffect(() => {
    const el = box.current, body = el?.closest('.phone-body');
    if (el && body) body.scrollTop += el.getBoundingClientRect().top - body.getBoundingClientRect().top - parseFloat(getComputedStyle(body).paddingTop || '0');
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
}

/** The shop's public settings (open / delivery / shipping fee), cached for a short time. */
export function useSettings(): ShopSettings | null {
  const [s, setS] = useState<ShopSettings | null>(null);
  useEffect(() => readUntilDone(() => shop.settings(), setS), []);
  return s;
}

/**
 * The server's price check of the cart: lines, shipping, total and any item that cannot be ordered. Debounced; a late answer never overwrites a newer one.
 * `current` = the quote is for exactly this cart. While a new check runs, or when it failed, `quote` is still the previous one: its amounts must not be paid or ordered.
 */
export function useQuote(lines: CartLine[], fulfilment: Fulfilment) {
  const [st, setSt] = useState<{ quote: Quote | null; of: string; loading: boolean; error: unknown }>({ quote: null, of: '', loading: false, error: null });
  const [tick, setTick] = useState(0);
  const req = useRef(0);
  const sig = JSON.stringify(toQuoteItems(lines)) + '|' + fulfilment;
  useEffect(() => {
    if (!lines.length) { req.current++; setSt({ quote: null, of: '', loading: false, error: null }); return; }
    const id = ++req.current;
    setSt((s) => ({ ...s, loading: true, error: null }));
    const h = setTimeout(() => {
      shop.quote(toQuoteItems(lines), fulfilment)
        .then((quote) => { if (id === req.current) setSt({ quote, of: sig, loading: false, error: null }); })
        .catch((error) => { if (id === req.current) setSt((s) => ({ ...s, loading: false, error })); });
    }, 200);
    return () => clearTimeout(h);
  }, [sig, tick]); // eslint-disable-line react-hooks/exhaustive-deps
  const refresh = useCallback(() => setTick((x) => x + 1), []);
  // Coming back to the app (e.g. from the bank app after a transfer) on a phone often leaves the last price check half-finished: ask again, so the checkout
  // button is never stuck on "checking…" (FB-001019).
  useEffect(() => {
    const back = () => { if (document.visibilityState === 'visible') setTick((x) => x + 1); };
    document.addEventListener('visibilitychange', back);
    return () => document.removeEventListener('visibilitychange', back);
  }, []);
  return { quote: st.quote, loading: st.loading, error: st.error, current: st.quote != null && st.of === sig, refresh };
}

/** How old a product list on screen may get before it is read again. */
export const FRESH_MS = 30_000;
/**
 * Keeps a product screen current. The customer app often stays open for hours in the background (inside LINE): without this a product staff switched
 * off (or a changed price or picture) would stay on screen until the app is closed. `refresh` runs (silently: the screen keeps what it shows meanwhile)
 *   - when the customer comes back to the app (visibilitychange / focus / pageshow) and the data is older than `staleMs`,
 *   - every `everyMs` while the page stays visible.
 * Ordering is safe either way: the server checks every SKU again when the order is placed.
 */
export function useFreshOnReturn(refresh: () => void, staleMs = FRESH_MS, everyMs = 120_000) {
  const last = useRef(Date.now());
  const fn = useRef(refresh);
  fn.current = refresh;
  useEffect(() => {
    const run = () => { last.current = Date.now(); fn.current(); };
    const back = () => { if (document.visibilityState === 'visible' && Date.now() - last.current >= staleMs) run(); };
    const tick = setInterval(() => { if (document.visibilityState === 'visible') run(); }, everyMs);
    document.addEventListener('visibilitychange', back);
    window.addEventListener('focus', back);
    window.addEventListener('pageshow', back);
    return () => { clearInterval(tick); document.removeEventListener('visibilitychange', back); window.removeEventListener('focus', back); window.removeEventListener('pageshow', back); };
  }, [staleMs, everyMs]);
}

/** A value that follows `v` after it has been still for `ms` (search boxes). */
export function useDebounced<T>(v: T, ms = 300): T {
  const [d, setD] = useState(v);
  useEffect(() => { const h = setTimeout(() => setD(v), ms); return () => clearTimeout(h); }, [v, ms]);
  return d;
}
