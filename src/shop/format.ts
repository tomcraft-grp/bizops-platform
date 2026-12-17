import type { ShopLang } from './i18n';
import { fmtDate, fmtDateTime } from '../lib/dates';

/** ฿1,010 / ฿1,010.50 — whole baht without decimals, satang only when there are some. */
export const baht = (n: number | null | undefined): string => {
  const v = Number.isFinite(n as number) ? (n as number) : 0;
  return '฿' + v.toLocaleString('en-US', { minimumFractionDigits: Number.isInteger(v) ? 0 : 2, maximumFractionDigits: 2 });
};
/** "6,000 คำ" from pack quantity + unit, '' when either is missing. */
export const packLabel = (pack: number | null | undefined, unit: string | null | undefined): string =>
  pack && unit ? `${Number(pack).toLocaleString('en-US')} ${unit}` : '';
/** 17/12/2026: one date format in the whole app, in both languages ('' for nothing or not a date). */
export const shopDate = (iso: string | undefined, _lang?: ShopLang): string => fmtDate(iso);
/** 17/12/2026 10:30 (Thai adds น.). */
export const shopDateTime = (iso: string | undefined, lang: ShopLang): string => {
  const s = fmtDateTime(iso);
  return s && lang === 'th' ? `${s} น.` : s;
};
/** Thai mobile numbers as typed by people: keep digits only. */
export const digits = (s: string): string => s.replace(/\D/g, '');
export const validPhone = (s: string): boolean => /^0\d{8,9}$/.test(digits(s));
