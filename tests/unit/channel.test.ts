import { describe, expect, it } from 'vitest';
import { currentEntry, hasEntryParams, parseEntry, pendingTarget, rememberEntry, storeTarget, takePendingTarget, visitorKey, type Entry } from '../../src/lib/channel';

class Mem implements Storage {
  m = new Map<string, string>();
  get length() { return this.m.size; }
  clear() { this.m.clear(); }
  getItem(k: string) { return this.m.has(k) ? this.m.get(k)! : null; }
  key(i: number) { return [...this.m.keys()][i] ?? null; }
  removeItem(k: string) { this.m.delete(k); }
  setItem(k: string, v: string) { this.m.set(k, String(v)); }
}
const CHROME = 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36';
const p = (search: string, referrer = '', ua = CHROME, inLiff = false) => parseEntry(search, referrer, ua, inLiff);

describe('parseEntry', () => {
  it('reads an explicit link', () => {
    const r = p('?src=Instagram&cmp=Summer2026&p=TC-1');
    expect(r).toMatchObject({ product: 'TC-1', category: null, explicit: true });
    expect(r.entry).toMatchObject({ source: 'instagram', campaign: 'summer2026', landing: 'TC-1' });
  });
  it.each([
    ['https://l.facebook.com/l.php?u=x', 'facebook'],
    ['https://m.facebook.com/', 'facebook'],
    ['https://lm.facebook.com/l.php', 'messenger'],
    ['https://l.instagram.com/?u=x', 'instagram'],
    ['https://line.me/R/x', 'line'],
    ['https://example.org/x', 'website'],
    ['', 'direct'],
    ['not a url', 'direct'],
  ])('referrer %s -> %s', (ref, src) => {
    expect(p('', ref).entry.source).toBe(src);
  });
  it('keeps only the host of another website', () => {
    expect(p('', 'https://example.org/secret/path?q=1').entry.referrer).toBe('example.org');
  });
  it('inside LIFF is line', () => {
    expect(p('', '', CHROME, true).entry.source).toBe('line');
  });
  it('the in-app browser of Instagram without a referrer is instagram', () => {
    expect(p('', '', 'Mozilla/5.0 (iPhone) Mobile/15E148 Instagram 300.0.0.0 (iPhone14,5; iOS 17_0)').entry.source).toBe('instagram');
  });
  it('the in-app browser of Messenger without a referrer is messenger', () => {
    expect(p('', '', 'Mozilla/5.0 (iPhone) [FBAN/MessengerForiOS;FBAV/450.0]').entry.source).toBe('messenger');
  });
  it('the in-app browser of Facebook without a referrer is facebook', () => {
    expect(p('', '', 'Mozilla/5.0 (Linux; Android 14) [FB_IAB/FB4A;FBAV/450.0;]').entry.source).toBe('facebook');
  });
  it('an explicit source wins over the referrer', () => {
    expect(p('?src=fb_page', 'https://l.instagram.com/').entry.source).toBe('fb_page');
  });
  it('nonsense is dropped', () => {
    const r = p(`?src=%3Cb%3E&cmp=${'x'.repeat(41)}&p=%3Cscript%3E`);
    expect(r.entry.source).toBe('direct');
    expect(r.entry.campaign).toBeNull();
    expect(r.product).toBeNull();
    expect(r.explicit).toBe(true);
  });
  it('a category link lands on the category', () => {
    const r = p('?src=line&c=Kratom%20drink');
    expect(r.category).toBe('Kratom drink');
    expect(r.entry.landing).toBe('c:Kratom_drink');
  });
  it('hasEntryParams sees any of the four', () => {
    expect(hasEntryParams('?p=X')).toBe(true);
    expect(hasEntryParams('?entry=liff')).toBe(false);
    expect(hasEntryParams('')).toBe(false);
  });
});

const E = (source: string, at = '2026-12-14T00:00:00.000Z'): Entry => ({ source, campaign: null, referrer: null, landing: null, at });

describe('rememberEntry', () => {
  const T = Date.parse('2026-12-14T10:00:00Z');
  it('keeps the first touch for ever', () => {
    const s = new Mem();
    rememberEntry(E('instagram'), true, T, s);
    const r = rememberEntry(E('facebook'), true, T + 86_400_000, s);
    expect(r.first.source).toBe('instagram');
    expect(r.visit.source).toBe('facebook');
    expect(currentEntry(s).first?.source).toBe('instagram');
  });
  it('a link with parameters starts a new visit', () => {
    const s = new Mem();
    rememberEntry(E('instagram'), true, T, s);
    expect(rememberEntry(E('line'), true, T + 60_000, s)).toMatchObject({ isNewVisit: true, visit: { source: 'line' } });
  });
  it('coming back within 30 minutes is the same visit', () => {
    const s = new Mem();
    rememberEntry(E('instagram'), true, T, s);
    expect(rememberEntry(E('direct'), false, T + 10 * 60_000, s)).toMatchObject({ isNewVisit: false, visit: { source: 'instagram' } });
  });
  it('coming back after 31 minutes is a new visit', () => {
    const s = new Mem();
    rememberEntry(E('instagram'), true, T, s);
    rememberEntry(E('direct'), false, T + 20 * 60_000, s);              // seen again at 20 min
    expect(rememberEntry(E('direct'), false, T + 51 * 60_000 + 1, s)).toMatchObject({ isNewVisit: true, visit: { source: 'direct' } });
  });
  it('a broken stored value is replaced', () => {
    const s = new Mem();
    s.setItem('tc.entry.first', '{oops');
    expect(rememberEntry(E('website'), false, T, s).first.source).toBe('website');
  });
});

describe('visitorKey and the pending target', () => {
  it('the visitor key is random hex and stays', () => {
    const s = new Mem();
    const k = visitorKey(s);
    expect(k).toMatch(/^[0-9a-f]{32}$/);
    expect(visitorKey(s)).toBe(k);
  });
  it('the target is read once', () => {
    const s = new Mem();
    storeTarget({ product: 'TC-1', category: null }, s);
    expect(pendingTarget(s)).toEqual({ product: 'TC-1', category: null });
    expect(takePendingTarget(s)).toEqual({ product: 'TC-1', category: null });
    expect(takePendingTarget(s)).toEqual({ product: null, category: null });
  });
});
