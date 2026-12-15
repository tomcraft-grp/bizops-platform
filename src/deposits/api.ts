// Goods deposits ("ฝากสินค้า"): a customer leaves goods with the shop; staff record them, both sides see them, staff record each pick-up, either side ends them.
// Contract: supabase/migrations/20261204140000_goods_deposits.sql + 20261217100000_goods_deposit_pickups.sql (tested by supabase/tests/goods_deposits.sql and
// goods_deposit_pickups.sql). Errors arrive as ShopError codes (GD_*). qty_out / left / pickups are absent on a database without the pick-ups migration:
// read them through view.ts (leftOf, pickupsOf), which treats that as "nothing picked up yet".
import { rpc, WRITE_TIMEOUT_MS } from '../shop/api';

export interface DepositLine { line_no: number; sku_code: string | null; item_name: string; unit: string | null; qty: number; qty_out?: number; left?: number }
export interface PickupLine { line_no: number; item_name: string; unit: string | null; qty: number }
export interface DepositPickup { pickup_no: number; created_at: string; created_by_name: string | null; note: string | null; lines: PickupLine[] }
export interface GoodsDeposit {
  id: string; deposit_no: string; status: 'active' | 'closed'; profile_id: string; customer_name: string; customer_phone: string | null; note: string | null;
  created_at: string; created_by_name: string | null; closed_at: string | null; closed_as: 'customer' | 'staff' | null; closed_by_name: string | null; close_note: string | null;
  lines: DepositLine[]; pickups?: DepositPickup[];
}
export type DepositFilter = 'active' | 'closed' | 'all';
export interface DepositList { counts: { active: number; closed: number }; items: GoodsDeposit[] }
export interface DepositChoices { customers: { id: string; name: string; phone: string | null; role: string }[]; products: { sku_code: string; name: string; unit: string | null; active: boolean }[] }
/** One item of a new deposit: a catalogue product (sku_code) or a typed name; the server fills the name and unit of a product when they are left empty. */
export interface NewLine { sku_code?: string | null; item_name?: string | null; qty: number; unit?: string | null }
/** One item of a pick-up: which line of the deposit and how much of it. */
export interface PickupItem { line_no: number; qty: number }

export const deposits = {
  list: (status: DepositFilter, q?: string) => rpc<DepositList>('gd_list', { p_status: status, p_q: q?.trim() || null }),
  choices: () => rpc<DepositChoices>('gd_choices'),
  create: (profileId: string, lines: NewLine[], note?: string) => rpc<GoodsDeposit>('gd_create', { p_profile: profileId, p_lines: lines, p_note: note?.trim() || null }, WRITE_TIMEOUT_MS),
  mine: () => rpc<GoodsDeposit[]>('gd_my'),
  close: (id: string, note?: string) => rpc<GoodsDeposit>('gd_close', { p_id: id, p_note: note?.trim() || null }, WRITE_TIMEOUT_MS),
  /** seen: how many pick-ups the screen showed (a double tap or a second person meanwhile is refused with GD_CHANGED, nothing is taken twice) */
  pickup: (id: string, lines: PickupItem[], seen: number, note?: string) =>
    rpc<GoodsDeposit>('gd_pickup', { p_id: id, p_lines: lines, p_seen: seen, p_note: note?.trim() || null }, WRITE_TIMEOUT_MS),
};
