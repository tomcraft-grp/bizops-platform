import { describe, expect, it } from 'vitest';
import { cleanCode, isMfaRequired, mfaStepFor, qrImageSrc } from '../../src/auth/mfa';
import { thaiForError } from '../../src/lib/errorText';

describe('isMfaRequired (the server refused a SUPER_ADMIN without the 6-digit code)', () => {
  it('true for the refusal of the pre-request check', () => {
    expect(isMfaRequired({ code: '42501', message: 'MFA_REQUIRED: a SUPER_ADMIN must enter the 6-digit code from the authenticator app' })).toBe(true);
  });
  it('false for any other refusal, for no error and for a look-alike that is not 42501', () => {
    expect(isMfaRequired({ code: '42501', message: 'permission denied for table profiles' })).toBe(false);
    expect(isMfaRequired({ code: 'P0001', message: 'MFA_REQUIRED: x' })).toBe(false);
    expect(isMfaRequired(null)).toBe(false);
  });
});

describe('mfaStepFor (which screen)', () => {
  it('a verified authenticator app -> type the code; none (or only a half-done set-up) -> set it up', () => {
    expect(mfaStepFor([{ factor_type: 'totp', status: 'verified' }])).toBe('verify');
    expect(mfaStepFor([{ factor_type: 'totp', status: 'unverified' }])).toBe('enroll');
    expect(mfaStepFor([])).toBe('enroll');
    expect(mfaStepFor(undefined)).toBe('enroll');
  });
});

describe('cleanCode', () => {
  it('keeps the digits only, at most 6 (a pasted "123 456" works)', () => {
    expect(cleanCode('123 456')).toBe('123456');
    expect(cleanCode('12a3-45678')).toBe('123456');
  });
});

describe('the message an old open tab shows after go-live', () => {
  it('is Thai and says what to do', () => {
    expect(thaiForError('MFA_REQUIRED: a SUPER_ADMIN must enter the 6-digit code from the authenticator app')).toContain('รหัส 6 หลัก');
  });
});

describe('qrImageSrc (the QR picture Supabase Auth sends, made safe for an <img>)', () => {
  it('encodes the SVG so a # or a quote inside it does not cut the picture short', () => {
    const src = qrImageSrc('data:image/svg+xml;utf-8,<svg fill="#000"><rect/></svg>');
    expect(src.startsWith('data:image/svg+xml;charset=utf-8,')).toBe(true);
    expect(src).not.toContain('#');
    expect(decodeURIComponent(src.slice('data:image/svg+xml;charset=utf-8,'.length))).toBe('<svg fill="#000"><rect/></svg>');
  });
  it('also takes the bare SVG, and leaves a base64 picture as it is', () => {
    expect(decodeURIComponent(qrImageSrc('<svg/>').split(',')[1])).toBe('<svg/>');
    expect(qrImageSrc('data:image/png;base64,AAAA')).toBe('data:image/png;base64,AAAA');
  });
});
