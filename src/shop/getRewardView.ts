// Pure helpers of the customer Get Reward screen (no React, unit-tested in tests/unit/getReward.test.ts). The server decides; these only decide what to SHOW.
import type { CatalogReward, RedemptionStatus, RewardCategory } from '../rewards/getRewardApi';
import { ShopError } from './api';
import type { K, ShopLang } from './i18n';

/** What a card says and whether its button redeems. */
export type CardState = 'ok' | 'short' | 'sold_out' | 'limit';
export function cardState(r: Pick<CatalogReward, 'state' | 'points'>, available: number): CardState {
  if (r.state === 'sold_out') return 'sold_out';
  if (r.state === 'limit_reached') return 'limit';
  return available >= r.points ? 'ok' : 'short';
}
export const shortfall = (points: number, available: number): number => Math.max(0, points - Math.max(0, available));
export const afterRedeem = (available: number, points: number): number => available - points;

/** The rewards of one category ('' = all), redeemable ones first (then the server's order). */
export function visible(rewards: CatalogReward[], category: string, available: number): CatalogReward[] {
  const rank = (r: CatalogReward) => { const s = cardState(r, available); return s === 'ok' ? 0 : s === 'short' ? 1 : 2; };
  return rewards.map((r, i) => ({ r, i })).filter(({ r }) => !category || r.category === category)
    .sort((a, b) => rank(a.r) - rank(b.r) || a.i - b.i).map(({ r }) => r);
}

export const categoryLabel = (c: RewardCategory, lang: ShopLang): string => (lang === 'en' ? c.name_en || c.name_th : c.name_th || c.name_en) || c.code;

export const statusKey = (s: RedemptionStatus): K => `gr.st.${s}` as K;
export const statusHintKey = (s: RedemptionStatus): K | null =>
  s === 'pending' || s === 'ready' || s === 'rejected' || s === 'cancelled' ? (`gr.stHint.${s}` as K) : null;
export type StatusTone = 'wait' | 'go' | 'done' | 'stop';
export const statusTone = (s: RedemptionStatus): StatusTone =>
  s === 'completed' ? 'done' : s === 'rejected' || s === 'cancelled' ? 'stop' : s === 'ready' ? 'go' : 'wait';
/** The usual way a reward travels; rejected / cancelled leave it. */
export const FLOW: RedemptionStatus[] = ['pending', 'approved', 'preparing', 'ready', 'completed'];
export const isOpen = (s: RedemptionStatus): boolean => s === 'pending' || s === 'approved' || s === 'preparing' || s === 'ready';

/** "ABCD-EFGH" for reading the claim code aloud. */
export const fmtCode = (c: string): string => (c.length === 8 ? `${c.slice(0, 4)}-${c.slice(4)}` : c);

/** A refusal of the redeem call as a sentence key + values; `reload` = the catalogue on screen is out of date. */
export function redeemError(e: unknown): { key: K; vars?: Record<string, string | number>; reload: boolean } {
  if (!(e instanceof ShopError)) return { key: 'gr.err.generic', reload: false };
  const n = Number(e.detail);
  switch (e.code) {
    case 'INSUFFICIENT_POINTS': return { key: 'gr.err.INSUFFICIENT_POINTS', vars: { n: Number.isFinite(n) ? n : '?' }, reload: true };
    case 'POINTS_CHANGED': return { key: 'gr.err.POINTS_CHANGED', vars: { n: Number.isFinite(n) ? n : '?' }, reload: true };
    case 'OUT_OF_STOCK': case 'LIMIT_REACHED': case 'REWARD_UNAVAILABLE': case 'REWARD_NOT_STARTED': case 'REWARD_EXPIRED': case 'REDEEM_OFF':
      return { key: `gr.err.${e.code}` as K, reload: true };
    default: return { key: 'gr.err.generic', reload: false };
  }
}
