import { describe, expect, it } from 'vitest';
import { makeTempPassword, sha256Hex, validateSignup, validateLogin } from '../../supabase/functions/_shared/customerAccount';

const good = { email: 'A@Mail.com ', password: 'goodpass1', name: ' Somchai ', phone: '081-234-5678', consent: true };

describe('validateSignup', () => {
  it('cleans a good sign-up', () => {
    expect(validateSignup(good)).toEqual({ ok: true, value: { email: 'a@mail.com', password: 'goodpass1', name: 'Somchai', phone: '0812345678', consent: true } });
  });
  it.each([
    [{ ...good, email: 'x@line.invalid' }, 'email'],
    [{ ...good, email: 'not-an-email' }, 'email'],
    [{ ...good, email: `${'a'.repeat(250)}@b.co` }, 'email'],
    [{ ...good, password: 'short' }, 'password'],
    [{ ...good, password: 'x'.repeat(73) }, 'password'],
    [{ ...good, email: 'a@mail.com', password: 'A@MAIL.COM' }, 'password_like_email'],
    [{ ...good, email: 'abcdefgh@mail.com', password: 'ABCDEFGH' }, 'password_like_email'],
    [{ ...good, phone: '12345' }, 'phone'],
    [{ ...good, phone: '' }, 'phone'],
    [{ ...good, consent: false }, 'consent'],
    [{ ...good, name: 'x'.repeat(101) }, 'name'],
    [{ ...good, name: '   ' }, 'name'],
  ])('refuses %j with %s', (input, code) => {
    expect(validateSignup(input)).toEqual({ ok: false, code });
  });
  it('refuses something that is not an object', () => {
    expect(validateSignup(null)).toEqual({ ok: false, code: 'email' });
    expect(validateSignup('x')).toEqual({ ok: false, code: 'email' });
  });
});

describe('validateLogin (a LINE member adds an e-mail login)', () => {
  it('takes e-mail and password with the sign-up rules, nothing else', () => {
    expect(validateLogin({ email: ' A@B.co ', password: 'longenough1' })).toEqual({ ok: true, value: { email: 'a@b.co', password: 'longenough1' } });
  });
  it('refuses what sign-up refuses', () => {
    expect(validateLogin({ email: 'line_x@line.invalid', password: 'longenough1' })).toEqual({ ok: false, code: 'email' });
    expect(validateLogin({ email: 'a@b.co', password: 'short' })).toEqual({ ok: false, code: 'password' });
    expect(validateLogin({ email: 'somebody@b.co', password: 'somebody' })).toEqual({ ok: false, code: 'password_like_email' });
    expect(validateLogin(null)).toEqual({ ok: false, code: 'email' });
  });
});

describe('makeTempPassword', () => {
  it('is 10 unambiguous characters and never repeats', () => {
    const all = Array.from({ length: 50 }, makeTempPassword);
    for (const p of all) expect(p).toMatch(/^[A-HJ-NP-Za-km-z2-9]{10}$/);
    expect(new Set(all).size).toBe(50);
  });
});

describe('sha256Hex', () => {
  it('hashes like everybody else', async () => {
    expect(await sha256Hex('a')).toBe('ca978112ca1bbdcafac231b39a23dc4da786eff8147c4e72b9807785afee48bb');
  });
});
