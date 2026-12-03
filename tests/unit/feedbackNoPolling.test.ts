// Owner's choice 2026-12-04 (Supabase log volume): feedback asks the server only when somebody uses it (the back-office bell also every 3 hours on screen).
// Nothing reads them when the app opens: the bell reads when opened, after "mark as read" and every 3 h on screen; the Feedback pages when they open.
import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';

const src = (f: string) => readFileSync(f, 'utf8');

describe('feedback never polls (log volume)', () => {
  it('no timer on the feedback screens', () => {
    for (const f of ['src/pages/FeedbackIssues.tsx', 'src/pages/customer/FeedbackCenter.tsx']) expect(src(f), f).not.toMatch(/setInterval|setTimeout\(\s*refresh/);
  });

  it('the back-office bell reads on opening the bell, after mark-as-read and every 3 hours while on screen; nothing at sign-in', () => {
    const shell = src('src/ui/Shell.tsx');
    expect(shell).toContain('const FEEDBACK_BELL_EVERY_MS = 3 * 60 * 60_000;');
    const hook = shell.slice(shell.indexOf('function useFeedbackUnread'), shell.indexOf('return { n, check }'));
    expect(hook).toContain('const off = onFeedbackRead(check);');
    expect(hook).toContain("setInterval(() => { if (document.visibilityState === 'visible') check(); }, FEEDBACK_BELL_EVERY_MS)");
    expect(hook).not.toMatch(/^\s*check\(\);/m);                                  // no read when the hook starts (sign-in)
    expect(hook.match(/setInterval/g)).toHaveLength(1);
    expect(shell).toContain('onClick={() => { if (!open) checkFeedback(); tg(); }}');
  });

  it('the customer badge does not read when the app opens: only the Feedback page does', () => {
    const c = src('src/pages/customer/FeedbackCenter.tsx');
    const hook = c.slice(c.indexOf('export function useFeedbackNotifications'), c.indexOf('return { items'));
    expect(hook).not.toMatch(/useEffect/);
    expect(c).toContain('useEffect(() => { load(); notes.refresh(); }, [load]);');
  });

  it('mark-as-read tells the bell (event), and the unsubscribe stops it', async () => {
    const target = new EventTarget();
    vi.stubGlobal('window', target);
    vi.resetModules();
    vi.doMock('../../src/lib/supabase', () => ({ supabase: { rpc: async () => ({ error: null }) } }));
    const api = await import('../../src/lib/feedbackApi');
    const cb = vi.fn();
    const off = api.onFeedbackRead(cb);
    await api.markNotificationsRead(['x']);
    expect(cb).toHaveBeenCalledTimes(1);
    off();
    await api.markNotificationsRead();
    expect(cb).toHaveBeenCalledTimes(1);
    vi.unstubAllGlobals(); vi.doUnmock('../../src/lib/supabase');
  });
});
