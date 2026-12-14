// Supabase Edge Function: a customer's own account actions that need the admin API (docs/multichannel.md, round 2).
//   POST {action:'add_login', email, password}  (caller's JWT)
//     -> 200 {email} | 400 {code: email|password|password_like_email|bad_request} | 401 | 403 {code:'not_line_member'} | 409 {code:'has_login'|'exists'}
//        | 429 {code:'too_many'} | 500 {code:'failed'}
// A LINE member adds an e-mail + password to the SAME account, so they can also sign in from a web browser (Facebook, Instagram, a computer) and keep
// one account, one set of points. Being signed in with LINE is the proof that the account is theirs. No e-mail is sent (no mail service; owner's choice).
// line-auth finds LINE members by the LINE id first (round 2), so changing the login e-mail never breaks LINE sign-in.
// Deploy WITH verify_jwt (the default).
import { createClient } from 'npm:@supabase/supabase-js@2.49.1';
import { cors, sha256Hex, validateLogin } from '../_shared/customerAccount.ts';

Deno.serve(async (req) => {
  const headers = cors(req.headers.get('Origin'));
  const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { ...headers, 'Content-Type': 'application/json' } });
  if (req.method === 'OPTIONS') return new Response('ok', { headers });
  if (req.method !== 'POST') return reply(405, { code: 'method' });

  const url = Deno.env.get('SUPABASE_URL')!;
  const admin = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false, autoRefreshToken: false } });
  const jwt = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
  const caller = jwt ? await admin.auth.getUser(jwt) : null;
  const user = caller?.data.user;
  if (!user) return reply(401, { code: 'sign_in' });

  let body: Record<string, unknown>;
  try { body = await req.json(); } catch { return reply(400, { code: 'bad_request' }); }
  if (body?.action !== 'add_login') return reply(400, { code: 'bad_request' });
  const check = validateLogin(body);
  if (!check.ok) return reply(400, { code: check.code });
  const v = check.value;

  const { data: me } = await admin.from('profiles').select('role, status, line_user_id').eq('id', user.id).maybeSingle();
  if (!me || me.role !== 'USER' || me.status !== 'active' || !me.line_user_id) return reply(403, { code: 'not_line_member' });
  const oldEmail = user.email ?? '';
  if (!oldEmail.toLowerCase().endsWith('.invalid')) return reply(409, { code: 'has_login' });

  // the same daily limit per e-mail as sign-up (a salted hash only), so nobody probes which addresses have accounts
  const salt = Deno.env.get('SIGNUP_HASH_SALT') ?? url;
  const [ipHash, emailHash] = await Promise.all([sha256Hex(`${salt}|ip|account:${user.id}`), sha256Hex(`${salt}|email|${v.email}`)]);
  const allowed = await admin.rpc('customer_signup_allowed', { p_ip_hash: ipHash, p_email_hash: emailHash });
  if (allowed.error) return reply(500, { code: 'failed' });
  if (allowed.data !== true) return reply(429, { code: 'too_many' });

  // 1. the sign-in record (refused when another account has the address)
  const upd = await admin.auth.admin.updateUserById(user.id, { email: v.email, password: v.password, email_confirm: true });
  if (upd.error) return reply(/already|exists|registered/i.test(upd.error.message) ? 409 : 500, { code: /already|exists|registered/i.test(upd.error.message) ? 'exists' : 'failed' });
  // 2. the profile and the history; if that fails the sign-in record goes back, so the two never disagree
  const saved = await admin.rpc('customer_set_login_email', { p_profile: user.id, p_email: v.email, p_actor: user.id, p_reason: 'added_by_customer' });
  if (saved.error) {
    await admin.auth.admin.updateUserById(user.id, { email: oldEmail, email_confirm: true });
    return reply(500, { code: 'failed' });
  }
  await admin.from('auth_audit_logs').insert({ actor_id: user.id, action: 'customer_login_added', detail: { target: user.id } });
  return reply(200, { email: v.email });
});
