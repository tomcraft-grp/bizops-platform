// Customer <-> LINE member relationship (docs/customer-line-links.md, migration 20261213100000_customer_line_links).
// The Customers page keeps its cards in this browser; the server knows a card by (device id, local id) and keeps which LINE member it is tied to, with history.
// The database decides everything (one member per card, one card per member, an explicit "move", ADMIN / SUPER_ADMIN only, audit log). This file calls it and holds the
// small pure rules the screens need, so they can be tested without a browser.
import { supabase } from './supabase';
import type { Customer } from '../domain/types';

export interface LineMember { id: string; display_name: string | null; phone: string | null; line_user_id: string | null; status: 'active' | 'disabled'; role: string; joined_at?: string; created_at?: string }
export interface LineRel {
  id: string; device_id: string; local_id: string; local_code: string | null; local_name: string | null; local_phone: string | null;
  status: 'linked' | 'pending' | 'ended'; source: 'staff' | 'device'; linked_at: string; linked_by_name: string | null;
  ended_at: string | null; ended_by_name: string | null; end_reason: string | null; member: LineMember | null; member_removed: boolean;
}
export interface LineState { current: Record<string, LineRel>; last_ended: Record<string, LineRel> }
export type LineKind = 'linked' | 'pending' | 'none';

export const EMPTY_STATE: LineState = { current: {}, last_ended: {} };

/** Linked / waiting / without LINE. The server's record wins; without it (database part not installed, no access) a LINE id kept on the card still counts as linked. */
export function lineKind(c: Pick<Customer, 'id' | 'lineUserId'>, st: LineState | null): LineKind {
  const r = st?.current[c.id];
  if (r) return r.status === 'pending' ? 'pending' : 'linked';
  if (!st && c.lineUserId && !c.lineUserId.startsWith('account:')) return 'linked';
  return 'none';
}

export const KIND_LABEL: Record<LineKind, string> = { linked: 'เชื่อม LINE แล้ว', pending: 'รอเชื่อม LINE', none: 'ไม่มี LINE' };

/** U3115e1…e676: enough to tell two members apart without showing the whole id on screen. */
export const maskLineId = (u: string | null | undefined): string => (!u ? '—' : u.length <= 12 ? u : `${u.slice(0, 7)}…${u.slice(-4)}`);
/** The member id people can read out: the first 8 characters of the account id, upper case. */
export const memberNo = (id: string): string => id.replace(/-/g, '').slice(0, 8).toUpperCase();
export const fmtPhone = (p: string | null | undefined): string => (p ? p.replace(/^(\d{3})(\d{3})(\d{3,4})$/, '$1-$2-$3') : '—');

/** Search a member by LINE name, phone, LINE user id or member id. */
export function memberMatches(m: LineMember, q: string): boolean {
  const s = q.trim().toLowerCase();
  if (!s) return true;
  const digits = s.replace(/[\s-]/g, '');
  return (m.display_name ?? '').toLowerCase().includes(s)
    || (!!m.line_user_id && m.line_user_id.toLowerCase().includes(s))
    || m.id.toLowerCase().replace(/-/g, '').includes(digits) || memberNo(m.id).toLowerCase().includes(s)
    || (digits.length >= 3 && /^\d+$/.test(digits) && (m.phone ?? '').includes(digits));
}

/** Search a customer card by name, code or phone. */
export function customerMatches(c: Pick<Customer, 'name' | 'code' | 'phone'>, q: string): boolean {
  const s = q.trim().toLowerCase();
  if (!s) return true;
  const digits = s.replace(/[\s-]/g, '');
  return `${c.name} ${c.code}`.toLowerCase().includes(s) || (digits.length >= 3 && /^\d+$/.test(digits) && (c.phone ?? '').replace(/\D/g, '').includes(digits));
}

/**
 * What the LINE id kept on each card in this browser should become, so the POS lookup and the product tags (which read it) agree with the server:
 * a linked card carries its member's LINE id; a card whose relationship was ended, and that has no current one, loses the id of the member it was unlinked from.
 * Returns only the cards that change: {customerId: lineUserId | null}.
 */
export function mirrorChanges(customers: Pick<Customer, 'id' | 'lineUserId'>[], st: LineState): Record<string, string | null> {
  const out: Record<string, string | null> = {};
  for (const c of customers) {
    const cur = st.current[c.id];
    if (cur) {
      const want = cur.status === 'linked' ? cur.member?.line_user_id ?? null : null;
      if (want && want !== c.lineUserId) out[c.id] = want;
      if (!want && c.lineUserId && cur.status === 'pending') out[c.id] = null;      // a waiting card has no member
      continue;
    }
    const ended = st.last_ended[c.id];
    if (ended && c.lineUserId && ended.member?.line_user_id === c.lineUserId) out[c.id] = null;
  }
  return out;
}

