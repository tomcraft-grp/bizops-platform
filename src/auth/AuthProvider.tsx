// Real session state, backed by Supabase Auth — never the local per-browser demo "DB" the rest of
// this prototype uses. `profile.role` (SUPER_ADMIN/ADMIN/USER) is the server-enforced truth (via RLS
// on public.profiles); this context only mirrors it for the UI, it never grants anything itself.
import { createContext, ReactNode, useContext, useEffect, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import { supabase } from '../lib/supabase';
import { noteLogout } from '../lib/activityApi';
import { clearShopCache } from '../shop/api';
import { isMfaRequired, mfaStepFor, type MfaStep } from './mfa';

export type ProfileRole = 'SUPER_ADMIN' | 'ADMIN' | 'USER';
export interface Profile {
  id: string; email: string; display_name: string | null; role: ProfileRole; status: 'active' | 'disabled';
  created_at: string; updated_at: string;
  // LINE members (see lib/liff.ts): no email/password, just LINE + phone + PDPA consent.
  phone?: string | null; line_user_id?: string | null; pdpa_consent_at?: string | null;
  /** customer shop: new members wait for staff approval (migration 20261214100000); missing = a database without it = approved */
  shop_access?: 'pending' | 'approved' | 'refused';
}
interface AuthState {
  session: Session | null; profile: Profile | null; loading: boolean;
  signIn: (email: string, password: string) => Promise<{ error: string | null }>;
  signOut: () => Promise<void>;
  requestPasswordReset: (email: string) => Promise<{ error: string | null }>;
  updatePassword: (newPassword: string) => Promise<{ error: string | null }>;
  /** Password reset from an email link: verify the one-time token, set the new password, then sign out every session. */
  completePasswordReset: (tokenHash: string | null, newPassword: string) => Promise<{ error: string | null; expired?: boolean; verified?: boolean }>;
  refreshProfile: () => Promise<void>;
  /** two-step sign-in (docs/mfa.md): 'ok', or which code screen a SUPER_ADMIN must pass before anything else (the server refuses them until then) */
  mfa: MfaStep;
}
const AuthContext = createContext<AuthState | null>(null);
export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}

const MAX_FAILED_ATTEMPTS = 5;
const LOCKOUT_MINUTES = 15;

function recordLoginAttempt(email: string, success: boolean) {
  // Validated, rate-capped server function (the table no longer needs to be writable by anon). Never blocks sign-in.
  void supabase.rpc('record_login_attempt', { p_email: email, p_success: success }).then(() => undefined, () => undefined);
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [loading, setLoading] = useState(true);
  const [mfa, setMfa] = useState<MfaStep>('ok');

  const loadProfile = async (uid: string) => {
    const { data, error } = await supabase.from('profiles').select('*').eq('id', uid).single();
    if (isMfaRequired(error)) {                       // a SUPER_ADMIN who has typed only the password: set the app up, or type its code
      const { data: f } = await supabase.auth.mfa.listFactors();
      setProfile(null); setMfa(mfaStepFor(f?.all));
      return;
    }
    setMfa('ok');
    setProfile(error ? null : (data as Profile));
  };

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session);
      if (data.session) loadProfile(data.session.user.id).finally(() => setLoading(false));
      else setLoading(false);
    });
    // Arrived from a password-reset email (see main.tsx): open the reset form instead of the app.
    const openReset = () => { try { sessionStorage.removeItem('bizops.recovery'); } catch { /* ignore */ } window.location.hash = '#/reset-password'; };
    try { if (sessionStorage.getItem('bizops.recovery')) openReset(); } catch { /* ignore */ }
    let lastUid: string | null = null;
    const { data: sub } = supabase.auth.onAuthStateChange((event, newSession) => {
      // what the shop shows depends on the person (the product groups they may see): never reuse what was read for somebody else
      const uid = newSession?.user.id ?? null;
      if (uid !== lastUid) { clearShopCache(); lastUid = uid; }
      if (event === 'PASSWORD_RECOVERY') openReset();
      setSession(newSession);
      if (newSession) void loadProfile(newSession.user.id);
      else { setProfile(null); setMfa('ok'); }
    });
    return () => sub.subscription.unsubscribe();
  }, []);


  const signIn: AuthState['signIn'] = async (email, password) => {
    const { data: failCount, error: rpcErr } = await supabase.rpc('recent_login_failures', { p_email: email, p_minutes: LOCKOUT_MINUTES });
    if (!rpcErr && typeof failCount === 'number' && failCount >= MAX_FAILED_ATTEMPTS) {
      return { error: `Too many failed attempts. Please wait ${LOCKOUT_MINUTES} minutes and try again.` };
    }
    const { error } = await supabase.auth.signInWithPassword({ email, password });
    recordLoginAttempt(email, !error);
    return { error: error?.message ?? null };
  };

  // the sign-out is recorded in the activity log first (never in the way: skipped after 1.5 s or when the server does not have it yet)
  const signOut = async () => { await noteLogout(); await supabase.auth.signOut(); };

  const requestPasswordReset: AuthState['requestPasswordReset'] = async (email) => {
    const { error } = await supabase.auth.resetPasswordForEmail(email, {
      redirectTo: `${window.location.origin}${window.location.pathname}#/reset-password`,
    });
    return { error: error?.message ?? null };
  };

  const updatePassword: AuthState['updatePassword'] = async (newPassword) => {
    const { error } = await supabase.auth.updateUser({ password: newPassword });
    return { error: error?.message ?? null };
  };

  // The recovery email links to #/reset-password?token_hash=…&type=recovery (see supabase/auth/recovery-email.html).
  // The token is verified only when the user submits the new password, so mail scanners that pre-open links cannot
  // use it up. Supabase stores it hashed, makes it single-use and expires it after mailer_otp_exp (1 hour).
  const completePasswordReset: AuthState['completePasswordReset'] = async (tokenHash, newPassword) => {
    if (tokenHash) {
      const { error } = await supabase.auth.verifyOtp({ token_hash: tokenHash, type: 'recovery' });
      if (error) {
        const expired = /expired|invalid|not found|otp/i.test(error.message) || error.status === 403;
        return { error: expired ? 'This reset link has expired or has already been used.' : error.message, expired };
      }
    } else {
      const { data } = await supabase.auth.getSession();
      if (!data.session) return { error: 'This reset link has expired or has already been used.', expired: true };
    }
    const { error } = await supabase.auth.updateUser({ password: newPassword });
    // the token is spent once verified: tell the page to retry with the recovery session, not the token
    if (error) return { error: error.message, verified: true };
    // End the recovery session and every other session; the user signs in again with the new password.
    await supabase.auth.signOut({ scope: 'global' });
    return { error: null };
  };

  const refreshProfile = async () => { if (session) await loadProfile(session.user.id); };

  return (
    <AuthContext.Provider value={{ session, profile, loading, signIn, signOut, requestPasswordReset, updatePassword, completePasswordReset, refreshProfile, mfa }}>
      {children}
    </AuthContext.Provider>
  );
}
