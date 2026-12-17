// The Telegram Edge Functions with FAKES: the card text and buttons, callback data, the dispatcher (who may call it, sent / retry / dead, buttons taken away
// after a follow-up, redaction, Connect / Test), and the webhook (secret, dedupe, codes, group binding, taps and their answers).
import { describe, expect, it } from 'vitest';
import { encodeCallback, followUp, orderCard, parseCallback, reportText, sayResult, web } from '../../supabase/functions/_shared/telegram';
import type { CardData } from '../../supabase/functions/_shared/lineCards';
import { handleDispatch, type DispatchDeps, type OutboxRow } from '../../supabase/functions/tg-dispatch/handler';
import { handleWebhook, type WebhookDeps } from '../../supabase/functions/tg-webhook/handler';

const TOKEN = '123456789:AAHtest_token-0123456789abcdefghijklmn';
const DSECRET = 'd'.repeat(48), WSECRET = 'w'.repeat(48);
const ORDER = '11111111-2222-4333-8444-555555555555';
const CARD_ID = '66666666-7777-4888-9999-aaaaaaaaaaa1';
const GROUP = '-1001234567890';
const CARD: CardData = {
  order_id: ORDER, order_no: 'ORD-000031', customer_name: 'Somchai <script>', phone: '0812345678', created_at: '2026-12-03T07:05:00Z', item_count: 3,
  items: [{ name: 'Mango & Ice', qty: 2, price: 160, image: null }], more_count: 1, total: 480, fulfilment: 'pickup',
  payment: { method: 'transfer', bank: 'SCB', has_slip: true, transfer_at: '2026-12-03T07:02:00Z', evidence_id: '77777777-7777-4777-8777-777777777777' },
  status: 'new', quick: { ok: true, why: null }, app_url: 'https://tomcraft-grp.github.io/bizops-platform/',
};
type Btn = { text: string; callback_data?: string; url?: string };
const buttons = (m: { reply_markup?: { inline_keyboard: Btn[][] } }) => (m.reply_markup?.inline_keyboard ?? []).flat();

describe('callback data', () => {
  it('fits Telegram (64 bytes) and comes back the same', () => {
    for (const a of ['accept', 'quick_ask', 'quick_confirm', 'reject_ask'] as const) {
      const d = encodeCallback({ a, c: CARD_ID });
      expect(d.length).toBeLessThanOrEqual(64); expect(parseCallback(d)).toEqual({ a, c: CARD_ID });
    }
    expect(parseCallback(encodeCallback({ a: 'reject', c: CARD_ID, r: 3 }))).toEqual({ a: 'reject', c: CARD_ID, r: 3 });
  });
  it('anything else is refused', () => {
    for (const d of ['', 'a:123', 'x:' + 'a'.repeat(32), 'r:' + 'a'.repeat(32), 'a:' + 'a'.repeat(32) + ':1', 'a:' + 'A'.repeat(32)]) expect(parseCallback(d)).toBeNull();
  });
});

