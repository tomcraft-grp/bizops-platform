// Reports → Scheduled reports (phase 3, owner 2026-12-08): every text has Thai, and the form sends only what the server accepts.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { TH } from '../../src/lib/i18n';
import { coversText, draftPayload, draftProblem, NEW_DRAFT, SECTIONS, WEEKDAYS, type Draft } from '../../src/lib/reportScheduleApi';

const THAI = /[ก-๿]/;
const src = readFileSync('src/reports/ScheduledReports.tsx', 'utf8') + readFileSync('src/lib/reportScheduleApi.ts', 'utf8');
const quoted = (re: RegExp) => [...src.matchAll(re)].map((m) => m[1]);
const texts = [...new Set([
  ...SECTIONS.flatMap((s) => [s.label, s.hint]), ...WEEKDAYS,
  ...(['daily', 'weekly', 'monthly'] as const).flatMap((f) => [coversText(f, 'previous'), coversText(f, 'current')]),
  ...quoted(/<Tx>([^<{]+)<\/Tx>/g), ...quoted(/\b(?:title|sub|label)="([^"]+)"/g), ...quoted(/t\(lang, '([^']+)'\)/g), ...quoted(/return '([^']+)';/g),
  ...quoted(/label: '([^']+)'/g), ...quoted(/: '([A-Z][^']+)'(?=[,}])/g),
  "e.g. Yesterday's summary", 'Scheduled report', 'Scheduled reports',
])].filter((s) => /[A-Za-z]{2}/.test(s) && !['LINE', 'Telegram', 'Asia/Bangkok'].includes(s));

describe('Thai of Reports → Scheduled reports', () => {
  it('finds the texts', () => expect(texts.length).toBeGreaterThan(60));
  it('every text has Thai', () => expect(texts.filter((s) => !THAI.test(TH[s] ?? ''))).toEqual([]));
});

describe('the form', () => {
  const d = (p: Partial<Draft>): Draft => ({ ...NEW_DRAFT, name: 'Daily', ...p });
  it('a new report: yesterday at 08:00, to LINE, four parts', () => {
    expect(NEW_DRAFT).toMatchObject({ frequency: 'daily', covers: 'previous', hour: 8, send_line: true, send_telegram: false, active: true });
    expect(NEW_DRAFT.sections).toEqual(['sales', 'payments', 'expenses', 'bank']);
  });
  it('sends the day of the week only for weekly and the day of the month only for monthly', () => {
    expect(draftPayload(d({ frequency: 'daily', weekday: 3, month_day: 5 }))).toMatchObject({ weekday: null, month_day: null });
    expect(draftPayload(d({ frequency: 'weekly', weekday: 3, month_day: 5 }))).toMatchObject({ weekday: 3, month_day: null });
    expect(draftPayload(d({ frequency: 'monthly', weekday: 3, month_day: 5 }))).toMatchObject({ weekday: null, month_day: 5 });
    expect(draftPayload(d({ name: '  Sales  ' })).name).toBe('Sales');
  });
  it('checks what the server checks', () => {
    expect(draftProblem(d({}))).toBeNull();
    expect(draftProblem(d({ name: '   ' }))).toBe('Give the report a name.');
    expect(draftProblem(d({ name: 'x'.repeat(81) }))).toBe('The name is at most 80 characters.');
    expect(draftProblem(d({ sections: [] }))).toBe('Choose at least one part of the report.');
    expect(draftProblem(d({ send_line: false, send_telegram: false }))).toBe('Choose LINE, Telegram or both.');
  });
  it('names the period in words', () => {
    expect(coversText('daily', 'previous')).toBe('Yesterday (the whole day)');
    expect(coversText('weekly', 'current')).toBe('This week, up to the send time');
    expect(coversText('monthly', 'previous')).toBe('Last month (the whole month)');
  });
});
