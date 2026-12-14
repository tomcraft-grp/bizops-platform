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
};

/** A temporary password for an e-mail member (customer-admin Edge Function). Returns the password to tell the customer. */
export async function resetCustomerPassword(profileId: string): Promise<string> {
  const { data, error } = await supabase.functions.invoke('customer-admin', { body: { action: 'reset_password', profile_id: profileId } });
  if (error) {
    let code = '';
    try { code = String((await (error as { context?: Response }).context?.json())?.code ?? ''); } catch { /* keep it generic */ }
    throw new Error(code === 'not_email_account' ? 'บัญชีนี้เข้าด้วย LINE ไม่มีรหัสผ่าน' : code === 'not_allowed' ? 'เฉพาะ ADMIN หรือ SUPER_ADMIN' : 'ตั้งรหัสผ่านชั่วคราวไม่สำเร็จ กรุณาลองอีกครั้ง');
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
