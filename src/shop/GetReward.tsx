// "แลกรางวัล" (Get Reward): the customer spends loyalty points on a reward staff set up (supabase/migrations/20261203120000_get_reward.sql).
// The screen shows what rw_reward_catalog says and sends one request: "this reward, this key, the price I was shown". The database checks everything again and deducts the
// points, the stock and records the redemption in one transaction; the same key never deducts twice (a retry after a dropped connection keeps its key). Points are never
// deducted before the customer confirms. No primary button is greyed out: while a request is on its way it keeps its colour and says so (aria-busy).
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { ArrowLeft, Check, CheckCircle2, ChevronRight, Clock, Coins, Copy, Gift, History, Package, RefreshCw, X } from 'lucide-react';
import { useAuth } from '../auth/AuthProvider';
import { cx } from '../lib/util';
import { getReward, type Catalog, type CatalogReward, type Redemption } from '../rewards/getRewardApi';
import { ShopError } from './api';
import { attemptKey, forgetAttempt, newKey } from './cart';
import { shopDate, shopDateTime } from './format';
import { useShopLang, useT } from './i18n';
import * as V from './getRewardView';
import { ErrorBox, errText } from './ui';
import './getReward.css';

type On = Extract<Catalog, { enabled: true }>;
interface Msg { tone: 'good' | 'bad'; text: string }

function RewardPicture({ src, alt, className }: { src: string | null; alt: string; className?: string }) {
  const [bad, setBad] = useState(false);
  useEffect(() => setBad(false), [src]);
  return src && /^https:\/\//.test(src) && !bad
    ? <img className={cx('gr-pic', className)} src={src} alt={alt} loading="lazy" decoding="async" onError={() => setBad(true)} />
    : <div className={cx('gr-pic gr-pic-ph', className)} aria-hidden><Gift size={34} strokeWidth={1.5} /></div>;
}

/** A bottom sheet; Escape and a tap outside close it unless something is on its way. */
function Sheet({ label, busy, onClose, children, testid }: { label: string; busy?: boolean; onClose: () => void; children: ReactNode; testid?: string }) {
  const card = useRef<HTMLDivElement>(null);
  useEffect(() => { card.current?.focus(); }, []);
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape' && !busy) onClose(); };
    window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k);
  }, [busy, onClose]);
  return (
    <div className="sp-sheet" role="dialog" aria-modal="true" aria-label={label} data-testid={testid} onClick={(e) => { if (e.target === e.currentTarget && !busy) onClose(); }}>
      <div className="sp-sheet-card gr-sheet" tabIndex={-1} ref={card}>{children}</div>
    </div>
  );
}

function StatusPill({ status }: { status: Redemption['status'] }) {
  const t = useT();
  return <span className={cx('gr-pill', V.statusTone(status))} data-status={status}>{t(V.statusKey(status))}</span>;
}

