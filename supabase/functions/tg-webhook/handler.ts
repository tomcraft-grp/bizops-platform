// Request handling for the tg-webhook Edge Function, with every outside dependency injected (tests/unit/telegram.test.ts); index.ts wires the real ones.
//
//   POST (from Telegram) with X-Telegram-Bot-Api-Secret-Token -> 401 wrong/missing secret · 503 not configured · 400 not JSON · 200 otherwise (always after a good
//   secret: Telegram redelivers on anything else; each update is handled on its own and only once, by update_id).
// What counts:
//   * a button on a card (callback_query) from the bound admin group or a private chat with the bot -> tg_act decides (as the linked staff member), the bot answers
//     with a short pop-up, the result in the chat, and takes the card's buttons away when the order is decided;
//   * "/bind 123456" in a group (binds that group; works with the bot's privacy mode on), a 6-digit code (or "/start 123456" from the link on the Settings page)
//     in a private chat (links that Telegram account to the staff account that made the code);
//   * the bot removed from a group, a group that became a supergroup (Telegram gives it a new id).
// Who tapped = from.id, trusted because only Telegram knows the webhook secret. What that person may do is decided by the database, never here.
import { esc, parseCallback, quickAsk, reasons, sayResult, type TgMessage, type TgResult } from '../_shared/telegram.ts';
import { orderUrl, type ActResult } from '../_shared/lineCards.ts';

export interface WebhookDeps {
  webhookSecret(): Promise<string | null>;
  seen(updateId: number): Promise<boolean>;
  boundGroup(): Promise<string | null>;
  appUrl(): Promise<string>;
  /** the order of a card (tg_outbox), for the "other reasons" link */
  cardOrder(card: string): Promise<string | null>;
  redeem(tgUser: string, name: string | null, code: string, chat: string | null): Promise<{ result: string; name?: string }>;
  groupLeft(chat: string): Promise<void>;
  groupMoved(oldChat: string, newChat: string): Promise<void>;
  act(a: { tgUser: string; action: string; card: string; reason: number | null }): Promise<ActResult>;
  send(chat: string, m: TgMessage, replyTo?: number): Promise<TgResult>;
  answer(callbackId: string, text: string, alert?: boolean): Promise<TgResult>;
  clearButtons(chat: string, messageId: number): Promise<TgResult>;
  log(msg: string): void;
}

type User = { id?: number; first_name?: string; last_name?: string; username?: string };
type Chat = { id?: number; type?: string; title?: string };
type Message = { message_id?: number; chat?: Chat; from?: User; text?: string; migrate_to_chat_id?: number };
type Update = {
  update_id?: number; message?: Message;
  callback_query?: { id?: string; from?: User; data?: string; message?: Message };
  my_chat_member?: { chat?: Chat; new_chat_member?: { status?: string } };
};

const ERROR_TEXT = 'เกิดข้อผิดพลาด ลองใหม่หรือทำในเว็บ';
const nameOf = (u?: User) => [u?.first_name, u?.last_name].filter(Boolean).join(' ') || (u?.username ? `@${u.username}` : null);
const isGroup = (c?: Chat) => c?.type === 'group' || c?.type === 'supergroup';

export async function handleWebhook(req: Request, deps: WebhookDeps): Promise<Response> {
  if (req.method !== 'POST') return new Response('Method not allowed', { status: 405 });
  const secret = await deps.webhookSecret();
  if (!secret) return new Response('Telegram is not configured', { status: 503 });
  const given = req.headers.get('x-telegram-bot-api-secret-token') ?? '';
  if (given.length !== secret.length || given !== secret) return new Response('Bad secret', { status: 401 });
  let u: Update;
  try { u = JSON.parse(await req.text()); } catch { return new Response('Bad request', { status: 400 }); }
  try {
    if (typeof u.update_id === 'number' && !(await deps.seen(u.update_id))) return new Response('ok', { status: 200 });
    await handleUpdate(u, deps);
  } catch (e) { deps.log('tg-webhook update failed: ' + (e instanceof Error ? e.message : String(e)).split(secret).join('***')); }
  return new Response('ok', { status: 200 });
}

