// Supabase Edge Function: a customer without LINE makes an account with e-mail + password (docs/multichannel.md).
// The project's public sign-up stays unused: this function is the only way a customer account is made without LINE, so it can limit attempts and
// can only ever make a member (role USER through handle_new_user; roles are given by line_member_set_access only). No e-mail is sent: the address is
// marked confirmed because the shop sends customers no mail at all (the owner's choice: no paid service, no verification mail).
// The new member waits for staff approval (profiles.shop_access defaults to 'pending', migration 20261214100000).
// Deploy with verify_jwt = false: callers are not signed in yet.
//   POST {email, password, name, phone, consent}  ->  200 {created:true} | 400 {code} | 409 {code:'exists'} | 429 {code:'too_many'} | 500 {code:'failed'}
import { createClient } from 'npm:@supabase/supabase-js@2.49.1';
import { cors, sha256Hex, validateSignup } from '../_shared/customerAccount.ts';

Deno.serve(async (req) => {
  const headers = cors(req.headers.get('Origin'));
  const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { ...headers, 'Content-Type': 'application/json' } });
  if (req.method === 'OPTIONS') return new Response('ok', { headers });
  if (req.method !== 'POST') return reply(405, { code: 'method' });

  let body: unknown;
  try { body = await req.json(); } catch { return reply(400, { code: 'email' }); }
  const check = validateSignup(body);
  if (!check.ok) return reply(400, { code: check.code });
  const v = check.value;

  const url = Deno.env.get('SUPABASE_URL')!;
  const admin = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false, autoRefreshToken: false } });

  // limits: per address and per e-mail, kept as salted hashes only
  const ip = (req.headers.get('x-forwarded-for') ?? '').split(',')[0].trim() || 'unknown';
  const salt = Deno.env.get('SIGNUP_HASH_SALT') ?? url;
  const [ipHash, emailHash] = await Promise.all([sha256Hex(`${salt}|ip|${ip}`), sha256Hex(`${salt}|email|${v.email}`)]);
  const allowed = await admin.rpc('customer_signup_allowed', { p_ip_hash: ipHash, p_email_hash: emailHash });
  if (allowed.error) return reply(500, { code: 'failed' });
  if (allowed.data !== true) return reply(429, { code: 'too_many' });

  const created = await admin.auth.admin.createUser({
    email: v.email, password: v.password, email_confirm: true, user_metadata: { provider: 'email', display_name: v.name },
  });
  if (created.error) {
    if (/already|exists|registered/i.test(created.error.message)) return reply(409, { code: 'exists' });
    return reply(500, { code: 'failed' });
  }
  const id = created.data.user.id;
  // name, phone and the PDPA consent time: written here with the service role (the member form of LINE members writes the same columns)
  const saved = await admin.from('profiles').update({ display_name: v.name, phone: v.phone, pdpa_consent_at: new Date().toISOString() }).eq('id', id);
  if (saved.error) { await admin.auth.admin.deleteUser(id); return reply(500, { code: 'failed' }); }     // never leave half an account
  return reply(200, { created: true });
});