describe('the order card', () => {
  it('a tidy card: title + number, status + time, customer, how, the items in a quote block with line totals, the money; escaped', () => {
    const m = orderCard(CARD, 'order_new', CARD_ID);
    expect(m.text.split('\n').slice(0, 2)).toEqual(['<b>🛒 ออเดอร์ใหม่</b>  <code>ORD-000031</code>', '🟡 <b>รอยืนยัน</b>  ·  03/12/2026 14:05']);
    expect(m.text).toContain('👤 <b>Somchai &lt;script&gt;</b>   📞 0812345678'); expect(m.text).toContain('🏪 รับที่ร้าน');
    expect(m.text).toContain('<blockquote>2× Mango &amp; Ice  <b>฿320.00</b>\n<i>+ อีก 1 รายการ</i></blockquote>');
    expect(m.text).toContain('💰 <b>ยอดรวม ฿480.00</b>  ·  3 ชิ้น'); expect(m.text).toContain('🏦 โอน SCB · ✅ แนบสลิปแล้ว · โอน 14:02');
    expect(m.photo).toBeNull();                                                         // no item picture: a text message
  });
  it('the action buttons in pairs, quick approve on its own row, then the links', () => {
    const rows = orderCard(CARD, 'order_new', CARD_ID).reply_markup!.inline_keyboard.map((r) => r.map((b) => b.text));
    expect(rows).toEqual([['✅ รับออเดอร์', '❌ ปฏิเสธ'], ['💸 รับ + อนุมัติเงิน'], ['📋 รายละเอียด', '🧾 ตรวจสลิป']]);
    const b = buttons(orderCard(CARD, 'order_new', CARD_ID));
    expect(b.filter((x) => x.url).every((x) => x.url!.startsWith('https://') && !x.url!.includes('openExternalBrowser'))).toBe(true);
    expect(b.find((x) => x.text === '📋 รายละเอียด')!.url).toBe(`https://tomcraft-grp.github.io/bizops-platform/#/shop-admin?order=${ORDER}`);
  });
  it('a picture of the first item that has one goes on top (https only); a caption too long for Telegram trims the items', async () => {
    const pic = 'https://hlvravynjalculvplrxc.supabase.co/storage/v1/object/public/shop-products/FG-000001/a.webp';
    const withPic = { ...CARD, items: [{ ...CARD.items[0], image: 'http://insecure/x.png' }, { name: 'Lime', qty: 1, price: 160, image: pic }] };
    expect(orderCard(withPic, 'order_new', CARD_ID).photo).toBe(pic);
    const { visibleLength, CAPTION_MAX } = await import('../../supabase/functions/_shared/telegram');
    const many = { ...withPic, items: Array.from({ length: 12 }, (_, i) => ({ name: 'น้ำยา '.repeat(12) + i, qty: 1, price: 100, image: pic })), item_count: 12, more_count: 0 };
    const m = orderCard(many, 'order_new', CARD_ID);
    expect(m.photo).toBe(pic); expect(visibleLength(m.text)).toBeLessThanOrEqual(CAPTION_MAX); expect(m.text).toContain('+ อีก 9 รายการ');
  });
  it('a photo card: Telegram fetches the link; if it cannot, the picture is uploaded; if that fails too, text. Never a second copy after a lost answer', async () => {
    const { telegramClient } = await import('../../supabase/functions/_shared/telegram');
    const calls: string[] = [];
    // byLink / byUpload: the answer of sendPhoto with a link / with the file
    const mk = (byLink: number, byUpload = 400, pictureOk = true) => telegramClient(TOKEN, (async (url: string, init?: RequestInit) => {
      if (url.startsWith('https://a.b/')) { calls.push('download'); return pictureOk ? new Response(new Blob(['RIFF....WEBP'], { type: 'image/webp' }), { status: 200 }) : new Response('no', { status: 404 }); }
      const method = url.split('/').pop()!; const multipart = init?.body instanceof FormData; calls.push(multipart ? 'sendPhoto(file)' : method);
      const st = method === 'sendPhoto' ? (multipart ? byUpload : byLink) : 200;
      return new Response(JSON.stringify(st === 200 ? { ok: true, result: { message_id: method === 'sendMessage' ? 10 : 9 } } : { ok: false, description: 'Bad Request: wrong type of the web page content' }), { status: st });
    }) as unknown as typeof fetch);
    const card = { text: 'x', photo: 'https://a.b/p.webp' };
    expect((await mk(200).send('-1', card)).result).toEqual({ message_id: 9 }); expect(calls).toEqual(['sendPhoto']);
    calls.length = 0; expect((await mk(400, 200).send('-1', card)).result).toEqual({ message_id: 9 }); expect(calls).toEqual(['sendPhoto', 'download', 'sendPhoto(file)']);
    calls.length = 0; expect((await mk(400, 400).send('-1', card)).result).toEqual({ message_id: 10 }); expect(calls).toEqual(['sendPhoto', 'download', 'sendPhoto(file)', 'sendMessage']);
    calls.length = 0; expect((await mk(400, 400, false).send('-1', card)).result).toEqual({ message_id: 10 }); expect(calls).toEqual(['sendPhoto', 'download', 'sendMessage']);
    calls.length = 0; expect((await mk(502).send('-1', card)).ok).toBe(false); expect(calls).toEqual(['sendPhoto']);
    calls.length = 0; expect((await mk(400, 502).send('-1', card)).ok).toBe(false); expect(calls).toEqual(['sendPhoto', 'download', 'sendPhoto(file)']);
  });
  it('no quick approve when the database says no; no action buttons once decided; a slip card says so', () => {
    expect(buttons(orderCard({ ...CARD, quick: { ok: false, why: 'OVER_CAP' } }, 'order_new', CARD_ID)).map((x) => x.text)).not.toContain('💸 รับ + อนุมัติเงิน');
    const done = orderCard({ ...CARD, status: 'confirmed' }, 'order_new', CARD_ID);
    expect(buttons(done).some((x) => x.callback_data)).toBe(false); expect(done.text).toContain('รับแล้ว');
    expect(orderCard(CARD, 'slip_new', CARD_ID).text).toContain('สลิปใหม่');
  });
  it('a pinned delivery gets the map buttons (Google Maps links only)', () => {
    const d = { ...CARD, fulfilment: 'delivery' as const, delivery: { maps_url: 'https://www.google.com/maps/search/?api=1&query=13,100', directions_url: 'https://evil.example/x', straight_m: 4800, route_m: null, route_s: null, recipient_name: 'Somchai <script>', recipient_phone: '0812345678' } };
    const b = buttons(orderCard(d, 'order_new', CARD_ID));
    expect(b.find((x) => x.text.includes('แผนที่'))!.url).toBe('https://www.google.com/maps/search/?api=1&query=13,100');
    expect(b.some((x) => x.text.includes('เส้นทาง'))).toBe(false);
    expect(orderCard(d, 'order_new', CARD_ID).text).toContain('🚚 จัดส่ง · เส้นตรง 4.8 กม.');
  });
  it('a follow-up says who and through which chat', () => {
    expect(followUp({ order_no: 'ORD-1', status: 'confirmed', by: 'Adm', at: '2026-12-03T07:05:00Z', via: 'line' }).text).toBe('✅ <b>รับออเดอร์แล้ว</b>  <code>ORD-1</code>\n👤 Adm · 14:05 น. · ผ่าน LINE');
    expect(followUp({ order_no: 'ORD-1', status: 'cancelled', by: 'Adm', at: '2026-12-03T07:05:00Z', reason: 'สินค้าหมด', via: 'web' }).text).toContain('📝 เหตุผล: สินค้าหมด');
  });
  it('the sentences after a tap name Telegram, not LINE', () => { expect(sayResult({ result: 'not_linked' })).toBe('บัญชี Telegram นี้ยังไม่ได้เชื่อมกับระบบ'); });
  it('web() keeps https links and drops the LINE browser marker', () => {
    expect(web('https://a.b/?openExternalBrowser=1#/x')).toBe('https://a.b/#/x');
    expect(web('https://a.b/?q=1&openExternalBrowser=1')).toBe('https://a.b/?q=1');
    expect(web('tel:0812345678')).toBeNull();
  });
});

