// Reports → All reports, the report buttons and Activity log: every text has Thai with the same placeholders, and the hub shows each person only
// the reports their role may open (owner 2026-12-08: phase 1 of separating Reports / Activity log / Settings).
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { TH } from '../../src/lib/i18n';
import { REPORT_GROUPS, visibleGroups } from '../../src/reports/ReportHub';
import { CSV_HEADER } from '../../src/lib/channelReport';

const THAI = /[ก-๿]/;
const read = (f: string) => readFileSync(f, 'utf8');
const quoted = (s: string, re: RegExp) => [...s.matchAll(re)].map((m) => m[1].replace(/\\'/g, "'"));
const SOURCES = ['src/activity/ActivityPage.tsx', 'src/ui/ReportTools.tsx', 'src/pages/Reports.tsx', 'src/reports/ChannelReport.tsx'].map(read);
const texts = [...new Set([
  ...REPORT_GROUPS.flatMap((g) => [g.title, ...g.items.flatMap((r) => [r.title, r.desc])]),
  ...SOURCES.flatMap((s) => quoted(s, /<Tx>([^<{]+)<\/Tx>/g)),
  ...SOURCES.flatMap((s) => quoted(s, /\b(?:title|desc|sub|label)="([^"]+)"/g)),
  ...SOURCES.flatMap((s) => quoted(s, /\blabel: '((?:[^'\\]|\\.)*)'/g)),
  // Sales by channel: the CSV header and the row names (lib/channelReport.ts)
  ...CSV_HEADER, 'All channels', 'Before channel tracking', 'Unknown', '(no campaign)',
  // the texts left in Settings and Team & access where the logs used to be, and the menu
  'Delivery log', 'The messages sent and their results are in Activity log.', 'Open the delivery log', 'Nothing has failed.',
  'Who did what on this computer is now in Activity log.', 'Open Activity log', 'Activity log',
])].filter((s) => /[A-Za-z]{2}/.test(s) && !['LINE', 'Telegram', 'CSV', '· VAT'].includes(s));

describe('Thai of Reports → All reports and Activity log', () => {
  it('finds the texts', () => expect(texts.length).toBeGreaterThan(40));
  it('every text has Thai', () => expect(texts.filter((s) => !THAI.test(TH[s] ?? ''))).toEqual([]));
  it('the placeholders are the same', () => {
    const ph = (s: string) => [...s.matchAll(/\{\w+\}/g)].map((m) => m[0]).sort().join();
    expect(texts.filter((s) => TH[s] && ph(s) !== ph(TH[s]))).toEqual([]);
  });
});

describe('All reports shows only what the role may open', () => {
  const titles = (perms: string[]) => visibleGroups(perms).flatMap((g) => g.items.map((r) => r.title));
  it('the owner sees every report', () => expect(titles(['*']).length).toBe(REPORT_GROUPS.flatMap((g) => g.items).length));
  it('a cashier (no reports, no accounting, no cost) sees only the open pages and receivables', () => {
    const cashier = ['pos:view', 'orders:view', 'customers:view', 'receivables:view', 'catalog:view'];
    expect(titles(cashier)).toEqual(['Expense reports', 'Bank & cash books', 'Outstanding & aging']);
  });
  it('without finance:cost the inventory value is hidden, the stock count is not', () => {
    const t = titles(['reports:view', 'inventory:view']);
    expect(t).not.toContain('Inventory valuation'); expect(t).toContain('Stock on hand');
  });
  it('every link goes to a page of the back office, with a known tab', () => {
    for (const r of REPORT_GROUPS.flatMap((g) => g.items)) expect(r.to).toMatch(/^\/(reports|accounting|expenses|receivables|inventory|profit|payments)(\?tab=[a-z-]+)?$/);
  });
});
