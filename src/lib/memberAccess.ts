// Back office: approving new members, where members and orders came from, and temporary passwords for e-mail members (docs/multichannel.md).
// The database decides (migration 20261214100000: shop_member_set_access, shop_member_channels, shop_admin_order_source) and the Edge Function customer-admin
// sets passwords; this file only talks to them. A database without the migration answers "not found": the pages then leave the new parts out.
import { useCallback, useEffect, useState } from 'react';
import { supabase } from './supabase';
import { rpc } from '../shop/api';

export type ShopAccess = 'pending' | 'approved' | 'refused';
export interface MemberChannel { source: string; campaign: string | null; referrer?: string | null; via: 'line' | 'email'; first_seen_at?: string; backfilled: boolean }

const LABEL: Record<string, string> = { line: 'LINE', facebook: 'Facebook', messenger: 'Messenger', instagram: 'Instagram', fb_page: 'เพจ Facebook', website: 'เว็บไซต์', direct: 'เข้าตรง' };
/** "Instagram · summer2026" */
export const channelLabel = (source: string, campaign?: string | null) => `${LABEL[source] ?? source}${campaign ? ` · ${campaign}` : ''}`;
export const ACCESS_LABEL: Record<ShopAccess, string> = { pending: 'รออนุมัติ', approved: 'อนุมัติแล้ว', refused: 'ปฏิเสธ' };

/** the migration is not on this database */
export const multichannelMissing = (m: string) => /shop_member_set_access|shop_member_channels|shop_admin_order_source|shop_access|schema cache|PGRST202|42703/i.test(m);

export const memberAccessApi = {
  /** approve (categories: null = everything, or the chosen category / group ids), refuse (reason required) or put back to waiting */
  set: (profileId: string, access: ShopAccess, categories: string[] | null, reason: string | null) =>
    rpc<{ changed: boolean; access: ShopAccess; categories: string[] }>('shop_member_set_access', { p_profile: profileId, p_access: access, p_categories: categories, p_reason: reason }),
  channels: () => rpc<Record<string, MemberChannel>>('shop_member_channels'),
  orderSource: (orderId: string) => rpc<{ source: string; campaign: string | null } | null>('shop_admin_order_source', { p_order: orderId }),
  /** round 2 (migration 20261215100000): how a member signs in, newest first */
  identities: (profileId: string) => rpc<MemberIdentity[]>('shop_member_identities', { p_profile: profileId }),
  /** pairs of accounts with the same phone or e-mail (never by name) */
  duplicates: () => rpc<DuplicatePair[]>('shop_member_duplicates'),
};

export interface MemberIdentity { kind: 'line' | 'email'; value: string; linked_at: string; linked_by: string | null; reason: string; unlinked_at: string | null; unlinked_by: string | null; unlink_reason: string | null }
export interface DuplicateSide { id: string; name: string | null; way: 'line' | 'email' | 'both'; empty: boolean; found: string[]; created_at: string }
export interface DuplicatePair { why: 'phone' | 'email'; a: DuplicateSide; b: DuplicateSide }

/** a real sign-in e-mail (an e-mail member, or a LINE member who added one); LINE-only accounts have line_…@line.invalid */
export const realEmail = (email?: string | null) => !!email && !email.toLowerCase().endsWith('.invalid');
export const IDENTITY_REASON: Record<string, string> = { sign_up: 'สมัคร', backfill: 'ข้อมูลเดิม', added_by_customer: 'เพิ่มเอง', merge: 'รวมบัญชี', change: 'เปลี่ยน', taken_over: 'บัญชีอื่นใช้ค่านี้แทน' };
/** what keeps an account from being merged, in words staff understand */
export function foundLabel(found: string[]): string[] {
  const out = new Set<string>();
  for (const t of found) {
    if (t === 'shop_orders' || t === 'preorder_notices' || t === 'preorder_assignments') out.add('มีออเดอร์');
    else if (t.startsWith('rw_')) out.add('มีแต้มหรือบัตรสมาชิก');
    else if (t === 'finance_customers' || t === 'finance_payment_notices') out.add('มีบัญชีการเงิน');
    else if (t === 'goods_deposits') out.add('มีของฝาก');
    else if (t === 'customers' || t === 'customer_line_links') out.add('เชื่อมกับลูกค้าแล้ว');
    else if (t.startsWith('feedback') || t === 'bizops_feedback_issues') out.add('มีเรื่องแจ้ง');
    else if (t === 'profiles') out.add('มีบัญชีอื่นรวมเข้ามาแล้ว');
    else out.add(`มีข้อมูลอื่น (${t})`);
  }
  return [...out];
}