// ------------------------------------------------------------------------------------------------ dispatcher
const row = (id: string, over: Partial<OutboxRow> = {}): OutboxRow => ({ id, event: 'order_new', target_type: 'group', target_id: GROUP, attempts: 0, card: CARD, payload: {}, ...over });
function dfakes(rows: OutboxRow[], status = 200, over: Partial<DispatchDeps> = {}) {
  const sent: { chat: string; text: string }[] = []; const done: unknown[][] = []; const cleared: [string, number][] = []; let claimed = false;
  const deps: DispatchDeps = {
    secrets: async () => ({ token: TOKEN, dispatch: DSECRET, webhook: WSECRET }),
    claim: async () => { if (claimed) return []; claimed = true; return rows; },
    complete: async (...a) => { done.push(a); },
    send: async (chat, m) => { sent.push({ chat, text: m.text }); return status === 200 ? { ok: true, status, error: null, result: { message_id: 500 + sent.length } } : { ok: false, status, error: status <= 0 ? `TimeoutError: bot${TOKEN} timed out` : `HTTP ${status}: bot${TOKEN} failed` }; },
    clearButtons: async (chat, id) => { cleared.push([chat, id]); return { ok: true, status: 200, error: null }; },
    getMe: async () => ({ ok: true, status: 200, error: null, result: { first_name: 'Tom Orders', username: 'tom_orders_bot' } }),
    setWebhook: async () => ({ ok: true, status: 200, error: null, result: true }),
    webhookInfo: async () => ({ ok: true, status: 200, error: null, result: { url: 'https://x/tg-webhook', pending_update_count: 0 } }),
    noteBot: async () => undefined,
    isSuperAdmin: async (jwt) => jwt === 'super-jwt',
    webhookUrl: 'https://x/tg-webhook',
    ...over,
  };
  return { deps, sent, done, cleared };
}
const drainReq = (h: Record<string, string> = { 'x-tg-dispatch-secret': DSECRET }, body = '{}') => new Request('https://x/tg-dispatch', { method: 'POST', body, headers: h });

