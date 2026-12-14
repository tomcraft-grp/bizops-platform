// line-auth: which account a LINE sign-in opens (supabase/functions/_shared/lineAccount.ts, docs/multichannel.md round 2).
import { describe, expect, it } from 'vitest';
import { resolveLineUser, type LineDeps } from '../../supabase/functions/_shared/lineAccount';

const deps = (o: { profile?: { id: string; status: string } | null; email?: string | null; create?: { error?: string; exists?: boolean } }) => {
  const calls: string[] = [];
  const d: LineDeps = {
    profileByLine: async (id) => { calls.push(`profile:${id}`); return o.profile ?? null; },
    authEmail: async (uid) => { calls.push(`email:${uid}`); return o.email === undefined ? null : o.email; },
    createUser: async (email) => { calls.push(`create:${email}`); return o.create ?? {}; },
  };
  return { d, calls };
};

describe('resolveLineUser', () => {
  it('an existing LINE member keeps the synthetic address and nothing is created', async () => {
    const { d, calls } = deps({ profile: { id: 'p1', status: 'active' }, email: 'line_uabc@line.invalid' });
    expect(await resolveLineUser(d, 'Uabc', {})).toEqual({ ok: true, userId: 'p1', email: 'line_uabc@line.invalid' });
    expect(calls.some((c) => c.startsWith('create:'))).toBe(false);
  });
  it('a LINE member who added an e-mail login signs in with LINE into the same account', async () => {
    const { d, calls } = deps({ profile: { id: 'p1', status: 'active' }, email: 'a@b.co' });
    expect(await resolveLineUser(d, 'Uabc', {})).toEqual({ ok: true, userId: 'p1', email: 'a@b.co' });
    expect(calls).toEqual(['profile:Uabc', 'email:p1']);
  });
  it('a new LINE id makes the synthetic account (lower-cased id)', async () => {
    const { d, calls } = deps({ profile: null });
    expect(await resolveLineUser(d, 'UAbC', {})).toEqual({ ok: true, userId: null, email: 'line_uabc@line.invalid' });
    expect(calls).toContain('create:line_uabc@line.invalid');
  });
  it('an address that already exists is fine (made before, LINE id not saved yet)', async () => {
    const { d } = deps({ profile: null, create: { error: 'A user with this email address has already been registered', exists: true } });
    expect(await resolveLineUser(d, 'Uabc', {})).toEqual({ ok: true, userId: null, email: 'line_uabc@line.invalid' });
  });
  it('any other create error is a 500', async () => {
    const { d } = deps({ profile: null, create: { error: 'database down' } });
    expect(await resolveLineUser(d, 'Uabc', {})).toEqual({ ok: false, status: 500, error: 'Could not create user: database down' });
  });
  it('a disabled member gets 403 and never a new account', async () => {
    const { d, calls } = deps({ profile: { id: 'p1', status: 'disabled' }, email: 'a@b.co' });
    expect(await resolveLineUser(d, 'Uabc', {})).toEqual({ ok: false, status: 403, error: 'This account has been disabled. Please contact the shop.' });
    expect(calls.some((c) => c.startsWith('create:'))).toBe(false);
  });
  it('a profile whose sign-in record is missing is a 500, never a new account', async () => {
    const { d, calls } = deps({ profile: { id: 'p1', status: 'active' }, email: null });
    expect((await resolveLineUser(d, 'Uabc', {})).ok).toBe(false);
    expect(calls.some((c) => c.startsWith('create:'))).toBe(false);
  });
});