async function handleUpdate(u: Update, deps: WebhookDeps): Promise<void> {
  // the bot was removed from a group
  if (u.my_chat_member && isGroup(u.my_chat_member.chat) && ['left', 'kicked'].includes(u.my_chat_member.new_chat_member?.status ?? '')) {
    await deps.groupLeft(String(u.my_chat_member.chat?.id)); return;
  }
  const m = u.message;
  if (m?.migrate_to_chat_id && m.chat?.id) { await deps.groupMoved(String(m.chat.id), String(m.migrate_to_chat_id)); return; }
  if (m?.text && m.chat?.id && m.from?.id) {
    const text = m.text.trim();
    if (m.chat.type === 'private') {
      const code = /^(?:\/(?:start|link)(?:@\w+)?\s+)?([0-9]{6})$/.exec(text)?.[1];
      if (!code) {
        if (/^\/start\b/.test(text)) await deps.send(String(m.chat.id), { text: 'สวัสดีครับ ส่งรหัส 6 หลักจากหน้า Settings → Telegram ของหลังบ้าน เพื่อเชื่อมบัญชีของคุณ' });
        return;
      }
      const r = await deps.redeem(String(m.from.id), nameOf(m.from), code, null);
      await deps.send(String(m.chat.id), { text: r.result === 'linked' ? `✅ เชื่อมบัญชีเรียบร้อย: <b>${esc(r.name ?? '')}</b>\nกดรับออเดอร์จากการ์ดในกลุ่มได้แล้ว` : codeError(r.result) });
    } else if (isGroup(m.chat)) {
      const code = /^\/bind(?:@\w+)?\s+([0-9]{6})$/.exec(text)?.[1];
      if (!code) return;                                                         // ordinary chat in the group
      const r = await deps.redeem(String(m.from.id), m.chat.title ?? null, code, String(m.chat.id));
      await deps.send(String(m.chat.id), { text: r.result === 'group_bound' ? '✅ <b>ผูกกลุ่มนี้เรียบร้อย</b>\nออเดอร์ใหม่จะแจ้งในกลุ่มนี้' : codeError(r.result) });
    }
    return;
  }

  const q = u.callback_query;
  if (!q?.id) return;
  const chat = q.message?.chat; const msgId = q.message?.message_id;
  const group = await deps.boundGroup();
  if (!chat?.id || (isGroup(chat) ? String(chat.id) !== group || !group : chat.type !== 'private')) { await deps.answer(q.id, 'การ์ดนี้ใช้ไม่ได้ในแชทนี้'); return; }
  const p = parseCallback(q.data ?? '');
  if (!p || !q.from?.id) { await deps.answer(q.id, 'การ์ดนี้ใช้ไม่ได้แล้ว เปิดออเดอร์ในเว็บ'); return; }
  let r: ActResult;
  try { r = await deps.act({ tgUser: String(q.from.id), action: p.a, card: p.c, reason: p.r ?? null }); }
  catch (e) { deps.log('tg_act failed: ' + (e instanceof Error ? e.message : String(e))); await deps.answer(q.id, ERROR_TEXT, true); return; }
  const where = String(chat.id);
  if (r.result === 'ask_quick') { await deps.answer(q.id, 'ยืนยันยอดก่อนอนุมัติ'); await deps.send(where, quickAsk(r, p.c), msgId); return; }
  if (r.result === 'ask_reason') {
    const order = await deps.cardOrder(p.c);
    await deps.answer(q.id, 'เลือกเหตุผล');
    await deps.send(where, reasons(r.reasons, p.c, order ? orderUrl({ app_url: await deps.appUrl(), order_id: order }) : await deps.appUrl()), msgId);
    return;
  }
  const said = sayResult(r);
  if (r.result === 'done' || r.result === 'already_done') {
    await deps.answer(q.id, said);
    if (msgId) await deps.clearButtons(where, msgId).catch(() => undefined);    // this card (or the confirm / reasons message) has nothing left to press
    if (r.result === 'done') await deps.send(where, { text: esc(said) }, msgId);              // sent as HTML: a name with < or & must not break it
    return;
  }
  await deps.answer(q.id, said, true);                                            // not linked, not allowed, refused: a pop-up only the tapper sees
}

function codeError(result: string): string {
  return result === 'rate_limited' ? 'ใส่รหัสผิดหลายครั้ง ลองใหม่ใน 1 ชั่วโมง' : 'รหัสไม่ถูกต้องหรือหมดอายุ สร้างรหัสใหม่ในหน้า Settings';
}
