import { describe, expect, it } from 'vitest';
import { jwtAal, superAdminNeedsCode } from '../../supabase/functions/_shared/aal';

// a token as Supabase Auth makes it: header.payload.signature, base64url (the signature is checked by auth.getUser before this is read)
const tok = (payload: unknown) => ['eyJhbGciOiJIUzI1NiJ9', Buffer.from(JSON.stringify(payload)).toString('base64url'), 'sig'].join('.');

describe('jwtAal (two-step sign-in level of a verified token)', () => {
  it('reads aal2 after the 6-digit code and aal1 after the password only', () => {
    expect(jwtAal(tok({ sub: 'u', aal: 'aal2' }))).toBe('aal2');
    expect(jwtAal(tok({ sub: 'u', aal: 'aal1' }))).toBe('aal1');
  });
  it('reads a payload whose base64url needs padding and has - and _', () => {
    expect(jwtAal(tok({ sub: 'ü?>>', aal: 'aal2', n: '~~~' }))).toBe('aal2');
  });
  it('no claim, garbage or an empty token -> null', () => {
    expect(jwtAal(tok({ sub: 'u' }))).toBeNull();
    expect(jwtAal('a.b.c')).toBeNull();
    expect(jwtAal('')).toBeNull();
  });
});

describe('superAdminNeedsCode', () => {
  it('only a SUPER_ADMIN without aal2 is stopped', () => {
    expect(superAdminNeedsCode('SUPER_ADMIN', tok({ aal: 'aal1' }))).toBe(true);
    expect(superAdminNeedsCode('SUPER_ADMIN', tok({}))).toBe(true);
    expect(superAdminNeedsCode('SUPER_ADMIN', tok({ aal: 'aal2' }))).toBe(false);
    expect(superAdminNeedsCode('ADMIN', tok({ aal: 'aal1' }))).toBe(false);
    expect(superAdminNeedsCode(undefined, tok({ aal: 'aal1' }))).toBe(false);
  });
});
