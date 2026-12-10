// Small hand-off between the customer app's tabs: opening a product or an order from somewhere else (a layout's product
// card, "buy now", a freshly placed order) and the catalogue filters, which have to survive going to a product and back.
import { createContext, useContext, useEffect, useRef } from 'react';
import { create } from 'zustand';
import type { SortKey } from './api';

export interface CatalogFilter { q: string; category: string; brand: string; sort: SortKey }
export const EMPTY_FILTER: CatalogFilter = { q: '', category: '', brand: '', sort: 'recommended' };

/** A part of the Account tab another screen opens directly (the Home quick menu). */
export type AccountPage = 'rewards' | 'getreward' | 'addresses' | 'help';

interface NavState {
  pendingSku: string | null; pendingOrder: string | null; pendingWallet: boolean; pendingTransfer: boolean; pendingAccount: AccountPage | null; catalog: CatalogFilter;
  /** the customer tapped the menu of the tab that is already open: that tab goes back to its first page (`n` counts the taps) */
  root: { tab: string; n: number };
  /** the search button in the header: the product list opens with the search box ready */
  wantSearch: boolean;
  openProduct: (sku: string) => void; openOrder: (id: string) => void; takeSku: () => string | null; takeOrder: () => string | null;
  setCatalog: (patch: Partial<CatalogFilter>) => void; resetCatalog: () => void; toRoot: (tab: string) => void;
}
export const useShopNav = create<NavState>((set, get) => ({
  pendingSku: null, pendingOrder: null, pendingWallet: false, pendingTransfer: false, pendingAccount: null, catalog: EMPTY_FILTER, root: { tab: '', n: 0 }, wantSearch: false,
  openProduct: (sku) => set({ pendingSku: sku }), openOrder: (id) => set({ pendingOrder: id }),
  takeSku: () => { const v = get().pendingSku; if (v) set({ pendingSku: null }); return v; },
  takeOrder: () => { const v = get().pendingOrder; if (v) set({ pendingOrder: null }); return v; },
  setCatalog: (patch) => set({ catalog: { ...get().catalog, ...patch } }),
  resetCatalog: () => set({ catalog: EMPTY_FILTER }),
  toRoot: (tab) => set({ root: { tab, n: get().root.n + 1 } }),
}));

/** Runs `back` when the customer taps the menu of `tab` while it is open. */
export function useTabRoot(tab: string, back: () => void) {
  const root = useShopNav((s) => s.root);
  const seen = useRef(root.n);
  useEffect(() => { if (root.n !== seen.current) { seen.current = root.n; if (root.tab === tab) back(); } }, [root]); // eslint-disable-line react-hooks/exhaustive-deps
}

/** What the host (pages/CustomerApp.tsx) gives the shop screens: switching tabs. */
export interface ShopHostApi { goTab: (tab: 'home' | 'shop' | 'cart' | 'pay' | 'profile') => void }
export const ShopHost = createContext<ShopHostApi>({ goTab: () => undefined });
export const useShopHost = () => useContext(ShopHost);
