// Telegram Bot API client and the Telegram messages of the order notifications (the same content as the LINE cards in lineCards.ts, as HTML text with
// inline buttons). Pure functions except telegramClient; unit-tested in tests/unit/telegram.test.ts.
// Buttons carry callback data "<op>:<card id without dashes>[:<reason>]" (Telegram allows 64 bytes); the database finds the order from the card (tg_act).
import { hhmm, mapLink, money, orderUrl, pinLine, preorderUrl, resultText, slipUrl, type ActResult, type CardData } from './lineCards.ts';

const API = 'https://api.telegram.org';
export type Action = 'accept' | 'quick_ask' | 'quick_confirm' | 'reject_ask' | 'reject';
const OPS: Record<Action, string> = { accept: 'a', quick_ask: 'q', quick_confirm: 'Q', reject_ask: 'j', reject: 'r' };
const ACTIONS: Record<string, Action> = Object.fromEntries(Object.entries(OPS).map(([k, v]) => [v, k as Action]));

export type Callback = { a: Action; c: string; r?: number };
export function encodeCallback(p: Callback): string {
  const hex = p.c.replace(/-/g, '').toLowerCase();
  return `${OPS[p.a]}:${hex}${p.a === 'reject' && p.r !== undefined ? `:${p.r}` : ''}`;
}
export function parseCallback(data: string): Callback | null {
  const m = /^([aqQjr]):([0-9a-f]{32})(?::([0-9]{1,2}))?$/.exec(data ?? '');
  if (!m) return null;
  const a = ACTIONS[m[1]];
  const c = `${m[2].slice(0, 8)}-${m[2].slice(8, 12)}-${m[2].slice(12, 16)}-${m[2].slice(16, 20)}-${m[2].slice(20)}`;
  if (a === 'reject') { if (m[3] === undefined) return null; return { a, c, r: Number(m[3]) }; }
  if (m[3] !== undefined) return null;
  return { a, c };
}

