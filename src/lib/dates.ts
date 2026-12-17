// The one date format of the whole application: DD/MM/YYYY (17/12/2026), and DD/MM/YYYY HH:mm for a date with a time.
// Only what people SEE and TYPE uses it. What is stored and sent stays as it was: ISO yyyy-mm-dd for a day, yyyy-mm-ddTHH:mm for a
// wall-clock time, full ISO instants for timestamps. Sorting and filtering always use those values, never the text made here.
//
// Time zones: a calendar day (yyyy-mm-dd) is a day, not an instant: it is formatted from its digits and never through Date, so it can
// never move by a day whatever the computer's zone. An instant is shown on the computer's own clock (as before), or on the shop's
// Bangkok clock where a screen asks for it (the *Bkk functions).

const p2 = (n: number) => String(n).padStart(2, '0');
const DAY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const ISO_DAY_START = /^(\d{4})-(\d{2})-(\d{2})/;

/** 17/12/2026 from its parts. */
export const dmy = (y: number, m: number, d: number) => `${p2(d)}/${p2(m)}/${y}`;

/** Is y-m-d a real calendar day (no 31/02)? */
export function isRealDay(y: number, m: number, d: number): boolean {
  if (!(y >= 1000 && y <= 9999 && m >= 1 && m <= 12 && d >= 1 && d <= 31)) return false;
  const t = new Date(Date.UTC(y, m - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d;
}

/** Parts of an instant on a given clock: the computer's own (no zone) or e.g. 'Asia/Bangkok'. */
function parts(d: Date, timeZone?: string) {
  if (!timeZone) return { y: d.getFullYear(), m: d.getMonth() + 1, d: d.getDate(), h: d.getHours(), mi: d.getMinutes() };
  const o: Record<string, string> = {};
  for (const p of new Intl.DateTimeFormat('en-GB', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(d)) o[p.type] = p.value;
  return { y: Number(o.year), m: Number(o.month), d: Number(o.day), h: Number(o.hour) % 24, mi: Number(o.minute) };
}

/**
 * DD/MM/YYYY. A calendar day 'yyyy-mm-dd' is formatted from its digits (never shifted by a time zone); an instant on the computer's
 * clock, or on `timeZone`'s. '' for nothing or something that is not a date.
 */
export function fmtDate(v: string | Date | null | undefined, timeZone?: string): string {
  if (v == null || v === '') return '';
  if (typeof v === 'string') {
    const m = DAY_RE.exec(v);
    if (m) return dmy(+m[1], +m[2], +m[3]);
  }
  const d = typeof v === 'string' ? new Date(v) : v;
  if (Number.isNaN(d.getTime())) return '';
  const x = parts(d, timeZone);
  return dmy(x.y, x.m, x.d);
}

/** DD/MM/YYYY HH:mm (24-hour) of an instant, or of a wall-clock 'yyyy-mm-ddTHH:mm' (formatted from its digits). */
export function fmtDateTime(v: string | Date | null | undefined, timeZone?: string): string {
  if (v == null || v === '') return '';
  if (typeof v === 'string') {
    const w = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::\d{2}(?:\.\d+)?)?$/.exec(v);   // no zone: a wall clock, not an instant
    if (w) return `${dmy(+w[1], +w[2], +w[3])} ${w[4]}:${w[5]}`;
    const m = DAY_RE.exec(v);
    if (m) return dmy(+m[1], +m[2], +m[3]);
  }
  const d = typeof v === 'string' ? new Date(v) : v;
  if (Number.isNaN(d.getTime())) return '';
  const x = parts(d, timeZone);
  return `${dmy(x.y, x.m, x.d)} ${p2(x.h)}:${p2(x.mi)}`;
}

/** DD/MM (a chart axis, a short list): the day of a 'yyyy-mm-dd' key or of an instant. */
export function fmtDayMonth(v: string | Date | null | undefined, timeZone?: string): string {
  const s = fmtDate(v, timeZone);
  return s ? s.slice(0, 5) : '';
}

/** MM/YYYY of a 'yyyy-mm' month key (or of a day / an instant). */
export function fmtMonth(v: string | null | undefined): string {
  if (!v) return '';
  const m = /^(\d{4})-(\d{2})$/.exec(v);
  if (m) return `${m[2]}/${m[1]}`;
  const s = fmtDate(v);
  return s ? s.slice(3) : '';
}

// ------------------------------------------------------------------------------------------------ typing a date
/**
 * What was typed in a date field, as 'yyyy-mm-dd'; null when it is not (yet) a complete real day. Accepts D/M/YYYY with / . or - between
 * the parts, 8 digits DDMMYYYY, and an ISO 'yyyy-mm-dd' (pasted, or filled in by a test). Never reads it as month/day.
 */
export function parseDate(text: string | null | undefined): string | null {
  const s = String(text ?? '').trim();
  if (!s) return null;
  let y: number, m: number, d: number;
  let r = DAY_RE.exec(s);
  if (r) { y = +r[1]; m = +r[2]; d = +r[3]; }
  else if ((r = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(s))) { d = +r[1]; m = +r[2]; y = +r[3]; }
  else if ((r = /^(\d{2})(\d{2})(\d{4})$/.exec(s))) { d = +r[1]; m = +r[2]; y = +r[3]; }
  else return null;
  return isRealDay(y, m, d) ? `${y}-${p2(m)}-${p2(d)}` : null;
}

/** What was typed in a date-and-time field, as 'yyyy-mm-ddTHH:mm'; null when incomplete or not real. Also accepts 'yyyy-mm-ddTHH:mm'. */
export function parseDateTime(text: string | null | undefined): string | null {
  const s = String(text ?? '').trim();
  if (!s) return null;
  let r = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{1,2}):(\d{2})(?::\d{2})?$/.exec(s);
  let y: number, m: number, d: number, h: number, mi: number;
  if (r) { y = +r[1]; m = +r[2]; d = +r[3]; h = +r[4]; mi = +r[5]; }
  else if ((r = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})[ ,T]+(\d{1,2})[:.](\d{2})$/.exec(s))) { d = +r[1]; m = +r[2]; y = +r[3]; h = +r[4]; mi = +r[5]; }
  else return null;
  if (!isRealDay(y, m, d) || h > 23 || mi > 59) return null;
  return `${y}-${p2(m)}-${p2(d)}T${p2(h)}:${p2(mi)}`;
}

