// Scheduled reports (supabase/migrations/20261209100000_report_schedules.sql): a summary from the SERVER's data sent by itself to the LINE / Telegram
// admin group. The server decides who may read (ADMIN / SUPER_ADMIN) and change (SUPER_ADMIN), checks every field, and writes the message.
import { supabase } from './supabase';

export type ReportSection = 'sales' | 'payments' | 'expenses' | 'bank' | 'activity';
export type Frequency = 'daily' | 'weekly' | 'monthly';
export type Covers = 'previous' | 'current';
export type Schedule = {
  id: string; name: string; frequency: Frequency; covers: Covers; hour: number; weekday: number | null; month_day: number | null; sections: ReportSection[];
  send_line: boolean; send_telegram: boolean; active: boolean; when_text: string; created_at: string; updated_at: string;
  last_run: { at: string; label: string; status: 'queued' | 'skipped' } | null;
};
export type Delivery = { status: 'queued' | 'sending' | 'sent' | 'failed' | 'dead' | 'skipped'; error: string | null; sent_at: string | null } | null;
export type Run = {
  id: string; schedule_id: string; name: string; trigger: 'schedule' | 'manual'; label: string; status: 'queued' | 'skipped'; note: string | null; created_at: string;
  message: string; line: Delivery; telegram: Delivery;
};
export type ScheduleList = { can_edit: boolean; channels: { line: boolean; telegram: boolean }; schedules: Schedule[]; runs: Run[] };
export type Draft = Pick<Schedule, 'name' | 'frequency' | 'covers' | 'hour' | 'weekday' | 'month_day' | 'sections' | 'send_line' | 'send_telegram' | 'active'> & { id?: string };

export const SECTIONS: { v: ReportSection; label: string; hint: string }[] = [
  { v: 'sales', label: 'Online shop', hint: 'Orders and their total, cancellations, best sellers, orders waiting now' },
  { v: 'payments', label: 'Money received', hint: 'Payments received, slips waiting to be checked, invoices still owed' },
  { v: 'expenses', label: 'Expenses', hint: 'Expenses and their total, the biggest categories, waiting for approval' },
  { v: 'bank', label: 'Bank & cash', hint: 'Each bank account and cash wallet: its balance now, money in and out' },
  { v: 'activity', label: 'Activity', hint: 'Settings changed, access changed, failed sign-ins' },
];
export const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
export const NEW_DRAFT: Draft = { name: '', frequency: 'daily', covers: 'previous', hour: 8, weekday: 1, month_day: 1, sections: ['sales', 'payments', 'expenses', 'bank'], send_line: true, send_telegram: false, active: true };

/** What the form sends: the day of the week only for weekly, the day of the month only for monthly (the server refuses anything else). */
export function draftPayload(d: Draft) {
  return { ...d, name: d.name.trim(), weekday: d.frequency === 'weekly' ? d.weekday : null, month_day: d.frequency === 'monthly' ? d.month_day : null };
}
/** The form's own check, before asking the server (which checks again). English text; the page translates. */
export function draftProblem(d: Draft): string | null {
  if (!d.name.trim()) return 'Give the report a name.';
  if (d.name.trim().length > 80) return 'The name is at most 80 characters.';
  if (!d.sections.length) return 'Choose at least one part of the report.';
  if (!d.send_line && !d.send_telegram) return 'Choose LINE, Telegram or both.';
  return null;
}
/** The period in words, for the form: "the day before" or "today, up to the send time", etc. */
export function coversText(f: Frequency, c: Covers): string {
  if (f === 'daily') return c === 'previous' ? 'Yesterday (the whole day)' : 'Today, up to the send time';
  if (f === 'weekly') return c === 'previous' ? 'Last week (Monday to Sunday)' : 'This week, up to the send time';
  return c === 'previous' ? 'Last month (the whole month)' : 'This month, up to the send time';
}
export const isScheduleMissing = (message: string) => /schema cache|does not exist|Could not find the function/i.test(message);

async function call<T>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await supabase.rpc(fn, args);
  if (error) throw new Error(error.message);
  return data as T;
}
export const schedules = {
  list: () => call<ScheduleList>('report_admin_list'),
  save: (d: Draft) => call<Schedule>('report_admin_save', { p: draftPayload(d) }),
  setActive: (id: string, active: boolean) => call<Schedule>('report_admin_set_active', { p_id: id, p_active: active }),
  preview: (d: Draft) => call<{ label: string; text: string }>('report_preview', { p: draftPayload(d) }),
  sendNow: (id: string) => call<{ id: string; status: 'queued' | 'skipped'; note: string | null; label: string }>('report_send_now', { p_id: id }),
};