export const esc = (s: unknown) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
type Button = { text: string; callback_data?: string; url?: string };
export type Keyboard = { inline_keyboard: Button[][] };
export type TgMessage = { text: string; reply_markup?: Keyboard };
/** A Telegram URL button only takes http(s) links; the LINE "open in the phone's browser" marker is not needed here. */
export const web = (u: string | null): string | null =>
  (u && /^https:\/\//.test(u) ? u.replace(/([?&])openExternalBrowser=1&/, '$1').replace(/[?&]openExternalBrowser=1(?=#|$)/, '') : null);

function dayTime(iso: string): string {
  const d = new Date(iso);
  return `${new Intl.DateTimeFormat('th-TH', { timeZone: 'Asia/Bangkok', day: 'numeric', month: 'short' }).format(d)} ${hhmm(iso)}`;
}
function statusText(s: string): string { return s === 'new' ? '🟡 รอยืนยัน' : s === 'cancelled' || s === 'returned' ? '🔴 ยกเลิก' : '🟢 รับแล้ว'; }
function paymentLine(p: CardData['payment']): string {
  if (p.method === 'wallet') return 'ชำระด้วยกระเป๋าเงิน';
  if (p.method === 'qr') return `QR พร้อมเพย์ · ${p.has_slip ? 'แนบสลิปแล้ว' : 'ยังไม่มีสลิป'}`;
  if (p.method === 'unpaid') return 'ยังไม่ชำระ';
  return [`โอน${p.bank ? ` ${p.bank}` : ''}`, p.has_slip ? 'แนบสลิปแล้ว' : 'ยังไม่มีสลิป', p.transfer_at ? `เวลาโอน ${hhmm(p.transfer_at)}` : ''].filter(Boolean).join(' · ');
}

/** The order card: what the LINE card shows, the action buttons while the order is new (quick approve only when allowed), links. */
export function orderCard(d: CardData, event: 'order_new' | 'slip_new', cardId: string): TgMessage {
  const pre = d.order_type === 'preorder' && !!d.pickup_at;
  const title = event === 'slip_new' ? '🧾 สลิปใหม่' : pre ? '📅 พรีออเดอร์ใหม่' : '🛒 ออเดอร์ใหม่';
  const pin = d.fulfilment === 'delivery' && d.delivery && typeof d.delivery === 'object' ? d.delivery : null;
  const maps = pin ? web(mapLink(pin.maps_url)) : null;
  const route = pin ? web(mapLink(pin.directions_url)) : null;
  const other = pin && (pin.recipient_name.trim() !== d.customer_name.trim() || pin.recipient_phone.replace(/\D/g, '') !== d.phone.replace(/\D/g, ''));
  const lines = [
    `<b>${title}</b>  <b>${esc(d.order_no)}</b>`,
    `สถานะ: ${statusText(d.status)}`,
    `ลูกค้า: ${esc(d.customer_name)} · ${esc(d.phone)}`,
    `วันที่: ${esc(dayTime(d.created_at))}`,
    `รับสินค้า: ${pre ? 'พรีออเดอร์ · รับที่ร้าน' : d.fulfilment === 'pickup' ? 'รับที่ร้าน' : 'จัดส่ง'}`,
    ...(pre ? [`นัดรับ: <b>${esc(dayTime(d.pickup_at as string))} น.</b>`] : []),
    ...(pin && (maps || route) ? [`จุดส่ง: ${esc(pinLine(pin))}`] : []),
    ...(pin && other ? [`ผู้รับ: ${esc(pin.recipient_name)} · ${esc(pin.recipient_phone)}`] : []),
    '',
    ...d.items.map((it) => `• ${esc(it.name)} × ${it.qty}  ${esc(money(it.price))}`),
    ...(d.more_count > 0 ? [`+ อีก ${d.more_count} รายการ`] : []),
    '',
    `จำนวน: ${d.item_count} ชิ้น`,
    `ยอดรวม: <b>${esc(money(d.total))}</b>`,
    `ชำระ: ${esc(paymentLine(d.payment))}`,
  ];
  const rows: Button[][] = [];
  if (d.status === 'new') {
    rows.push([{ text: '✅ รับออเดอร์', callback_data: encodeCallback({ a: 'accept', c: cardId }) }]);
    if (d.quick?.ok) rows.push([{ text: '💸 รับ + อนุมัติเงิน', callback_data: encodeCallback({ a: 'quick_ask', c: cardId }) }]);
    rows.push([{ text: '❌ ปฏิเสธ', callback_data: encodeCallback({ a: 'reject_ask', c: cardId }) }]);
  }
  const links: Button[] = [{ text: 'ดูรายละเอียด', url: web(orderUrl(d)) as string }];
  if (d.payment.has_slip && d.payment.evidence_id) links.push({ text: 'ตรวจสลิป', url: web(slipUrl(d.app_url, d.payment.evidence_id)) as string });
  rows.push(links.filter((b) => b.url));
  const map: Button[] = [...(maps ? [{ text: '🗺 ดูแผนที่', url: maps }] : []), ...(route ? [{ text: '🚗 เส้นทางจากร้าน', url: route }] : [])];
  if (map.length) rows.push(map);
  return { text: lines.join('\n'), reply_markup: { inline_keyboard: rows } };
}

export function followUp(p: { order_no: string; status: string; by: string; at: string; reason?: string | null; via?: string | null }): TgMessage {
  const cancelled = p.status === 'cancelled' || p.status === 'returned';
  const via = p.via === 'line' ? ' (ทาง LINE)' : p.via === 'web' ? ' (ทางเว็บ)' : '';
  const head = cancelled ? `❌ ${esc(p.order_no)} ยกเลิกโดย ${esc(p.by)} · ${hhmm(p.at)}${via}` : `✅ ${esc(p.order_no)} รับแล้วโดย ${esc(p.by)} · ${hhmm(p.at)}${via}`;
  return { text: `<b>${head}</b>${cancelled && p.reason ? `\nเหตุผล: ${esc(p.reason)}` : ''}` };
}

export function quickAsk(r: Extract<ActResult, { result: 'ask_quick' }>, card: string): TgMessage {
  return {
    text: `<b>ยืนยันอนุมัติเงิน ${esc(r.order_no)}</b>\nอนุมัติ ${esc(money(r.amount))} · โอนเข้า ${esc(r.bank ?? '-')} · ${esc(dayTime(r.transfer_at))} ?\n<i>เงินจะเข้าบัญชีจริงเมื่อกด Post ตอนสิ้นวันในเว็บ</i>`,
    reply_markup: { inline_keyboard: [[{ text: '✅ ยืนยันอนุมัติ', callback_data: encodeCallback({ a: 'quick_confirm', c: card }) }]] },
  };
}
export function reasons(list: string[], card: string, orderLink: string): TgMessage {
  return {
    text: '<b>เลือกเหตุผลที่ปฏิเสธ</b>',
    reply_markup: { inline_keyboard: [...list.slice(0, 10).map((r, i) => [{ text: r.slice(0, 40), callback_data: encodeCallback({ a: 'reject', c: card, r: i }) }]),
      ...(web(orderLink) ? [[{ text: 'อื่น ๆ (เปิดในเว็บ)', url: web(orderLink) as string }]] : [])] },
  };
}
/** The sentence after a tap: the LINE sentence, saying Telegram where it names the chat. */
export const sayResult = (r: ActResult): string => resultText(r).replace(/LINE/g, 'Telegram');

const ISSUE: Record<string, string> = { rejected: 'สลิปถูกปฏิเสธ', more_evidence: 'ขอหลักฐานการโอนเพิ่ม', ai: 'ผลตรวจสลิปอัตโนมัติไม่ผ่าน' };
export function paymentIssue(p: Record<string, unknown>, card: CardData | null): TgMessage {
  const s = (k: string) => (typeof p[k] === 'string' ? (p[k] as string) : '');
  return {
    text: `⚠️ <b>${esc(s('order_no'))}</b>: ${ISSUE[s('kind')] ?? 'มีปัญหาเรื่องการชำระเงิน'}${s('reason') ? ` (${esc(s('reason'))})` : ''}`,
    ...(card && web(orderUrl(card)) ? { reply_markup: { inline_keyboard: [[{ text: 'ดูออเดอร์', url: web(orderUrl(card)) as string }]] } } : {}),
  };
}
export function preorderText(p: Record<string, unknown>, card: CardData | null): TgMessage | null {
  const text = typeof p.text === 'string' ? p.text : '';
  if (!text) return null;
  return { text: esc(text), ...(card && web(preorderUrl(card)) ? { reply_markup: { inline_keyboard: [[{ text: 'ดูพรีออเดอร์', url: web(preorderUrl(card)) as string }]] } } : {}) };
}

// ------------------------------------------------------------------------------------------------ the HTTP client
export type TgResult = { ok: boolean; status: number; error: string | null; result?: Record<string, unknown> | boolean | null };
/** Telegram's answer -> what the outbox does with the row.
 *  retry     = certainly NOT delivered (no connection was made: status 0; Telegram said "too many requests": 429): send again as usual.
 *  uncertain = MAYBE delivered (the answer was lost: status -1 = timeout / connection cut after the request went out; 5xx): send again, marked as a repeat.
 *  dead      = Telegram refused it for good (wrong token, the bot was removed, a bad message): never sent again by itself.
 *  Telegram has no idempotency key (LINE has X-Line-Retry-Key), so a repeat cannot be prevented, only announced; a repeated card is harmless (first tap wins). */
export function classify(status: number): 'sent' | 'retry' | 'uncertain' | 'dead' {
  if (status >= 200 && status < 300) return 'sent';
  if (status === 0 || status === 429) return 'retry';
  if (status === -1 || status >= 500) return 'uncertain';
  return 'dead';
}
/** Errors thrown by fetch BEFORE the request reached Telegram (nothing can have been delivered). */
export const beforeSending = (message: string) => /dns|resolve|lookup|refused|unreachable|connect(?:ion)? (?:error|failed)|tcp connect|certificate|tls handshake|network is unreachable/i.test(message);
/** The note on a message sent again after an uncertain attempt. */
export const REPEAT_NOTE = '🔁 ส่งอีกครั้ง: ถ้าเห็นข้อความนี้แล้วข้ามได้';
export const UNCERTAIN = 'UNCERTAIN';
export function redact(text: string, secrets: (string | undefined | null)[]): string {
  let out = text;
  for (const s of secrets) if (s && s.length >= 4) out = out.split(s).join('***');
  return out;
}
export function telegramClient(token: string, fetchFn: typeof fetch, timeoutMs = 15_000) {
  async function call(method: string, body: Record<string, unknown>): Promise<TgResult> {
    try {
      const res = await fetchFn(`${API}/bot${token}/${method}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(timeoutMs) });
      const json = (await res.json().catch(() => null)) as { ok?: boolean; result?: Record<string, unknown> | boolean; description?: string } | null;
      if (res.ok && json?.ok) return { ok: true, status: res.status, error: null, result: json.result ?? null };
      return { ok: false, status: res.status, error: redact(`HTTP ${res.status}: ${json?.description ?? 'error'}`, [token]) };
    } catch (e) {
      const m = redact(e instanceof Error ? `${e.name}: ${e.message}` : String(e), [token]);
      return { ok: false, status: beforeSending(m) ? 0 : -1, error: m };              // -1: the request may have reached Telegram (timeout, cut connection)
    }
  }
  return {
    call,
    send: (chat: string, m: TgMessage, replyTo?: number) => call('sendMessage', { chat_id: chat, text: m.text, parse_mode: 'HTML', disable_web_page_preview: true,
      ...(m.reply_markup ? { reply_markup: m.reply_markup } : {}), ...(replyTo ? { reply_parameters: { message_id: replyTo, allow_sending_without_reply: true } } : {}) }),
    clearButtons: (chat: string, messageId: number) => call('editMessageReplyMarkup', { chat_id: chat, message_id: messageId, reply_markup: { inline_keyboard: [] } }),
    answer: (callbackId: string, text: string, alert = false) => call('answerCallbackQuery', { callback_query_id: callbackId, text: text.slice(0, 190), show_alert: alert }),
    getMe: () => call('getMe', {}),
    setWebhook: (url: string, secret: string) => call('setWebhook', { url, secret_token: secret, allowed_updates: ['message', 'callback_query', 'my_chat_member'], max_connections: 10 }),
    webhookInfo: () => call('getWebhookInfo', {}),
  };
}
export type TelegramClient = ReturnType<typeof telegramClient>;
