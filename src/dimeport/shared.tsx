// DIME PORT: the frame of its pages (one read of the portfolio, shared by all of them), the number formats and the small pieces they share.
// Nothing is read in the background: the data is read when a DIME PORT page opens, after each save, and with the Reload button.
import { createContext, ReactNode, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { NavLink, Outlet } from 'react-router-dom';
import { useLang } from '../domain/store';
import { t } from '../lib/i18n';
import { errorToastText } from '../lib/errorText';
import { cx } from '../lib/util';
import { Banner, Button } from '../ui/kit';
import { dimeport, type DpData } from './api';
import { bangkokToday, portfolio, tone, type Portfolio } from './calc';

interface Ctx { data: DpData; pf: Portfolio; today: string; reload: () => Promise<DpData | null> }
const DpCtx = createContext<Ctx | null>(null);
export function useDp(): Ctx {
  const c = useContext(DpCtx);
  if (!c) throw new Error('useDp must be used within DimePortLayout');
  return c;
}

const TABS: { to: string; label: string; end?: boolean }[] = [
  { to: '/dime-port', label: 'Overview', end: true },
  { to: '/dime-port/stocks', label: 'My stocks' },
  { to: '/dime-port/transactions', label: 'Transactions' },
  { to: '/dime-port/dividends', label: 'Dividends' },
  { to: '/dime-port/analytics', label: 'Analytics' },
  { to: '/dime-port/settings', label: 'Settings' },
];

export default function DimePortLayout() {
  const lang = useLang();
  const [data, setData] = useState<DpData | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const reload = useCallback(async () => {
    try { const d = await dimeport.load(); setData(d); setErr(null); return d; }
    catch (e) { setErr(errorToastText(lang, (e as Error).message)); return null; }
  }, [lang]);
  useEffect(() => { void reload(); }, []);   // eslint-disable-line react-hooks/exhaustive-deps
  const value = useMemo(() => (data ? { data, pf: portfolio(data), today: bangkokToday(), reload } : null), [data, reload]);
  return (
    <div className="page dp" data-testid="dime-port">
      <nav className="dp-tabs" aria-label="DIME PORT">
        {TABS.map((x) => <NavLink key={x.to} to={x.to} end={x.end} className={({ isActive }) => cx('dp-tab', isActive && 'on')}>{t(lang, x.label)}</NavLink>)}
      </nav>
      {err && <Banner tone="bad">{err}</Banner>}
      {err && !data && <Button onClick={() => void reload()}>{t(lang, 'Try again')}</Button>}
      {!data && !err && <div className="spinner" />}
      {value && <DpCtx.Provider value={value}><Outlet /></DpCtx.Provider>}
    </div>
  );
}

// ------------------------------------------------------------------------------------------------------------------------------ formats
const thbFmt = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const qtyF = new Intl.NumberFormat('en-US', { maximumFractionDigits: 8 });
const pxF = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 6 });
const SIGN: Record<string, string> = { USD: '$', THB: '฿', EUR: '€', GBP: '£', JPY: '¥', HKD: 'HK$', SGD: 'S$', CNY: '¥' };
export const thb = (n: number | null | undefined) => (n == null ? '–' : (n < 0 ? '-฿' : '฿') + thbFmt.format(Math.abs(n)));
export const thbSigned = (n: number | null | undefined) => (n == null ? '–' : (n > 0.004 ? '+' : n < -0.004 ? '-' : '') + '฿' + thbFmt.format(Math.abs(n)));
export const cur = (n: number | null | undefined, c: string) => (n == null ? '–' : (n < 0 ? '-' : '') + (SIGN[c] ?? c + ' ') + pxF.format(Math.abs(n)));
export const qty = (n: number) => qtyF.format(n);
export const pctSigned = (n: number | null | undefined) => (n == null || !isFinite(n) ? '–' : (n > 0.00005 ? '+' : '') + (n * 100).toFixed(2) + '%');
export const rate = (n: number) => pxF.format(n);

/** A profit or loss, green / red / plain. */
export function PL({ v, pct, bold }: { v: number | null | undefined; pct?: number | null; bold?: boolean }) {
  const k = tone(v);
  return (
    <span className={cx('num', k === 'good' && 'good', k === 'bad' && 'bad')} style={bold ? { fontWeight: 650 } : undefined}>
      {thbSigned(v)}{pct !== undefined && <span style={{ fontSize: '0.86em', marginLeft: 6, opacity: 0.9 }}>{pctSigned(pct)}</span>}
    </span>
  );
}
export function Pct({ v }: { v: number | null | undefined }) {
  const k = tone(v == null ? null : v * 100);
  return <span className={cx('num', k === 'good' && 'good', k === 'bad' && 'bad')}>{pctSigned(v)}</span>;
}

/** A number typed in a form: a plain decimal (commas allowed), or null. */
export function parseNum(s: string): number | null {
  const v = s.replace(/,/g, '').trim();
  if (!/^-?\d+(\.\d+)?$|^-?\.\d+$/.test(v)) return null;
  const n = Number(v);
  return isFinite(n) ? n : null;
}
export const cleanNum = (s: string) => s.replace(/,/g, '').trim();

export function Stat({ label, children, sub }: { label: ReactNode; children: ReactNode; sub?: ReactNode }) {
  return <div className="dp-stat"><div className="lbl">{label}</div><div className="v">{children}</div>{sub && <div className="sub muted">{sub}</div>}</div>;
}
