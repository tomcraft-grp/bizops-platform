// The product catalogue (the "shop" tab): search, category / brand / sort, paged product list, and the product page.
// Products come from the database through shop_catalog: only active, customer-facing SKUs ever reach this screen.
import { type MutableRefObject, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { PackageSearch, Search, X } from 'lucide-react';
import { Banner, Empty } from '../ui/kit';
import { cx } from '../lib/util';
import { CatalogPage, NO_BRAND, ShopItem, SortKey, shop } from './api';
import { EMPTY_FILTER, useShopNav, useTabRoot } from './nav';
import { useDebounced, useFreshOnReturn, useSettings } from './hooks';
import { useShopLang, useT } from './i18n';
import { categoryName, ErrorBox, errText, GridSkeleton, ProductCard, useCategoryLabel, useFacets } from './ui';
import { ProductDetail } from './ProductDetail';

const PAGE = 24;
const SERVER_MAX = 60;                                             // shop_catalog never answers with more than this many products at once
const SORTS: SortKey[] = ['recommended', 'newest', 'price_asc', 'price_desc', 'name'];

/** The "shop" tab. `preview` is the designer's read-only view: no buying controls. */
export function CatalogCore({ preview = false }: { preview?: boolean }) {
  const nav = useShopNav();
  // peek (a pure read) for the first render, then consume in an effect: an initializer must not have side effects (StrictMode runs it twice)
  const [sku, setSku] = useState<string | null>(() => useShopNav.getState().pendingSku);
  useEffect(() => { if (nav.pendingSku) { const s = useShopNav.getState().takeSku(); if (s) setSku(s); } }, [nav.pendingSku]);
  // the menu of this tab, or the search button in the header, while a product is open: back to the list
  useTabRoot('shop', () => setSku(null));
  useEffect(() => { if (nav.wantSearch) setSku(null); }, [nav.wantSearch]);
  // what the list showed when a product was opened from it, so that "back" returns to the same place
  const place = useRef<Place | null>(null);
  return sku && !preview ? <ProductDetail sku={sku} onBack={() => setSku(null)} onOpen={setSku} /> : <CatalogList onOpen={setSku} preview={preview} place={place} />;
}
interface Place { key: string; items: ShopItem[]; total: number; top: number }
/** A product can move to the next page while the customer reads (another one was switched on): never the same card twice. */
const append = (have: ShopItem[], more: ShopItem[]) => { const seen = new Set(have.map((x) => x.sku_code)); return [...have, ...more.filter((x) => !seen.has(x.sku_code))]; };

function useCatalog(f: { q: string; category: string; brand: string; sort: SortKey }, place: MutableRefObject<Place | null>) {
  const q = useDebounced(f.q, 300);
  const key = JSON.stringify([q, f.category, f.brand, f.sort]);
  // `of` = the search the items on the screen belong to
  const [st, setSt] = useState<{ items: ShopItem[]; total: number; of: string; loading: boolean; error: unknown }>(() => {
    const p = place.current;
    return p && p.key === key ? { items: p.items, total: p.total, of: key, loading: false, error: null } : { items: [], total: 0, of: '', loading: true, error: null };
  });
  const req = useRef(0);
  const load = useCallback((offset: number) => {
    const id = ++req.current;
    setSt((s) => ({ ...s, loading: true, error: null }));
    shop.catalog({ search: q, category: f.category, brand: f.brand, sort: f.sort, limit: PAGE, offset })
      .then((r: CatalogPage) => { if (id === req.current) setSt((s) => ({ items: offset === 0 ? r.items : append(s.items, r.items), total: r.total, of: key, loading: false, error: null })); })
      .catch((error) => { if (id === req.current) setSt((s) => ({ ...s, loading: false, error })); });
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  // read the list again (as many items as are on screen) without a loading state: a product switched off in the meantime simply disappears
  const shown = useRef(0);
  shown.current = st.items.length;
  const refresh = useCallback(() => {
    if (!shown.current) { load(0); return; }                                        // nothing on the screen yet: an ordinary read, with its own loading and error
    const id = ++req.current;
    shop.catalog({ search: q, category: f.category, brand: f.brand, sort: f.sort, limit: Math.min(Math.max(PAGE, shown.current), SERVER_MAX), offset: 0 })
      .then((r: CatalogPage) => { if (id === req.current) setSt((s) => ({ items: append(r.items, s.items.slice(SERVER_MAX)), total: r.total, of: key, loading: false, error: null })); })
      .catch(() => { if (id === req.current) setSt((s) => ({ ...s, loading: false })); });                                  // a failed background read keeps what is on screen
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  useFreshOnReturn(refresh);
  const of = useRef(''); of.current = st.items.length ? st.of : '';
  useEffect(() => { if (of.current === key) refresh(); else load(0); }, [load]); // eslint-disable-line react-hooks/exhaustive-deps -- back from a product: the list is already there, only look again
  return { ...st, key, current: st.of === key, loadMore: () => load(st.items.length), reload: () => load(0) };
}

function CatalogList({ onOpen, preview, place }: { onOpen: (sku: string) => void; preview: boolean; place: MutableRefObject<Place | null> }) {
  const t = useT();
  const lang = useShopLang();
  const settings = useSettings();
  const filter = useShopNav((s) => s.catalog);
  const setFilter = useShopNav((s) => s.setCatalog);
  const { facets } = useFacets();
  const label = useCategoryLabel(facets);
  const { items, total, loading, error, current, key, loadMore, reload } = useCatalog(filter, place);
  const box = useRef<HTMLDivElement>(null);
  const scroller = () => box.current?.closest('.phone-body');
  const open = (sku: string) => { place.current = current && items.length ? { key, items, total, top: scroller()?.scrollTop ?? 0 } : null; onOpen(sku); };
  useLayoutEffect(() => { const b = scroller(); if (b && place.current?.key === key) b.scrollTop = place.current.top; }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const search = useRef<HTMLInputElement>(null);
  const wantSearch = useShopNav((s) => s.wantSearch);
  useEffect(() => { if (wantSearch && !preview) { scroller()?.scrollTo({ top: 0 }); search.current?.focus(); useShopNav.setState({ wantSearch: false }); } }, [wantSearch, preview]);
  const keep = items.length > 0 && current;                        // the next page failed: the products already on the screen stay (but never those of another search)
  const filtered = !!(filter.q || filter.category || filter.brand);
  const noBrand = facets?.no_brand_count ?? 0;      // 0 on a database without the "no brand" filter: the choice is not offered
  const closed = settings && !settings.shop_open;

  return (
    <div className="sp-page sp-catalog" ref={box}>
      {closed && !preview && <Banner tone="warn">{settings?.closed_message || t('shop.closed')}</Banner>}
      <div className="sp-sticky">
      <div className="sp-search">
        <input ref={search} type="search" inputMode="search" value={filter.q} placeholder={t('cat.search')} aria-label={t('cat.search')} maxLength={80} onChange={(e) => setFilter({ q: e.target.value })} />
        {filter.q && <button type="button" aria-label={t('cat.clear')} onClick={() => setFilter({ q: '' })}><X size={16} /></button>}
        <Search size={18} aria-hidden />
      </div>
      {facets && facets.categories.length > 0 && (
        <div className="sp-chips" role="tablist" aria-label={t('p.category')}>
          <button type="button" role="tab" aria-selected={!filter.category} className={cx(!filter.category && 'on')} onClick={() => setFilter({ category: '' })}>{t('common.all')}</button>
          {facets.categories.map((c) => <button key={c.code} type="button" role="tab" aria-selected={filter.category === c.code} className={cx(filter.category === c.code && 'on')} onClick={() => setFilter({ category: c.code })}>{categoryName(c, lang)}</button>)}
        </div>
      )}
      </div>
      <div className="sp-filters">
        {facets && (facets.brands.length > 1 || (noBrand > 0 && facets.brands.length > 0)) && (
          <select aria-label={t('cat.brand')} value={filter.brand} onChange={(e) => setFilter({ brand: e.target.value })}>
            <option value="">{t('cat.allBrands')}</option>
            {facets.brands.map((b) => <option key={b.brand} value={b.brand}>{b.brand} ({b.count})</option>)}
            {/* products with no brand (e.g. the kratom drinks) could never be found through this list before (FB-001018) */}
            {noBrand > 0 && <option value={NO_BRAND}>{t('cat.noBrand')} ({noBrand})</option>}
          </select>
        )}
        <select aria-label={t('cat.sort')} value={filter.sort} onChange={(e) => setFilter({ sort: e.target.value as SortKey })}>
          {SORTS.map((s) => <option key={s} value={s}>{t(`sort.${s}` as const)}</option>)}
        </select>
      </div>
      {!error && !(loading && !items.length) && items.length > 0 && <div className="sp-count" aria-live="polite">{t('cat.count', { n: total.toLocaleString('en-US') })}</div>}

      {error && !keep ? <ErrorBox message={`${t('common.loadError')} · ${errText(t, error)}`} onRetry={reload} />
        : loading && !items.length ? <GridSkeleton />
          : !items.length ? <Empty icon={<PackageSearch size={28} />} title={filtered ? t('cat.none') : t('cat.empty')} hint={filtered ? t('cat.noneHint') : undefined}
              action={filtered ? <button type="button" className="btn" onClick={() => useShopNav.setState({ catalog: EMPTY_FILTER })}>{t('cat.clear')}</button> : undefined} />
            : <div className={cx('sp-grid', loading && !current && 'sp-old')} aria-busy={loading && !current}>{items.map((it) => <ProductCard key={it.sku_code} item={it} onOpen={open} categoryLabel={label(it.category)} orderable={!preview && !closed} />)}</div>}
      {error && keep ? <ErrorBox message={`${t('common.loadError')} · ${errText(t, error)}`} onRetry={loadMore} /> : null}
      {!error && items.length > 0 && items.length < total && <button type="button" className="btn block sp-more" disabled={loading} onClick={loadMore}>{loading ? '…' : t('common.loadMore')}</button>}
    </div>
  );
}
