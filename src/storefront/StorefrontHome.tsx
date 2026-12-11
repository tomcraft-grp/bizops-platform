// The Home page of the customer app, drawn from a storefront (model.ts): the built-in one, or the one staff published from the builder. The builder shows this very component
// (EditCtx), so what staff see while they work is what customers get. Every product, price, balance and order is real data from the database, and a block with nothing to show
// is not drawn at all (no empty headings).
import './storefront.css';
import { type FormEvent, Fragment, type ReactNode, useEffect, useMemo, useState } from 'react';
import { Award, CalendarClock, ChevronRight, ClipboardList, Coins, Gift, LifeBuoy, MapPin, ReceiptText, Search, Truck, Wallet } from 'lucide-react';
import { useAuth } from '../auth/AuthProvider';
import type { Device } from '../devapp/schema';
import { getReward, type Catalog } from '../rewards/getRewardApi';
import { rewards } from '../rewards/api';
import { transfers, type TransferOverview } from '../rewards/transferApi';
import { clearShopCache, type HomeData, type ShopItem, shop, type SortKey } from '../shop/api';
import { baht } from '../shop/format';
import { ordersToPay } from '../shop/pay';
import { HomeBanners, type HomeSlide } from '../shop/HomeBanners';
import { useFreshOnReturn, useSettings } from '../shop/hooks';
import { useShopLang, useT } from '../shop/i18n';
import { type AccountPage, EMPTY_FILTER, useShopHost, useShopNav } from '../shop/nav';
import { TransferHomeBanner } from '../shop/PointTransfer';
import { RecentOrders } from '../shop/RecentOrders';
import { categoryName, ErrorBox, errText, ProductCard, ProductImage, useCategoryLabel, useFacets } from '../shop/ui';
import { Banner, Empty } from '../ui/kit';
import { cx } from '../lib/util';
import { wallet } from '../wallet/api';
import { useEdit, Words } from './edit';
import { type Block, type BlockOf, isShown, liveItems, parseLink, type Storefront, todayTH } from './model';
import { Picture } from './Picture';
import { Slides } from './Slides';

/** The products of the blocks that are filled from a category or chosen one by one (the other lists come with shop.home()). A failed read leaves that block out and is tried again with the next refresh. */
const listKey = (b: Block): string => (b.type !== 'products' ? '' : b.props.source === 'category' && b.props.category ? `c:${b.props.count}:${b.props.category}` : b.props.source === 'pick' && b.props.skus.length ? `p:${b.props.skus.join(',')}` : '');
function useLists(keys: string[], n: number) {
  const [lists, setLists] = useState<Record<string, ShopItem[]>>({});
  const sig = [...new Set(keys.filter(Boolean))].sort().join('\n');
  useEffect(() => {                                                // (shop.* keeps each answer for 30 s, so a change of one block does not read the others again)
    let on = true;
    for (const k of sig ? sig.split('\n') : []) {
      const [, count, cat] = /^c:(\d+):(.*)$/.exec(k) ?? [];
      (cat ? shop.ofCategory(cat, Number(count)) : shop.items(k.slice(2).split(','))).then((r) => { if (on) setLists((l) => ({ ...l, [k]: r })); }).catch(() => undefined);
    }
    return () => { on = false; };
  }, [sig, n]);
  return lists;
}

