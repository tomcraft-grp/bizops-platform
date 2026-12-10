// Security rules of the browser side (audit 2026-12). The database side is supabase/tests/security_access.sql.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const m = vi.hoisted(() => ({ rpc: vi.fn(), from: vi.fn() }));
vi.mock('../../src/lib/supabase', () => ({ supabase: { rpc: m.rpc, from: m.from } }));

import { csvCell, parseCSV, toCSV } from '../../src/lib/util';
import { issuesToCsv, listMyFeedback, type FeedbackIssue } from '../../src/lib/feedbackApi';
import { framedByAnotherSite, returnTo } from '../../src/auth/guards';

const read = (f: string) => fs.readFileSync(path.join(__dirname, '../..', f), 'utf8');

describe('CSV files for Excel', () => {
  it('a text that Excel would run as a formula is marked as text', () => {
    for (const evil of ['=HYPERLINK("http://evil","x")', '+cmd|\' /C calc\'!A0', '-2+3+cmd|x', '@SUM(1)', '\t=1+1', '\r=1+1', '\n=1+1']) expect(csvCell(evil), evil).toBe("'" + evil);
  });
  it('numbers, amounts, dashes and ordinary names stay as they are', () => {
    for (const ok of [-1250.5, 0, '-1,250.50', '-฿1,250.50', '+5%', '-', '--', 'สมชาย', 'a=b', '2026-12-10', '08-1234-5678', '']) expect(csvCell(ok)).toBe(String(ok));
    expect(csvCell(null)).toBe(''); expect(csvCell(undefined)).toBe('');
  });
  it('a file this app wrote is read back unchanged', () => {
    const rows = [['code', 'name'], ['1100', '=สูตร'], ['1200', '-ส่วนลด พิเศษ'], ['1300', "'อ้างอิง"]];
    expect(parseCSV(toCSV(rows))).toEqual(rows);
  });
  it('feedback typed by a customer is neutralised in the export', () => {
    const row = { id: 'FB-1', title: '=IMPORTXML("http://evil","//a")', submitter_label: '@evil' } as unknown as FeedbackIssue;
    const csv = issuesToCsv([row], () => '');
    expect(csv).toContain("\"'=IMPORTXML("); expect(csv).toContain(",'@evil,");
  });
  it('every CSV in the app is made by toCSV or issuesToCsv (the bank report has only dates, codes and numbers)', () => {
    const files: string[] = []; const walk = (d: string) => fs.readdirSync(d, { withFileTypes: true }).forEach((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : files.push(path.join(d, e.name))));
    walk(path.join(__dirname, '../../src'));
    const own = files.filter((f) => fs.readFileSync(f, 'utf8').split('\n').some((l) => l.includes('new Blob(') && l.includes('text/csv'))).map((f) => path.basename(f)).sort();
    expect(own).toEqual(['FeedbackIssues.tsx', 'PaymentsAdmin.tsx']);
  });
});

describe('where somebody goes after signing in', () => {
  it('is always a page of this app', () => {
    expect(returnTo({ pathname: '/shop-admin', search: '?order=1' })).toBe('/shop-admin?order=1');
    expect(returnTo({ pathname: '/', search: '' })).toBe('/');
    for (const p of ['//evil.example/x', '/\\evil.example/x', '\\\\evil.example', '/\t/evil.example']) expect(returnTo({ pathname: p, search: '' }), p).toMatch(/^\/[^/\\\s]/);
  });
});

describe('the back office inside another website', () => {
  const win = (o: object) => o as unknown as Window;
  it('a normal window and a frame of the same site are fine', () => {
    const w: Record<string, unknown> = { location: { origin: 'https://a' } }; w.self = w; w.top = w;
    expect(framedByAnotherSite(win(w))).toBe(false);
    expect(framedByAnotherSite(win({ self: 1, top: { location: { origin: 'https://a' } }, location: { origin: 'https://a' } }))).toBe(false);
  });
  it('a frame of another site is recognised, also when the browser refuses to say which', () => {
    expect(framedByAnotherSite(win({ self: 1, top: { location: { origin: 'https://evil' } }, location: { origin: 'https://a' } }))).toBe(true);
    expect(framedByAnotherSite(win({ self: 1, top: { get location() { throw new Error('SecurityError'); } }, location: { origin: 'https://a' } }))).toBe(true);
  });
});

describe('a customer reads their own feedback', () => {
  beforeEach(() => { m.rpc.mockReset(); m.from.mockReset(); });
  it('through the function that leaves the internal notes out', async () => {
    m.rpc.mockResolvedValue({ data: [{ id: 'FB-1' }], error: null });
    expect(await listMyFeedback()).toEqual([{ id: 'FB-1' }]); expect(m.rpc).toHaveBeenCalledWith('feedback_my_issues'); expect(m.from).not.toHaveBeenCalled();
  });
  it('from the table only when the database does not have the function yet', async () => {
    m.rpc.mockResolvedValue({ data: null, error: { code: 'PGRST202', message: 'Could not find the function' } });
    const q = { select: () => q, order: () => q, limit: () => q, is: () => Promise.resolve({ data: [{ id: 'FB-2' }], error: null }) }; m.from.mockReturnValue(q);
    expect(await listMyFeedback()).toEqual([{ id: 'FB-2' }]);
    m.rpc.mockResolvedValue({ data: null, error: { code: '42501', message: 'This account is not active' } });
    await expect(listMyFeedback()).rejects.toThrow();
  });
  it('the customer screen uses it', () => { expect(read('src/pages/customer/FeedbackCenter.tsx')).toContain('listMyFeedback()'); expect(read('src/pages/customer/FeedbackCenter.tsx')).not.toMatch(/\blistFeedback\b/); });
});

describe('packages and page', () => {
  it('the LINE SDK is newer than the versions with the cross-site scripting hole (2.20.0 - 2.31.0)', () => {
    const [a, b, c] = (JSON.parse(read('package.json')) as { dependencies: Record<string, string> }).dependencies['@line/liff'].split('.').map(Number);
    expect(a * 1e6 + b * 1e3 + c).toBeGreaterThanOrEqual(2_031_001);
  });
  it('the page forbids plug-ins, a foreign base address and forms to another site', () => {
    const html = read('index.html');
    for (const d of ["object-src 'none'", "base-uri 'self'", "form-action 'self'"]) expect(html).toContain(d);
  });
  it('no secret key in the source', () => {
    const files: string[] = []; const walk = (d: string) => fs.readdirSync(d, { withFileTypes: true }).forEach((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : files.push(path.join(d, e.name))));
    walk(path.join(__dirname, '../../src'));
    for (const f of files) expect(fs.readFileSync(f, 'utf8'), f).not.toMatch(/service_role|sb_secret_[A-Za-z0-9]|sbp_[a-f0-9]{20}|sk-ant-/);
  });
});