export function GetRewardView({ onBack }: { onBack: () => void }) {
  const t = useT();
  const lang = useShopLang();
  const { session } = useAuth();
  const uid = session?.user.id ?? 'anon';
  const [cat, setCat] = useState<Catalog | null>(null);
  const [loadErr, setLoadErr] = useState<unknown>(null);
  const [tab, setTab] = useState<'rewards' | 'mine'>('rewards');
  const [category, setCategory] = useState('');
  const [detail, setDetail] = useState<CatalogReward | null>(null);
  const [confirm, setConfirm] = useState<CatalogReward | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<{ r: Redemption; reward: CatalogReward } | null>(null);
  const [msg, setMsg] = useState<Msg | null>(null);
  const [mine, setMine] = useState<Redemption[] | null>(null);
  const [mineTotal, setMineTotal] = useState(0);
  const [mineErr, setMineErr] = useState<unknown>(null);
  const [openRd, setOpenRd] = useState<Redemption | null>(null);
  const [copied, setCopied] = useState(false);
  const alive = useRef(true);
  const seq = useRef(0);
  const sending = useRef(false);
  const headRef = useRef<HTMLHeadingElement>(null);

  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  useEffect(() => { headRef.current?.focus({ preventScroll: true }); headRef.current?.closest('.phone-body')?.scrollTo({ top: 0 }); }, []);

  const load = useCallback(async () => {
    const n = ++seq.current;
    try { const c = await getReward.catalog(); if (alive.current && n === seq.current) { setCat(c); setLoadErr(null); } }
    catch (e) { if (alive.current && n === seq.current) setLoadErr(e); }
  }, []);
  const loadMine = useCallback(async (more = false) => {
    try {
      const p = await getReward.mine(30, more ? (mine?.length ?? 0) : 0);
      if (!alive.current) return;
      setMine((cur) => (more && cur ? [...cur, ...p.items] : p.items)); setMineTotal(p.total); setMineErr(null);
    } catch (e) { if (alive.current) setMineErr(e); }
  }, [mine?.length]);
  useEffect(() => {
    void load();
    const onFocus = () => { if (document.visibilityState !== 'hidden') void load(); };
    window.addEventListener('focus', onFocus); document.addEventListener('visibilitychange', onFocus);
    return () => { window.removeEventListener('focus', onFocus); document.removeEventListener('visibilitychange', onFocus); };
  }, [load]);
  // opening "My rewards" reads the news: the little number goes away (a failure changes nothing but the number)
  useEffect(() => {
    if (tab !== 'mine') return;
    void loadMine();
    if (cat && cat.enabled && cat.unread > 0) getReward.markRead().then(() => { if (alive.current) setCat((c) => (c && c.enabled ? { ...c, unread: 0 } : c)); }).catch(() => undefined);
  }, [tab]); // eslint-disable-line react-hooks/exhaustive-deps

  const on: On | null = cat && cat.enabled ? cat : null;

  const redeem = async () => {
    const r = confirm;
    if (!r || !on || sending.current) return;
    sending.current = true; setBusy(true); setMsg(null);
    const key = attemptKey(localStorage, uid, `${r.id}:${r.points}`, newKey, 'gr');     // the same reward at the same price after a dropped connection = the same key = no second deduction
    try {
      const res = await getReward.redeem(r.id, key, r.points);
      forgetAttempt(localStorage, uid, 'gr');
      if (!alive.current) return;
      setConfirm(null); setDetail(null); setDone({ r: res, reward: r }); setMine(null);
      void load();
    } catch (e) {
      const err = V.redeemError(e);
      if (!(e instanceof ShopError && e.code === 'NETWORK')) forgetAttempt(localStorage, uid, 'gr');   // a dropped connection keeps the key: pressing again cannot deduct twice
      if (!alive.current) return;
      setMsg({ tone: 'bad', text: err.key === 'gr.err.generic' ? `${t('gr.err.generic')} · ${errText(t, e)}` : t(err.key, err.vars) });
      if (err.reload) { setConfirm(null); void load(); }
    } finally { sending.current = false; if (alive.current) setBusy(false); }
  };

  const copy = async (code: string) => {
    try { await navigator.clipboard.writeText(code); setCopied(true); setTimeout(() => { if (alive.current) setCopied(false); }, 2000); } catch { /* the code stays on screen to read */ }
  };

  const openRedemption = async (rd: Redemption) => {
    setOpenRd(rd);
    try { const full = await getReward.one(rd.id); if (alive.current) setOpenRd(full); } catch { /* the list row is enough to show */ }
  };

  // ---------------------------------------------------------------- the success screen
  if (done) {
    const { r, reward } = done;
    return (
      <div className="sp-page gr-page" data-testid="gr-done">
        <div className="gr-done">
          <span className="gr-done-ic" aria-hidden><CheckCircle2 size={44} /></span>
          <h2 className="sp-h2" tabIndex={-1} ref={(el) => el?.focus({ preventScroll: true })}>{t('gr.done')}</h2>
          <RewardPicture src={r.reward.image_url} alt={r.reward.name} className="gr-done-pic" />
          <b className="gr-done-name">{r.reward.name}</b>
          <p className="gr-done-pts">{t('gr.doneBody', { points: r.points, left: r.available ?? (on ? on.available : 0) })}</p>
          <div className="gr-code-box">
            <small>{t('gr.code')}</small>
            <p className="gr-code" data-testid="gr-claim-code">{V.fmtCode(r.claim_code)}</p>
            <small>{reward.type === 'discount_coupon' ? t('gr.couponHint') : t('gr.codeHint')}</small>
            <button type="button" className="btn sm pt-btn" onClick={() => void copy(r.claim_code)}><Copy size={14} aria-hidden /> {copied ? t('gr.copied') : t('gr.copy')}</button>
          </div>
          <dl className="gr-facts">
            <div><dt>{t('gr.no')}</dt><dd data-testid="gr-done-no">{r.redemption_no}</dd></div>
            <div><dt>{t('gr.timeline')}</dt><dd><StatusPill status={r.status} /></dd></div>
          </dl>
          {r.reward.instructions && <div className="gr-instr"><b>{t('gr.howToGet')}</b><p>{r.reward.instructions}</p></div>}
          <div className="pt-actions">
            <button type="button" className="btn lg primary pt-btn" onClick={() => { setDone(null); setTab('mine'); }} data-testid="gr-see-mine"><History size={16} aria-hidden /> {t('gr.seeMine')}</button>
            <button type="button" className="btn lg pt-btn" onClick={() => setDone(null)}>{t('gr.more')}</button>
          </div>
        </div>
      </div>
    );
  }

  const list = on ? V.visible(on.rewards, category, on.available) : [];

  return (
    <div className="sp-page gr-page" data-testid="gr-screen">
      <button type="button" className="sp-back" onClick={onBack}><ArrowLeft size={18} /> {t('common.back')}</button>
      <div className="pt-head">
        <h2 className="sp-h2" tabIndex={-1} ref={headRef}>{t('gr.title')}</h2>
        <button type="button" className="btn ghost sm" onClick={() => { void load(); if (tab === 'mine') void loadMine(); }} aria-label={t('common.refresh')}><RefreshCw size={15} /></button>
      </div>

      {!cat && !loadErr && <div className="pt-skel" aria-busy="true"><i /><i /><i /></div>}
      {loadErr != null && !cat && <ErrorBox message={`${t('gr.loadError')} · ${errText(t, loadErr)}`} onRetry={() => void load()} />}
      {cat && !cat.enabled && <p className="sp-note" data-testid="gr-off">{t('gr.off')}</p>}

      {on && (
        <>
          <section className="gr-hero" aria-label={t('gr.points')}>
            <span className="pt-hero-ic" aria-hidden><Coins size={22} /></span>
            <div className="pt-hero-main">
              <span>{t('gr.points')}</span>
              <p><b data-testid="gr-available">{on.available.toLocaleString('en-US')}</b> <small>{t('gr.unit')}</small></p>
            </div>
            <p className="gr-hero-intro">{t('gr.intro')}</p>
            {on.reserved > 0 && <span className="pt-held gr-held" data-testid="gr-reserved">{t('gr.held', { n: on.reserved })}</span>}
          </section>

          <div className="sp-seg gr-tabs" role="tablist">
            <button type="button" role="tab" aria-selected={tab === 'rewards'} className={cx(tab === 'rewards' && 'on')} onClick={() => setTab('rewards')} data-testid="gr-tab-rewards">
              <Gift size={15} aria-hidden /> {t('gr.tabRewards')}
            </button>
            <button type="button" role="tab" aria-selected={tab === 'mine'} className={cx(tab === 'mine' && 'on')} onClick={() => setTab('mine')} data-testid="gr-tab-mine">
              <History size={15} aria-hidden /> {t('gr.tabMine')}{on.unread > 0 && <span className="sp-count-badge" data-testid="gr-unread">{on.unread}</span>}
            </button>
          </div>

          {msg && !confirm && <p className={cx('gr-msg', msg.tone)} role="alert" data-testid="gr-msg">{msg.text}<button type="button" aria-label={t('gr.close')} onClick={() => setMsg(null)}><X size={14} /></button></p>}

          {tab === 'rewards' && (
            <>
              {on.categories.length > 1 && (
                <div className="sp-chips" role="group" aria-label={t('gr.tabRewards')}>
                  <button type="button" className={cx(!category && 'on')} aria-pressed={!category} onClick={() => setCategory('')}>{t('gr.allCats')}</button>
                  {on.categories.map((c) => (
                    <button key={c.code} type="button" className={cx(category === c.code && 'on')} aria-pressed={category === c.code} onClick={() => setCategory(c.code)} data-testid="gr-cat">{V.categoryLabel(c, lang)}</button>
                  ))}
                </div>
              )}
              {list.length === 0 ? <p className="sp-note gr-empty" data-testid="gr-empty">{on.rewards.length === 0 ? t('gr.empty') : t('gr.emptyCat')}</p> : (
                <ul className="gr-grid" data-testid="gr-list">
                  {list.map((r) => {
                    const s = V.cardState(r, on.available);
                    return (
                      <li key={r.id} className={cx('gr-card', s !== 'ok' && 'dim')} data-testid="gr-card" data-reward={r.code} data-state={s}>
                        <button type="button" className="gr-card-open" onClick={() => setDetail(r)} aria-label={r.name}>
                          <span className="gr-card-pic">
                            <RewardPicture src={r.image_url} alt="" />
                            {s === 'sold_out' && <span className="gr-flag">{t('gr.soldOut')}</span>}
                            {s === 'limit' && <span className="gr-flag">{t('gr.limitReached')}</span>}
                          </span>
                          <span className="gr-card-body">
                            <b className="gr-card-name">{r.name}</b>
                            <span className="gr-card-pts"><Coins size={14} aria-hidden /> {r.points.toLocaleString('en-US')} {t('gr.unit')}</span>
                            {!r.unlimited && r.stock_left != null && s !== 'sold_out' && <small className="gr-left">{t('gr.left', { n: r.stock_left })}</small>}
                          </span>
                        </button>
                        <button type="button" className={cx('btn gr-card-btn', s === 'ok' ? 'primary' : 'soft')} onClick={() => { setMsg(null); if (s === 'ok') setConfirm(r); else setDetail(r); }} data-testid="gr-card-btn">
                          {s === 'ok' ? t('gr.redeem') : s === 'short' ? t('gr.need', { n: V.shortfall(r.points, on.available) }) : s === 'sold_out' ? t('gr.soldOut') : t('gr.limitReached')}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </>
          )}

          {tab === 'mine' && (
            <section data-testid="gr-mine">
              {mine == null && !mineErr && <div className="pt-skel" aria-busy="true"><i /><i /></div>}
              {mineErr != null && mine == null && <ErrorBox message={errText(t, mineErr)} onRetry={() => void loadMine()} />}
              {mine && mine.length === 0 && <p className="sp-note gr-empty" data-testid="gr-mine-empty">{t('gr.mineEmpty')}</p>}
              {mine && mine.length > 0 && (
                <ul className="gr-hist">
                  {mine.map((rd) => (
                    <li key={rd.id}>
                      <button type="button" className="gr-hist-row" onClick={() => void openRedemption(rd)} data-testid="gr-redemption" data-no={rd.redemption_no}>
                        <RewardPicture src={rd.reward.image_url} alt="" className="gr-hist-pic" />
                        <span className="gr-hist-main">
                          <b>{rd.reward.name}</b>
                          <small>{rd.redemption_no} · {shopDate(rd.created_at, lang)}</small>
                          <small>{t('gr.usedPoints', { n: rd.points })}{rd.refunded ? ` · ${t('gr.refunded')}` : ''}</small>
                        </span>
                        <StatusPill status={rd.status} />
                        <ChevronRight size={16} aria-hidden />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              {mine && mine.length < mineTotal && <button type="button" className="sp-link" onClick={() => void loadMine(true)}>{t('common.loadMore')}</button>}
            </section>
          )}
        </>
      )}

      {/* ------------------------------------------------------------ the reward in detail */}
      {detail && on && !confirm && (() => {
        const s = V.cardState(detail, on.available);
        return (
          <Sheet label={detail.name} onClose={() => setDetail(null)} testid="gr-detail">
            <button type="button" className="gr-sheet-x" onClick={() => setDetail(null)} aria-label={t('gr.close')}><X size={18} /></button>
            <RewardPicture src={detail.image_url} alt={detail.name} className="gr-big" />
            <h3>{detail.name}</h3>
            {detail.description && <p className="gr-desc">{detail.description}</p>}
            <dl className="gr-facts">
              <div><dt>{t('gr.required')}</dt><dd><b>{detail.points.toLocaleString('en-US')}</b> {t('gr.unit')}</dd></div>
              <div><dt>{t('gr.yourPoints')}</dt><dd data-testid="gr-detail-mine">{on.available.toLocaleString('en-US')} {t('gr.unit')}</dd></div>
              <div><dt>{t('gr.remaining')}</dt><dd>{detail.unlimited ? t('gr.unlimited') : t('gr.left', { n: detail.stock_left ?? 0 })}</dd></div>
            </dl>
            {(detail.max_per_customer != null || detail.ends_at) && (
              <div className="gr-instr"><b>{t('gr.conditions')}</b>
                {detail.max_per_customer != null && <p>{t('gr.perCustomer', { n: detail.max_per_customer, used: detail.my_count })}</p>}
                {detail.ends_at && <p><Clock size={13} aria-hidden /> {t('gr.ends', { date: shopDateTime(detail.ends_at, lang) })}</p>}
              </div>
            )}
            {detail.instructions && <div className="gr-instr"><b>{t('gr.howToGet')}</b><p>{detail.instructions}</p></div>}
            {s === 'short' && <p className="gr-short" data-testid="gr-need-more">{t('gr.needMore', { n: V.shortfall(detail.points, on.available) })}</p>}
            {s === 'sold_out' && <p className="gr-short">{t('gr.err.OUT_OF_STOCK')}</p>}
            {s === 'limit' && <p className="gr-short">{t('gr.err.LIMIT_REACHED')}</p>}
            {s === 'ok'
              ? <button type="button" className="btn lg primary pt-btn" onClick={() => { setMsg(null); setConfirm(detail); }} data-testid="gr-redeem-this"><Gift size={17} aria-hidden /> {t('gr.redeemThis')}</button>
              : <button type="button" className="btn lg pt-btn" onClick={() => setDetail(null)}>{t('gr.close')}</button>}
          </Sheet>
        );
      })()}

      {/* ------------------------------------------------------------ the confirmation: nothing is deducted before this button */}
      {confirm && on && (
        <Sheet label={t('gr.confirmTitle')} busy={busy} onClose={() => setConfirm(null)} testid="gr-confirm">
          <h3>{t('gr.confirmTitle')}</h3>
          <div className="gr-confirm-top">
            <RewardPicture src={confirm.image_url} alt="" className="gr-hist-pic" />
            <div><small>{t('gr.reward')}</small><b>{confirm.name}</b></div>
          </div>
          <dl className="gr-sum">
            <div><dt>{t('gr.required')}</dt><dd data-testid="gr-sum-cost">{confirm.points.toLocaleString('en-US')} {t('gr.unit')}</dd></div>
            <div><dt>{t('gr.yourPoints')}</dt><dd data-testid="gr-sum-mine">{on.available.toLocaleString('en-US')} {t('gr.unit')}</dd></div>
            <div className="total"><dt>{t('gr.after')}</dt><dd data-testid="gr-sum-after">{V.afterRedeem(on.available, confirm.points).toLocaleString('en-US')} {t('gr.unit')}</dd></div>
          </dl>
          <p className="pt-note">{t('gr.notYet')}</p>
          {msg && <p className={cx('gr-msg', msg.tone)} role="alert" data-testid="gr-msg">{msg.text}</p>}
          <div className="sp-sheet-btns">
            <button type="button" className="btn lg pt-btn" aria-disabled={busy} onClick={() => { if (!busy) setConfirm(null); }} data-testid="gr-confirm-cancel">{t('gr.cancel')}</button>
            <button type="button" className="btn lg primary pt-btn" aria-busy={busy} onClick={() => void redeem()} data-testid="gr-confirm-ok">
              {busy ? <><span className="spinner sm" aria-hidden /> {t('gr.sending')}</> : <><Check size={17} aria-hidden /> {t('gr.confirm')}</>}
            </button>
          </div>
        </Sheet>
      )}

      {/* ------------------------------------------------------------ one of my redemptions */}
      {openRd && (
        <Sheet label={t('gr.detailTitle')} onClose={() => setOpenRd(null)} testid="gr-rd-detail">
          <button type="button" className="gr-sheet-x" onClick={() => setOpenRd(null)} aria-label={t('gr.close')}><X size={18} /></button>
          <h3>{t('gr.detailTitle')}</h3>
          <div className="gr-confirm-top">
            <RewardPicture src={openRd.reward.image_url} alt="" className="gr-hist-pic" />
            <div><b>{openRd.reward.name}</b><StatusPill status={openRd.status} /></div>
          </div>
          {V.statusHintKey(openRd.status) && <p className="pt-note">{t(V.statusHintKey(openRd.status)!)}</p>}
          {V.isOpen(openRd.status) && (
            <div className="gr-code-box small">
              <small>{t('gr.code')}</small>
              <p className="gr-code" data-testid="gr-rd-code">{V.fmtCode(openRd.claim_code)}</p>
              <small>{openRd.reward.type === 'discount_coupon' ? t('gr.couponHint') : t('gr.codeHint')}</small>
            </div>
          )}
          <dl className="gr-facts">
            <div><dt>{t('gr.no')}</dt><dd>{openRd.redemption_no}</dd></div>
            <div><dt>{t('gr.date')}</dt><dd>{shopDateTime(openRd.created_at, lang)}</dd></div>
            <div><dt>{t('gr.required')}</dt><dd>{openRd.points.toLocaleString('en-US')} {t('gr.unit')}{openRd.refunded ? ` · ${t('gr.refunded')}` : ''}</dd></div>
            {openRd.reason && <div><dt>{t('gr.reason')}</dt><dd>{openRd.reason}</dd></div>}
          </dl>
          {openRd.timeline && openRd.timeline.length > 0 && (
            <ol className="gr-timeline" data-testid="gr-timeline">
              {openRd.timeline.map((e, i) => <li key={i}><StatusPill status={e.status} /><small>{shopDateTime(e.at, lang)}</small></li>)}
            </ol>
          )}
          {openRd.reward.instructions && <div className="gr-instr"><b>{t('gr.howToGet')}</b><p>{openRd.reward.instructions}</p></div>}
          <button type="button" className="btn lg pt-btn" onClick={() => setOpenRd(null)}><Package size={16} aria-hidden /> {t('gr.close')}</button>
        </Sheet>
      )}
    </div>
  );
}