describe('tg-dispatch', () => {
  it('wrong or missing secret: 401, nothing claimed or sent', async () => {
    const f = dfakes([row(CARD_ID)]);
    expect((await handleDispatch(drainReq({ 'x-tg-dispatch-secret': 'x' }), f.deps)).status).toBe(401);
    expect((await handleDispatch(drainReq({}), f.deps)).status).toBe(401);
    expect(f.sent).toHaveLength(0);
  });
  it('sends each card to its chat and records the Telegram message id', async () => {
    const f = dfakes([row(CARD_ID)]);
    expect(await (await handleDispatch(drainReq(), f.deps)).json()).toEqual({ sent: 1, retried: 0, dead: 0 });
    expect(f.sent[0].chat).toBe(GROUP); expect(f.done[0]).toEqual([CARD_ID, true, false, null, 501]);
  });
  it('429 / 5xx retry, 400 is final; the token never reaches the log', async () => {
    for (const [st, retry] of [[429, true], [502, true], [-1, true], [400, false]] as const) {
      const f = dfakes([row(CARD_ID)], st);
      await handleDispatch(drainReq(), f.deps);
      expect(f.done[0][1]).toBe(false); expect(f.done[0][2]).toBe(retry); expect(String(f.done[0][3])).not.toContain(TOKEN);
    }
  });
  it('a lost answer (timeout / cut connection / 5xx) is UNCERTAIN: retried, and the next attempt is marked as a repeat; 429 and "no connection" are retried unmarked', async () => {
    const f = dfakes([row(CARD_ID)], -1);
    await handleDispatch(drainReq(), f.deps);
    expect(f.done[0][1]).toBe(false); expect(f.done[0][2]).toBe(true); expect(String(f.done[0][3])).toMatch(/^UNCERTAIN: /);
    const g = dfakes([row(CARD_ID, { attempts: 1, last_error: String(f.done[0][3]) })]);
    await handleDispatch(drainReq(), g.deps);
    expect(g.sent[0].text).toContain('🔁 ส่งอีกครั้ง');
    const h = dfakes([row(CARD_ID, { attempts: 1, last_error: 'HTTP 429: Too Many Requests' })]);
    await handleDispatch(drainReq(), h.deps);
    expect(h.sent[0].text).not.toContain('🔁');
    for (const st of [429, 0]) { const k = dfakes([row(CARD_ID)], st); await handleDispatch(drainReq(), k.deps); expect(String(k.done[0][3])).not.toMatch(/^UNCERTAIN/); }
    const x = dfakes([row(CARD_ID)], 503); await handleDispatch(drainReq(), x.deps); expect(String(x.done[0][3])).toMatch(/^UNCERTAIN/);
  });
  it('the client: an error before the request left = 0 (safe), a timeout = -1 (maybe delivered), with a time limit', async () => {
    const { telegramClient } = await import('../../supabase/functions/_shared/telegram');
    let signal: AbortSignal | undefined;
    const refused = telegramClient(TOKEN, (async () => { throw new TypeError('error sending request: tcp connect error: Connection refused'); }) as unknown as typeof fetch);
    const timeout = telegramClient(TOKEN, (async (_u: string, init: RequestInit) => { signal = init.signal ?? undefined; throw new DOMException('Signal timed out.', 'TimeoutError'); }) as unknown as typeof fetch);
    expect((await refused.getMe()).status).toBe(0);
    const t = await timeout.getMe();
    expect(t.status).toBe(-1); expect(signal).toBeDefined(); expect(String(t.error)).not.toContain(TOKEN);
  });
  it('a card whose order is gone is not sent (dead, NOTHING_TO_SEND)', async () => {
    const f = dfakes([row(CARD_ID, { card: null })]);
    await handleDispatch(drainReq(), f.deps);
    expect(f.sent).toHaveLength(0); expect(f.done[0]).toEqual([CARD_ID, false, false, 'NOTHING_TO_SEND', null]);
  });
  it('a follow-up takes the buttons off the cards of that order', async () => {
    const f = dfakes([row(CARD_ID, { event: 'order_status', card: null, payload: { order_no: 'ORD-1', status: 'confirmed', by: 'A', at: '2026-12-03T07:05:00Z', via: 'line' }, cards: [{ chat: GROUP, message_id: 77 }] })]);
    await handleDispatch(drainReq(), f.deps);
    expect(f.sent[0].text).toContain('รับออเดอร์แล้ว'); expect(f.sent[0].text).toContain('👤 A'); expect(f.cleared).toEqual([[GROUP, 77]]);
  });
  it('Connect / Test only for a Super Admin; Connect sets the webhook with the Vault secret', async () => {
    const calls: [string, string][] = [];
    const f = dfakes([], 200, { setWebhook: async (url, secret) => { calls.push([url, secret]); return { ok: true, status: 200, error: null, result: true }; } });
    expect((await handleDispatch(drainReq({ Authorization: 'Bearer nope' }, '{"op":"setup"}'), f.deps)).status).toBe(403);
    const r = await (await handleDispatch(drainReq({ Authorization: 'Bearer super-jwt' }, '{"op":"setup"}'), f.deps)).json();
    expect(r).toMatchObject({ ok: true, username: 'tom_orders_bot' }); expect(calls).toEqual([['https://x/tg-webhook', WSECRET]]);
    expect(await (await handleDispatch(drainReq({ Authorization: 'Bearer super-jwt' }, '{"op":"test"}'), f.deps)).json()).toMatchObject({ ok: true, webhook_ok: true, pending: 0 });
  });
});

