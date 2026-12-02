import { describe, expect, it } from 'vitest';
import { ShopError } from '../../src/shop/api';
import { SHOP_KEYS, tr } from '../../src/shop/i18n';
import * as V from '../../src/shop/getRewardView';
import * as AV from '../../src/rewards/getRewardAdminView';
import { TH_GETREWARD } from '../../src/lib/i18n.getreward';
import type { AdminReward, CatalogReward } from '../../src/rewards/getRewardApi';

const reward = (o: Partial<CatalogReward> = {}): CatalogReward => ({
  id: o.id ?? 'r1', code: 'RW-0001', name: 'Drink', description: null, image_url: null, category: 'product', type: 'free_product', points: 100, unlimited: false, stock_left: 5,
  max_per_customer: null, my_count: 0, starts_at: null, ends_at: null, instructions: null, state: 'available', ...o,
});
const admin = (o: Partial<AdminReward> = {}): AdminReward => ({
  id: 'a1', code: 'RW-0001', name: 'Drink', description: 'One drink', image_path: null, image_url: null, category: 'product', type: 'free_product', points: 100, stock_total: 20, stock_used: 3,
  stock_left: 17, max_per_customer: null, starts_at: null, ends_at: '2026-12-31T16:59:00Z', status: 'active', state: 'available', instructions: 'Show the code', sku_code: null, sort_order: 100,
  created_at: '2026-12-01T00:00:00Z', updated_at: '2026-12-01T00:00:00Z', redeemed: 3, open: 1, ...o,
});

describe('customer cards', () => {
  it('a reward the customer can afford is redeemable; one they cannot shows the shortfall', () => {
    expect(V.cardState(reward(), 500)).toBe('ok');
    expect(V.cardState(reward(), 100)).toBe('ok');
    expect(V.cardState(reward(), 50)).toBe('short');
    expect(V.shortfall(100, 50)).toBe(50);
    expect(V.shortfall(100, -20)).toBe(100);      // a negative balance never makes the shortfall bigger than the price
    expect(V.shortfall(100, 400)).toBe(0);
  });
  it('sold out and "your share is used" win over the points', () => {
    expect(V.cardState(reward({ state: 'sold_out' }), 9999)).toBe('sold_out');
    expect(V.cardState(reward({ state: 'limit_reached' }), 9999)).toBe('limit');
  });
  it('filters by category and puts what the customer can redeem first, keeping the server order otherwise', () => {
    const list = [reward({ id: 'big', points: 900 }), reward({ id: 'gift', category: 'gift', points: 10 }), reward({ id: 'sold', state: 'sold_out', points: 5 }), reward({ id: 'small', points: 50 })];
    expect(V.visible(list, '', 100).map((r) => r.id)).toEqual(['gift', 'small', 'big', 'sold']);
    expect(V.visible(list, 'gift', 100).map((r) => r.id)).toEqual(['gift']);
  });
  it('points after redeeming', () => { expect(V.afterRedeem(500, 300)).toBe(200); });
  it('the claim code is read in two halves', () => { expect(V.fmtCode('ABCDEFGH')).toBe('ABCD-EFGH'); expect(V.fmtCode('ABC')).toBe('ABC'); });
  it('statuses have a tone and a hint where it helps', () => {
    expect(V.statusTone('completed')).toBe('done'); expect(V.statusTone('ready')).toBe('go'); expect(V.statusTone('cancelled')).toBe('stop'); expect(V.statusTone('pending')).toBe('wait');
    expect(V.statusHintKey('ready')).toBe('gr.stHint.ready'); expect(V.statusHintKey('preparing')).toBeNull();
    expect(V.isOpen('ready')).toBe(true); expect(V.isOpen('completed')).toBe(false);
  });
});

describe('a refused redemption is explained', () => {
  it('not enough points carries the shortfall from the server', () => {
    const e = new ShopError('INSUFFICIENT_POINTS: 50 more points needed (available 50)', 'INSUFFICIENT_POINTS', '50');
    expect(V.redeemError(e)).toEqual({ key: 'gr.err.INSUFFICIENT_POINTS', vars: { n: 50 }, reload: true });
    expect(tr('th', 'gr.err.INSUFFICIENT_POINTS', { n: 50 })).toBe('แต้มไม่พอ ต้องมีเพิ่มอีก 50 แต้ม');
  });
  it('a changed price, sold out, a used share, an ended reward: the screen reloads', () => {
    expect(V.redeemError(new ShopError('POINTS_CHANGED: x', 'POINTS_CHANGED', '120'))).toEqual({ key: 'gr.err.POINTS_CHANGED', vars: { n: 120 }, reload: true });
    for (const c of ['OUT_OF_STOCK', 'LIMIT_REACHED', 'REWARD_UNAVAILABLE', 'REWARD_EXPIRED', 'REWARD_NOT_STARTED', 'REDEEM_OFF']) expect(V.redeemError(new ShopError(c, c))).toMatchObject({ key: `gr.err.${c}`, reload: true });
  });
  it('anything else is generic and does not reload', () => {
    expect(V.redeemError(new ShopError('x', 'NETWORK'))).toEqual({ key: 'gr.err.generic', reload: false });
    expect(V.redeemError(new Error('boom'))).toEqual({ key: 'gr.err.generic', reload: false });
  });
});

describe('customer text', () => {
  it('every Get Reward key exists in Thai and English and the Thai is Thai', () => {
    const keys = SHOP_KEYS.filter((k) => k.startsWith('gr.'));
    expect(keys.length).toBeGreaterThan(60);
    for (const k of keys) { expect(tr('en', k).length, k).toBeGreaterThan(0); expect(tr('th', k), k).toMatch(/[฀-๿]/); }
  });
  it('the redeem history labels exist', () => { expect(tr('th', 'rw.hist.redeem')).toBe('แลกรางวัล'); expect(tr('th', 'rw.hist.refund')).toMatch(/คืนแต้ม/); });
});

