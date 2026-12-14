// Customer accounts without LINE (e-mail + password): the rules shared by the Edge Functions customer-signup and customer-admin.
// Pure: no Deno globals, so the unit tests (tests/unit/customerAccount.test.ts) run it in Node. The app checks the same rules before sending (src/lib/customerAuth.ts),
// but only this side decides.

export interface SignupValue { email: string; password: string; name: string; phone: string; consent: true }
export type SignupCode = 'email' | 'password' | 'password_like_email' | 'name' | 'phone' | 'consent';
export type SignupCheck = { ok: true; value: SignupValue } | { ok: false; code: SignupCode };

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
/** Thai phone number: the same rule as shop_orders.contact_phone */
const PHONE = /^0[0-9]{8,9}$/;

export function validateSignup(input: unknown): SignupCheck {
  const o = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  const email = typeof o.email === 'string' ? o.email.trim().toLowerCase() : '';
  if (!EMAIL.test(email) || email.length > 254 || email.endsWith('.invalid')) return { ok: false, code: 'email' };
  const password = typeof o.password === 'string' ? o.password : '';
  if (password.length < 8 || password.length > 72) return { ok: false, code: 'password' };          // 72 = what bcrypt reads
  const p = password.toLowerCase();
  if (p === email || p === email.split('@')[0]) return { ok: false, code: 'password_like_email' };
  const name = typeof o.name === 'string' ? o.name.trim().replace(/\s+/g, ' ') : '';
  if (!name || name.length > 100) return { ok: false, code: 'name' };
  const phone = typeof o.phone === 'string' ? o.phone.replace(/\D/g, '') : '';
  if (!PHONE.test(phone)) return { ok: false, code: 'phone' };
  if (o.consent !== true) return { ok: false, code: 'consent' };
  return { ok: true, value: { email, password, name, phone, consent: true } };
}

export type LoginCode = 'email' | 'password' | 'password_like_email';
/** A LINE member adds an e-mail login to their own account (customer-account): the e-mail and password rules of sign-up. */
export function validateLogin(input: unknown): { ok: true; value: { email: string; password: string } } | { ok: false; code: LoginCode } {
  const o = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  const r = validateSignup({ email: o.email, password: o.password, name: 'x', phone: '0800000000', consent: true });
  if (!r.ok) return { ok: false, code: r.code as LoginCode };
  return { ok: true, value: { email: r.value.email, password: r.value.password } };
}

/** No 0/O, 1/l/I: read aloud or typed from a note without mistakes. */
const TEMP_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
export function makeTempPassword(): string {
  const out: string[] = [];
  const buf = new Uint8Array(1);
  while (out.length < 10) {
    crypto.getRandomValues(buf);
    if (buf[0] < 256 - (256 % TEMP_ALPHABET.length)) out.push(TEMP_ALPHABET[buf[0] % TEMP_ALPHABET.length]);   // no bias
  }
  return out.join('');
}

export async function sha256Hex(text: string): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(d), (b) => b.toString(16).padStart(2, '0')).join('');
}

export const ALLOWED_ORIGINS = ['https://tomcraft-grp.github.io', 'http://localhost:5173'];
export function cors(origin: string | null, methods = 'POST, OPTIONS'): Record<string, string> {
  return {
    'Access-Control-Allow-Origin': origin && ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0],
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': methods,
    Vary: 'Origin',
  };
}