/**
 * Helps while typing digits: 17122026 shows as 17/12/2026 as it is typed, and with `time` 171220261030 as 17/12/2026 10:30. Text that
 * already has separators, or an ISO date, is left as typed (only trimmed to its longest length); deleting is never fought.
 */
export function maskDate(next: string, prev: string, time = false): string {
  const max = time ? 16 : 10;
  if (next.length < prev.length) return next;                                          // deleting: leave it
  if (ISO_DAY_START.test(next)) return next.slice(0, time ? 19 : 10);                     // ISO pasted / filled in
  if (/[^\d/ :]/.test(next)) return next.slice(0, max);                                  // other text: leave it (the field shows it is not a date)
  // separators only where this mask puts them (17/12/2026 10:30)? then the digits decide; else (1/2/2026) the text stays as typed
  const SEP: Record<number, string> = { 2: '/', 5: '/', 10: ' ', 13: ':' };
  for (let i = 0; i < next.length; i++) if (!/\d/.test(next[i]) && SEP[i] !== next[i]) return next.slice(0, max);
  if (SEP[next.length - 1] && next.length - 1 < max) return next;                          // a separator just typed where it belongs: keep it
  const d = next.replace(/\D/g, '');
  let out = d.slice(0, 2);
  if (d.length > 2) out += '/' + d.slice(2, 4);
  if (d.length > 4) out += '/' + d.slice(4, 8);
  if (time && d.length > 8) out += ' ' + d.slice(8, 10);
  if (time && d.length > 10) out += ':' + d.slice(10, 12);
  return out.slice(0, max);
}

/** The placeholder of the fields, the same everywhere. */
export const DATE_PLACEHOLDER = 'DD/MM/YYYY';
export const DATETIME_PLACEHOLDER = 'DD/MM/YYYY HH:mm';
