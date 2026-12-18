import { ReactNode, useCallback, useEffect, useMemo, useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import {
  Bell, Boxes, Calculator, ChefHat, ChevronsLeft, ChevronsRight, CircleUser, Factory, FileImage, Gift, Heart, LayoutDashboard, Layers, Languages, LineChart, Lock, LogOut, Menu, Monitor, Moon,
  Package, Percent, Printer, Receipt, Search, Settings, ShieldCheck, ShoppingBag, ShoppingCart, Smartphone, Sparkles, Store, Sun, Tag, Truck, Users, Wallet, Radio, Hash, FileText, Activity, Map, Check, MessageSquarePlus,
  Palette, Landmark, CalendarClock, ClipboardList, PackageCheck, History, ChevronDown,
} from 'lucide-react';
import { act, setLang, setTheme, toggleCollapsed, setUI, useDB, useLang, useStore } from '../domain/store';
import { startSkuSyncWatch, syncSkus } from '../domain/skuSync';
import { useCentralArSync } from '../finance/centralAr';
import { useBankSync } from '../finance/bankSync';
import { useGlAutoPost } from '../wallet/glAutoPost';
import { currentUser, hasPerm, userPerms } from '../domain/core';
import { Avatar, Badge, Button, Empty, Popover, Modal, useUser } from './kit';
import { useAlerts } from './data';
import { cx, money } from '../lib/util';
import { CHANNELS } from '../domain/meta';
import { FeedbackButton } from './FeedbackWidget';
import { AutoPictures } from '../shop/PicturePanel';
import { t } from '../lib/i18n';
import { useAuth } from '../auth/AuthProvider';
import { DEMO_SEED } from '../domain/demo';
import { BrandMark } from './Brand';
import { BRAND } from '../brand';
import { listNotifications, onFeedbackRead } from '../lib/feedbackApi';
import { useWaitingMembers } from '../lib/memberAccess';
import { useOtherTabs } from './tabGuard';
import { LocalDbBlocked, LocalDbSaveWarning } from './LocalDbStatus';
import { ErrorBoundary } from './ErrorBoundary';

/**
 * Unread feedback notifications of the signed-in person (status changes and replies on issues they reported or handle): read when the bell is opened,
 * when notifications are marked as read (the Feedback page reads its own), and every 3 hours while the page is on screen, so the red dot can still appear
 * by itself. Nothing at sign-in, nothing while the tab is hidden. It was every minute, hidden tab or not (~1,080 of ~2,500 Supabase API log lines a day);
 * owner's choice 2026-12-04 (log volume): "only when used", "every 3 hours is fine".
 */
const FEEDBACK_BELL_EVERY_MS = 3 * 60 * 60_000;
function useFeedbackUnread(enabled: boolean): { n: number; check: () => void } {
  const [n, setN] = useState(0);
  const check = useCallback(() => { if (enabled) listNotifications(50).then((r) => setN(r.filter((x) => !x.read_at).length)).catch(() => undefined); }, [enabled]);
  useEffect(() => {
    const off = onFeedbackRead(check);
    const i = setInterval(() => { if (document.visibilityState === 'visible') check(); }, FEEDBACK_BELL_EVERY_MS);
    return () => { off(); clearInterval(i); };
  }, [check]);
  return { n, check };
}

interface NavItem { to: string; label: string; icon: ReactNode; perm: string; /** only for this real role */ role?: 'SUPER_ADMIN'; /** active only on exactly this address */ end?: boolean; badge?: 'orders' | 'slips' | 'prints' | 'sync' | 'low' | 'members'; hint?: string }
/**
 * The side menu, one subject per group (owner 2026-12-09: "เป็นหมวดหมู่เดียวกัน ไม่กระจัดกระจาย"): selling → getting it ready → the customers →
 * the goods → the money → reports → settings → test screens. Money pages no longer sit under Customers, and fulfilment no longer under selling.
 */
const NAV: { title: string; items: NavItem[] }[] = [
  { title: 'Overview', items: [{ to: '/', label: 'Dashboard', icon: <LayoutDashboard />, perm: 'dashboard:view' }] },
  { title: 'Sales & orders', items: [
    { to: '/pos', label: 'POS', icon: <ShoppingCart />, perm: 'pos:view' },
    { to: '/orders', label: 'Orders', icon: <ShoppingBag />, perm: 'orders:view', badge: 'orders' },
    { to: '/shop-admin', label: 'Online shop', icon: <Store />, perm: 'orders:view' },
    { to: '/channels', label: 'Channels', icon: <Radio />, perm: 'channels:view', badge: 'sync' },
  ] },
  { title: 'Prepare & hand over', items: [
    { to: '/preorders', label: 'Preorders', icon: <CalendarClock />, perm: 'orders:view' },
    { to: '/prep', label: 'Pickup prep', icon: <ClipboardList />, perm: 'orders:view' },
    { to: '/deposits', label: 'Goods deposits', icon: <PackageCheck />, perm: 'orders:view' },
    { to: '/kds', label: 'Kitchen display', icon: <ChefHat />, perm: 'kds:view' },
    { to: '/printing', label: 'Printing', icon: <Printer />, perm: 'printing:view', badge: 'prints' },
  ] },
  { title: 'Customers & marketing', items: [
    { to: '/customers', label: 'Customers', icon: <Users />, perm: 'customers:view' },
    { to: '/members', label: 'Members', icon: <Smartphone />, perm: 'customers:view', badge: 'members' },
    { to: '/loyalty', label: 'Loyalty & rewards', icon: <Heart />, perm: 'loyalty:view' },
    { to: '/get-reward', label: 'Get Reward', icon: <Gift />, perm: 'promotions:view' },
    { to: '/promotions', label: 'Promotions', icon: <Percent />, perm: 'promotions:view' },
    { to: '/events', label: 'Events', icon: <Hash />, perm: 'events:view' },
    { to: '/dev-app', label: 'Customer app design', icon: <Palette />, perm: '' },   // open to every back-office user: the database decides who may look, edit and publish
  ] },
  { title: 'Products & stock', items: [
    { to: '/products', label: 'Products', icon: <Tag />, perm: 'catalog:view' },
    { to: '/categories', label: 'Product categories', icon: <Layers />, perm: 'catalog:view' },
    { to: '/inventory', label: 'Inventory', icon: <Boxes />, perm: 'inventory:view', badge: 'low' },
    { to: '/purchasing', label: 'Purchasing', icon: <Truck />, perm: 'purchasing:view' },
    { to: '/production', label: 'BOM & production', icon: <Factory />, perm: 'production:view' },
  ] },
  { title: 'Money', items: [
    { to: '/payment-review', label: 'Payment review', icon: <Wallet />, perm: 'receivables:view' },
    { to: '/receivables', label: 'Receivables', icon: <Wallet />, perm: 'receivables:view', badge: 'slips' },
    { to: '/payments', label: 'Payments & wallet', icon: <Landmark />, perm: 'receivables:view' },
    { to: '/expenses', label: 'Daily expenses', icon: <Receipt />, perm: '' },   // open to every back-office user: access is decided by the expense role in the database
    { to: '/accounting', label: 'Accounting', icon: <Calculator />, perm: 'accounting:view' },
  ] },
  { title: 'Reports & analysis', items: [
    { to: '/reports', label: 'Reports', icon: <FileText />, perm: 'reports:view' },
    { to: '/profit', label: 'Profit engine', icon: <LineChart />, perm: 'profit:view' },
    { to: '/activity', label: 'Activity log', icon: <History />, perm: 'team:view' },
  ] },
  // DIME PORT (owner 2026-12-18): the Super Admin's own stock portfolio, apart from the business, so its own group
  { title: 'DIME PORT', items: [
    { to: '/dime-port', label: 'Portfolio overview', icon: <LineChart />, perm: 'settings:view', role: 'SUPER_ADMIN', end: true },
    { to: '/dime-port/stocks', label: 'My stocks', icon: <Layers />, perm: 'settings:view', role: 'SUPER_ADMIN' },
    { to: '/dime-port/transactions', label: 'Investment transactions', icon: <ClipboardList />, perm: 'settings:view', role: 'SUPER_ADMIN' },
    { to: '/dime-port/dividends', label: 'Dividend records', icon: <Gift />, perm: 'settings:view', role: 'SUPER_ADMIN' },
    { to: '/dime-port/analytics', label: 'Portfolio analytics', icon: <Activity />, perm: 'settings:view', role: 'SUPER_ADMIN' },
    { to: '/dime-port/settings', label: 'DIME PORT settings', icon: <Settings />, perm: 'settings:view', role: 'SUPER_ADMIN' },
  ] },
  { title: 'Settings & system', items: [
    { to: '/settings', label: 'Settings', icon: <Settings />, perm: 'settings:view' },
    { to: '/team', label: 'Team & access', icon: <ShieldCheck />, perm: 'team:view' },
    { to: '/media', label: 'Media & documents', icon: <FileImage />, perm: 'media:view' },
    { to: '/feedback', label: 'Feedback & issues', icon: <MessageSquarePlus />, perm: 'feedback:view' },
    { to: '/health', label: 'System health', icon: <Activity />, perm: 'system:view' },
    { to: '/blueprint', label: 'Blueprint & scope', icon: <Map />, perm: 'dashboard:view' },
  ] },
  { title: 'Testing & preview', items: [
    { to: '/app', label: 'Customer app (LIFF)', icon: <Smartphone />, perm: '', hint: 'Customer app (LINE LIFF simulator)' },
  ] },
];
/** Groups folded by the person (their choice is kept on this device); the group of the page on screen is always open. */
const FOLD_KEY = 'nav.folded';
function readFolded(): string[] {
  try { const v = JSON.parse(localStorage.getItem(FOLD_KEY) ?? '[]'); return Array.isArray(v) ? v.filter((x) => typeof x === 'string') : []; } catch { return []; }
}
const isActiveIn = (items: NavItem[], path: string) => items.some((i) => (i.to === '/' ? path === '/' : path === i.to || path.startsWith(i.to + '/')));

export function Shell() {
  const db = useDB();
  const ui = useStore((s) => s.ui);
  const lang = useLang();
  const user = useUser();
  const { profile } = useAuth();
  const loc = useLocation();
  const nav = useNavigate();
  const alerts = useAlerts();
  const perms = userPerms(db, user);
  const [searchOpen, setSearchOpen] = useState(false);
  const [folded, setFolded] = useState<string[]>(readFolded);
  const toggleFold = (title: string) => setFolded((f) => {
    const next = f.includes(title) ? f.filter((x) => x !== title) : [...f, title];
    try { localStorage.setItem(FOLD_KEY, JSON.stringify(next)); } catch { /* private mode: folding just is not remembered */ }
    return next;
  });
  useEffect(() => { setUI({ sidebarOpen: false }); }, [loc.pathname]);
  // the page on screen (opened from a link, search or the address) never hides in a folded group
  useEffect(() => {
    const g = NAV.find((x) => isActiveIn(x.items, loc.pathname));
    if (g && folded.includes(g.title)) toggleFold(g.title);
  }, [loc.pathname]);
  // Once per sign-in, bring in what changed in the central SKU registry. It never throws: a failure is only stored and shown by the Products banner.
  const signedIn = !!profile?.id, canSyncSkus = hasPerm(perms, 'catalog:edit');
  // (none of the background syncs runs on the empty stand-in used while the saved data cannot be opened: they remember how far they got, M13)
  const dbBlocked = useStore((s) => !!s.localDb.blocked);
  // (Not in the demo build: its catalogue is invented and a real staff login must never pull the real registry into it.)
  // and keep a screen that stays open all day current (when the tab becomes visible, and every 10 minutes while visible).
  useEffect(() => {
    if (DEMO_SEED || dbBlocked || !signedIn || !canSyncSkus) return undefined;
    void syncSkus();
    return startSkuSyncWatch();
  }, [signedIn, canSyncSkus, dbBlocked]);
  const { n: feedbackUnread, check: checkFeedback } = useFeedbackUnread(!DEMO_SEED && signedIn);
  // store credit sales -> central invoices, and what those invoices still owe (does nothing without the migration or a finance role)
  useCentralArSync(!DEMO_SEED && !dbBlocked && signedIn && hasPerm(perms, 'receivables:view'));
  // supplier payments and POS transfers made on this device -> the central bank book (does nothing when there is nothing waiting)
  useBankSync(!DEMO_SEED && !dbBlocked && signedIn);
  // the accounting device posts the ledger queue by itself (switched on in Payments & wallet → Accounting ledger, on that device only)
  useGlAutoPost(!DEMO_SEED && !dbBlocked && signedIn && !!db.org.glAutoPost && hasPerm(perms, 'accounting:create'));
  const otherTabs = useOtherTabs(!DEMO_SEED);
  useEffect(() => {
    const h = (e: KeyboardEvent) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setSearchOpen(true); } };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, []);
  // new members waiting for approval (migration 20261214100000; an old database answers nothing: no badge)
  const waitingMembers = useWaitingMembers(!DEMO_SEED && signedIn && (profile?.role === 'ADMIN' || profile?.role === 'SUPER_ADMIN'));
  const badges: Record<string, number> = { orders: alerts.newOrders, slips: alerts.slips.length, prints: alerts.failedPrints.length, sync: alerts.syncErrors.length, low: alerts.low.length, members: waitingMembers ?? 0 };
  const branches = user.branchIds.length ? db.branches.filter((b) => user.branchIds.includes(b.id)) : db.branches;

  return (
    <div className={cx('app', ui.collapsed && 'collapsed')}>
      <aside className={cx('sidebar', ui.sidebarOpen && 'open')} aria-label={t(lang, 'Main navigation')}>
        <div className="brand"><BrandMark /><div>{BRAND.shortName}<small>{t(lang, 'Platform')}</small></div></div>
        <nav className="nav">
          {NAV.map((g) => {
            const items = g.items.filter((i) => (!i.perm || hasPerm(perms, i.perm)) && (!i.role || profile?.role === i.role));
            if (!items.length) return null;
            // folding only in the full menu: the icon-only menu has no titles to unfold with
            const open = ui.collapsed || !folded.includes(g.title);
            const waiting = !open && items.some((i) => i.badge && badges[i.badge] > 0);
            return (
              <div className={cx('nav-group', !open && 'folded')} key={g.title}>
                <button type="button" className="nav-title" aria-expanded={open} onClick={() => toggleFold(g.title)} data-testid="nav-group">
                  <span>{t(lang, g.title)}</span>{waiting && <><i className="nav-dot" aria-hidden /><span className="sr-only">{t(lang, 'Something is waiting')}</span></>}<ChevronDown size={13} aria-hidden />
                </button>
                {open && items.map((i) => (
                  <NavLink key={i.to} to={i.to} end={i.to === '/' || i.end} className={({ isActive }) => cx(isActive && 'active')} title={t(lang, i.hint ?? i.label)}>
                    {i.icon}<span>{t(lang, i.label)}</span>{i.badge && badges[i.badge] > 0 && <b className="badge-dot">{badges[i.badge] > 99 ? '99+' : badges[i.badge]}</b>}
                  </NavLink>
                ))}
              </div>
            );
          })}
        </nav>
        <div style={{ padding: 10, borderTop: '1px solid var(--border)' }} className="hide-sm">
          <Button variant="ghost" className="block" onClick={toggleCollapsed} title={t(lang, 'Collapse sidebar')}>{ui.collapsed ? <ChevronsRight size={17} /> : <><ChevronsLeft size={17} /> {t(lang, 'Collapse')}</>}</Button>
        </div>
      </aside>
      <div className={cx('scrim', ui.sidebarOpen && 'open')} onClick={() => setUI({ sidebarOpen: false })} />
      <div className="main">
        <header className="topbar">
          <Button variant="ghost" icon className="menu-btn" onClick={() => setUI({ sidebarOpen: true })} aria-label={t(lang, 'Open menu')}><Menu size={20} /></Button>
          <button className="search-btn" onClick={() => setSearchOpen(true)} aria-label={t(lang, 'Search')}><Search size={16} /><span>{t(lang, 'Search products, customers, orders…')}</span><kbd>Ctrl K</kbd></button>
          <div className="grow" />
          <select className="select sm" style={{ width: 'auto', maxWidth: 170 }} value={ui.branchScope} onChange={(e) => setUI({ branchScope: e.target.value })} aria-label={t(lang, 'Branch scope')}>
            {!user.branchIds.length && <option value="all">{t(lang, 'All branches')}</option>}
            {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
          </select>
          <Button variant="ghost" icon onClick={() => setLang(lang === 'th' ? 'en' : 'th')} title={lang === 'th' ? 'Switch to English' : 'สลับเป็นภาษาไทย'} aria-label="Switch language"><Languages size={18} /></Button>
          <Button variant="ghost" icon onClick={() => setTheme(ui.theme === 'dark' ? 'light' : ui.theme === 'light' ? 'system' : 'dark')} title={t(lang, 'Theme: {theme}', { theme: t(lang, ui.theme) })} aria-label={t(lang, 'Toggle theme')}>{ui.theme === 'dark' ? <Moon size={18} /> : ui.theme === 'light' ? <Sun size={18} /> : <Monitor size={18} />}</Button>
          <Popover width={340} trigger={(open, tg) => <Button variant="ghost" icon onClick={() => { if (!open) checkFeedback(); tg(); }} aria-label={t(lang, 'Notifications')} style={{ position: 'relative' }}><Bell size={18} />{alerts.total + feedbackUnread > 0 && <span style={{ position: 'absolute', top: 3, right: 3, width: 8, height: 8, borderRadius: 4, background: 'var(--crit)' }} />}</Button>}>
            {(close) => <Notifications close={close} feedbackUnread={feedbackUnread} />}
          </Popover>
          <Popover width={300} trigger={(_o, tg) => <button className="user-chip" onClick={tg} aria-label={t(lang, 'Account menu — signed in as {email}', { email: profile?.email ?? '' })}><Avatar name={profile?.display_name || profile?.email || '?'} color={user.color} /><span className="nm" style={{ fontWeight: 600, fontSize: 13 }}>{((DEMO_SEED ? user.name : '') || profile?.display_name || profile?.email || '').split(' ')[0].split('@')[0]}</span></button>}>
            {(close) => <UserMenu close={close} />}
          </Popover>
        </header>
        <main className="content">
          {otherTabs > 0 && <div className="banner warn mb16" role="alert" data-testid="other-tab-warning"><div className="grow"><b>{t(lang, 'The back office is open in another tab on this computer.')}</b> {t(lang, 'Work in one tab only: receipts, orders and stock saved in one tab can be overwritten by the other. Close the other tab.')}</div></div>}
          <LocalDbSaveWarning />
          {dbBlocked ? <LocalDbBlocked /> : <ErrorBoundary scope="page" resetKey={loc.pathname + loc.search}><Outlet /></ErrorBoundary>}
        </main>
      </div>
      {searchOpen && <SearchPalette onClose={() => setSearchOpen(false)} go={(p) => { setSearchOpen(false); nav(p); }} />}
      <FeedbackButton />
      {!DEMO_SEED && !dbBlocked && canSyncSkus && (profile?.role === 'ADMIN' || profile?.role === 'SUPER_ADMIN') && !/^\/(pos|kds)/.test(loc.pathname) && <AutoPictures />}
    </div>
  );
}

function Notifications({ close, feedbackUnread = 0 }: { close: () => void; feedbackUnread?: number }) {
  const a = useAlerts();
  const lang = useLang();
  const nav = useNavigate();
  const go = (p: string) => { close(); nav(p); };
  const rows = [
    { n: feedbackUnread, t: 'feedback updates for you', to: '/feedback', tone: 'info' as const },
    { n: a.slips.length, t: 'payment slips awaiting review', to: '/receivables?tab=slips', tone: 'warn' as const },
    { n: a.failedPrints.length, t: 'print jobs failed', to: '/printing', tone: 'bad' as const },
    { n: a.syncErrors.length, t: 'channel sync errors (unmapped SKUs etc.)', to: '/channels?tab=errors', tone: 'bad' as const },
    { n: a.low.length, t: 'items below reorder level', to: '/inventory', tone: 'warn' as const },
    { n: a.newOrders, t: 'new online orders to confirm', to: '/orders', tone: 'info' as const },
    { n: a.pendingSettle.length, t: 'settlement statements to reconcile', to: '/channels?tab=settlements', tone: 'info' as const },
  ].filter((r) => r.n > 0);
  return (
    <div>
      <div style={{ padding: '6px 10px', fontWeight: 650 }}>{t(lang, 'Needs attention')}</div>
      {rows.length ? rows.map((r) => (
        <button key={r.t} className="menu-item" onClick={() => go(r.to)}><Badge tone={r.tone}>{r.n}</Badge><span>{t(lang, r.t)}</span></button>
      )) : <Empty title="All clear" hint="Nothing needs your attention right now." />}
    </div>
  );
}

function UserMenu({ close }: { close: () => void }) {
  const { profile, signOut } = useAuth();
  const nav = useNavigate();
  const lang = useLang();
  return (
    <div>
      <div style={{ padding: '8px 10px' }}>
        <div style={{ fontWeight: 650 }}>{profile?.display_name || profile?.email}</div>
        <div className="muted" style={{ fontSize: 12 }}>{profile?.email}{profile?.role ? ` · ${profile.role}` : ''}</div>
      </div>
      <div className="divider" style={{ margin: '4px 0' }} />
      {DEMO_SEED && <DemoPeople close={close} />}
      <button className="menu-item" onClick={async () => { close(); await signOut(); nav('/login', { replace: true }); }}>
        <LogOut size={16} /><span>{t(lang, 'Sign out')}</span>
      </button>
    </div>
  );
}

/** Demo build only (VITE_DEMO_SEED=1: the sales demo and the main e2e suite): act as one of the seeded people, to show what a cashier
 *  may see or let a second person approve (four eyes). The real build has no simulated people: the acting user is the signed-in profile. */
function DemoPeople({ close }: { close: () => void }) {
  const db = useDB();
  const lang = useLang();
  return (
    <div role="group" aria-label={t(lang, 'Act as (demo)')}>
      <div className="muted" style={{ fontSize: 12, padding: '4px 10px' }}>{t(lang, 'Act as (demo)')}</div>
      {db.users.filter((u) => u.active).map((u) => (
        <button key={u.id} className="menu-item" aria-current={u.id === db.meta.currentUserId || undefined} onClick={() => { act((d) => { d.meta.currentUserId = u.id; }); close(); }}>
          <Avatar name={u.name} color={u.color} size={22} /><span className="grow">{u.name}</span>{u.id === db.meta.currentUserId && <Badge tone="info">{t(lang, 'you')}</Badge>}
        </button>))}
      <div className="divider" style={{ margin: '4px 0' }} />
    </div>
  );
}

function SearchPalette({ onClose, go }: { onClose: () => void; go: (p: string) => void }) {
  const db = useDB();
  const lang = useLang();
  const perms = userPerms(db, currentUser(db));
  const { profile } = useAuth();
  const [q, setQ] = useState('');
  const [idx, setIdx] = useState(0);
  const results = useMemo(() => {
    const s = q.trim().toLowerCase();
    const out: { k: string; icon: ReactNode; title: string; sub: string; to: string }[] = [];
    for (const g of NAV) for (const i of g.items) if ((!i.perm || hasPerm(perms, i.perm)) && (!i.role || profile?.role === i.role) && (!s || i.label.toLowerCase().includes(s))) out.push({ k: 'p' + i.to, icon: i.icon, title: i.label, sub: 'Go to page', to: i.to });
    if (s.length >= 2) {
      if (hasPerm(perms, 'catalog:view')) for (const p of db.products) if ((p.name + p.sku + (p.barcode ?? '')).toLowerCase().includes(s)) { out.push({ k: 'pr' + p.id, icon: <Package />, title: p.name, sub: `Product · ${p.sku}`, to: `/products?p=${p.id}` }); if (out.length > 30) break; }
      if (hasPerm(perms, 'customers:view')) for (const c of db.customers) if ((c.name + c.phone + c.code).toLowerCase().includes(s)) out.push({ k: 'c' + c.id, icon: <CircleUser />, title: c.name, sub: `Customer · ${c.code} · ${c.phone}`, to: `/customers?c=${c.id}` });
      if (hasPerm(perms, 'orders:view')) for (const o of db.orders.slice().reverse()) { if ((o.no + (o.externalId ?? '')).toLowerCase().includes(s)) { out.push({ k: 'o' + o.id, icon: <ShoppingBag />, title: o.no + (o.externalId ? ` · ${o.externalId}` : ''), sub: `Order · ${CHANNELS[o.channel].short} · ${money(o.total)}`, to: `/orders?o=${o.id}` }); if (out.length > 40) break; } }
    }
    return out.slice(0, 14);
  }, [q, db, perms, profile]);
  useEffect(() => setIdx(0), [q]);
  return (
    <Modal title="Search" onClose={onClose} size="lg">
      <div className="input-icon"><Search /><input className="input" autoFocus placeholder={t(lang, 'Type a product, SKU, customer, phone, order number or page…')} value={q} onChange={(e) => setQ(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'ArrowDown') { e.preventDefault(); setIdx((i) => Math.min(results.length - 1, i + 1)); } if (e.key === 'ArrowUp') { e.preventDefault(); setIdx((i) => Math.max(0, i - 1)); } if (e.key === 'Enter' && results[idx]) go(results[idx].to); }} /></div>
      <div className="col gap-4 mt8">
        {results.map((r, i) => (
          <button key={r.k} className={cx('menu-item', i === idx && 'on')} onMouseEnter={() => setIdx(i)} onClick={() => go(r.to)}>
            <span className="kpi-ico">{r.icon}</span><div className="grow"><div style={{ fontWeight: 600 }}>{r.title}</div><div className="muted" style={{ fontSize: 12 }}>{t(lang, r.sub)}</div></div>
          </button>
        ))}
        {!results.length && <Empty title="No matches" hint="Try a different spelling, a SKU or part of an order number." />}
      </div>
    </Modal>
  );
}

export function Gate({ perm, children }: { perm: string; children: ReactNode }) {
  const db = useDB();
  const u = currentUser(db);
  if (hasPerm(userPerms(db, u), perm)) return <>{children}</>;
  const role = db.roles.find((r) => r.id === u.roleId);
  return (
    <div className="card" style={{ maxWidth: 560, margin: '60px auto' }}>
      <Empty icon={<Lock size={22} />} title="Access restricted" hint={<>Your role <b>{role?.name}</b> does not include <span className="mono">{perm}</span>. Ask an Owner to grant it in <b>Team &amp; access</b>, or switch user from the top-right menu to explore other roles.</>} />
    </div>
  );
}
export const IconLayers = Layers;
export const IconGift = Gift;
export const IconSparkles = Sparkles;