// ------------------------------------------------------------------------------------------------ webhook
function wfakes(over: Partial<WebhookDeps> = {}) {
  const sent: { chat: string; text: string; buttons: Btn[] }[] = []; const answers: [string, string, boolean][] = []; const cleared: [string, number][] = [];
  const acts: unknown[] = []; const redeemed: unknown[] = []; const seenIds = new Set<number>();
  const deps: WebhookDeps = {
    webhookSecret: async () => WSECRET,
    seen: async (id) => { if (seenIds.has(id)) return false; seenIds.add(id); return true; },
    boundGroup: async () => GROUP,
    appUrl: async () => 'https://tomcraft-grp.github.io/bizops-platform/',
    cardOrder: async () => ORDER,
    redeem: async (...a) => { redeemed.push(a); return a[3] ? { result: 'group_bound' } : { result: 'linked', name: 'Adm' }; },
    groupLeft: async () => undefined, groupMoved: async () => undefined,
    act: async (a) => { acts.push(a); return { result: 'done', action: 'accept', order_no: 'ORD-1', by: 'Adm', at: '2026-12-03T07:05:00Z' }; },
    send: async (chat, m) => { sent.push({ chat, text: m.text, buttons: buttons(m) }); return { ok: true, status: 200, error: null }; },
    answer: async (id, text, alert) => { answers.push([id, text, !!alert]); return { ok: true, status: 200, error: null }; },
    clearButtons: async (chat, id) => { cleared.push([chat, id]); return { ok: true, status: 200, error: null }; },
    log: () => undefined,
    ...over,
  };
  return { deps, sent, answers, cleared, acts, redeemed };
}
const hook = (body: unknown, secret = WSECRET) => new Request('https://x/tg-webhook', { method: 'POST', body: JSON.stringify(body), headers: { 'x-telegram-bot-api-secret-token': secret } });
const tap = (data: string, chat: { id: number; type: string } = { id: Number(GROUP), type: 'supergroup' }, update_id = 1) =>
  ({ update_id, callback_query: { id: 'cb1', from: { id: 7001, first_name: 'Adm' }, data, message: { message_id: 55, chat } } });

