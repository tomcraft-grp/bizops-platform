import { describe, expect, it } from 'vitest';
import { csvRows, isEmptyReport, rates, rowLabel, shownRows, type ChannelRow } from '../../src/lib/channelReport';

const row = (p: Partial<ChannelRow>): ChannelRow => ({ level: 'source', source: 'instagram', campaign: null, landings: 0, signups: 0, approved: 0, orders: 0, revenue: 0, customers: 0, returning: 0, ...p });

describe('rates', () => {
  it('works out sign-ups per landing, orders per sign-up and the average order value', () => {
    expect(rates(row({ landings: 4, signups: 2, orders: 1, revenue: 250 }))).toEqual({ signupRate: 0.5, orderRate: 0.5, aov: 250 });
  });
  it('gives null, not Infinity or NaN, when there is nothing to divide by', () => {
    expect(rates(row({ landings: 0, signups: 0, orders: 0, revenue: 0 }))).toEqual({ signupRate: null, orderRate: null, aov: null });
    expect(rates(row({ landings: 0, signups: 3, orders: 2, revenue: 100 }))).toEqual({ signupRate: null, orderRate: 2 / 3, aov: 50 });
  });
});

describe('rowLabel', () => {
  it('names every kind of row', () => {
    expect(rowLabel(row({ level: 'all', source: null }))).toBe('All channels');
    expect(rowLabel(row({ source: 'instagram' }))).toBe('Instagram');
    expect(rowLabel(row({ source: 'untracked' }))).toBe('Before channel tracking');
    expect(rowLabel(row({ source: 'unknown' }))).toBe('Unknown');
    expect(rowLabel(row({ source: 'tiktok' }))).toBe('tiktok');
    expect(rowLabel(row({ level: 'campaign', campaign: 'summer' }))).toBe('summer');
    expect(rowLabel(row({ level: 'campaign', campaign: null }))).toBe('(no campaign)');
  });
});

describe('isEmptyReport', () => {
  it('is empty when the all-channels row has only zeros', () => {
    expect(isEmptyReport([row({ level: 'all', source: null })])).toBe(true);
    expect(isEmptyReport([row({ level: 'all', source: null, landings: 1 })])).toBe(false);
    expect(isEmptyReport([])).toBe(true);
  });
});

describe('csvRows', () => {
  const rows = [
    row({ level: 'all', source: null, landings: 4, signups: 2, approved: 1, orders: 1, revenue: 250, customers: 1, returning: 0 }),
    row({ landings: 3, signups: 1, approved: 1, orders: 1, revenue: 250, customers: 1 }),
    row({ level: 'campaign', campaign: 'summer', landings: 3, signups: 1, approved: 1, orders: 1, revenue: 250, customers: 1 }),
  ];
  it('has a header and one line per channel, the total last, without campaign lines unless asked', () => {
    const out = csvRows(rows, false);
    expect(out[0]).toEqual(['Channel', 'Campaign', 'Landings', 'Sign-ups', 'Approved', 'Orders', 'Revenue', 'Average order', 'Sign-ups per landing %', 'Orders per sign-up %', 'Customers', 'Returning']);
    expect(out).toHaveLength(3);
    expect(out[1]).toEqual(['Instagram', '', 3, 1, 1, 1, 250, 250, 33.3, 100, 1, 0]);
    expect(out[2][0]).toBe('All channels');
  });
  it('adds the campaign lines under their channel when asked, and translates the words', () => {
    const out = csvRows(rows, true, (s) => (s === 'Channel' ? 'ช่องทาง' : s));
    expect(out).toHaveLength(4);
    expect(out[0][0]).toBe('ช่องทาง');
    expect(out[2].slice(0, 2)).toEqual(['Instagram', 'summer']);
  });
  it('leaves a rate empty when it cannot be worked out', () => {
    const out = csvRows([row({ level: 'all', source: null })], false);
    expect(out[1].slice(7, 10)).toEqual(['', '', '']);
  });
});

describe('the refusal for someone who may not see the report', () => {
  it('is explained in Thai (the database says it in English)', async () => {
    const { thaiForError } = await import('../../src/lib/errorText');
    expect(thaiForError('You are not allowed to see sales by channel')).toBe('คุณไม่มีสิทธิ์ดูยอดขายตามช่องทาง');
  });
});

describe('shownRows by campaign', () => {
  it('leaves out a "(no campaign)" line that only repeats its channel line', () => {
    const rows = [
      row({ level: 'all', source: null, orders: 5 }),
      row({ source: 'instagram', orders: 3 }), row({ level: 'campaign', source: 'instagram', campaign: 'summer', orders: 2 }), row({ level: 'campaign', source: 'instagram', campaign: null, orders: 1 }),
      row({ source: 'untracked', orders: 2 }), row({ level: 'campaign', source: 'untracked', campaign: null, orders: 2 }),
    ];
    const shown = shownRows(rows, true).map((r) => `${r.level}:${r.source}:${r.campaign}`);
    expect(shown).toEqual(['source:instagram:null', 'campaign:instagram:summer', 'campaign:instagram:null', 'source:untracked:null', 'all:null:null']);
  });
});