const MERGE_REFUSAL: Record<string, string> = {
  same: 'เลือกบัญชีเดียวกันสองครั้ง', both_line: 'ทั้งสองบัญชีมี LINE รวมกันไม่ได้', both_email: 'ทั้งสองบัญชีมีอีเมลสำหรับเข้าระบบ รวมกันไม่ได้',
  not_empty: 'บัญชีที่จะปิดมีข้อมูลอยู่แล้ว (ออเดอร์ แต้ม หรือการเงิน) รวมไม่ได้', already_merged: 'บัญชีนี้ถูกรวมไปแล้ว', main_inactive: 'บัญชีที่จะเก็บไว้ถูกปิดอยู่',
  not_customer: 'รวมได้เฉพาะบัญชีลูกค้า', nothing_to_move: 'บัญชีที่จะปิดไม่มีวิธีเข้า (LINE หรืออีเมล) ให้ย้าย', not_found: 'ไม่พบบัญชี',
  not_allowed: 'เฉพาะ ADMIN หรือ SUPER_ADMIN', email_mismatch: 'ข้อมูลเปลี่ยนระหว่างรวม กรุณาลองใหม่',
};
/** merge an EMPTY duplicate into the main account (customer-admin Edge Function). Returns the temporary password when an e-mail sign-in moved. */
export async function mergeMembers(mainId: string, dupId: string): Promise<{ email: boolean; line: boolean; tempPassword: string | null }> {
  const { data, error } = await supabase.functions.invoke('customer-admin', { body: { action: 'merge', main_id: mainId, dup_id: dupId } });
  if (error) {
    let code = '';
    try { code = String((await (error as { context?: Response }).context?.json())?.code ?? ''); } catch { /* keep it generic */ }
    throw new Error(MERGE_REFUSAL[code] ?? 'รวมบัญชีไม่สำเร็จ กรุณาลองอีกครั้ง');
  }
  const d = (data ?? {}) as { moved?: { email?: boolean; line?: boolean }; temp_password?: string };
  return { email: !!d.moved?.email, line: !!d.moved?.line, tempPassword: d.temp_password ?? null };
}

/** A temporary password for an e-mail member (customer-admin Edge Function). Returns the password to tell the customer. */
export async function resetCustomerPassword(profileId: string): Promise<string> {
  const { data, error } = await supabase.functions.invoke('customer-admin', { body: { action: 'reset_password', profile_id: profileId } });
  if (error) {
    let code = '';
    try { code = String((await (error as { context?: Response }).context?.json())?.code ?? ''); } catch { /* keep it generic */ }
    throw new Error(code === 'not_email_account' ? 'บัญชีนี้เข้าด้วย LINE อย่างเดียว ไม่มีรหัสผ่าน' : code === 'not_allowed' ? 'เฉพาะ ADMIN หรือ SUPER_ADMIN' : 'ตั้งรหัสผ่านชั่วคราวไม่สำเร็จ กรุณาลองอีกครั้ง');
  }
  const pw = (data as { temp_password?: string } | null)?.temp_password;
  if (!pw) throw new Error('ตั้งรหัสผ่านชั่วคราวไม่สำเร็จ กรุณาลองอีกครั้ง');
  return pw;
}

/** How many customers wait for approval (the side menu). null = unknown (an old database, not staff, no connection): no badge. */
export function useWaitingMembers(enabled: boolean): number | null {
  const [n, setN] = useState<number | null>(null);
  const load = useCallback(async () => {
    const { count, error } = await supabase.from('profiles').select('id', { count: 'exact', head: true }).eq('shop_access', 'pending').eq('role', 'USER');
    setN(error ? null : count ?? null);
  }, []);
  useEffect(() => {
    if (!enabled) return undefined;
    void load();
    const again = () => { if (document.visibilityState !== 'hidden') void load(); };
    window.addEventListener('focus', again); window.addEventListener('members-changed', again);
    return () => { window.removeEventListener('focus', again); window.removeEventListener('members-changed', again); };
  }, [enabled, load]);
  return n;
}
