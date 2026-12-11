// The top of the Account tab: who the customer is, how many orders / payments are open, shortcuts and the language choice.
// (The name / phone / consent form and the feedback centre below it stay in pages/CustomerApp.tsx.)
import { useEffect, useRef, useState } from 'react';
import { Award, ChevronRight, ClipboardList, Coins, Gift, MapPin, ShoppingBag, ShoppingCart, Wallet as WalletIcon } from 'lucide-react';
import { useAuth } from '../auth/AuthProvider';
import { setLang as setAppLang } from '../domain/store';
import { cx } from '../lib/util';
import { shop } from './api';
import { wallet } from '../wallet/api';
import { rewards } from '../rewards/api';
import { transfers, type TransferOverview } from '../rewards/transferApi';
import { getReward, type Catalog } from '../rewards/getRewardApi';
import { GetRewardView } from './GetReward';
import { PointTransferView } from './PointTransfer';
import * as PV from './pointsView';
import { RewardsView } from './Rewards';
import { AddressBook } from './geo/AddressBook';
import { useSettings } from './hooks';
import { baht } from './format';
import { useCartCount } from './cart';
import { useShopHost, useShopNav, useTabRoot } from './nav';
import { useShopLangStore, useT } from './i18n';
import { ordersToPay } from './pay';

