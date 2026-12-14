// Supabase Edge Function: staff actions on customer accounts that need the admin API (docs/multichannel.md).
//   POST {action:'reset_password', profile_id}  (caller's JWT)  ->  200 {temp_password} | 400 {code} | 401 | 403 {code} | 404 {code:'not_found'} | 500 {code:'failed'}
// The shop sends customers no e-mail, so a customer who forgot the password asks the shop: an ADMIN or SUPER_ADMIN sets a temporary password here,
// tells it to the customer, and the customer app makes the customer choose a new one at the next sign-in (customer_password_resets, migration 20261214100000).
// Only e-mail accounts (no LINE): a LINE member signs in with LINE and has no password. Every reset is written to auth_audit_logs.
// Deploy WITH verify_jwt (the default): only signed-in callers reach it; the role is checked again below.
import { createClient } from 'npm:@supabase/supabase-js@2.49.1';
import { cors, makeTempPassword } from '../_shared/customerAccount.ts';

Deno.serve(async (req) => {
  const headers = cors(req.headers.get('Origin'));
  const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { ...headers, 'Content-Type': 'application/json' } });
  if (req.method === 'OPTIONS') return new Response('ok', { headers });
  if (req.method !== 'POST') return reply(405, { code: 'method' });

  const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false, autoRefreshToken: false } });
  const jwt = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
  const caller = jwt ? await admin.auth.getUser(jwt) : null;
  const callerId = caller?.data.user?.id;
  if (!callerId) return reply(401, { code: 'sign_in' });
  const { data: me } = await admin.from('profiles').select('role, status').eq('id', callerId).maybeSingle();
  if (!me || me.status !== 'active' || (me.role !== 'ADMIN' && me.role !== 'SUPER_ADMIN')) return reply(403, { code: 'not_allowed' });

  let body: { action?: unknown; profile_id?: unknown };
  try { body = await req.json(); } catch { return reply(400, { code: 'bad_request' }); }
  if (body.action !== 'reset_password') return reply(400, { code: 'bad_request' });
  const target = typeof body.profile_id === 'string' && /^[0-9a-f-]{36}$/i.test(body.profile_id) ? body.profile_id : null;
  if (!target) return reply(400, { code: 'bad_request' });
  const { data: t } = await admin.from('profiles').select('id, role, line_user_id, display_name').eq('id', target).maybeSingle();
  if (!t) return reply(404, { code: 'not_found' });
  if (t.role !== 'USER' || t.line_user_id) return reply(400, { code: 'not_email_account' });

  const temp = makeTempPassword();
  const upd = await admin.auth.admin.updateUserById(t.id, { password: temp });
  if (upd.error) return reply(500, { code: 'failed' });
  await admin.from('customer_password_resets').insert({ profile_id: t.id, set_by: callerId });
  await admin.from('auth_audit_logs').insert({ actor_id: callerId, action: 'customer_password_reset', detail: { target: t.id, target_name: t.display_name } });
  return reply(200, { temp_password: temp });
});
