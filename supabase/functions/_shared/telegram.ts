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
/** photo: an https picture shown above the text (the text becomes its caption, at most 1024 characters); without one, or when Telegram refuses it, a text message is sent. */
export type TgMessage = { text: string; reply_markup?: Keyboard; photo?: string | null };
/** A Telegram URL button only takes http(s) links; the LINE "open in the phone's browser" marker is not needed here. */
export const web = (u: string | null): string | null =>
  (u && /^https:\/\//.test(u) ? u.replace(/([?&])openExternalBrowser=1&/, '$1').replace(/[?&]openExternalBrowser=1(?=#|$)/, '') : null);

function dayTime(iso: string): string {
  const d = new Date(iso);
  return `${new Intl.DateTimeFormat('th-TH', { timeZone: 'Asia/Bangkok', day: 'numeric', month: 'short' }).format(d)} ${hhmm(iso)}`;
}
const STATUS: Record<string, string> = { new: '🟡 <b>รอยืนยัน</b>', confirmed: '🟢 <b>รับแล้ว</b>', cancelled: '🔴 <b>ยกเลิก</b>', returned: '🔴 <b>ยกเลิก</b>' };
const statusText = (s: string) => STATUS[s] ?? '🟢 <b>รับแล้ว</b>';
function paymentLine(p: CardData['payment']): string {
  const slip = p.has_slip ? '✅ แนบสลิปแล้ว' : '⏳ ยังไม่มีสลิป';
  if (p.method === 'wallet') return '👛 ชำระด้วยกระเป๋าเงิน';
  if (p.method === 'qr') return `📱 QR พร้อมเพย์ · ${slip}`;
  if (p.method === 'unpaid') return '⏳ ยังไม่ชำระ';
  return [`🏦 โอน${p.bank ? ` ${esc(p.bank)}` : ''}`, slip, p.transfer_at ? `โอน ${hhmm(p.transfer_at)}` : ''].filter(Boolean).join(' · ');
}
/** The first item picture Telegram can fetch (an https link). */
const firstPicture = (d: CardData): string | null => d.items.find((it) => typeof it.image === 'string' && /^https:\/\//.test(it.image))?.image ?? null;
/** Telegram counts a caption without its HTML tags; this is that length (good enough for the 1024 limit). */
export const visibleLength = (html: string) => html.replace(/<[^>]+>/g, '').replace(/&(amp|lt|gt|quot);/g, '_').length;
export const CAPTION_MAX = 1024;

/** The order card: a picture of the first item (when there is one) with the order as its caption, sections for the customer, the items (in a quote block),
 *  the money; the action buttons in pairs while the order is new (quick approve only when the database allows it), then the links. */
export function orderCard(d: CardData, event: 'order_new' | 'slip_new', cardId: string): TgMessage {
  const pre = d.order_type === 'preorder' && !!d.pickup_at;
  const title = event === 'slip_new' ? '🧾 สลิปใหม่' : pre ? '📅 พรีออเดอร์ใหม่' : '🛒 ออเดอร์ใหม่';
  const pin = d.fulfilment === 'delivery' && d.delivery && typeof d.delivery === 'object' ? d.delivery : null;
  const maps = pin ? web(mapLink(pin.maps_url)) : null;
  const route = pin ? web(mapLink(pin.directions_url)) : null;
  const other = pin && (pin.recipient_name.trim() !== d.customer_name.trim() || pin.recipient_phone.replace(/\D/g, '') !== d.phone.replace(/\D/g, ''));
  const how = pre ? `📅 รับที่ร้าน · นัดรับ <b>${esc(dayTime(d.pickup_at as string))} น.</b>`
    : d.fulfilment === 'pickup' ? '🏪 รับที่ร้าน'
    : `🚚 จัดส่ง${pin && (maps || route) ? ` · ${esc(pinLine(pin).replace(/^ปักหมุดแล้ว · /, ''))}` : ''}`;
  const itemLines = [...d.items.map((it) => `${it.qty}× ${esc(it.name)}  <b>${esc(money(it.price * it.qty))}</b>`), ...(d.more_count > 0 ? [`<i>+ อีก ${d.more_count} รายการ</i>`] : [])];
  const head = [
    `<b>${title}</b>  <code>${esc(d.order_no)}</code>`,
    `${statusText(d.status)}  ·  ${esc(dayTime(d.created_at))}`,
    '',
    `👤 <b>${esc(d.customer_name)}</b>   📞 ${esc(d.phone)}`,
    how,
    ...(pin && other ? [`📍 ผู้รับ: ${esc(pin.recipient_name)} · ${esc(pin.recipient_phone)}`] : []),
    '',
    '<b>รายการสินค้า</b>',
  ];
  const tail = ['', `💰 <b>ยอดรวม ${esc(money(d.total))}</b>  ·  ${d.item_count} ชิ้น`, paymentLine(d.payment)];
  let text = [...head, `<blockquote>${itemLines.join('\n')}</blockquote>`, ...tail].join('\n');
  const photo = firstPicture(d);
  if (photo && visibleLength(text) > CAPTION_MAX) {                                   // a long order as a caption: keep the first items, count the rest
    const keep = d.items.slice(0, 3).map((it) => `${it.qty}× ${esc(it.name.slice(0, 60))}  <b>${esc(money(it.price * it.qty))}</b>`);
    const rest = d.item_count > 0 ? d.items.length - keep.length + d.more_count : 0;
    text = [...head, `<blockquote>${[...keep, ...(rest > 0 ? [`<i>+ อีก ${rest} รายการ</i>`] : [])].join('\n')}</blockquote>`, ...tail].join('\n');
  }
  const rows: Button[][] = [];
  if (d.status === 'new') {
    rows.push([{ text: '✅ รับออเดอร์', callback_data: encodeCallback({ a: 'accept', c: cardId }) }, { text: '❌ ปฏิเสธ', callback_data: encodeCallback({ a: 'reject_ask', c: cardId }) }]);
    if (d.quick?.ok) rows.push([{ text: '💸 รับ + อนุมัติเงิน', callback_data: encodeCallback({ a: 'quick_ask', c: cardId }) }]);
  }
  const links: Button[] = [{ text: '📋 รายละเอียด', url: web(orderUrl(d)) as string }];
  if (d.payment.has_slip && d.payment.evidence_id) links.push({ text: '🧾 ตรวจสลิป', url: web(slipUrl(d.app_url, d.payment.evidence_id)) as string });
  rows.push(links.filter((b) => b.url));
  const map: Button[] = [...(maps ? [{ text: '🗺 แผนที่', url: maps }] : []), ...(route ? [{ text: '🚗 เส้นทาง', url: route }] : [])];
  if (map.length) rows.push(map);
  return { text, reply_markup: { inline_keyboard: rows }, photo: photo && visibleLength(text) <= CAPTION_MAX ? photo : null };
}

export function followUp(p: { order_no: string; status: string; by: string; at: string; reason?: string | null; via?: string | null }): TgMessage {
  const cancelled = p.status === 'cancelled' || p.status === 'returned';
  const via = p.via === 'line' ? ' · ผ่าน LINE' : p.via === 'web' ? ' · ผ่านเว็บ' : '';
  return { text: [
    `${cancelled ? '❌ <b>ยกเลิกออเดอร์</b>' : '✅ <b>รับออเดอร์แล้ว</b>'}  <code>${esc(p.order_no)}</code>`,
    `👤 ${esc(p.by)} · ${hhmm(p.at)} น.${via}`,
    ...(cancelled && p.reason ? [`📝 เหตุผล: ${esc(p.reason)}`] : []),
  ].join('\n') };
}

export function quickAsk(r: Extract<ActResult, { result: 'ask_quick' }>, card: string): TgMessage {
  return {
    text: [`💸 <b>ยืนยันอนุมัติเงิน</b>  <code>${esc(r.order_no)}</code>`, '', `💰 <b>${esc(money(r.amount))}</b>`, `🏦 โอนเข้า ${esc(r.bank ?? '-')} · ${esc(dayTime(r.transfer_at))} น.`, '',
      '<i>เงินเข้าบัญชีจริงเมื่อกด Post ตอนสิ้นวันในเว็บ</i>'].join('\n'),
    reply_markup: { inline_keyboard: [[{ text: '✅ ยืนยันอนุมัติ', callback_data: encodeCallback({ a: 'quick_confirm', c: card }) }]] },
  };
}
export function reasons(list: string[], card: string, orderLink: string): TgMessage {
  return {
    text: '❌ <b>เลือกเหตุผลที่ปฏิเสธ</b>\n<i>ออเดอร์จะถูกยกเลิก และเหตุผลจะถูกบันทึกในประวัติ</i>',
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
    text: [`⚠️ <b>${ISSUE[s('kind')] ?? 'มีปัญหาเรื่องการชำระเงิน'}</b>  <code>${esc(s('order_no'))}</code>`, ...(s('reason') ? [`📝 ${esc(s('reason'))}`] : [])].join('\n'),
    ...(card && web(orderUrl(card)) ? { reply_markup: { inline_keyboard: [[{ text: '📋 ดูออเดอร์', url: web(orderUrl(card)) as string }]] } } : {}),
  };
}
export function preorderText(p: Record<string, unknown>, card: CardData | null): TgMessage | null {
  const text = typeof p.text === 'string' ? p.text : '';
  if (!text) return null;
  const no = typeof p.order_no === 'string' ? `  <code>${esc(p.order_no)}</code>` : '';
  return { text: `📅 <b>พรีออเดอร์</b>${no}\n${esc(text)}`, ...(card && web(preorderUrl(card)) ? { reply_markup: { inline_keyboard: [[{ text: '📋 ดูพรีออเดอร์', url: web(preorderUrl(card)) as string }]] } } : {}) };
}

/** A scheduled report (migration 20261209100000): the database wrote the whole message (report_text); its first line, the report's name, is made bold.
 *  Telegram takes at most 4,096 characters. Nothing to send without a text. */
export function reportText(p: Record<string, unknown>): TgMessage | null {
  const text = typeof p.text === 'string' ? p.text.trim() : '';
  if (!text) return null;
  const [first, ...rest] = text.split('\n');
  return { text: (`<b>${esc(first)}</b>` + (rest.length ? '\n' + esc(rest.join('\n')) : '')).slice(0, 4096) };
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
  /** sendPhoto with the picture's bytes (multipart). null = the picture could not be downloaded (then the card goes as text). At most 5 MB. */
  async function upload(url: string, common: Record<string, unknown>, caption: string): Promise<TgResult | null> {
    let blob: Blob;
    try {
      const pic = await fetchFn(url, { signal: AbortSignal.timeout(timeoutMs) });
      if (!pic.ok) return null;
      blob = await pic.blob();
      if (blob.size === 0 || blob.size > 5 * 1024 * 1024) return null;
    } catch { return null; }
    const form = new FormData();
    for (const [k, v] of Object.entries(common)) form.append(k, typeof v === 'string' ? v : JSON.stringify(v));
    form.append('caption', caption);
    form.append('photo', blob, `picture.${(blob.type.split('/')[1] || 'jpg').replace(/[^a-z0-9]/gi, '')}`);
    try {
      const res = await fetchFn(`${API}/bot${token}/sendPhoto`, { method: 'POST', body: form, signal: AbortSignal.timeout(timeoutMs) });
      const json = (await res.json().catch(() => null)) as { ok?: boolean; result?: Record<string, unknown>; description?: string } | null;
      if (res.ok && json?.ok) return { ok: true, status: res.status, error: null, result: json.result ?? null };
      return { ok: false, status: res.status, error: redact(`HTTP ${res.status}: ${json?.description ?? 'error'}`, [token]) };
    } catch (e) {
      const m = redact(e instanceof Error ? `${e.name}: ${e.message}` : String(e), [token]);
      return { ok: false, status: beforeSending(m) ? 0 : -1, error: m };
    }
  }
  return {
    call,
    /** A card with a picture goes as a photo with the text as its caption. When Telegram refuses the picture (400: a format or a link it cannot read) the same card
     *  is sent at once as text, so it never goes missing; a lost answer (uncertain) is NOT followed by a text copy (the photo may have arrived). */
    async send(chat: string, m: TgMessage, replyTo?: number): Promise<TgResult> {
      const common = { chat_id: chat, parse_mode: 'HTML', ...(m.reply_markup ? { reply_markup: m.reply_markup } : {}),
        ...(replyTo ? { reply_parameters: { message_id: replyTo, allow_sending_without_reply: true } } : {}) };
      if (m.photo && /^https:\/\//.test(m.photo)) {
        const r = await call('sendPhoto', { ...common, photo: m.photo, caption: m.text });   // 1. Telegram fetches the picture itself
        if (r.ok || r.status !== 400) return r;
        const up = await upload(m.photo, common, m.text);                                    // 2. it could not (a WebP link, say): send the file itself
        if (up && (up.ok || up.status !== 400)) return up;
      }
      return call('sendMessage', { ...common, text: m.text, link_preview_options: { is_disabled: true } });
    },
    clearButtons: (chat: string, messageId: number) => call('editMessageReplyMarkup', { chat_id: chat, message_id: messageId, reply_markup: { inline_keyboard: [] } }),
    answer: (callbackId: string, text: string, alert = false) => call('answerCallbackQuery', { callback_query_id: callbackId, text: text.slice(0, 190), show_alert: alert }),
    getMe: () => call('getMe', {}),
    setWebhook: (url: string, secret: string) => call('setWebhook', { url, secret_token: secret, allowed_updates: ['message', 'callback_query', 'my_chat_member'], max_connections: 10 }),
    webhookInfo: () => call('getWebhookInfo', {}),
  };
}
export type TelegramClient = ReturnType<typeof telegramClient>;
