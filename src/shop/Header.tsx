import { Search, ShoppingCart, UserRound } from 'lucide-react';
import { useCartCount } from './cart';
import { useShopHost, useShopNav } from './nav';
import { useT } from './i18n';

/** The built-in header (used when no DEV APP layout is published): shop name, search, cart with its count, account. */
export function ShopHeader({ title }: { title?: string }) {
  const t = useT();
  const host = useShopHost();
  const n = useCartCount();
  return (
    <div className="phone-top sp-top">
      <span className="sp-top-side"><button type="button" className="ca-hicon" aria-label={t('hdr.search')} onClick={() => { useShopNav.setState({ wantSearch: true }); host.goTab('shop'); }}><Search size={22} strokeWidth={1.7} /></button></span>
      <b className="sp-top-title">{title || t('hdr.title')}</b>
      <span className="sp-top-side end">
        <button type="button" className="ca-hicon" aria-label={t('hdr.account')} onClick={() => { useShopNav.getState().toRoot('profile'); host.goTab('profile'); }}><UserRound size={22} strokeWidth={1.7} /></button>
        <span className="sp-cartbtn"><button type="button" className="ca-hicon" aria-label={`${t('hdr.cart')}${n ? ` (${n})` : ''}`} onClick={() => host.goTab('cart')}><ShoppingCart size={22} strokeWidth={1.7} /></button>{n > 0 && <i aria-hidden>{n > 99 ? '99+' : n}</i>}</span>
      </span>
    </div>
  );
}
