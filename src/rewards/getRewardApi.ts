// Client for Get Reward: the reward catalogue staff manage and customers buy with their loyalty points (supabase/migrations/20261203120000_get_reward.sql).
// Everything is a Supabase RPC (SECURITY DEFINER). The browser never sends a balance or a stock figure: a customer sends "this reward, this key, the price I was shown"
// and the database checks everything again, deducts the points from the one points ledger, takes one from the stock and records the redemption in one transaction.
import { rpc, ShopError, WRITE_TIMEOUT_MS } from '../shop/api';

export type GetRewardErrorCode =
  | 'REDEEM_OFF' | 'REWARD_UNAVAILABLE' | 'REWARD_NOT_STARTED' | 'REWARD_EXPIRED' | 'OUT_OF_STOCK' | 'LIMIT_REACHED' | 'POINTS_CHANGED' | 'INSUFFICIENT_POINTS'
  | 'INVALID_KEY' | 'KEY_REUSED' | 'NOT_FOUND' | 'BAD_FIELD' | 'BAD_VALUE' | 'REASON_REQUIRED' | 'BAD_STATUS_CHANGE' | 'STOCK_BELOW_COMMITTED' | 'CATEGORY_UNKNOWN' | 'FORBIDDEN' | 'NETWORK';
export const isGetRewardError = (e: unknown, ...codes: GetRewardErrorCode[]): e is ShopError => e instanceof ShopError && (codes as string[]).includes(e.code);

export const REWARD_TYPES = ['physical_product', 'free_product', 'merchandise_gift', 'discount_coupon', 'special_promotion', 'custom'] as const;
export type RewardType = (typeof REWARD_TYPES)[number];
export const REDEMPTION_STATUSES = ['pending', 'approved', 'preparing', 'ready', 'completed', 'rejected', 'cancelled'] as const;
export type RedemptionStatus = (typeof REDEMPTION_STATUSES)[number];
export const OPEN_STATUSES: RedemptionStatus[] = ['pending', 'approved', 'preparing', 'ready'];

export interface RewardCategory { code: string; name_th: string; name_en: string }
/** As the customer sees it. `state`: available, sold_out, limit_reached (this customer has used their share); points are compared on the screen and checked again by the server. */
export interface CatalogReward {
  id: string; code: string; name: string; description: string | null; image_url: string | null; category: string; type: RewardType; points: number;
  unlimited: boolean; stock_left: number | null; max_per_customer: number | null; my_count: number; starts_at: string | null; ends_at: string | null; instructions: string | null;
  state: 'available' | 'sold_out' | 'limit_reached';
}
export type Catalog =
  | { enabled: false }
  | { enabled: true; balance: number; reserved: number; available: number; categories: RewardCategory[]; rewards: CatalogReward[]; open: number; unread: number };

export interface Redemption {
  id: string; redemption_no: string; status: RedemptionStatus; points: number; claim_code: string; created_at: string; updated_at: string; completed_at: string | null;
  reason: string | null; refunded: boolean;
  reward: { id: string; name: string; type: RewardType; image_url: string | null; instructions: string | null };
  /** only on the answer to a redeem */
  replay?: boolean; available?: number;
  /** only on one redemption */
  timeline?: { status: RedemptionStatus; at: string }[];
}
export interface RedemptionPage { total: number; items: Redemption[] }

export const getReward = {
  catalog: () => rpc<Catalog>('rw_reward_catalog'),
  redeem: (rewardId: string, key: string, expectedPoints: number) =>
    rpc<Redemption>('rw_reward_redeem', { p_reward: rewardId, p_key: key, p_expected_points: expectedPoints }, WRITE_TIMEOUT_MS),
  mine: (limit = 30, offset = 0) => rpc<RedemptionPage>('rw_my_redemptions', { p_limit: limit, p_offset: offset }),
  one: (id: string) => rpc<Redemption>('rw_my_redemption', { p_id: id }),
  markRead: () => rpc<number>('rw_redemption_mark_read'),
};

