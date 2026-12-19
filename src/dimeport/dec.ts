// Exact decimals for the money of one row (BigInt underneath): 0.1 + 0.2 is 0.3 here, and rounding is half away from zero, like PostgreSQL's round()
// on numeric, so what the table shows before saving is what the database stores. Value = v / 10^s.
export interface Dec { v: bigint; s: number }

const TEN = 10n;
const pow = (n: number) => TEN ** BigInt(n);

/** "1,234.56", "-0.5", ".5" → a decimal; anything else (empty included) → null. */
export function dec(text: string | number | null | undefined): Dec | null {
  if (text == null) return null;
  const s = String(text).replace(/,/g, '').trim();
  const m = /^(-)?(\d*)(?:\.(\d*))?$/.exec(s);
  if (!m || (!m[2] && !m[3])) return null;
  const frac = m[3] ?? '';
  const v = BigInt((m[2] || '0') + frac) * (m[1] ? -1n : 1n);
  return { v, s: frac.length };
}

const scaleTo = (a: Dec, s: number): bigint => a.v * pow(s - a.s);
const align = (a: Dec, b: Dec): [bigint, bigint, number] => { const s = Math.max(a.s, b.s); return [scaleTo(a, s), scaleTo(b, s), s]; };

export const add = (a: Dec, b: Dec): Dec => { const [x, y, s] = align(a, b); return { v: x + y, s }; };
export const sub = (a: Dec, b: Dec): Dec => { const [x, y, s] = align(a, b); return { v: x - y, s }; };
export const mul = (a: Dec, b: Dec): Dec => ({ v: a.v * b.v, s: a.s + b.s });
export const cmp = (a: Dec, b: Dec): number => { const [x, y] = align(a, b); return x < y ? -1 : x > y ? 1 : 0; };
export const ZERO: Dec = { v: 0n, s: 0 };
export const isNeg = (a: Dec) => a.v < 0n;
export const isZero = (a: Dec) => a.v === 0n;

/** n / d rounded half away from zero, for integers. */
function divRound(n: bigint, d: bigint): bigint {
  const neg = (n < 0n) !== (d < 0n);
  const an = n < 0n ? -n : n, ad = d < 0n ? -d : d;
  const q = an / ad, r = an % ad;
  const up = r * 2n >= ad ? q + 1n : q;
  return neg ? -up : up;
}

/** Rounded to `s` decimals, half away from zero. */
export function round(a: Dec, s: number): Dec {
  if (a.s <= s) return { v: scaleTo(a, s), s };
  return { v: divRound(a.v, pow(a.s - s)), s };
}

/** a / b to `s` decimals (half away from zero); null when b is zero. */
export function div(a: Dec, b: Dec, s: number): Dec | null {
  if (b.v === 0n) return null;
  // a.v/10^a.s ÷ b.v/10^b.s = a.v·10^(b.s+s) / (b.v·10^a.s) · 10^-s
  return { v: divRound(a.v * pow(b.s + s), b.v * pow(a.s)), s };
}

/** The exact text, without useless trailing zeros (at least `minS` decimals). */
export function str(a: Dec, minS = 0): string {
  let { v, s } = a;
  while (s > minS && v % TEN === 0n) { v /= TEN; s -= 1; }
  const neg = v < 0n; const abs = (neg ? -v : v).toString().padStart(s + 1, '0');
  const out = s ? `${abs.slice(0, abs.length - s)}.${abs.slice(abs.length - s)}` : abs;
  return (neg ? '-' : '') + out;
}

export const num = (a: Dec): number => Number(str(a));
