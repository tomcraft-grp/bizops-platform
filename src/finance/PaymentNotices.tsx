// The customer app's own notice that the shop confirmed a payment (migration 20261212100000). It is there for everybody, also for a customer without LINE, or whose LINE
// message could not be delivered. Shown until the customer opens the order or closes it; it never blocks the app (a failed read shows nothing).
import { useCallback, useEffect, useRef, useState } from 'react';
import { CheckCircle2, X } from 'lucide-react';
import { baht, shopDateTime } from '../shop/format';
import { useFreshOnReturn } from '../shop/hooks';
import { useShopLang, useT } from '../shop/i18n';
import { useShopHost, useShopNav } from '../shop/nav';
import { finance, type MyPaymentNotice } from './api';

export function PaymentNotices() {
  const t = useT();
  const lang = useShopLang();
  const host = useShopHost();
  const [list, setList] = useState<MyPaymentNotice[]>([]);
  const closed = useRef(new Set<string>());                                    // closed on this screen: a read that was already under way must not bring it back
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const load = useCallback(() => { void finance.myPaymentNotices().then((x) => { if (alive.current) setList(x.filter((n) => !closed.current.has(n.evidence_id))); }).catch(() => undefined); }, []);
  useEffect(load, [load]);
  useFreshOnReturn(load, 30_000, 300_000);
  const done = (n: MyPaymentNotice) => {
    closed.current.add(n.evidence_id); setList((x) => x.filter((y) => y.evidence_id !== n.evidence_id));
    void finance.paymentNoticeSeen([n.evidence_id]).catch(() => undefined);
  };
  const n = list[0];
  if (!n) return null;
  return (
    <section className="sp-paid" role="status" data-testid="payment-notice">
      <CheckCircle2 size={22} aria-hidden />
      <div className="grow">
        <b>{t('pn.title')}</b>
        <p>{t('pn.body')}</p>
        <p className="sp-paid-facts"><b>{baht(n.amount)}</b> · {n.order_no ?? n.invoice_no} · {t('pn.at', { when: shopDateTime(n.approved_at, lang) })}</p>
        <div className="row gap-6 wrap">
          <button type="button" className="btn sm" onClick={() => { if (n.order_id) useShopNav.getState().openOrder(n.order_id); host.goTab('pay'); done(n); }}>{t('pn.open')}</button>
          {list.length > 1 && <small className="muted">{t('pn.more', { n: list.length - 1 })}</small>}
        </div>
      </div>
      <button type="button" className="sp-iconbtn" aria-label={t('common.close')} onClick={() => done(n)}><X size={17} /></button>
    </section>
  );
}
