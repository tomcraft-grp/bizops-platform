// Two-step sign-in (docs/mfa.md): how strongly the caller signed in, read from their access token.
// Supabase Auth writes aal = 'aal1' after the password and 'aal2' after the 6-digit code from the authenticator app.
// Call this ONLY after auth.getUser(jwt) has accepted the token: this reads the claim, it does not check the signature.

/** The token's aal claim ('aal1' | 'aal2'), or null when it is missing or the token cannot be read. */
export function jwtAal(jwt: string): string | null {
  try {
    const part = jwt.split('.')[1];
    if (!part) return null;
    const b64 = part.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(part.length / 4) * 4, '=');
    const bytes = Uint8Array.from(atob(b64), (ch) => ch.charCodeAt(0));
    const aal = (JSON.parse(new TextDecoder().decode(bytes)) as { aal?: unknown }).aal;
    return typeof aal === 'string' ? aal : null;
  } catch {
    return null;
  }
}

/** A SUPER_ADMIN must have passed the 6-digit code (aal2) before an Edge Function acts for them; everybody else is not asked. */
export const superAdminNeedsCode = (role: string | null | undefined, jwt: string): boolean => role === 'SUPER_ADMIN' && jwtAal(jwt) !== 'aal2';