describe('tg-webhook', () => {
  it('a wrong secret is refused; not configured = 503', async () => {
    const f = wfakes();
    expect((await handleWebhook(hook(tap(encodeCallback({ a: 'accept', c: CARD_ID })), 'nope'), f.deps)).status).toBe(401);
    expect((await handleWebhook(hook({}), wfakes({ webhookSecret: async () => null }).deps)).status).toBe(503);
    expect(f.acts).toHaveLength(0);
  });
  it('accept from the bound group: acts as the tapper, pop-up, buttons taken away, result in the chat; a redelivery does nothing', async () => {
    const f = wfakes();
    const u = tap(encodeCallback({ a: 'accept', c: CARD_ID }));
    expect((await handleWebhook(hook(u), f.deps)).status).toBe(200);
    expect(f.acts).toEqual([{ tgUser: '7001', action: 'accept', card: CARD_ID, reason: null }]);
    expect(f.answers[0][1]).toContain('รับออเดอร์ ORD-1 แล้ว'); expect(f.cleared).toEqual([[GROUP, 55]]); expect(f.sent[0].text).toContain('รับออเดอร์ ORD-1 แล้ว');
    await handleWebhook(hook(u), f.deps);
    expect(f.acts).toHaveLength(1);
  });
  it('a tap from another group does nothing', async () => {
    const f = wfakes();
    await handleWebhook(hook(tap(encodeCallback({ a: 'accept', c: CARD_ID }), { id: -100999, type: 'group' })), f.deps);
    expect(f.acts).toHaveLength(0); expect(f.answers[0][1]).toContain('ใช้ไม่ได้');
  });
  it('reject asks for a reason with reason buttons and a link to the order', async () => {
    const f = wfakes({ act: async () => ({ result: 'ask_reason', order_no: 'ORD-1', reasons: ['สลิปไม่ถูกต้อง', 'สินค้าหมด'] }) });
    await handleWebhook(hook(tap(encodeCallback({ a: 'reject_ask', c: CARD_ID }))), f.deps);
    expect(f.sent[0].buttons.map((b) => b.callback_data ?? b.url)).toEqual([encodeCallback({ a: 'reject', c: CARD_ID, r: 0 }), encodeCallback({ a: 'reject', c: CARD_ID, r: 1 }),
      `https://tomcraft-grp.github.io/bizops-platform/#/shop-admin?order=${ORDER}`]);
  });
  it('quick approve asks to confirm the amount first', async () => {
    const f = wfakes({ act: async () => ({ result: 'ask_quick', order_no: 'ORD-1', amount: 320, bank: 'SCB', transfer_at: '2026-12-03T07:02:00Z' }) });
    await handleWebhook(hook(tap(encodeCallback({ a: 'quick_ask', c: CARD_ID }))), f.deps);
    expect(f.sent[0].text).toContain('฿320.00'); expect(f.sent[0].buttons[0].callback_data).toBe(encodeCallback({ a: 'quick_confirm', c: CARD_ID }));
  });
  it('not linked: a pop-up only the tapper sees, nothing in the chat', async () => {
    const f = wfakes({ act: async () => ({ result: 'not_linked' }) });
    await handleWebhook(hook(tap(encodeCallback({ a: 'accept', c: CARD_ID }))), f.deps);
    expect(f.answers[0]).toEqual(['cb1', 'บัญชี Telegram นี้ยังไม่ได้เชื่อมกับระบบ', true]); expect(f.sent).toHaveLength(0);
  });
  it('codes: a private 6-digit code (or /start from the link) links; /bind in a group binds; ordinary chat is ignored', async () => {
    const f = wfakes();
    await handleWebhook(hook({ update_id: 10, message: { message_id: 1, chat: { id: 7001, type: 'private' }, from: { id: 7001, first_name: 'Adm', last_name: 'One' }, text: '/start 123456' } }), f.deps);
    await handleWebhook(hook({ update_id: 11, message: { message_id: 2, chat: { id: Number(GROUP), type: 'supergroup', title: 'Shop admins' }, from: { id: 7003 }, text: '/bind@tom_orders_bot 654321' } }), f.deps);
    await handleWebhook(hook({ update_id: 12, message: { message_id: 3, chat: { id: Number(GROUP), type: 'supergroup' }, from: { id: 7003 }, text: 'ส่งของ 123456 ชิ้น' } }), f.deps);
    expect(f.redeemed).toEqual([['7001', 'Adm One', '123456', null], ['7003', 'Shop admins', '654321', GROUP]]);
    expect(f.sent.map((s) => s.text)).toEqual([expect.stringContaining('เชื่อมบัญชีเรียบร้อย'), '✅ <b>ผูกกลุ่มนี้เรียบร้อย</b>\nออเดอร์ใหม่จะแจ้งในกลุ่มนี้']);
    expect(f.sent[0].text).not.toContain('<script');                                   // names are escaped (sent as HTML)
  });
  it('the bot removed from the group unbinds it; a supergroup move keeps it', async () => {
    const left: string[] = []; const moved: string[][] = [];
    const f = wfakes({ groupLeft: async (c) => { left.push(c); }, groupMoved: async (a, b) => { moved.push([a, b]); } });
    await handleWebhook(hook({ update_id: 20, my_chat_member: { chat: { id: Number(GROUP), type: 'supergroup' }, new_chat_member: { status: 'kicked' } } }), f.deps);
    await handleWebhook(hook({ update_id: 21, message: { message_id: 4, chat: { id: -5555, type: 'group' }, migrate_to_chat_id: -1005555 } }), f.deps);
    expect(left).toEqual([GROUP]); expect(moved).toEqual([['-5555', '-1005555']]);
  });
});

