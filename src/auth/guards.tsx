// Server-enforced authorization lives in Postgres RLS (see the migrations on profiles/login_attempts/
// auth_audit_logs) — these guards are the UI layer only: they decide what to render, they never grant
// access themselves. A client bypassing them would still be stopped by RLS on every real query.
import { ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { ProfileRole, useAuth } from './AuthProvider';
import MfaScreen from '../pages/auth/MfaScreen';

function Splash() {
  return <div className="auth-shell"><div className="spinner" /></div>;
}

/** GitHub Pages cannot send the header that forbids framing, so the back office itself refuses to draw inside a page of another site (a hidden frame that steals clicks). */
export function framedByAnotherSite(w: Window = window): boolean {
  if (w.top === w.self) return false;
  try { return w.top!.location.origin !== w.location.origin; } catch { return true; }      // reading another site's address is refused: that is the answer
}
function Framed() {
  return <div className="auth-shell"><div className="stack" style={{ textAlign: 'center' }}><b>หลังบ้านเปิดในหน้าเว็บอื่นไม่ได้ เพื่อความปลอดภัย</b><div className="muted">The back office cannot be shown inside another website.</div><a href={window.location.href} target="_blank" rel="noopener noreferrer">เปิดในหน้าต่างใหม่ / Open in a new window</a></div></div>;
}

/** Where to go back to after signing in: the whole link, query included (a link from LINE such as #/shop-admin?order=<id> must open that order). */
export const returnTo = (loc: { pathname: string; search: string }) => '/' + loc.pathname.replace(/^[\\/\s]+/, '') + (loc.search ?? '');   // always inside the app: "//other.site" is not a page of ours

/** `to` = where a signed-out person goes: the staff sign-in by default, the customer entry page for the customer app. */
export function RequireAuth({ children, to = '/login' }: { children: ReactNode; to?: string }) {
  const { session, loading, mfa } = useAuth();
  const loc = useLocation();
  if (loading) return <Splash />;
  if (!session) return <Navigate to={to} state={{ from: returnTo(loc) }} replace />;
  if (mfa !== 'ok') return <MfaScreen mode={mfa} />;      // a SUPER_ADMIN who has not passed the 6-digit code yet (docs/mfa.md); the server refuses them until then
  return <>{children}</>;
}

/** Gate by real role (profile.role). Children render only if the signed-in profile's role is listed. */
export function RequireRole({ roles, children }: { roles: ProfileRole[]; children: ReactNode }) {
  const { profile, loading } = useAuth();
  if (loading) return <Splash />;
  if (!profile) return <Splash />;
  if (framedByAnotherSite()) return <Framed />;
  if (profile.status !== 'active') return <Navigate to="/unauthorized" replace />;
  if (!roles.includes(profile.role)) return <Navigate to={profile.role === 'USER' ? '/app' : '/'} replace />;
  return <>{children}</>;
}
