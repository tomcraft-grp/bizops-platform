// The customer <-> LINE member part of the fake backend. It mirrors the CONTRACT of supabase/migrations/20261213100000_customer_line_links.sql, which is tested for real
// (on the live project, in a transaction that always rolls back) by supabase/tests/customer_line_links.sql. This file proves the SCREENS only.
// Kept the way the database does it: staff only; one current row per card, one linked row per member; a taken member or a card that already has a member needs move = true;
// a switched-off member is refused; ending keeps the row; sync records a card that carries a LINE id only when that card never had a row and the member is free.
// (no parameter properties: Playwright loads this file with Node's strip-only TypeScript)
import type { FakeShop } from './fakeBackend';
import { NOT_HANDLED } from './fakeWallet';

export interface FRel {
  id: string; device_id: string; local_id: string; local_code: string | null; local_name: string | null; local_phone: string | null; profile_id: string | null;
  status: 'linked' | 'pending' | 'ended'; source: 'staff' | 'device'; linked_at: string; ended_at: string | null; end_reason: string | null;
}
const fail = (message: string): never => { throw new Error(message); };

export class FakeCustomerLine {
  shop: FakeShop;
  rows: FRel[] = [];
  /** false = a database WITHOUT the migration */
  installed = true;
  calls: { fn: string; args: Record<string, unknown> }[] = [];
  private seq = 0;
  constructor(shop: FakeShop) { this.shop = shop; }

  /** the LINE id the fake gives a member (the members list of the fake has none) */
  static lineId = (id: string) => `U${id.replace(/[^a-z0-9]/gi, '')}0000000000`;
  private member(id: string | null) {
    if (!id) return null;
    const m = this.shop.members.find((x) => x.id === id);
    return m ? { id: m.id, display_name: m.display_name, phone: m.phone, line_user_id: FakeCustomerLine.lineId(m.id), status: m.status, role: m.role, joined_at: m.created_at } : null;
  }
  json(r: FRel) {
    return { id: r.id, device_id: r.device_id, local_id: r.local_id, local_code: r.local_code, local_name: r.local_name, local_phone: r.local_phone, status: r.status, source: r.source,
      linked_at: r.linked_at, linked_by_name: 'Owner', ended_at: r.ended_at, ended_by_name: r.ended_at ? 'Owner' : null, end_reason: r.end_reason,
      member: this.member(r.profile_id), member_removed: r.status === 'linked' && !this.member(r.profile_id) };
  }
  /** a relationship straight in the fake (as if made earlier, maybe on another device) */
  seed(over: Partial<FRel> & { device_id: string; local_id: string }): FRel {
    const r: FRel = { id: `cl-${++this.seq}`, local_code: null, local_name: null, local_phone: null, profile_id: null, status: 'linked', source: 'staff',
      linked_at: new Date(Date.now() - 86_400_000).toISOString(), ended_at: null, end_reason: null, ...over };
    this.rows.push(r); return r;
  }
  current = (device: string, id: string) => this.rows.find((r) => r.device_id === device && r.local_id === id && r.status !== 'ended');
  private end(r: FRel, reason: string) { r.status = 'ended'; r.ended_at = new Date().toISOString(); r.end_reason = reason; }
  private state(device: string) {
    const cur: Record<string, unknown> = {}; const ended: Record<string, unknown> = {};
    for (const r of this.rows.filter((x) => x.device_id === device)) {
      if (r.status !== 'ended') cur[r.local_id] = this.json(r);
      else if (!ended[r.local_id] || String((ended[r.local_id] as { ended_at: string }).ended_at) < String(r.ended_at)) ended[r.local_id] = this.json(r);
    }
    return { current: cur, last_ended: ended };
  }

