// Supabase Edge Function: staff actions on customer accounts that need the admin API (docs/multichannel.md).
//   POST {action:'reset_password', profile_id}  (caller's JWT)  ->  200 {temp_password} | 400 {code} | 401 | 403 {code} | 404 {code:'not_found'} | 500 {code:'failed'}
//   POST {action:'merge', main_id, dup_id}      (caller's JWT)  ->  200 {moved:{email, line}, temp_password?} | 400 {code} | 401 | 403 | 500 {code:'failed'}
// The shop sends customers no e-mail, so a customer who forgot the password asks the shop: an ADMIN or SUPER_ADMIN sets a temporary password here,
// tells it to the customer, and the customer app makes the customer choose a new one at the next sign-in (customer_password_resets, migration 20261214100000).
// Only accounts with an e-mail login (an e-mail member, or a LINE member who added one); a LINE-only member has no password. Every reset is audited.
// Merge (round 2): an EMPTY duplicate goes into the main account; the database decides what is allowed (customer_merge_check / _finish).
// Deploy WITH verify_jwt (the default): only signed-in callers reach it; the role is checked again below.
import { createClient } from 'npm:@supabase/supabase-js@2.49.1';
import { cors, makeTempPassword } from '../_shared/customerAccount.ts';
import { superAdminNeedsCode } from '../_shared/aal.ts';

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
  if (superAdminNeedsCode(me.role, jwt)) return reply(403, { code: 'mfa_required' });          // a SUPER_ADMIN must have passed the 6-digit code (docs/mfa.md)

  let body: { action?: unknown; profile_id?: unknown; main_id?: unknown; dup_id?: unknown };
  try { body = await req.json(); } catch { return reply(400, { code: 'bad_request' }); }
  const uuid = (x: unknown) => (typeof x === 'string' && /^[0-9a-f-]{36}$/i.test(x) ? x : null);
  if (body.action === 'merge') return merge(admin, callerId, uuid(body.main_id), uuid(body.dup_id), reply);
  if (body.action !== 'reset_password') return reply(400, { code: 'bad_request' });
  const target = uuid(body.profile_id);
  if (!target) return reply(400, { code: 'bad_request' });
  const { data: t } = await admin.from('profiles').select('id, role, line_user_id, display_name').eq('id', target).maybeSingle();
  if (!t) return reply(404, { code: 'not_found' });
  const login = (await admin.auth.admin.getUserById(t.id)).data.user?.email ?? '';
  if (t.role !== 'USER' || !login || login.toLowerCase().endsWith('.invalid')) return reply(400, { code: 'not_email_account' });

  const temp = makeTempPassword();
  const upd = await admin.auth.admin.updateUserById(t.id, { password: temp });
  if (upd.error) return reply(500, { code: 'failed' });
  await admin.from('customer_password_resets').insert({ profile_id: t.id, set_by: callerId });
  await admin.from('auth_audit_logs').insert({ actor_id: callerId, action: 'customer_password_reset', detail: { target: t.id, target_name: t.display_name } });
  return reply(200, { temp_password: temp });
});

// deno-lint-ignore no-explicit-any
type Admin = any;   // the admin client of this file (its generic schema type does not survive being passed around)
type Reply = (status: number, body: unknown) => Response;
const MERGE_CODES = ['same', 'both_line', 'both_email', 'not_empty', 'already_merged', 'main_inactive', 'not_customer', 'nothing_to_move', 'not_found', 'not_allowed', 'email_mismatch'];
/** the database's refusal as a short code for the screen ("NOT_EMPTY: shop_orders" -> not_empty + the tables) */
function refusal(message: string): { code: string; found?: string } | null {
  const m = /^([A-Z_]+)(?::\s*(.*))?$/.exec(message.trim());
  const code = m?.[1].toLowerCase();
  return code && MERGE_CODES.includes(code) ? { code, ...(m?.[2] ? { found: m[2] } : {}) } : null;
}

// Order: check -> (when an e-mail login moves) free the duplicate's address and lock it out, give the address to the main account with a temporary
// password -> the database step. A failed later step puts the earlier ones back, newest first, so no account is left without a way in.
async function merge(admin: Admin, actor: string, mainId: string | null, dupId: string | null, reply: Reply): Promise<Response> {
  if (!mainId || !dupId) return reply(400, { code: 'bad_request' });
  const check = await admin.rpc('customer_merge_check', { p_main: mainId, p_dup: dupId, p_actor: actor });
  if (check.error) { const r = refusal(check.error.message); return r ? reply(400, r) : reply(500, { code: 'failed' }); }
  const plan = check.data as { dup_email: string | null; dup_line: boolean };
  const undo: (() => Promise<unknown>)[] = [];
  const back = async () => { for (const u of undo.reverse()) await u(); };
  let temp: string | undefined;
  if (plan.dup_email) {
    const mainBefore = (await admin.auth.admin.getUserById(mainId)).data.user?.email;
    if (!mainBefore) return reply(500, { code: 'failed' });
    const freed = await admin.auth.admin.updateUserById(dupId, { email: `merged_${dupId}@merged.invalid`, email_confirm: true, ban_duration: '876000h' });
    if (freed.error) return reply(500, { code: 'failed' });
    undo.push(() => admin.auth.admin.updateUserById(dupId, { email: plan.dup_email!, email_confirm: true, ban_duration: 'none' }));
    temp = makeTempPassword();
    const given = await admin.auth.admin.updateUserById(mainId, { email: plan.dup_email, password: temp, email_confirm: true });
    if (given.error) { await back(); return reply(500, { code: 'failed' }); }
    undo.push(() => admin.auth.admin.updateUserById(mainId, { email: mainBefore, email_confirm: true }));
  }
  const done = await admin.rpc('customer_merge_finish', { p_main: mainId, p_dup: dupId, p_actor: actor, p_email: plan.dup_email });
  if (done.error) {
    await back();
    const r = refusal(done.error.message);
    return r ? reply(400, r) : reply(500, { code: 'failed' });
  }
  if (plan.dup_line) await admin.auth.admin.updateUserById(dupId, { ban_duration: '876000h' });   // the duplicate is disabled; this also stops a stale token
  if (temp) await admin.from('customer_password_resets').insert({ profile_id: mainId, set_by: actor });   // the customer chooses a new password next time
  return reply(200, { moved: { email: !!plan.dup_email, line: plan.dup_line }, ...(temp ? { temp_password: temp } : {}) });
}
