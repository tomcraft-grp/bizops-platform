// The built-in Home (used when no DEV APP layout is published; a layout's Home replaces it). Every section is real data from the
// database, and a section with nothing to show is not drawn at all (no empty headings).
import { FormEvent, useEffect, useState } from 'react';
import { Award, CalendarClock, ChevronRight, ClipboardList, Coins, Gift, LifeBuoy, MapPin, ReceiptText, Search, Truck, Wallet } from 'lucide-react';
import { rewards } from '../rewards/api';
import { getReward, type Catalog } from '../rewards/getRewardApi';
import { transfers, type TransferOverview } from '../rewards/transferApi';
import { wallet } from '../wallet/api';
import { Banner, Empty } from '../ui/kit';
import { TransferHomeBanner } from './PointTransfer';
import { useAuth } from '../auth/AuthProvider';
import { clearShopCache, HomeData, SortKey, shop } from './api';
import { baht } from './format';
import { ordersToPay } from './pay';
import { useFreshOnReturn, useSettings } from './hooks';
import { useShopLang, useT } from './i18n';
import { AccountPage, EMPTY_FILTER, useShopHost, useShopNav } from './nav';
import { HomeBanners, HomeSlide } from './HomeBanners';
import { categoryName, ErrorBox, errText, ProductCard, ProductImage, useCategoryLabel, useFacets } from './ui';
import { RecentOrders } from './RecentOrders';