export function AccountSummary({ onOpenWallet }: { onOpenWallet?: () => void } = {}) {
  const t = useT();
  const host = useShopHost();
  const { profile, session } = useAuth();
  const lang = useShopLangStore((s) => s.lang);
  const setShopLang = useShopLangStore((s) => s.set);
  const isStaff = profile?.role === 'ADMIN' || profile?.role === 'SUPER_ADMIN';
  const setLang = (l: 'th' | 'en') => { setShopLang(l); if (!isStaff) setAppLang(l); };   // a customer has one language: the feedback centre and the messages follow (staff keep the language of the staff app)
  const cartN = useCartCount();
  const [orders, setOrders] = useState<number | null>(null);
  const [toPay, setToPay] = useState<number | null>(null);
  const [balance, setBalance] = useState<number | null>(null);
  const [rewardsOn, setRewardsOn] = useState(false);          // the "Rewards & event" row: only when the server says rewards are on (ships dark; an older database simply has none)
  // the Home quick menu opens these screens directly (peek for the first render, consumed in an effect below: StrictMode-safe)
  const pendingAccount = useShopNav((s) => s.pendingAccount);
  const [inRewards, setInRewards] = useState(() => useShopNav.getState().pendingAccount === 'rewards');
  const [inAddresses, setInAddresses] = useState(() => useShopNav.getState().pendingAccount === 'addresses');       // "My delivery addresses": only when the database has the delivery-pin migration
  const settings = useSettings();
  const rewardsRow = useRef<HTMLButtonElement>(null);
  const wasInRewards = useRef(false);
  const [tov, setTov] = useState<TransferOverview | null>(null);   // the "Transfer points" row: only when the server says transfers are on (they ship off)
  const [inTransfer, setInTransfer] = useState(() => useShopNav.getState().pendingTransfer);
  const pendingTransfer = useShopNav((s) => s.pendingTransfer);   // the Home banner sends the customer straight here
  const transferRow = useRef<HTMLButtonElement>(null);
  const wasInTransfer = useRef(false);
  const [gr, setGr] = useState<Catalog | null>(null);           // the "Get Reward" row: only when the server says redemption is on (it ships off)
  const [inGetReward, setInGetReward] = useState(() => useShopNav.getState().pendingAccount === 'getreward');
  const grRow = useRef<HTMLButtonElement>(null);
  const wasInGetReward = useRef(false);
  const picture = (session?.user.user_metadata as { picture?: string } | undefined)?.picture;

  useEffect(() => {
    let on = true;
    shop.myOrders('all', 1, 0).then((r) => { if (on) setOrders(r.total); }).catch(() => undefined);
    shop.myOrders('unpaid', 20, 0).then((r) => { if (on) setToPay(ordersToPay(r)); }).catch(() => undefined);
    wallet.summary().then((r) => { if (on) setBalance(r.balance); }).catch(() => undefined);   // hidden when the wallet is not available
    rewards.settings().then((r) => { if (on) setRewardsOn(!!r.enabled); }).catch(() => undefined);   // hidden when rewards are off or the call fails
    return () => { on = false; };
  }, []);
  useEffect(() => {
    if (inTransfer) return;
    let on = true;                                       // on the first visit and every time the customer comes back from the transfer screen
    transfers.overview().then((o) => { if (on) setTov(o); }).catch(() => undefined);   // hidden when transfers are off, the call fails or the database is older
    return () => { on = false; };
  }, [inTransfer]);
  useEffect(() => {
    if (inGetReward) return;
    let on = true;                                       // on the first visit and every time the customer comes back from Get Reward (the badge = unread news)
    getReward.catalog().then((c) => { if (on) setGr(c); }).catch(() => undefined);   // hidden when it is off, the call fails or the database is older
    return () => { on = false; };
  }, [inGetReward]);
  useEffect(() => { if (wasInGetReward.current && !inGetReward) grRow.current?.focus(); wasInGetReward.current = inGetReward; }, [inGetReward]);
  useEffect(() => {
    if (!pendingAccount || pendingAccount === 'help') return;                    // 'help' = the feedback centre below, handled by the host page
    setInRewards(pendingAccount === 'rewards'); setInAddresses(pendingAccount === 'addresses'); setInGetReward(pendingAccount === 'getreward');
    useShopNav.setState({ pendingAccount: null });
  }, [pendingAccount]);
  useTabRoot('profile', () => { setInRewards(false); setInAddresses(false); setInGetReward(false); setInTransfer(false); });   // the Account menu while one of its screens is open
  useEffect(() => { if (pendingTransfer) { setInTransfer(true); useShopNav.setState({ pendingTransfer: false }); } }, [pendingTransfer]);
  useEffect(() => { if (wasInTransfer.current && !inTransfer) transferRow.current?.focus(); wasInTransfer.current = inTransfer; }, [inTransfer]);

  useEffect(() => { if (wasInRewards.current && !inRewards) rewardsRow.current?.focus(); wasInRewards.current = inRewards; }, [inRewards]);   // Back lands on the row that opened the screen

  const points = tov?.enabled ? tov.balance : gr?.enabled ? gr.balance : null;        // from the answers this page reads anyway; unknown = no card

  const row = (icon: JSX.Element, title: string, hint: string, to: 'pay' | 'cart' | 'shop', badge?: number) => (
    <button type="button" className="sp-linkrow" onClick={() => host.goTab(to)}>
      <span className="sp-linkrow-ic">{icon}</span>
      <span className="grow"><b>{title}</b><small>{hint}</small></span>
      {!!badge && <span className="sp-count-badge">{badge}</span>}
      <ChevronRight size={18} aria-hidden />
    </button>
  );
  // The Rewards screen takes the place of this page (shop.css hides what the host renders after it: the member form, the feedback centre).
  if (inGetReward) return <div className="sp-account rw-open"><GetRewardView onBack={() => setInGetReward(false)} /></div>;
  if (inRewards) return <div className="sp-account rw-open"><RewardsView onBack={() => setInRewards(false)} onGetReward={gr?.enabled ? () => { setInRewards(false); setInGetReward(true); } : undefined} /></div>;
  if (inTransfer) return <div className="sp-account rw-open"><PointTransferView onBack={() => setInTransfer(false)} /></div>;
  if (inAddresses) return <div className="sp-account rw-open"><AddressBook onBack={() => setInAddresses(false)} /></div>;
  return (
    <div className="sp-account">
      <div className="sp-me">
        {picture ? <img src={picture} alt="" width={56} height={56} /> : <span className="sp-me-ph" aria-hidden>{(profile?.display_name || '?').slice(0, 1)}</span>}
        <div><b>{profile?.display_name || '—'}</b><small>{profile?.phone || ''}</small></div>
      </div>
      <div className="sp-money">
      {balance != null && onOpenWallet && (
        <button type="button" className="wl-account-card" onClick={onOpenWallet} data-testid="wallet-card">
          <span className="sp-linkrow-ic"><WalletIcon size={20} /></span>
          <span className="grow"><small>{t('w.balance')}</small><b data-testid="account-wallet-balance">{baht(balance)}</b></span>
          <ChevronRight size={18} aria-hidden />
        </button>
      )}
      {points != null && (
        <button type="button" className="wl-account-card" onClick={() => setInRewards(true)} data-testid="points-card">
          <span className="sp-linkrow-ic"><Coins size={20} /></span>
          <span className="grow"><small>{t('home.points')}</small><b>{points.toLocaleString('en-US')}</b></span>
          <ChevronRight size={18} aria-hidden />
        </button>
      )}
      </div>
      <div className="sp-stats">
        <div><b>{orders ?? '–'}</b><span>{t('acc.orders')}</span></div>
        <div><b>{toPay ?? '–'}</b><span>{t('acc.toPay')}</span></div>
      </div>
      <div className="sp-links">
        {row(<ClipboardList size={20} />, t('acc.myOrders'), t('acc.myOrdersHint'), 'pay', toPay || 0)}
        {row(<ShoppingCart size={20} />, t('acc.cart'), t('acc.cartHint'), 'cart', cartN)}
        {row(<ShoppingBag size={20} />, t('acc.shop'), t('acc.shopHint'), 'shop')}
        {settings?.store && (
          <button type="button" className="sp-linkrow" onClick={() => setInAddresses(true)} data-testid="addresses-row">
            <span className="sp-linkrow-ic"><MapPin size={20} /></span>
            <span className="grow"><b>{t('ab.title')}</b><small>{t('ab.rowHint')}</small></span>
            <ChevronRight size={18} aria-hidden />
          </button>
        )}
        {rewardsOn && (
          <button type="button" className="sp-linkrow" ref={rewardsRow} onClick={() => setInRewards(true)} data-testid="rewards-row">
            <span className="sp-linkrow-ic"><Gift size={20} /></span>
            <span className="grow"><b>{t('acc.rewards')}</b><small>{t('acc.rewardsHint')}</small></span>
            <ChevronRight size={18} aria-hidden />
          </button>
        )}
        {gr?.enabled && (
          <button type="button" className="sp-linkrow" ref={grRow} onClick={() => setInGetReward(true)} data-testid="getreward-row">
            <span className="sp-linkrow-ic"><Award size={20} /></span>
            <span className="grow"><b>{t('gr.title')}</b><small>{gr.open > 0 ? t('gr.rowOpen', { n: gr.open }) : t('gr.rowHint')}</small></span>
            {gr.unread > 0 && <span className="sp-count-badge" data-testid="getreward-badge">{gr.unread}</span>}
            <ChevronRight size={18} aria-hidden />
          </button>
        )}
        {tov?.enabled && (
          <button type="button" className="sp-linkrow" ref={transferRow} onClick={() => setInTransfer(true)} data-testid="transfer-row">
            <span className="sp-linkrow-ic"><Coins size={20} /></span>
            <span className="grow"><b>{t('pt.title')}</b><small>{PV.waitingForMe(tov) > 0 ? t('pt.rowWaiting', { n: PV.waitingForMe(tov) }) : t('pt.rowHint')}</small></span>
            {PV.entryBadge(tov) > 0 && <span className="sp-count-badge" data-testid="transfer-badge">{PV.entryBadge(tov)}</span>}
            <ChevronRight size={18} aria-hidden />
          </button>
        )}
      </div>
      <div className="sp-lang" role="group" aria-label={t('acc.language')}>
        <span>{t('acc.language')}</span>
        <div className="sp-seg">
          <button type="button" className={cx(lang === 'th' && 'on')} aria-pressed={lang === 'th'} onClick={() => setLang('th')}>ไทย</button>
          <button type="button" className={cx(lang === 'en' && 'on')} aria-pressed={lang === 'en'} onClick={() => setLang('en')}>English</button>
        </div>
      </div>
    </div>
  );
}
