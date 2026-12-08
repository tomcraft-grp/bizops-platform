// Request handling for the tg-dispatch Edge Function, with every outside dependency injected (tests/unit/telegram.test.ts); index.ts wires the real ones.
//
//   POST {} with x-tg-dispatch-secret (pg_net, from tg_kick: right after a message is queued and every minute)
//      -> drains the queue: claim due rows (each with the CURRENT order), send to Telegram, record sent (+ the Telegram message id) / retry / dead -> 200 {sent, retried, dead}
//      A follow-up ("accepted by A") also takes the buttons off that order's cards already in the chat.
//   POST {"op":"test"}  with a SUPER_ADMIN's JWT (Settings page) -> {ok, name, username, webhook_ok, pending, error}
//   POST {"op":"setup"} with a SUPER_ADMIN's JWT -> getMe + setWebhook(tg-webhook, the secret from Vault) -> {ok, name, username, error}
// The token never appears in a stored error or an answer (redacted).
import { classify, followUp, orderCard, paymentIssue, preorderText, redact, reportText, REPEAT_NOTE, UNCERTAIN, type TgMessage, type TgResult } from '../_shared/telegram.ts';
import type { CardData } from '../_shared/lineCards.ts';

export type OutboxRow = {
  id: string; event: 'order_new' | 'slip_new' | 'order_status' | 'payment_issue' | 'preorder' | 'report'; target_type: 'group' | 'user'; target_id: string; attempts: number;
  card: CardData | null; payload: Record<string, unknown>; cards?: { chat: string; message_id: number }[] | null;
  /** the error of the previous attempt: one starting with UNCERTAIN means it may have been delivered, so this one is marked as a repeat */
  last_error?: string | null;
};
export interface DispatchDeps {
  secrets(): Promise<{ token: string | null; dispatch: string | null; webhook: string | null }>;
  claim(limit: number): Promise<OutboxRow[]>;
  complete(id: string, ok: boolean, retryable: boolean, error: string | null, messageId: number | null): Promise<void>;
  send(chat: string, m: TgMessage): Promise<TgResult>;
  clearButtons(chat: string, messageId: number): Promise<TgResult>;
  getMe(): Promise<TgResult>;
  setWebhook(url: string, secret: string): Promise<TgResult>;
  webhookInfo(): Promise<TgResult>;
  noteBot(username: string | null, webhook: boolean): Promise<void>;
  isSuperAdmin(jwt: string): Promise<boolean>;
  webhookUrl: string;
}

const ALLOWED_ORIGINS = ['https://tomcraft-grp.github.io', 'http://localhost:5173'];
const BATCH = 20, ROUNDS = 5;
function cors(origin: string | null) {
  return { 'Access-Control-Allow-Origin': origin && ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0],
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type', 'Access-Control-Allow-Methods': 'POST, OPTIONS', Vary: 'Origin' };
}

/** The Telegram message for one queued row, or null when there is nothing to send (a card whose order no longer exists, an empty text). */
export function render(row: OutboxRow): TgMessage | null {
  const p = row.payload ?? {};
  const s = (k: string) => (typeof p[k] === 'string' ? (p[k] as string) : '');
  switch (row.event) {
    case 'order_new': case 'slip_new': return row.card ? orderCard(row.card, row.event, row.id) : null;
    case 'order_status': return followUp({ order_no: s('order_no'), status: s('status'), by: s('by') || 'ระบบ', at: s('at'), reason: s('reason') || null, via: s('via') || null });
    case 'payment_issue': return paymentIssue(p, row.card);
    case 'preorder': return preorderText(p, row.card);
    case 'report': return reportText(p);
    default: return null;
  }
}

const same = (a: string, b: string) => a.length === b.length && a === b;

export async function handleDispatch(req: Request, deps: DispatchDeps): Promise<Response> {
  const headers = { ...cors(req.headers.get('Origin')), 'Content-Type': 'application/json' };
  const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers });
  if (req.method === 'OPTIONS') return new Response('ok', { headers });
  if (req.method !== 'POST') return reply(405, { error: 'Method not allowed' });
  let body: { op?: string } = {};
  try { const t = await req.text(); body = t ? JSON.parse(t) : {}; } catch { return reply(400, { error: 'Invalid JSON body' }); }
  const sec = await deps.secrets();
  const hide = (s: string | null) => (s ? redact(s, [sec.token, sec.dispatch, sec.webhook]) : null);

  if (body.op === 'test' || body.op === 'setup') {
    const jwt = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
    if (!jwt || !(await deps.isSuperAdmin(jwt))) return reply(403, { error: 'Only a SUPER_ADMIN can do this' });
    if (!sec.token) return reply(200, { ok: false, error: 'TOKEN_MISSING' });
    const me = await deps.getMe();
    const r = (me.result ?? {}) as { first_name?: string; username?: string };
    if (!me.ok) return reply(200, { ok: false, error: hide(me.error) });
    if (body.op === 'setup') {
      if (!sec.webhook) return reply(200, { ok: false, error: 'WEBHOOK_SECRET_MISSING' });
      const w = await deps.setWebhook(deps.webhookUrl, sec.webhook);
      await deps.noteBot(r.username ?? null, w.ok);
      return reply(200, { ok: w.ok, name: r.first_name ?? null, username: r.username ?? null, error: hide(w.error) });
    }
    const info = await deps.webhookInfo();
    const i = (info.result ?? {}) as { url?: string; pending_update_count?: number; last_error_message?: string };
    return reply(200, { ok: true, name: r.first_name ?? null, username: r.username ?? null, webhook_ok: i.url === deps.webhookUrl, pending: i.pending_update_count ?? 0,
      error: i.last_error_message ? hide(i.last_error_message) : null });
  }

  const given = req.headers.get('x-tg-dispatch-secret') ?? '';
  if (!sec.dispatch || !same(given, sec.dispatch)) return reply(401, { error: 'Not allowed' });
  const tally = { sent: 0, retried: 0, dead: 0 };
  for (let round = 0; round < ROUNDS; round++) {
    const rows = await deps.claim(BATCH);
    if (rows.length === 0) break;
    for (const row of rows) {
      if (!sec.token) { await deps.complete(row.id, false, true, 'TELEGRAM_NOT_CONFIGURED', null); tally.retried++; continue; }
      const first = render(row);
      const repeat = (row.last_error ?? '').startsWith(UNCERTAIN);
      const m = first && repeat ? { ...first, text: `${first.text}\n\n<i>${REPEAT_NOTE}</i>` } : first;   // the previous attempt may have arrived: say so
      if (!m) { await deps.complete(row.id, false, false, 'NOTHING_TO_SEND', null); tally.dead++; continue; }
      const r = await deps.send(row.target_id, m);
      const c = r.ok ? 'sent' : classify(r.status);
      const id = r.ok && r.result && typeof r.result === 'object' && typeof (r.result as { message_id?: unknown }).message_id === 'number' ? (r.result as { message_id: number }).message_id : null;
      const err = c === 'sent' ? null : `${c === 'uncertain' ? UNCERTAIN + ': ' : ''}${hide(r.error ?? `HTTP ${r.status}`)}`;
      await deps.complete(row.id, c === 'sent', c === 'retry' || c === 'uncertain', err, id);
      if (c === 'sent') {
        tally.sent++;
        for (const card of row.cards ?? []) await deps.clearButtons(card.chat, card.message_id).catch(() => undefined);   // best effort: a card that is too old or gone stays as it is
      } else if (c === 'retry' || c === 'uncertain') tally.retried++; else tally.dead++;
    }
    if (rows.length < BATCH) break;
  }
  return reply(200, tally);
}