export function StorefrontHome({ sf, device = 'mobile' }: { sf: Storefront; device?: Device }) {
  const t = useT();
  const lang = useShopLang();
  const host = useShopHost();
  const edit = useEdit();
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
  const today = todayTH();
  const blocks = useMemo(() => (edit ? sf.blocks : sf.blocks.filter((b) => isShown(b, device, today))), [edit, sf.blocks, device, today]);
  const lists = useLists(blocks.map(listKey), n);
  // only what the blocks on the page need is asked of the server
  const has = (...types: Block['type'][]) => blocks.some((b) => types.includes(b.type));
  const needLists = has('auto', 'all') || blocks.some((b) => b.type === 'products' && !listKey(b)), needWallet = has('member'), needPoints = has('member', 'quick', 'auto');

  useEffect(() => {
    let on = true;
    setError(null);
    if (needLists) shop.home().then((d) => { if (on) setData(d); }).catch((e) => { if (on) setError(e); });
    shop.myOrders('unpaid', 20, 0).then((r) => { if (on) setToPay(ordersToPay(r)); }).catch(() => undefined);
    if (needWallet) wallet.summary().then((r) => { if (on) setBalance(r.balance); }).catch(() => undefined);
    return () => { on = false; };
  }, [n, needLists, needWallet]);

  // points and rewards: read once when Home opens (not on the two-minute refresh), and only what the server says is switched on is shown
  useEffect(() => {
    if (!needPoints) return undefined;
    let on = true;
    const own = () => rewards.settings().then((s) => (s.enabled ? rewards.mine().then((m) => { if (on) setPoints(m.points); }) : undefined));
    transfers.overview().then((o) => { if (!on) return undefined; setTov(o); if (o.enabled) { setPoints(o.balance); return undefined; } return own(); }).catch(() => own().catch(() => undefined));
    getReward.catalog().then((c) => { if (on) setGr(c); }).catch(() => undefined);
    return () => { on = false; };
  }, [needPoints]);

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
  /** where a banner, a card or a button leads */
  const open = (l: string) => {
    const { kind, value } = parseLink(l);
    switch (kind) {
      case 'shop': return browse({});
      case 'new': return browse({ sort: 'newest' });
      case 'cat': return browse({ category: value });
      case 'sku': return openProduct(value);
      case 'cart': return host.goTab('cart');
      case 'orders': return host.goTab('pay');
      case 'account': return host.goTab('profile');
      case 'wallet': return openWallet();
      case 'points': return account('rewards');
      case 'getreward': return account('getreward');
      case 'url': window.open(value, '_blank', 'noopener,noreferrer'); return undefined;
      default: return undefined;
    }
  };

  const fresh = data?.newest.find((x) => x.image_url) ?? data?.newest[0];                  // a product with a picture makes the better banner
  const other = data?.featured.filter((x) => x.sku_code !== fresh?.sku_code) ?? [], pick = other.find((x) => x.image_url) ?? other[0];
  const free = settings?.delivery_enabled && orderable ? settings.free_shipping_min : null;
  const slides = (): HomeSlide[] => [
    ...(fresh ? [{ id: 'new', tone: 'blue' as const, kicker: t('home.b.new'), text: fresh.name, cta: t('home.b.newCta'), image: fresh.image_url, icon: <Gift size={40} strokeWidth={1.4} />, onOpen: () => browse({ sort: 'newest' }) }] : []),
    ...(gr?.enabled ? [{ id: 'rewards', tone: 'lilac' as const, kicker: t('home.b.gr'), text: t('home.b.grText', { n: gr.available.toLocaleString('en-US') }), cta: t('home.b.grCta'), icon: <Award size={44} strokeWidth={1.4} />, onOpen: () => account('getreward') }] : []),
    ...(free ? [{ id: 'ship', tone: 'mint' as const, kicker: t('home.b.ship'), text: t('home.b.shipText', { amount: baht(free) }), cta: t('home.b.shipCta'), icon: <Truck size={44} strokeWidth={1.4} />, onOpen: () => browse({}) }] : []),
    ...(pick ? [{ id: 'featured', tone: 'peach' as const, kicker: t('home.b.featured'), text: pick.name, cta: t('home.b.featuredCta'), image: pick.image_url, icon: <Gift size={40} strokeWidth={1.4} />, onOpen: () => browse({ sort: 'recommended' }) }] : []),
    ...(settings?.preorder_enabled && orderable ? [{ id: 'preorder', tone: 'sand' as const, kicker: t('home.b.pre'), text: t('home.b.preText'), cta: t('home.b.preCta'), icon: <CalendarClock size={44} strokeWidth={1.4} />, onOpen: () => browse({}) }] : []),
  ];
  const quick = (id: string, icon: JSX.Element, text: string, onClick: () => void, badge = 0) => (
    <button key={id} type="button" className="hq-item" data-quick={id} onClick={onClick}><span className="hq-ic">{icon}{badge > 0 && <i className="hq-badge">{badge > 99 ? '99+' : badge}</i>}</span><span className="hq-l">{text}</span></button>
  );

  const heading = (b: Block, title: string, auto: string, more?: () => void) => (
    <div className="sp-sec-h"><Words as="h3" block={b.id} name="title" value={title} fallback={auto} />{more && <button type="button" className="sp-link" onClick={more}>{t('home.seeAll')} <ChevronRight size={14} /></button>}</div>
  );
  const products = (b: BlockOf<'products'>): ReactNode => {
    const p = b.props, own = p.source === 'category' || p.source === 'pick';
    const items = (own ? lists[listKey(b)] : data?.[p.source as 'newest' | 'featured' | 'popular'])?.slice(0, p.source === 'pick' ? undefined : p.count) ?? [];
    if (!items.length) return null;
    const c = facets?.categories.find((x) => x.code === p.category);
    const auto = p.source === 'newest' ? t('home.new') : p.source === 'popular' ? t('home.popular') : p.source === 'category' ? (c ? categoryName(c, lang) : p.category) : t('home.featured');
    const more = p.more ? () => browse(p.source === 'newest' ? { sort: 'newest' } : p.source === 'category' ? { category: p.category } : { sort: 'recommended' }) : undefined;
    const card = (it: ShopItem) => <ProductCard key={it.sku_code} item={it} onOpen={openProduct} categoryLabel={label(it.category)} orderable={orderable} />;
    return (
      <section className={b.bg === 'tint' ? 'sp-sec tint' : 'sp-sec'}>
        {heading(b, p.title, auto, more)}
        {p.layout === 'grid' ? <div className="sp-grid">{items.map(card)}</div> : <div className="sp-hscroll">{items.map((it) => <div className="sp-hitem" key={it.sku_code}>{card(it)}</div>)}</div>}
      </section>
    );
  };
  const categories = (b: BlockOf<'categories'>): ReactNode => {
    const p = b.props, all = facets?.categories ?? [];
    const list = p.codes.length ? p.codes.map((c) => all.find((x) => x.code === c)).filter((x): x is (typeof all)[number] => !!x) : all;
    if (!list.length) return null;
    return (
      <section className="sp-sec">{heading(b, p.title, t('home.categories'))}
        <div className={cx(p.layout === 'grid' ? 'sf-cats' : 'sp-hscroll sp-cats', p.shape === 'square' && 'square')}>
          {list.map((c) => (
            <button key={c.code} type="button" className="sp-cat" onClick={() => browse({ category: c.code })}>
              <span className="sp-cat-img"><ProductImage src={c.image_url} alt="" /></span>
              <span className="sp-cat-name">{categoryName(c, lang)}</span>
            </button>
          ))}
        </div>
      </section>
    );
  };

  const payNote = toPay > 0 && <button type="button" className="sp-topay" onClick={() => host.goTab('pay')} data-testid="home-topay"><ReceiptText size={18} aria-hidden /><span>{t('home.toPay', { n: toPay })}</span><ChevronRight size={16} aria-hidden /></button>;
  /** what a block shows; null = nothing (customers then see no trace of it, the builder says why) */
  const draw = (b: Block): ReactNode => {
    switch (b.type) {
      case 'search': return (
        <div className="sp-sticky">
          <form className="sp-search" role="search" onSubmit={search}>
            <input type="search" value={q} maxLength={80} placeholder={t('cat.search')} aria-label={t('cat.search')} onChange={(e) => setQ(e.target.value)} />
            <Search size={18} aria-hidden />
          </form>
        </div>
      );
      case 'auto': { const s = slides(), wait = !data && error == null; return wait || s.length ? <HomeBanners slides={s} loading={wait} /> : null; }
      case 'member': return <>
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
        {payNote}
        <TransferHomeBanner overview={tov} />
      </>;
      case 'quick': return (
        <nav className="hq" aria-label={t('home.quick')}>
          {quick('orders', <ClipboardList size={24} strokeWidth={1.6} aria-hidden />, t('home.q.orders'), () => host.goTab('pay'), toPay)}
          {points != null && quick('rewards', <Gift size={24} strokeWidth={1.6} aria-hidden />, t('home.q.rewards'), () => account('rewards'))}
          {gr?.enabled && quick('getreward', <Award size={24} strokeWidth={1.6} aria-hidden />, t('home.q.gr'), () => account('getreward'), gr.unread)}
          {tov?.enabled && quick('transfer', <Coins size={24} strokeWidth={1.6} aria-hidden />, t('home.q.transfer'), () => { useShopNav.setState({ pendingTransfer: true }); host.goTab('profile'); })}
          {settings?.store && quick('addresses', <MapPin size={24} strokeWidth={1.6} aria-hidden />, t('home.q.address'), () => account('addresses'))}
          {meta?.line_user_id && quick('help', <LifeBuoy size={24} strokeWidth={1.6} aria-hidden />, t('home.q.help'), () => account('help'))}
        </nav>
      );
      case 'products': return products(b);
      case 'categories': return categories(b);
      case 'banners': { const items = edit ? b.props.items : liveItems(b.props.items, today); return items.length ? <Slides block={b.id} p={b.props} items={items} onOpen={open} /> : null; }
      case 'cards': {
        const items = edit ? b.props.items : liveItems(b.props.items, today); if (!items.length) return null;
        return (
          <section className="sp-sec">
            {(b.props.title || edit?.selected === b.id) && heading(b, b.props.title, '')}
            <div className={cx('sf-cards', b.props.layout, `size-${b.props.size}`, b.props.look)} data-testid="sf-cards" tabIndex={b.props.layout === 'slide' && !items.some((x) => x.link && !edit) ? 0 : undefined}>{items.map((x) => <Picture key={x.id} block={b.id} x={x} look={b.props.look} onOpen={open} />)}</div>
          </section>
        );
      }
      case 'notice': {
        const lines = b.props.lines.split('\n').map((x) => x.trim()).filter(Boolean); if (!lines.length) return null;
        const run = (k: string) => <span className="sf-run" key={k} aria-hidden={k === 'b' || undefined}>{lines.map((l, i) => <span key={i}>{l}</span>)}</span>;
        return <div className={cx('sf-notice', `tone-${b.props.tone}`, b.props.move && 'move')} role="note" data-testid="sf-notice">{b.props.move ? <div className="sf-belt" style={{ animationDuration: `${Math.max(12, lines.join('').length * 0.35)}s` }}>{run('a')}{run('b')}</div> : lines.map((l, i) => <div key={i}>{l}</div>)}</div>;
      }
      case 'info': {
        const p = b.props, editing = edit?.selected === b.id;
        if (!p.title && !p.text && !p.image && !editing) return null;
        return (
          <section className={cx('sf-info', p.align)} data-testid="sf-info">
            {p.image && <img src={p.image} alt="" loading="lazy" decoding="async" />}
            {(p.title || editing) && <Words as="h3" block={b.id} name="title" value={p.title} />}
            {(p.text || editing) && <Words as="p" block={b.id} name="text" value={p.text} />}
            {p.button && p.link && <button type="button" className="btn primary" onClick={() => open(p.link)}><Words block={b.id} name="button" value={p.button} /></button>}
          </section>
        );
      }
      case 'recent': return <RecentOrders rail />;
      case 'all': return nothing ? null : data ? <button type="button" className="btn block" onClick={() => browse({})}>{t('home.allProducts')}</button> : null;
    }
  };
  const nothing = data && !data.featured.length && !data.newest.length && !data.popular.length && !(facets?.categories.length);
  const waiting = needLists && !data && error == null;
  // while the first answer is on its way: one row of grey products where the first product block will be
  const firstList = blocks.find((b) => b.type === 'products')?.id;
  const failed = error != null && !data && <ErrorBox message={`${t('common.loadError')} · ${errText(t, error)}`} onRetry={() => { setN((x) => x + 1); reloadFacets(); }} />;
  const skeleton = <div className="sp-hscroll" aria-busy="true">{[0, 1, 2].map((i) => <div key={i} className="sp-hitem"><div className="sp-card sp-skel"><div className="sp-pic" /><div className="sp-body"><i /><i /></div></div></div>)}</div>;
  const wrap = (b: Block, content: ReactNode): ReactNode => {
    if (edit) return <Fragment key={b.id}>{edit.frame(b, content, isShown(b, device, today))}</Fragment>;
    if (!content) return null;
    // a block as it comes needs no box of its own (the search box sticks to the top of the page, the rails run to its edges)
    const plain = b.gap === 'm' && (b.bg === 'none' || (b.bg === 'tint' && b.type === 'products'));
    return plain ? <Fragment key={b.id}>{content}</Fragment> : <div key={b.id} className={cx('sf-box', `gap-${b.gap}`, `bg-${b.type === 'products' && b.bg === 'tint' ? 'none' : b.bg}`)} data-block={b.id}>{content}</div>;
  };

  return (
    <div className={cx('sp-page sp-home', `sf-${device}`, edit && 'editing')}>
      {closed && blocks[0]?.type !== 'search' && <Banner tone="warn">{settings?.closed_message || t('shop.closed')}</Banner>}
      {!blocks.some((b) => b.type === 'member') && payNote}
      {blocks.map((b, i) => (
        <Fragment key={b.id}>
          {b.id === firstList && <>
            {failed}
            {waiting && !edit && skeleton}
          </>}
          {wrap(b, draw(b))}
          {i === 0 && b.type === 'search' && closed && <Banner tone="warn">{settings?.closed_message || t('shop.closed')}</Banner>}
        </Fragment>
      ))}
      {!firstList && failed}
      {nothing && !edit && <Empty title={t('cat.empty')} />}
    </div>
  );
}
