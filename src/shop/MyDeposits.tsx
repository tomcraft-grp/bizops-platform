// "My deposits" ("สินค้าที่ฝากไว้") on the orders tab: the goods the customer left with the shop (staff record them in the back office), what and how
// much is still kept, the pick-ups so far (staff record them at the shop), and a button to end a deposit once they have everything back. Read once when the tab
// opens (no polling); a failed read or an older database without the feature shows nothing, so the orders list is never blocked. Server: gd_my / gd_close
// (20261204140000_goods_deposits.sql, pick-ups 20261217100000_goods_deposit_pickups.sql).
import { useCallback, useEffect, useState } from 'react';
import { PackageCheck } from 'lucide-react';
import { toast } from '../domain/store';
import { deposits, type GoodsDeposit } from '../deposits/api';
import { anyPickedUp, leftOf, lineText, linesNow, outOf, pickupsOf, qtyText } from '../deposits/view';
import { ShopError } from './api';
import { shopDate, shopDateTime } from './format';
import { useShopLang, useT } from './i18n';
import { ConfirmSheet, errText, Fold } from './ui';

export function MyDeposits() {
  const t = useT();
  const lang = useShopLang();
  const [list, setList] = useState<GoodsDeposit[] | null>(null);
  const [ending, setEnding] = useState<GoodsDeposit | null>(null);
  const [busy, setBusy] = useState(false);
  const [showEnded, setShowEnded] = useState(false);
  const load = useCallback(() => { deposits.mine().then(setList).catch(() => setList([])); }, []);
  useEffect(() => { load(); }, [load]);

  const end = async () => {
    if (!ending || busy) return;
    setBusy(true);
    try {
      const d = await deposits.close(ending.id);
      setList((l) => (l ?? []).map((x) => (x.id === d.id ? d : x)));
      toast('success', t('gd.ended', { no: d.deposit_no }));
      setEnding(null);
    } catch (e) {
      const code = e instanceof ShopError ? e.code : '';
      toast('error', code === 'GD_ALREADY_CLOSED' ? t('gd.err.closed') : code === 'GD_NOT_FOUND' ? t('gd.err.notFound') : errText(t, e));
      setEnding(null); load();   // someone else may have ended it: show what is true now
    } finally { setBusy(false); }
  };

  if (!list || list.length === 0) return null;
  const active = list.filter((d) => d.status === 'active');
  const ended = list.filter((d) => d.status === 'closed');
  return (
    <section className="sp-sec sp-deposits" data-testid="my-deposits">
      <h3><PackageCheck size={16} aria-hidden style={{ verticalAlign: '-3px' }} /> {t('gd.title')}</h3>
      {active.length > 0 ? <p className="sp-note">{t('gd.hint')}</p> : <p className="sp-note" data-testid="my-deposits-none">{t('gd.none')}</p>}
      {active.map((d) => (
        <div key={d.id} className="sp-order" data-testid="my-deposit" data-no={d.deposit_no}>
          <div className="row between"><b>{d.deposit_no}</b><span className="sp-pill info">{t(anyPickedUp(d) ? 'gd.partly' : 'gd.kept')}</span></div>
          <Lines d={d} />
          <small className="sp-note">{t('gd.since', { date: shopDate(d.created_at, lang) })}{d.note ? ` · ${d.note}` : ''}</small>
          <History d={d} />
          <button type="button" className="btn block" data-testid="my-deposit-end" onClick={() => setEnding(d)}>{t('gd.end')}</button>
        </div>
      ))}
      {ended.length > 0 && (
        <Fold id="deposits-ended" title={t('gd.endedTitle', { n: ended.length })} open={showEnded} onToggle={() => setShowEnded((v) => !v)}>
          {ended.map((d) => (
            <div key={d.id} className="sp-order" data-testid="my-deposit-ended" data-no={d.deposit_no}>
              <div className="row between"><b>{d.deposit_no}</b><span className="sp-pill">{t(pickupsOf(d).length > 0 && d.lines.every((l) => leftOf(l) <= 0) ? 'gd.allPickedUp' : d.closed_as === 'customer' ? 'gd.byYou' : 'gd.byShop')}</span></div>
              <Lines d={d} />
              <History d={d} />
              {d.closed_at && <small className="sp-note">{t('gd.endedAt', { when: shopDateTime(d.closed_at, lang) })}</small>}
            </div>
          ))}
        </Fold>
      )}
      {ending && (
        <ConfirmSheet title={t('gd.confirmTitle', { no: ending.deposit_no })}
          body={<><ul className="sp-deposit-lines">{linesNow(ending).map((l, i) => <li key={i}>{lineText(l)}</li>)}</ul><p className="sp-note">{t('gd.confirmBody')}</p></>}
          confirmLabel={t('gd.end')} cancelLabel={t('gd.keep')} busy={busy} onConfirm={end} onCancel={() => { if (!busy) setEnding(null); }} />
      )}
    </section>
  );
}
/** The items of a deposit as the customer needs them: what is still kept, with what was deposited and picked up once something has been picked up. */
function Lines({ d }: { d: GoodsDeposit }) {
  const t = useT();
  const picked = anyPickedUp(d);
  return (
    <ul className="sp-deposit-lines">{d.lines.map((l) => {
      const left = leftOf(l);
      if (!picked) return <li key={l.line_no}>{lineText(l)}</li>;
      return (
        <li key={l.line_no} data-testid="my-deposit-line" className={left <= 0 ? 'done' : undefined}>
          {left > 0 ? t('gd.leftLine', { item: l.item_name, left: qtyText(left, l.unit) }) : t('gd.allTaken', { item: l.item_name })}
          {' '}<small className="sp-note">{t('gd.ofLine', { qty: qtyText(l.qty, l.unit), out: qtyText(outOf(l), l.unit) })}</small>
        </li>);
    })}</ul>
  );
}

function History({ d }: { d: GoodsDeposit }) {
  const t = useT();
  const lang = useShopLang();
  const list = pickupsOf(d);
  if (!list.length) return null;
  return (
    <details className="sp-gd-history" data-testid="my-deposit-history">
      <summary>{t('gd.history', { n: list.length })}</summary>
      <ol>{list.map((p) => (
        <li key={p.pickup_no}><small className="sp-note">{shopDateTime(p.created_at, lang)}</small><div>{p.lines.map((x) => lineText(x)).join(', ')}</div>{p.note && <small className="sp-note">{p.note}</small>}</li>
      ))}</ol>
    </details>
  );
}