describe('tg-dispatch: scheduled reports (migration 20261209100000)', () => {
  it('the database\'s text, the first line (the report name) bold, HTML escaped', async () => {
    const f = dfakes([row(CARD_ID, { event: 'report', card: null, payload: { text: '📊 สรุป <วันนี้>\nวันที่ 8 ธ.ค. 2026\n• ออเดอร์ 3 & ยกเลิก 1' } })]);
    expect(await (await handleDispatch(drainReq(), f.deps)).json()).toEqual({ sent: 1, retried: 0, dead: 0 });
    expect(f.sent[0].chat).toBe(GROUP);
    expect(f.sent[0].text).toBe('<b>📊 สรุป &lt;วันนี้&gt;</b>\nวันที่ 8 ธ.ค. 2026\n• ออเดอร์ 3 &amp; ยกเลิก 1');
  });
  it('without a text: dead, nothing sent; a long text is cut to 4,096 characters', async () => {
    const f = dfakes([row(CARD_ID, { event: 'report', card: null, payload: {} })]);
    expect(await (await handleDispatch(drainReq(), f.deps)).json()).toEqual({ sent: 0, retried: 0, dead: 1 });
    expect(reportText({ text: 'x'.repeat(5000) })!.text).toHaveLength(4096);
  });
});
