// Customers without LINE: e-mail sign-up (Edge Function customer-signup) and sign-in (Supabase Auth, with the same 5-tries / 15-minutes lock as the staff page).
// The rules are checked here first only to answer fast; the Edge Function decides (supabase/functions/_shared/customerAccount.ts is shared by both).
import { supabase } from './supabase';
import { validateSignup, type SignupCode } from '../../supabase/functions/_shared/customerAccount';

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
