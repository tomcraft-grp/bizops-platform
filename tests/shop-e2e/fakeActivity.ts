// The server activity log part of the fake backend (Activity log → All activity). It mirrors the CONTRACT of activity_feed / activity_note of
// supabase/migrations/20261208100000_activity_log.sql (tested for real by supabase/tests/activity_log.sql): ADMIN / SUPER_ADMIN only, a period of at most
// 366 days, filters by source / person / text, newest first, pages with a cursor, "people" with the first page only. It proves the SCREEN, nothing more.
// (no parameter properties: Playwright loads this file with Node's strip-only TypeScript)
import type { FakeShop } from './fakeBackend';
import { NOT_HANDLED } from './fakeWallet';

export type FActivity = { src: string; id: number; at: string; actor: string | null; who: string; entity: string; entity_id: string | null; ref?: string | null; action: string; detail: Record<string, unknown> };
const fail = (message: string): never => { throw Object.assign(new Error(message), {}); };

export class FakeActivity {
  installed = true;              // false = a database without the activity log migration
  items: FActivity[] = [];
  calls: Record<string, unknown>[] = [];
  notes: string[] = [];
  private shop: FakeShop;
  constructor(shop: FakeShop) { this.shop = shop; }

  rpc(fn: string, a: Record<string, unknown>): unknown {
    switch (fn) {
      case 'activity_note': {
        if (!this.installed) fail('Could not find the function public.activity_note(p_action) in the schema cache');
        if (a.p_action !== 'logout') fail('ACTIVITY_BAD_ACTION: only logout can be recorded');
        this.notes.push(String(a.p_action)); return null;
      }
      case 'activity_feed': {
        if (!this.installed) fail('Could not find the function public.activity_feed in the schema cache');
        this.calls.push(a);
        if (!['ADMIN', 'SUPER_ADMIN'].includes(this.shop.profile.role)) fail('ACTIVITY_NOT_ALLOWED: only managers and the owner can read the activity log');
        const from = Date.parse(String(a.p_from)), to = Date.parse(String(a.p_to));
        if (!from || !to || to < from) fail('ACTIVITY_BAD_PERIOD: choose a start and an end date');
        if (to - from > 366 * 864e5) fail('ACTIVITY_PERIOD_TOO_LONG: at most one year at a time');
        const limit = Number(a.p_limit ?? 100), q = String(a.p_q ?? '').trim().toLowerCase();
        const key = (r: FActivity) => `${r.at}|${r.src}|${String(r.id).padStart(12, '0')}`;
        const inPeriod = this.items.filter((r) => Date.parse(r.at) >= from && Date.parse(r.at) < to && (!a.p_source || r.src === a.p_source))
          .sort((x, y) => key(y).localeCompare(key(x)));
        const cur = a.p_cursor as { at: string; src: string; id: number } | null;
        const f = inPeriod.filter((r) => (!a.p_actor || r.actor === a.p_actor)
          && (!q || [r.who, r.entity_id ?? '', r.ref ?? '', r.action, JSON.stringify(r.detail)].some((s) => s.toLowerCase().includes(q)))
          && (!cur || key(r) < key({ ...r, at: cur.at, src: cur.src, id: cur.id })));
        const page = f.slice(0, limit), more = f.length > limit, last = page[page.length - 1];
        const people = cur ? null : [...new Map(inPeriod.filter((r) => r.actor).map((r) => [r.actor, { id: r.actor, name: r.who }])).values()].sort((x, y) => x.name.localeCompare(y.name));
        return { items: page, more, next: more ? { at: last.at, src: last.src, id: last.id } : null, people };
      }
      default: return NOT_HANDLED;
    }
  }
}
