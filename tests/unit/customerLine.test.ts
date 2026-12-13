// The small rules of the customer <-> LINE member screens (src/lib/customerLine.ts, src/domain/master.ts setCustomerLineIds). The database rules themselves are tested
// on the live project in a transaction that always rolls back (supabase/tests/customer_line_links.sql); these are the parts the browser decides on its own.
import { describe, expect, it } from 'vitest';
import { customerMatches, lineErrText, lineKind, lineMissing, maskLineId, memberMatches, memberNo, mirrorChanges, syncItems, type LineRel, type LineState } from '../../src/lib/customerLine';
import { setCustomerLineIds } from '../../src/domain/master';
import type { Customer, DB } from '../../src/domain/types';

const member = (id: string, line: string, over = {}) => ({ id, display_name: `Member ${id}`, phone: '0812345678', line_user_id: line, status: 'active' as const, role: 'USER', ...over });
const rel = (local: string, over: Partial<LineRel> = {}): LineRel => ({
  id: `r-${local}`, device_id: 'dev-1', local_id: local, local_code: 'M-0001', local_name: 'Somchai', local_phone: null, status: 'linked', source: 'staff',
  linked_at: '2026-12-13T00:00:00Z', linked_by_name: 'Owner', ended_at: null, ended_by_name: null, end_reason: null, member: member('p1', 'Uaaa111'), member_removed: false, ...over,
});
const cust = (id: string, lineUserId?: string): Customer => ({ id, code: `M-${id}`, name: `Customer ${id}`, phone: '0899999999', lineUserId, group: 'retail', creditLimit: 0, creditDays: 0,
  consent: { pdpa: true, marketing: false, at: '2026-12-01T00:00:00Z' }, createdAt: '2026-12-01T00:00:00Z' } as Customer);

describe('lineKind: the tag of a customer', () => {
  const st: LineState = { current: { c1: rel('c1'), c2: rel('c2', { status: 'pending', member: null }) }, last_ended: {} };
  it('the server decides: linked, waiting, or without LINE', () => {
    expect(lineKind(cust('c1'), st)).toBe('linked');
    expect(lineKind(cust('c2'), st)).toBe('pending');
    expect(lineKind(cust('c3'), st)).toBe('none');
  });
  it('once the server answered, a LINE id left on a card does not make it linked (the person unlinked it)', () => { expect(lineKind(cust('c3', 'Uzzz'), st)).toBe('none'); });
  it('without the server (not installed, no access), a LINE id kept on the card still shows as linked; an app account id does not', () => {
    expect(lineKind(cust('c3', 'Uzzz'), null)).toBe('linked');
    expect(lineKind(cust('c3', 'account:abc'), null)).toBe('none');
    expect(lineKind(cust('c3'), null)).toBe('none');
  });
});

describe('mirrorChanges: the LINE id kept on cards in this browser follows the server', () => {
  it('a linked card gets its member\'s LINE id', () => {
    expect(mirrorChanges([cust('c1')], { current: { c1: rel('c1') }, last_ended: {} })).toEqual({ c1: 'Uaaa111' });
  });
  it('nothing changes when it already matches', () => {
    expect(mirrorChanges([cust('c1', 'Uaaa111')], { current: { c1: rel('c1') }, last_ended: {} })).toEqual({});
  });
  it('a card unlinked (here or on another device) loses that member\'s id', () => {
    expect(mirrorChanges([cust('c1', 'Uaaa111')], { current: {}, last_ended: { c1: rel('c1', { status: 'ended', ended_at: '2026-12-13T01:00:00Z' }) } })).toEqual({ c1: null });
  });
  it('but keeps an id of a different member that the ended row was not about', () => {
    expect(mirrorChanges([cust('c1', 'Uother')], { current: {}, last_ended: { c1: rel('c1', { status: 'ended' }) } })).toEqual({});
  });
  it('a waiting card carries no LINE id', () => {
    expect(mirrorChanges([cust('c1', 'Uold')], { current: { c1: rel('c1', { status: 'pending', member: null }) }, last_ended: {} })).toEqual({ c1: null });
  });
  it('a removed member changes nothing on the card (nothing to copy)', () => {
    expect(mirrorChanges([cust('c1', 'Uaaa111')], { current: { c1: rel('c1', { member: null, member_removed: true }) }, last_ended: {} })).toEqual({});
  });
});