  rpc(fn: string, a: Record<string, unknown>): unknown {
    if (!fn.startsWith('customer_line_')) return NOT_HANDLED;
    this.calls.push({ fn, args: { ...a } });
    if (!this.installed) fail(`Could not find the function public.${fn} in the schema cache`);
    if (this.shop.profile.role !== 'ADMIN' && this.shop.profile.role !== 'SUPER_ADMIN') fail('You are not allowed to link customers to LINE');
    const now = new Date().toISOString();
    switch (fn) {
      case 'customer_line_state': return this.state(String(a.p_device));
      case 'customer_line_overview': return this.rows.filter((r) => r.status !== 'ended').map((r) => this.json(r));
      case 'customer_line_history': return this.rows.filter((r) => (a.p_member ? r.profile_id === a.p_member : r.device_id === a.p_device && r.local_id === a.p_local_id))
        .sort((x, y) => y.linked_at.localeCompare(x.linked_at)).map((r) => this.json(r));
      case 'customer_line_sync': {
        const device = String(a.p_device); let recorded = 0;
        for (const it of (a.p_items as { id: string; code: string; name: string; phone: string | null; line: string | null }[])) {
          const cur = this.current(device, it.id);
          if (cur) Object.assign(cur, { local_code: it.code, local_name: it.name, local_phone: it.phone });
          if (!it.line || it.line.startsWith('account:') || this.rows.some((r) => r.device_id === device && r.local_id === it.id)) continue;
          const m = this.shop.members.find((x) => FakeCustomerLine.lineId(x.id) === it.line);
          if (!m || this.rows.some((r) => r.profile_id === m.id && r.status === 'linked')) continue;
          this.seed({ device_id: device, local_id: it.id, local_code: it.code, local_name: it.name, local_phone: it.phone, profile_id: m.id, source: 'device', linked_at: now }); recorded++;
        }
        return { ...this.state(device), recorded };
      }
      case 'customer_line_link': {
        const device = String(a.p_device); const id = String(a.p_local_id);
        const m = this.shop.members.find((x) => x.id === a.p_member) ?? fail('MEMBER_NOT_FOUND: this LINE member no longer exists');
        if (m.status !== 'active') fail('MEMBER_DISABLED: this LINE member is switched off; switch the account on first');
        const cur = this.current(device, id);
        const card = { local_code: (a.p_local_code as string) ?? null, local_name: String(a.p_local_name), local_phone: (a.p_local_phone as string) ?? null };
        if (cur?.status === 'linked' && cur.profile_id === m.id) { Object.assign(cur, card); return { link: this.json(cur), ended: [], unchanged: true }; }
        const other = this.rows.find((r) => r.profile_id === m.id && r.status === 'linked');
        if (other && !a.p_move) fail(`MEMBER_TAKEN: ${m.display_name} is already linked to ${other.local_name} (${other.local_code})`);
        if (cur?.status === 'linked' && !a.p_move) fail('CUSTOMER_HAS_MEMBER: this customer is already linked to another LINE member');
        const ended: unknown[] = [];
        if (other) { this.end(other, (a.p_reason as string) || `moved to ${card.local_name}`); ended.push(this.json(other)); }
        if (cur) { this.end(cur, (a.p_reason as string) || (cur.status === 'pending' ? 'LINE connected' : `changed to ${m.display_name}`)); ended.push(this.json(cur)); }
        const r = this.seed({ device_id: device, local_id: id, ...card, profile_id: m.id, linked_at: now });
        return { link: this.json(r), ended, unchanged: false };
      }
      case 'customer_line_set_pending': {
        const device = String(a.p_device); const id = String(a.p_local_id); const cur = this.current(device, id);
        if (a.p_pending) {
          if (cur?.status === 'linked') fail('ALREADY_LINKED: this customer is already linked to a LINE member');
          if (cur) return this.json(cur);
          return this.json(this.seed({ device_id: device, local_id: id, local_code: (a.p_local_code as string) ?? null, local_name: (a.p_local_name as string) ?? null, local_phone: null, status: 'pending', linked_at: now }));
        }
        if (!cur || cur.status !== 'pending') return null;
        this.end(cur, 'no longer waiting'); return this.json(cur);
      }
      case 'customer_line_end': {
        const r = this.rows.find((x) => x.id === a.p_link) ?? fail('NOT_FOUND: relationship');
        if (r.status === 'ended') fail('ALREADY_ENDED: this relationship was already ended');
        this.end(r, (a.p_reason as string) || (r.status === 'pending' ? 'no longer waiting' : 'unlinked')); return this.json(r);
      }
      default: return fail(`Unknown function ${fn}`);
    }
  }
}
