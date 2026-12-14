// Customers without LINE: e-mail sign-up (Edge Function customer-signup) and sign-in (Supabase Auth, with the same 5-tries / 15-minutes lock as the staff page).
// The rules are checked here first only to answer fast; the Edge Function decides (supabase/functions/_shared/customerAccount.ts is shared by both).
import { supabase } from './supabase';
import { validateLogin, validateSignup, type LoginCode, type SignupCode } from '../../supabase/functions/_shared/customerAccount';

export interface SignupInput { name: string; email: string; phone: string; password: string; consent: boolean }
export type SignupError = SignupCode | 'exists' | 'too_many' | 'failed';
export type SigninError = 'invalid' | 'locked' | 'failed';

const MAX_FAILED = 5;
const LOCK_MINUTES = 15;

async function codeOf(error: unknown): Promise<string | null> {
  try { const body = await (error as { context?: Response }).context?.json(); return typeof body?.code === 'string' ? body.code : null; } catch { return null; }
}

export async function signInCustomer(email: string, password: string): Promise<{ error: SigninError | null }> {
  const e = email.trim().toLowerCase();
  const { data: fails, error: rpcErr } = await supabase.rpc('recent_login_failures', { p_email: e, p_minutes: LOCK_MINUTES });
  if (!rpcErr && typeof fails === 'number' && fails >= MAX_FAILED) return { error: 'locked' };
  const { error } = await supabase.auth.signInWithPassword({ email: e, password });
  void supabase.rpc('record_login_attempt', { p_email: e, p_success: !error }).then(() => undefined, () => undefined);
  if (!error) return { error: null };
  return { error: error.status === 400 || /invalid/i.test(error.message) ? 'invalid' : 'failed' };      // never says which of the two was wrong
}

/** the sign-in record has a real address (an e-mail member, or a LINE member who added an e-mail login); LINE-only accounts have line_…@line.invalid */
export const hasEmailLogin = (email?: string | null) => !!email && !email.trim().toLowerCase().endsWith('.invalid');

export type AddLoginError = LoginCode | 'exists' | 'has_login' | 'too_many' | 'unavailable' | 'failed';
/** a LINE member adds an e-mail + password to the same account (Edge Function customer-account); the session is refreshed so the app sees the new address */
export async function addEmailLogin(email: string, password: string): Promise<{ ok: true; email: string } | { ok: false; code: AddLoginError }> {
  const check = validateLogin({ email, password });
  if (!check.ok) return { ok: false, code: check.code };
  const { data, error } = await supabase.functions.invoke('customer-account', { body: { action: 'add_login', ...check.value } });
  if (error) {
    const code = await codeOf(error);
    if (code === 'exists' || code === 'has_login' || code === 'too_many') return { ok: false, code };
    if (code === 'email' || code === 'password' || code === 'password_like_email') return { ok: false, code };
    if (code === 'NOT_FOUND' || (error as { context?: Response }).context?.status === 404) return { ok: false, code: 'unavailable' };
    return { ok: false, code: 'failed' };
  }
  await supabase.auth.refreshSession().then(() => undefined, () => undefined);
  return { ok: true, email: String((data as { email?: string } | null)?.email ?? check.value.email) };
}

export async function signUpCustomer(v: SignupInput): Promise<{ ok: true } | { ok: false; code: SignupError }> {
  const check = validateSignup(v);
  if (!check.ok) return { ok: false, code: check.code };
  const { error } = await supabase.functions.invoke('customer-signup', { body: check.value });
  if (error) {
    const code = await codeOf(error);
    if (code === 'exists' || code === 'too_many') return { ok: false, code };
    if (code && ['email', 'password', 'password_like_email', 'name', 'phone', 'consent'].includes(code)) return { ok: false, code: code as SignupCode };
    return { ok: false, code: 'failed' };
  }
  const signed = await signInCustomer(check.value.email, check.value.password);
  return signed.error ? { ok: false, code: 'failed' } : { ok: true };
}