describe('setCustomerLineIds: one LINE id on one card, like the server', () => {
  const db = () => ({ customers: [cust('c1', 'Uaaa111'), cust('c2')], audit: [], meta: { seq: {} } } as unknown as DB);
  const ctx = { now: '2026-12-13T00:00:00Z', userId: 'u1' };
  it('moving an id takes it off the other card, and both changes are in the local audit', () => {
    const d = db();
    setCustomerLineIds(d, ctx, { c2: 'Uaaa111' });
    expect(d.customers.find((c) => c.id === 'c2')!.lineUserId).toBe('Uaaa111');
    expect(d.customers.find((c) => c.id === 'c1')!.lineUserId).toBeUndefined();
    expect(d.audit.map((a) => a.action)).toEqual(['customer.line_unlink', 'customer.line_link']);
  });
  it('clearing removes the id; an unknown card or no change does nothing', () => {
    const d = db();
    setCustomerLineIds(d, ctx, { c1: null, c9: 'Ux', c2: null });
    expect(d.customers.find((c) => c.id === 'c1')!.lineUserId).toBeUndefined();
    expect(d.audit).toHaveLength(1);
  });
});

describe('search and display', () => {
  const m = member('9557ae2b-ced8-4312-bc55-86cb2cb835ac', 'U3115e113f37ba5f99b084dc60d77e676', { display_name: "Kamlai'💫", phone: '0958249868' });
  it('a member is found by LINE name, phone, LINE id or member id', () => {
    expect(memberMatches(m, 'kamlai')).toBe(true);
    expect(memberMatches(m, '095-824')).toBe(true);
    expect(memberMatches(m, 'U3115e1')).toBe(true);
    expect(memberMatches(m, memberNo(m.id))).toBe(true);
    expect(memberMatches(m, '9557ae2b')).toBe(true);
    expect(memberMatches(m, 'somchai')).toBe(false);
    expect(memberMatches(m, '')).toBe(true);
  });
  it('a customer is found by name, code or phone digits', () => {
    const c = cust('c1');
    expect(customerMatches(c, 'customer c1')).toBe(true);
    expect(customerMatches(c, 'M-c1')).toBe(true);
    expect(customerMatches(c, '089-999')).toBe(true);
    expect(customerMatches(c, 'nobody')).toBe(false);
  });
  it('the LINE id is shortened on screen, the member id is 8 readable characters', () => {
    expect(maskLineId('U3115e113f37ba5f99b084dc60d77e676')).toBe('U3115e1…e676');
    expect(maskLineId(null)).toBe('—');
    expect(memberNo('9557ae2b-ced8-4312-bc55-86cb2cb835ac')).toBe('9557AE2B');
  });
  it('the cards sent to the server carry what the LINE members page shows and the LINE id of the card', () => {
    expect(syncItems([cust('c1', 'Uaaa111')])).toEqual([{ id: 'c1', code: 'M-c1', name: 'Customer c1', phone: '0899999999', line: 'Uaaa111' }]);
  });
});

describe('the database refusals in Thai', () => {
  it('each refusal has its own sentence, and the other customer is named', () => {
    expect(lineErrText("MEMBER_TAKEN: Kamlai is already linked to Somchai (M-0001)")).toBe('สมาชิก LINE คนนี้เชื่อมกับลูกค้าอื่นอยู่แล้ว (Somchai (M-0001))');
    expect(lineErrText('CUSTOMER_HAS_MEMBER: this customer is already linked to another LINE member')).toMatch(/คนอื่นอยู่แล้ว/);
    expect(lineErrText('MEMBER_DISABLED: x')).toMatch(/ถูกปิด/);
    expect(lineErrText('You are not allowed to link customers to LINE')).toMatch(/ไม่มีสิทธิ์/);
    expect(lineErrText('TypeError: Failed to fetch')).toMatch(/เชื่อมต่อ/);
  });
  it('a database without the migration is recognised, a refusal is not', () => {
    expect(lineMissing('Could not find the function public.customer_line_sync(p_device, p_items) in the schema cache')).toBe(true);
    expect(lineErrText('Could not find the function public.customer_line_sync(p_device, p_items) in the schema cache')).toMatch(/ยังไม่ได้ติดตั้ง/);
    expect(lineMissing('MEMBER_TAKEN: x')).toBe(false);
  });
});
