// The scheduled reports part of the fake backend (Reports → Scheduled reports). It mirrors the CONTRACT of report_admin_list / report_admin_save /
// report_admin_set_active / report_preview / report_send_now of supabase/migrations/20261209100000_report_schedules.sql (tested for real by
// supabase/tests/report_schedules.sql): managers read, only the owner (SUPER_ADMIN) changes, every field checked. It proves the SCREEN, nothing more.
// (no parameter properties: Playwright loads this file with Node's strip-only TypeScript)
import type { FakeShop } from './fakeBackend';
import { NOT_HANDLED } from './fakeWallet';

type Sched = {
  id: string; name: string; frequency: string; covers: string; hour: number; weekday: number | null; month_day: number | null; sections: string[];
  send_line: boolean; send_telegram: boolean; active: boolean; created_at: string; updated_at: string;
};
type FRun = { id: string; schedule_id: string; name: string; trigger: string; label: string; status: string; note: string | null; created_at: string; message: string; line: unknown; telegram: unknown };
const fail = (message: string): never => { throw Object.assign(new Error(message), {}); };
const DAYS = ['จันทร์', 'อังคาร', 'พุธ', 'พฤหัสบดี', 'ศุกร์', 'เสาร์', 'อาทิตย์'];
const SECTIONS = ['sales', 'payments', 'expenses', 'bank', 'activity'];

export class FakeReports {
  installed = true;              // false = a database without the scheduled reports migration
  channels = { line: true, telegram: false };
  schedules: Sched[] = [];
  runs: FRun[] = [];
  private shop: FakeShop;
  private n = 0;
  constructor(shop: FakeShop) { this.shop = shop; }

  private whenText(s: Sched) {
    const hh = `${String(s.hour).padStart(2, '0')}:00 น.`;
    if (s.frequency === 'weekly') return `ทุกวัน${DAYS[(s.weekday ?? 1) - 1]} เวลา ${hh}`;
    if (s.frequency === 'monthly') return `ทุกวันที่ ${s.month_day} ของเดือน เวลา ${hh}`;
    return `ทุกวัน เวลา ${hh}`;
  }
  private label(s: { frequency: string; covers: string }) {
    if (s.frequency === 'daily') return s.covers === 'previous' ? '8 ธ.ค. 2569' : '9 ธ.ค. 2569 (ถึงเวลาส่ง)';
    if (s.frequency === 'weekly') return s.covers === 'previous' ? '30 พ.ย. – 6 ธ.ค. 2569' : '7 – 9 ธ.ค. 2569 (ถึงเวลาส่ง)';
    return s.covers === 'previous' ? 'พฤศจิกายน 2569' : '1 – 9 ธ.ค. 2569 (ถึงเวลาส่ง)';
  }
  private text(name: string, sections: string[], label: string) {
    const part: Record<string, string> = {
      sales: '🛒 ร้านออนไลน์\n• ออเดอร์ 25 รายการ ยอด 16,346.00 บาท', payments: '💰 รับเงิน\n• ค้างชำระ 23 ใบ 15,162.00 บาท',
      expenses: '🧾 รายจ่าย\n• 4 รายการ 1,250.00 บาท', bank: '🏦 ธนาคารและเงินสด\n• SCB 1,701.00 บาท', activity: '🔐 กิจกรรม\n• เปลี่ยนการตั้งค่า 2 ครั้ง',
    };
    return [`📊 ${name}`, `ช่วง: ${label}`, ...sections.map((x) => part[x]), 'ข้อมูลจากเซิร์ฟเวอร์เท่านั้น'].join('\n\n');
  }
  private canRead() { if (!['ADMIN', 'SUPER_ADMIN'].includes(this.shop.profile.role)) fail('REPORT_NOT_ALLOWED: only managers and the owner can see scheduled reports'); }
  private canEdit() { if (this.shop.profile.role !== 'SUPER_ADMIN') fail('REPORT_NOT_ALLOWED: only the owner (Super Admin) can change scheduled reports'); }
  private check(p: Record<string, unknown>) {
    const name = String(p.name ?? '').trim();
    if (!name || name.length > 80) fail('REPORT_BAD_NAME: give the report a name (at most 80 characters)');
    if (!['daily', 'weekly', 'monthly'].includes(String(p.frequency))) fail('REPORT_BAD_FREQUENCY: daily, weekly or monthly');
    if (!['previous', 'current'].includes(String(p.covers))) fail('REPORT_BAD_COVERS: the last period or this one');
    const hour = Number(p.hour); if (!(hour >= 0 && hour <= 23)) fail('REPORT_BAD_HOUR: choose an hour from 00 to 23');
    if ((p.frequency === 'weekly') !== (p.weekday != null)) fail('REPORT_BAD_WEEKDAY: choose the day of the week');
    if ((p.frequency === 'monthly') !== (p.month_day != null)) fail('REPORT_BAD_MONTH_DAY: choose a day from 1 to 28');
    const sections = (p.sections as string[]) ?? [];
    if (!sections.length || sections.some((x) => !SECTIONS.includes(x))) fail('REPORT_BAD_SECTIONS: choose at least one part of the report');
    if (!p.send_line && !p.send_telegram) fail('REPORT_NO_CHANNEL: choose LINE, Telegram or both');
    return { name, sections: SECTIONS.filter((x) => sections.includes(x)) };
  }
  private json(s: Sched) {
    const last = this.runs.find((r) => r.schedule_id === s.id);
    return { ...s, when_text: this.whenText(s), last_run: last ? { at: last.created_at, label: last.label, status: last.status } : null };
  }
  private send(s: Sched, trigger: string): FRun {
    const label = this.label(s), notes: string[] = [];
    if (s.send_line && !this.channels.line) notes.push('LINE ยังไม่ได้ผูกกลุ่มแอดมิน');
    if (s.send_telegram && !this.channels.telegram) notes.push('Telegram ยังไม่ได้ผูกกลุ่มแอดมิน');
    const line = s.send_line && this.channels.line ? { status: 'queued', error: null, sent_at: null } : null;
    const telegram = s.send_telegram && this.channels.telegram ? { status: 'queued', error: null, sent_at: null } : null;
    const run: FRun = {
      id: `run-${++this.n}`, schedule_id: s.id, name: s.name, trigger, label, status: line || telegram ? 'queued' : 'skipped',
      note: notes.length ? notes.join(' · ') : null, created_at: new Date().toISOString(), message: this.text(s.name, s.sections, label), line, telegram,
    };
    this.runs.unshift(run);
    return run;
  }

