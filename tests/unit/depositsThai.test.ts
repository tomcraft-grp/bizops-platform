// Every text of the back-office goods deposit page has Thai, with the same placeholders as the English (lib/i18n.deposits.ts, merged into lib/i18n.ts).
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { TH } from '../../src/lib/i18n';

const THAI = /[ก-๿]/;
const SRC = readFileSync('src/deposits/DepositsPage.tsx', 'utf8');
const QUOTED = /'((?:[^'\\]|\\.)*)'/g;
const texts = [...new Set([
  ...[...SRC.matchAll(/t\(lang, '((?:[^'\\]|\\.)*)'/g)].map((m) => m[1]),
  ...[...SRC.matchAll(/<Tx>([^<{]+)<\/Tx>/g)].map((m) => m[1]),
  ...[...SRC.matchAll(QUOTED)].map((m) => m[1]).filter((s) => /^[A-Z][a-z]/.test(s) && / /.test(s)),
  ...[...SRC.matchAll(/<Tx>\{[^}]*\}<\/Tx>/g)].flatMap((m) => [...m[0].matchAll(QUOTED)].map((x) => x[1]).filter((x) => / /.test(x))),   // the branches, not the data value compared with
])].filter((s) => /[A-Za-z]{2}/.test(s));

describe('Thai of the goods deposit page', () => {
  it('finds the texts', () => expect(texts.length).toBeGreaterThan(35));
  it('every text has Thai', () => expect(texts.filter((s) => !THAI.test(TH[s] ?? ''))).toEqual([]));
  it('the placeholders are the same', () => {
    const ph = (s: string) => [...s.matchAll(/\{\w+\}/g)].map((m) => m[0]).sort().join();
    expect(texts.filter((s) => TH[s] && ph(s) !== ph(TH[s]))).toEqual([]);
  });
  it('words shared with other pages keep the meaning of this page', () => {
    expect(TH['Goods deposits']).toBe('ฝากสินค้า');
    expect(TH['Items kept']).toBe('สินค้าที่ฝาก');
  });
});