describe('the staff form', () => {
  it('a new reward needs a name, whole points and a quantity (or Unlimited)', () => {
    const d = { ...AV.emptyDraft(), name: 'Free Tom-Craft Drink', points: '100', stock: '20' };
    expect(AV.checkDraft(d, true)).toBeNull();
    expect(AV.checkDraft({ ...d, name: ' ' }, true)?.key).toBe('Give the reward a name.');
    expect(AV.checkDraft({ ...d, points: '0' }, true)?.key).toMatch(/whole number from 1/);
    expect(AV.checkDraft({ ...d, points: '2.5' }, true)?.key).toMatch(/whole number from 1/);
    expect(AV.checkDraft({ ...d, stock: '' }, true)?.key).toMatch(/quantity available/);
    expect(AV.checkDraft({ ...d, stock: '', unlimited: true }, true)).toBeNull();
    expect(AV.checkDraft({ ...d, stock: '' }, false)).toBeNull();                       // an existing reward changes its stock elsewhere
    expect(AV.checkDraft({ ...d, maxPer: '0' }, true)?.key).toMatch(/limit per customer/);
    expect(AV.checkDraft({ ...d, starts: '2026-12-05T10:00', ends: '2026-12-05T09:00' }, true)?.key).toBe('The end must be after the start.');
  });
  it('a new reward sends everything, including the quantity; unlimited = null', () => {
    const p = AV.draftPatch({ ...AV.emptyDraft(), name: ' Drink ', points: '100', stock: '20', status: 'active', ends: '2026-12-31T23:59' }, null);
    expect(p).toMatchObject({ name: 'Drink', points: 100, stock_total: 20, status: 'active', ends_at: '2026-12-31T23:59:00+07:00', max_per_customer: null, description: null });
    expect(AV.draftPatch({ ...AV.emptyDraft(), name: 'x', points: '1', unlimited: true }, null).stock_total).toBeNull();
  });
  it('an edit sends only what changed and never the stock', () => {
    const a = admin();
    expect(AV.draftPatch(AV.toDraft(a), a)).toEqual({});
    expect(AV.draftPatch({ ...AV.toDraft(a), points: '120', name: 'Big drink' }, a)).toEqual({ points: 120, name: 'Big drink' });
    expect(AV.draftPatch({ ...AV.toDraft(a), stock: '999' }, a)).toEqual({});
    expect(AV.draftPatch({ ...AV.toDraft(a), ends: '' }, a)).toEqual({ ends_at: null });
  });
  it('Bangkok wall clock in and out of the date fields', () => {
    expect(AV.toInput('2026-12-31T16:59:00Z')).toBe('2026-12-31T23:59');
    expect(AV.fromInput('2026-12-31T23:59')).toBe('2026-12-31T23:59:00+07:00');
    expect(AV.fromInput('')).toBeNull();
    expect(AV.toInput(null)).toBe('');
  });
  it('the stock can never be set below what is already redeemed, and needs a reason', () => {
    expect(AV.checkStock(false, '2', 3, 'recount')?.key).toMatch(/cannot be lower/);
    expect(AV.checkStock(false, '3', 3, 'recount')).toBeNull();
    expect(AV.checkStock(true, '', 3, 'no limit')).toBeNull();
    expect(AV.checkStock(false, '5', 3, 'x')?.key).toMatch(/reason/);
  });
  it('category codes from an English name', () => { expect(AV.slug('Seasonal gifts!')).toBe('seasonal_gifts'); expect(AV.slug('ของขวัญ')).toBe(''); });
});

describe('the staff status buttons follow the database', () => {
  it('only forward steps, reject only while pending, cancel while open', () => {
    expect(AV.nextSteps('pending')).toEqual(['approved', 'preparing', 'ready', 'completed']);
    expect(AV.nextSteps('ready')).toEqual(['completed']);
    expect(AV.nextSteps('completed')).toEqual([]);
    expect(AV.canReject('pending')).toBe(true); expect(AV.canReject('approved')).toBe(false);
    expect(AV.canCancel('ready')).toBe(true); expect(AV.canCancel('completed')).toBe(false); expect(AV.canCancel('cancelled')).toBe(false);
  });
  it('fulfilment and reward state labels', () => {
    expect(AV.fulfilment('ready')).toBe('Ready for pickup'); expect(AV.fulfilment('rejected')).toBe('Points returned');
    expect(AV.stateLabel(admin({ state: 'sold_out' })).label).toBe('Out of stock'); expect(AV.stateLabel(admin({ status: 'draft' })).label).toBe('Draft');
  });
  it('server refusals become sentences; the committed quantity comes from the server', () => {
    expect(AV.adminError(new ShopError('STOCK_BELOW_COMMITTED: 3 already redeemed', 'STOCK_BELOW_COMMITTED', '3'))).toEqual({ key: '{used} have already been redeemed, so the quantity cannot be lower than {used}.', vars: { used: '3' } });
    expect(AV.adminError(new ShopError('BAD_VALUE: the end must be after the start', 'BAD_VALUE')).vars).toEqual({ detail: 'the end must be after the start' });
  });
  it('every English sentence the page uses has Thai', () => {
    const used = [...Object.values(AV.TYPE_LABEL), ...Object.values(AV.STATUS_LABEL), ...Object.values(AV.STEP_LABEL), 'Not started', 'Handed over', 'Points returned', 'Out of stock', 'Starts later'];
    for (const s of used) expect(TH_GETREWARD[s], s).toMatch(/[฀-๿]/);
  });
});