  rpc(fn: string, a: Record<string, unknown>): unknown {
    if (!fn.startsWith('report_')) return NOT_HANDLED;
    if (!this.installed) fail(`Could not find the function public.${fn} in the schema cache`);
    switch (fn) {
      case 'report_admin_list': {
        this.canRead();
        return { can_edit: this.shop.profile.role === 'SUPER_ADMIN', channels: this.channels, schedules: this.schedules.map((s) => this.json(s)), runs: this.runs.slice(0, 50) };
      }
      case 'report_admin_save': {
        this.canEdit();
        const p = a.p as Record<string, unknown>;
        const { name, sections } = this.check(p);
        const now = new Date().toISOString();
        const base = { name, frequency: String(p.frequency), covers: String(p.covers), hour: Number(p.hour), weekday: (p.weekday as number) ?? null, month_day: (p.month_day as number) ?? null,
          sections, send_line: !!p.send_line, send_telegram: !!p.send_telegram, active: p.active !== false, updated_at: now };
        if (p.id) {
          const s = this.schedules.find((x) => x.id === p.id) ?? fail('REPORT_NOT_FOUND: this scheduled report was not found');
          Object.assign(s, base);
          return this.json(s);
        }
        if (this.schedules.length >= 20) fail('REPORT_TOO_MANY: at most 20 scheduled reports');
        const s: Sched = { id: `sch-${++this.n}`, created_at: now, ...base };
        this.schedules.push(s);
        return this.json(s);
      }
      case 'report_admin_set_active': {
        this.canEdit();
        const s = this.schedules.find((x) => x.id === a.p_id) ?? fail('REPORT_NOT_FOUND: this scheduled report was not found');
        s.active = !!a.p_active;
        return this.json(s);
      }
      case 'report_preview': {
        this.canRead();
        const p = a.p as Record<string, unknown>;
        const sections = ((p.sections as string[]) ?? []).filter((x) => SECTIONS.includes(x));
        if (!sections.length) fail('REPORT_BAD_SECTIONS: choose at least one part of the report');
        const label = this.label({ frequency: String(p.frequency), covers: String(p.covers) });
        return { label, text: this.text(String(p.name ?? '').trim() || 'รายงาน', sections, label) };
      }
      case 'report_send_now': {
        this.canEdit();
        const s = this.schedules.find((x) => x.id === a.p_id) ?? fail('REPORT_NOT_FOUND: this scheduled report was not found');
        const r = this.send(s, 'manual');
        return { id: r.id, status: r.status, note: r.note, label: r.label };
      }
    }
    return NOT_HANDLED;
  }
}