export function ShopHome() {
  const t = useT();
  const lang = useShopLang();
  const host = useShopHost();
  const { profile, session } = useAuth();
  const settings = useSettings();
  const { facets, reload: reloadFacets } = useFacets();
  const label = useCategoryLabel(facets);
  const [data, setData] = useState<HomeData | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [toPay, setToPay] = useState(0);
  const [balance, setBalance] = useState<number | null>(null);
  const [q, setQ] = useState('');
  const [tov, setTov] = useState<TransferOverview | null>(null);
  const [gr, setGr] = useState<Catalog | null>(null);
  const [points, setPoints] = useState<number | null>(null);      // null = the shop's points are off (or unknown): no points tile, no rewards shortcut
  const [n, setN] = useState(0);

  useEffect(() => {
    let on = true;
    setError(null);
    shop.home().then((d) => { if (on) setData(d); }).catch((e) => { if (on) setError(e); });
    shop.myOrders('unpaid', 20, 0).then((r) => { if (on) setToPay(ordersToPay(r)); }).catch(() => undefined);
    wallet.summary().then((r) => { if (on) setBalance(r.balance); }).catch(() => undefined);
    return () => { on = false; };
  }, [n]);

  // points and rewards: read once when Home opens (not on the two-minute refresh), and only what the server says is switched on is shown
  useEffect(() => {
    let on = true;
    const own = () => rewards.settings().then((s) => (s.enabled ? rewards.mine().then((m) => { if (on) setPoints(m.points); }) : undefined));
    transfers.overview().then((o) => { if (!on) return undefined; setTov(o); if (o.enabled) { setPoints(o.balance); return undefined; } return own(); }).catch(() => own().catch(() => undefined));
    getReward.catalog().then((c) => { if (on) setGr(c); }).catch(() => undefined);
    return () => { on = false; };
  }, []);

  // the home rails (featured / newest / popular) and the categories are read again when the customer comes back to an app left open: a product switched off meanwhile disappears
  useFreshOnReturn(() => { clearShopCache(); setN((x) => x + 1); reloadFacets(); });

  const meta = session?.user.user_metadata as { picture?: string; line_user_id?: string } | undefined;
  const name = profile?.display_name || (session?.user.user_metadata as { display_name?: string } | undefined)?.display_name || '';
  const openProduct = (sku: string) => { useShopNav.getState().openProduct(sku); host.goTab('shop'); };
  const browse = (patch: { category?: string; sort?: SortKey; q?: string }) => { useShopNav.setState({ catalog: { ...EMPTY_FILTER, ...patch } }); host.goTab('shop'); };
  const search = (e: FormEvent) => { e.preventDefault(); browse({ q: q.trim() }); };
  const closed = !!settings && !settings.shop_open;
  const orderable = !closed;
  const account = (page: AccountPage) => { useShopNav.setState({ pendingAccount: page }); host.goTab('profile'); };
  const openWallet = () => { useShopNav.setState({ pendingWallet: true }); host.goTab('profile'); };
  const nothing = data && !data.featured.length && !data.newest.length && !data.popular.length && !(facets?.categories.length);

  const fresh = data?.newest.find((x) => x.image_url) ?? data?.newest[0];                  // a product with a picture makes the better banner
  const other = data?.featured.filter((x) => x.sku_code !== fresh?.sku_code) ?? [], pick = other.find((x) => x.image_url) ?? other[0];
  const free = settings?.delivery_enabled && orderable ? settings.free_shipping_min : null;
  const slides: HomeSlide[] = [
    ...(fresh ? [{ id: 'new', tone: 'blue' as const, kicker: t('home.b.new'), text: fresh.name, cta: t('home.b.newCta'), image: fresh.image_url, icon: <Gift size={40} strokeWidth={1.4} />, onOpen: () => browse({ sort: 'newest' }) }] : []),
    ...(gr?.enabled ? [{ id: 'rewards', tone: 'lilac' as const, kicker: t('home.b.gr'), text: t('home.b.grText', { n: gr.available.toLocaleString('en-US') }), cta: t('home.b.grCta'), icon: <Award size={44} strokeWidth={1.4} />, onOpen: () => account('getreward') }] : []),
    ...(free ? [{ id: 'ship', tone: 'mint' as const, kicker: t('home.b.ship'), text: t('home.b.shipText', { amount: baht(free) }), cta: t('home.b.shipCta'), icon: <Truck size={44} strokeWidth={1.4} />, onOpen: () => browse({}) }] : []),
    ...(pick ? [{ id: 'featured', tone: 'peach' as const, kicker: t('home.b.featured'), text: pick.name, cta: t('home.b.featuredCta'), image: pick.image_url, icon: <Gift size={40} strokeWidth={1.4} />, onOpen: () => browse({ sort: 'recommended' }) }] : []),
    ...(settings?.preorder_enabled && orderable ? [{ id: 'preorder', tone: 'sand' as const, kicker: t('home.b.pre'), text: t('home.b.preText'), cta: t('home.b.preCta'), icon: <CalendarClock size={44} strokeWidth={1.4} />, onOpen: () => browse({}) }] : []),
  ];
  const quick = (id: string, icon: JSX.Element, text: string, onClick: () => void, badge = 0) => (
    <button key={id} type="button" className="hq-item" data-quick={id} onClick={onClick}><span className="hq-ic">{icon}{badge > 0 && <i className="hq-badge">{badge > 99 ? '99+' : badge}</i>}</span><span className="hq-l">{text}</span></button>
  );

  const rail = (title: string, items: HomeData['featured'], sort: SortKey, tint = false) => items.length > 0 && (
    <section className={tint ? 'sp-sec tint' : 'sp-sec'} key={title}>
      <div className="sp-sec-h"><h3>{title}</h3><button type="button" className="sp-link" onClick={() => browse({ sort })}>{t('home.seeAll')} <ChevronRight size={14} /></button></div>
      <div className="sp-hscroll">{items.map((it) => <div className="sp-hitem" key={it.sku_code}><ProductCard item={it} onOpen={openProduct} categoryLabel={label(it.category)} orderable={orderable} /></div>)}</div>
    </section>
  );

  return (
    <div className="sp-page sp-home">
      <div className="sp-sticky">
        <form className="sp-search" role="search" onSubmit={search}>
          <input type="search" value={q} maxLength={80} placeholder={t('cat.search')} aria-label={t('cat.search')} onChange={(e) => setQ(e.target.value)} />
          <Search size={18} aria-hidden />
        </form>
      </div>
      {closed && <Banner tone="warn">{settings?.closed_message || t('shop.closed')}</Banner>}
      <HomeBanners slides={slides} loading={!data && error == null} />

      <section className="hm" aria-label={t('acc.title')}>
        <header className="hm-me">
          {meta?.picture ? <img src={meta.picture} alt="" width={44} height={44} /> : <span className="hm-ph" aria-hidden>{(name || '?').slice(0, 1)}</span>}
          <div><h2>{t('home.hello', { name }).trim()}</h2><p>{t('home.sub')}</p></div>
        </header>
        {(balance != null || points != null) && (
          <div className="hm-tiles">
            {balance != null && <button type="button" onClick={openWallet} data-testid="home-wallet"><span className="hm-k"><Wallet size={16} aria-hidden /> {t('home.wallet')}</span><b>{baht(balance)}</b></button>}
            {points != null && <button type="button" onClick={() => account('rewards')} data-testid="home-points"><span className="hm-k"><Coins size={16} aria-hidden /> {t('home.points')}</span><b>{points.toLocaleString('en-US')} <small>{t('home.pts')}</small></b></button>}
          </div>
        )}
      </section>
      {toPay > 0 && <button type="button" className="sp-topay" onClick={() => host.goTab('pay')} data-testid="home-topay"><ReceiptText size={18} aria-hidden /><span>{t('home.toPay', { n: toPay })}</span><ChevronRight size={16} aria-hidden /></button>}
      <TransferHomeBanner overview={tov} />

      <nav className="hq" aria-label={t('home.quick')}>
        {quick('orders', <ClipboardList size={24} strokeWidth={1.6} aria-hidden />, t('home.q.orders'), () => host.goTab('pay'), toPay)}
        {points != null && quick('rewards', <Gift size={24} strokeWidth={1.6} aria-hidden />, t('home.q.rewards'), () => account('rewards'))}
        {gr?.enabled && quick('getreward', <Award size={24} strokeWidth={1.6} aria-hidden />, t('home.q.gr'), () => account('getreward'), gr.unread)}
        {tov?.enabled && quick('transfer', <Coins size={24} strokeWidth={1.6} aria-hidden />, t('home.q.transfer'), () => { useShopNav.setState({ pendingTransfer: true }); host.goTab('profile'); })}
        {settings?.store && quick('addresses', <MapPin size={24} strokeWidth={1.6} aria-hidden />, t('home.q.address'), () => account('addresses'))}
        {meta?.line_user_id && quick('help', <LifeBuoy size={24} strokeWidth={1.6} aria-hidden />, t('home.q.help'), () => account('help'))}
      </nav>
      {error != null && !data && <ErrorBox message={`${t('common.loadError')} · ${errText(t, error)}`} onRetry={() => { setN((x) => x + 1); reloadFacets(); }} />}
      {!data && error == null && <div className="sp-hscroll" aria-busy="true">{[0, 1, 2].map((i) => <div key={i} className="sp-hitem"><div className="sp-card sp-skel"><div className="sp-pic" /><div className="sp-body"><i /><i /></div></div></div>)}</div>}

      {data && rail(t('home.new'), data.newest, 'newest', true)}
      {facets && facets.categories.length > 0 && (
        <section className="sp-sec"><div className="sp-sec-h"><h3>{t('home.categories')}</h3></div>
          <div className="sp-hscroll sp-cats">
            {facets.categories.map((c) => (
              <button key={c.code} type="button" className="sp-cat" onClick={() => browse({ category: c.code })}>
                <span className="sp-cat-img"><ProductImage src={c.image_url} alt="" /></span>
                <span className="sp-cat-name">{categoryName(c, lang)}</span>
              </button>
            ))}
          </div>
        </section>
      )}
      {data && rail(t('home.featured'), data.featured, 'recommended')}
      <RecentOrders rail />
      {data && rail(t('home.popular'), data.popular, 'recommended')}
      {nothing && <Empty title={t('cat.empty')} />}
      {data && !nothing && <button type="button" className="btn block" onClick={() => browse({})}>{t('home.allProducts')}</button>}
    </div>
  );
}