/** The cards sent to the server: what it keeps to show the card on the LINE members page, and the LINE id the card carries here. */
export const syncItems = (customers: Customer[]) =>
  customers.map((c) => ({ id: c.id, code: c.code, name: c.name, phone: c.phone || null, line: c.lineUserId ?? null }));

/** The database refusals in words for the staff. */
export function lineErrText(message: string | undefined): string {
  const m = message ?? '';
  if (lineMissing(m)) return 'ส่วนเชื่อมลูกค้ากับ LINE ยังไม่ได้ติดตั้งบนฐานข้อมูล';
  if (/MEMBER_TAKEN/.test(m)) return `สมาชิก LINE คนนี้เชื่อมกับลูกค้าอื่นอยู่แล้ว${m.match(/already linked to (.+)$/)?.[1] ? ` (${m.match(/already linked to (.+)$/)![1]})` : ''}`;
  if (/CUSTOMER_HAS_MEMBER/.test(m)) return 'ลูกค้ารายนี้เชื่อมกับสมาชิก LINE คนอื่นอยู่แล้ว';
  if (/MEMBER_DISABLED/.test(m)) return 'บัญชี LINE นี้ถูกปิดอยู่ ต้องเปิดบัญชีก่อนจึงจะเชื่อมได้';
  if (/NOT_A_LINE_MEMBER/.test(m)) return 'บัญชีนี้ไม่ได้สมัครผ่าน LINE';
  if (/MEMBER_NOT_FOUND/.test(m)) return 'ไม่พบสมาชิก LINE คนนี้แล้ว';
  if (/ALREADY_LINKED/.test(m)) return 'ลูกค้ารายนี้เชื่อม LINE แล้ว';
  if (/ALREADY_ENDED/.test(m)) return 'การเชื่อมนี้ถูกยกเลิกไปแล้ว';
  if (/NAME_REQUIRED/.test(m)) return 'ลูกค้ายังไม่มีชื่อ';
  if (/not allowed|42501/i.test(m)) return 'บัญชีของคุณไม่มีสิทธิ์เชื่อมลูกค้ากับ LINE (ต้องเป็นผู้จัดการหรือเจ้าของ)';
  if (/Failed to fetch|NetworkError|network/i.test(m)) return 'เชื่อมต่อเซิร์ฟเวอร์ไม่ได้ ลองใหม่อีกครั้ง';
  return m || 'เกิดข้อผิดพลาด';
}
export const lineMissing = (m: string | undefined): boolean => /could not find the function|schema cache|PGRST202/i.test(m ?? '');

async function rpc<T>(fn: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.rpc(fn, args);
  if (error) throw new Error(error.message);
  return data as T;
}

export const lineApi = {
  sync: (device: string, customers: Customer[]) => rpc<LineState & { recorded: number }>('customer_line_sync', { p_device: device, p_items: syncItems(customers) }),
  overview: () => rpc<LineRel[]>('customer_line_overview', {}),
  history: (p: { member?: string; device?: string; localId?: string }) =>
    rpc<LineRel[]>('customer_line_history', { p_member: p.member ?? null, p_device: p.device ?? null, p_local_id: p.localId ?? null }),
  link: (device: string, c: Pick<Customer, 'id' | 'code' | 'name' | 'phone'>, member: string, move = false, reason: string | null = null) =>
    rpc<{ link: LineRel; ended: LineRel[]; unchanged: boolean }>('customer_line_link', {
      p_device: device, p_local_id: c.id, p_local_code: c.code, p_local_name: c.name, p_local_phone: c.phone || null, p_member: member, p_move: move, p_reason: reason,
    }),
  setPending: (device: string, c: Pick<Customer, 'id' | 'code' | 'name' | 'phone'>, pending: boolean) =>
    rpc<LineRel | null>('customer_line_set_pending', { p_device: device, p_local_id: c.id, p_local_code: c.code, p_local_name: c.name, p_local_phone: c.phone || null, p_pending: pending }),
  end: (link: string, reason: string | null = null) => rpc<LineRel>('customer_line_end', { p_link: link, p_reason: reason }),
  /** Every LINE member (staff can read profiles): the picker filters them on screen, there are a few hundred at most. */
  async members(): Promise<LineMember[]> {
    const { data, error } = await supabase.from('profiles').select('id, display_name, phone, line_user_id, status, role, created_at')
      .not('line_user_id', 'is', null).order('created_at', { ascending: false }).limit(2000);
    if (error) throw new Error(error.message);
    return (data ?? []) as LineMember[];
  },
};
