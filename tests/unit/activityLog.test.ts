// Activity log → All activity (phase 2, owner 2026-12-08): every text has Thai, the period rules match the server's, and an item reads as words.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { TH } from '../../src/lib/i18n';
import { ACTION_LABEL, FIELD_LABEL, SOURCES, TABLE_LABEL, actionLabel, bkkDay, dayAfter, dayStart, detailLines, itemText, periodProblem, valueText, type ActivityItem } from '../../src/lib/activityApi';

const THAI = /[ก-๿]/;
const src = readFileSync('src/activity/ServerActivity.tsx', 'utf8') + readFileSync('src/activity/ActivityPage.tsx', 'utf8');
const quoted = (re: RegExp) => [...src.matchAll(re)].map((m) => m[1]);
const texts = [...new Set([
  ...Object.values(ACTION_LABEL), ...Object.values(TABLE_LABEL), ...Object.values(FIELD_LABEL), ...SOURCES.map((s) => s.label),
  ...quoted(/<Tx>([^<{]+)<\/Tx>/g), ...quoted(/\b(?:title|sub|label)="([^"]+)"/g), ...quoted(/t\(lang, '([^']+)'\)/g), ...quoted(/return '([^']+)';/g),
  ...quoted(/<option value="">([^<]+)<\/option>/g), 'On', 'Off', 'System', 'Reward redemption',
  'Choose a start and an end date.', 'The end date is before the start date.', 'At most one year at a time.',
])].filter((s) => /[A-Za-z]{2}/.test(s) && !['Get Reward', 'Feedback'].includes(s));

describe('Thai of Activity log → All activity', () => {
  it('finds the texts', () => expect(texts.length).toBeGreaterThan(150));
  it('every text has Thai', () => expect(texts.filter((s) => !THAI.test(TH[s] ?? ''))).toEqual([]));
});

describe('the period, as the server checks it', () => {
  it('a day runs from Bangkok midnight to the next', () => {
    expect(dayStart('2026-12-08')).toBe('2026-12-08T00:00:00+07:00');
    expect(dayAfter('2026-12-08')).toBe('2026-12-08T17:00:00.000Z');
  });
  it('today in Bangkok: 23:30 UTC is already the next day', () => expect(bkkDay(0, Date.parse('2026-12-07T23:30:00Z'))).toBe('2026-12-08'));
  it('refuses no date, an end before the start, more than 366 days', () => {
    expect(periodProblem('', '2026-12-08')).toMatch(/Choose/);
    expect(periodProblem('2026-12-08', '2026-12-01')).toMatch(/before/);
    expect(periodProblem('2025-12-01', '2026-12-08')).toMatch(/one year/);
    expect(periodProblem('2025-12-08', '2026-12-07')).toBeNull();   // 365 whole days
    expect(periodProblem('2026-12-08', '2026-12-08')).toBeNull();   // one day
  });
});

describe('an item in words', () => {
  const base: ActivityItem = { src: 'settings', id: 1, at: '2026-12-08T03:00:00Z', actor: 'a', who: 'AKE', entity: 'shop_settings', entity_id: null, action: 'settings.update', detail: {} };
  it('a settings change: each field, old → new, on / off for switches', () => {
    const it2 = { ...base, detail: { changes: { shipping_fee: { old: 0, new: 40 }, shop_open: { old: true, new: false }, closed_message: { old: null, new: 'ปิดปีใหม่' } } } };
    expect(detailLines(it2)).toEqual([{ k: 'Shipping fee', old: '0', v: '40' }, { k: 'Shop open', old: 'On', v: 'Off' }, { k: 'Closed message', old: '—', v: 'ปิดปีใหม่' }]);
    expect(itemText(it2)).toBe('Online shop');
    expect(itemText({ ...base, entity: 'finance_bank_accounts', entity_id: 'SCB' })).toBe('Bank account · SCB');
  });
  it('a price change shows the price name and both prices', () => {
    const p = { ...base, src: 'products' as const, entity: 'sku', entity_id: 'FG-000147', action: 'product.change', detail: { changes: { selling_price: { old: 280, new: 300 } } } };
    expect(detailLines(p)).toEqual([{ k: 'Selling price', old: '280', v: '300' }]);
    expect(itemText(p)).toBe('FG-000147');
  });
  it('a status change reads from → to; the number people know comes first', () => {
    const o = { ...base, src: 'orders' as const, entity: 'order', entity_id: 'uuid-1', ref: 'ORD-000041', action: 'order.status', detail: { from: 'new', to: 'confirmed', note: null } };
    expect(detailLines(o)).toEqual([{ k: 'Status', old: 'new', v: 'confirmed' }]);
    expect(itemText(o)).toBe('ORD-000041');
    expect(actionLabel('order.status')).toBe('Changed an order status');
  });
  it('an unknown action is still readable; a redemption has a name', () => {
    expect(actionLabel('evidence.something_new')).toBe('evidence something new');
    expect(actionLabel('redemption.approved')).toBe('Reward redemption');
  });
  it('long values are cut, lists joined', () => {
    expect(valueText('x'.repeat(100))).toHaveLength(80);
    expect(valueText(['a', 'b'])).toBe('a, b');
    expect(valueText('')).toBe('—');
  });
});
