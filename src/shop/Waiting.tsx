// A new member waits until staff approve them (migration 20261214100000: profiles.shop_access; the database shows a waiting member no product at all,
// this screen only explains it). Approval is noticed when the customer taps "check again", comes back to the app, or every minute while it is open.
import { ReactNode, useEffect, useState } from 'react';
import { Clock } from 'lucide-react';
import { useAuth, type Profile } from '../auth/AuthProvider';
import { Banner, Button } from '../ui/kit';
import { useT } from './i18n';

export type ShopAccess = 'pending' | 'approved' | 'refused';

/** Staff are never held back; a database without the column (or a profile not read yet) counts as approved: the server still decides what is shown. */
export function accessOf(p: Profile | null): ShopAccess {
  if (!p || p.role !== 'USER') return 'approved';
  return p.shop_access ?? 'approved';
}

export function Waiting({ access, children }: { access: Exclude<ShopAccess, 'approved'>; children?: ReactNode }) {
  const t = useT();
  const { refreshProfile, signOut } = useAuth();
  const [busy, setBusy] = useState(false);
  const check = async () => { setBusy(true); try { await refreshProfile(); } finally { setBusy(false); } };
  useEffect(() => {
    const again = () => { if (document.visibilityState !== 'hidden') void refreshProfile(); };
    window.addEventListener('focus', again); document.addEventListener('visibilitychange', again);
    const h = window.setInterval(again, 60_000);
    return () => { window.removeEventListener('focus', again); document.removeEventListener('visibilitychange', again); window.clearInterval(h); };
  }, [refreshProfile]);
  return (
    <div className="sp-page col gap-12" data-testid="shop-waiting">
      <div className="center col gap-6" style={{ padding: '16px 0 4px' }}>
        <Clock size={40} aria-hidden />
        <h2>{t(access === 'refused' ? 'wt.refusedTitle' : 'wt.title')}</h2>
      </div>
      {access === 'refused' ? <Banner tone="warn">{t('wt.refused')}</Banner> : <div className="muted" style={{ fontSize: 14 }}>{t('wt.text')}</div>}
      {access === 'pending' && <Button variant="primary" className="block" loading={busy} disabled={busy} onClick={check}>{t('wt.check')}</Button>}
      <Button className="block" onClick={() => void signOut()}>{t('wt.signOut')}</Button>
      {children && <div className="sp-panel">{children}</div>}
    </div>
  );
}