// ------------------------------------------------------------------------------------------------ staff
export type RewardStatus = 'draft' | 'active' | 'inactive';
export type RewardState = 'available' | 'sold_out' | 'not_started' | 'expired' | 'off';
export interface AdminReward {
  id: string; code: string; name: string; description: string | null; image_path: string | null; image_url: string | null; category: string; type: RewardType; points: number;
  stock_total: number | null; stock_used: number; stock_left: number | null; max_per_customer: number | null; starts_at: string | null; ends_at: string | null;
  status: RewardStatus; state: RewardState; instructions: string | null; sku_code: string | null; sort_order: number; created_at: string; updated_at: string;
  redeemed: number; open: number;
}
export interface StockMove { id: number; kind: 'create' | 'set_total' | 'redeem' | 'restore'; total_before: number | null; total_after: number | null; used_before: number; used_after: number; reason: string | null; at: string; by: string | null; redemption_no: string | null }
export interface AdminRewardDetail extends AdminReward { moves: StockMove[] }
export type RewardPatch = Partial<{
  name: string; description: string | null; image_path: string | null; category: string; type: RewardType; points: number; stock_total: number | null; max_per_customer: number | null;
  starts_at: string | null; ends_at: string | null; status: RewardStatus; instructions: string | null; sku_code: string | null; sort_order: number;
}>;
export interface AdminCategory extends RewardCategory { sort_order: number; active: boolean; rewards: number }
export interface RewardOverview {
  settings: { enabled: boolean; rewards_enabled: boolean };
  counts: { total: number; active: number; inactive: number; draft: number; out_of_stock: number; expired: number; redemptions: number; pending: number; open: number; completed: number; points_used: number };
  categories: AdminCategory[];
}
export type RewardFilter = 'all' | 'active' | 'inactive' | 'draft' | 'out_of_stock' | 'expired';
export interface AdminRedemption extends Omit<Redemption, 'timeline'> {
  customer: { id: string; name: string | null; phone: string | null; member_code: string | null };
  redeem_ledger_id: number; refund_ledger_id: number | null; balance_before: number; stock_restored: boolean; reward_code: string;
  timeline?: { from: RedemptionStatus | null; status: RedemptionStatus; note: string | null; at: string; by: string | null }[];
  balance_now?: number;
}
export interface AdminRedemptionPage { total: number; items: AdminRedemption[] }
export interface RedemptionQuery { status?: RedemptionStatus | 'open' | null; search?: string; reward?: string | null; from?: string | null; to?: string | null; limit?: number; offset?: number }

export const getRewardAdmin = {
  overview: () => rpc<RewardOverview>('rw_admin_reward_overview'),
  rewards: (filter: RewardFilter = 'all', search = '') => rpc<AdminReward[]>('rw_admin_rewards', { p_filter: filter, p_search: search.trim() || null }),
  reward: (id: string) => rpc<AdminRewardDetail>('rw_admin_reward', { p_id: id }),
  save: (id: string | null, patch: RewardPatch) => rpc<AdminReward>('rw_admin_save_reward', { p_id: id, p_patch: patch }, WRITE_TIMEOUT_MS),
  setStock: (id: string, total: number | null, reason: string) => rpc<AdminReward>('rw_admin_set_reward_stock', { p_id: id, p_total: total, p_reason: reason }, WRITE_TIMEOUT_MS),
  saveCategory: (code: string, patch: Partial<{ name_th: string; name_en: string; sort_order: number; active: boolean }>) =>
    rpc<AdminCategory>('rw_admin_save_reward_category', { p_code: code, p_patch: patch }, WRITE_TIMEOUT_MS),
  redemptions: (q: RedemptionQuery = {}) => rpc<AdminRedemptionPage>('rw_admin_redemptions', {
    p_status: q.status ?? null, p_search: q.search?.trim() || null, p_reward: q.reward ?? null, p_from: q.from || null, p_to: q.to || null, p_limit: q.limit ?? 50, p_offset: q.offset ?? 0,
  }),
  redemption: (id: string) => rpc<AdminRedemption>('rw_admin_redemption', { p_id: id }),
  setStatus: (id: string, status: Exclude<RedemptionStatus, 'pending'>, note?: string | null, restoreStock = true) =>
    rpc<AdminRedemption>('rw_admin_set_redemption_status', { p_id: id, p_status: status, p_note: note?.trim() || null, p_restore_stock: restoreStock }, WRITE_TIMEOUT_MS),
  setEnabled: (enabled: boolean) => rpc<{ enabled: boolean; rewards_enabled: boolean }>('rw_admin_save_redeem_settings', { p_enabled: enabled }, WRITE_TIMEOUT_MS),
};
