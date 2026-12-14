// Which account a LINE sign-in opens (line-auth; docs/multichannel.md, round 2).
// The account is found by the LINE id saved on the profile FIRST, so a LINE member whose login e-mail became a real address (they added an e-mail login,
// or an e-mail duplicate was merged into them) still opens the same account. Only a LINE id that no profile has makes the synthetic account, as before.
// Never makes a second account for a LINE id that a profile already has: a disabled profile is refused, a missing sign-in record is an error.
export interface LineDeps {
  profileByLine(lineUserId: string): Promise<{ id: string; status: string } | null>;
  authEmail(userId: string): Promise<string | null>;
  createUser(email: string, meta: Record<string, unknown>): Promise<{ error?: string; exists?: boolean }>;
}
export type LineUser = { ok: true; userId: string | null; email: string } | { ok: false; status: 403 | 500; error: string };

export const syntheticLineEmail = (lineUserId: string) => `line_${lineUserId.toLowerCase()}@line.invalid`;

export async function resolveLineUser(deps: LineDeps, lineUserId: string, meta: Record<string, unknown>): Promise<LineUser> {
  const profile = await deps.profileByLine(lineUserId);
  if (profile) {
    if (profile.status === 'disabled') return { ok: false, status: 403, error: 'This account has been disabled. Please contact the shop.' };
    const email = await deps.authEmail(profile.id);
    if (!email) return { ok: false, status: 500, error: 'Could not find the sign-in record of this LINE account' };
    return { ok: true, userId: profile.id, email };
  }
  const email = syntheticLineEmail(lineUserId);
  const created = await deps.createUser(email, meta);
  if (created.error && !created.exists && !/already|exists|registered/i.test(created.error)) {
    return { ok: false, status: 500, error: `Could not create user: ${created.error}` };
  }
  return { ok: true, userId: null, email };
}
