// Two-step sign-in for SUPER_ADMIN (docs/mfa.md). The server decides who needs it (public.mfa_pre_request, migration 20261217110000):
// a SUPER_ADMIN who has typed only the password is refused with MFA_REQUIRED, and the app answers by showing the code screen.

export type MfaStep = 'ok' | 'verify' | 'enroll';

/** The server refused because the 6-digit code has not been entered yet (42501 = HTTP 403, message MFA_REQUIRED: …). */
export const isMfaRequired = (err: { code?: string; message?: string } | null | undefined): boolean =>
  !!err && err.code === '42501' && /^MFA_REQUIRED\b/.test(err.message ?? '');

/** An authenticator app already set up and confirmed -> type its code; otherwise (none, or a set-up left half-way) -> set one up. */
export const mfaStepFor = (factors: { factor_type: string; status: string }[] | null | undefined): 'verify' | 'enroll' =>
  (factors ?? []).some((f) => f.factor_type === 'totp' && f.status === 'verified') ? 'verify' : 'enroll';

/** What the person typed or pasted, as the 6 digits the server expects ("123 456" -> "123456"). */
export const cleanCode = (s: string): string => s.replace(/\D/g, '').slice(0, 6);

/** Supabase Auth sends the QR as raw SVG markup behind "data:image/svg+xml;utf-8,". Unencoded, a # in it ends the address and the picture
 *  breaks, so the SVG is encoded here. A picture already in base64 is left as it is. */
export function qrImageSrc(qr: string): string {
  if (/^data:[^,]*;base64,/.test(qr)) return qr;
  const svg = qr.replace(/^data:image\/svg\+xml[^,]*,/, '');
  return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
}
