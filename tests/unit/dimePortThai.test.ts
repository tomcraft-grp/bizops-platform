// Every text of DIME PORT (src/dimeport) has Thai (lib/i18n.dimeport.ts, merged into lib/i18n.ts), with the same placeholders as the English,
// and the shared dictionary does not give a DIME PORT word another meaning (an existing key elsewhere wins the merge).
import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { TH } from '../../src/lib/i18n';
import { TH_DIMEPORT } from '../../src/lib/i18n.dimeport';

const THAI = /[ก-๿]/;
const files = readdirSync('src/dimeport').filter((f) => f.endsWith('.tsx') || f.endsWith('.ts')).map((f) => readFileSync(`src/dimeport/${f}`, 'utf8'));
const QUOTED = "'((?:[^'\\\\]|\\\\.)*)'";
const texts = [...new Set(files.flatMap((s) => [
  ...[...s.matchAll(new RegExp(`t\\(lang, ${QUOTED}`, 'g'))].map((m) => m[1]),
  ...[...s.matchAll(new RegExp(`t\\(lang, [^,()]+ \\? ${QUOTED} : ${QUOTED}`, 'g'))].flatMap((m) => [m[1], m[2]]),
  ...[...s.matchAll(new RegExp(`(?:label|note): ${QUOTED}`, 'g'))].map((m) => m[1]),
  // the ledger table: H('…') / L('…') are t(lang, …); the messages of a row (ledgerRows.ts) are returned as ['…', values] and the labels of a kind as KIND_LABEL
  ...[...s.matchAll(new RegExp(`\\b[HL]\\(${QUOTED}`, 'g'))].map((m) => m[1]),
  ...[...s.matchAll(new RegExp(`\\b[HL]\\([^,()]+ \\? ${QUOTED} : ${QUOTED}`, 'g'))].flatMap((m) => [m[1], m[2]]),
  ...[...s.matchAll(new RegExp(`return \\[(?:[^?\\]]+ \\? )?${QUOTED}(?: : ${QUOTED})?`, 'g'))].flatMap((m) => [m[1], m[2]]).filter(Boolean),
  ...[...s.matchAll(new RegExp(`(?:BUY|SELL|DIVIDEND): ${QUOTED}`, 'g'))].map((m) => m[1]),
]))].filter((s) => /[A-Za-z]{2}/.test(s) && s !== 'DIME PORT');
const vars = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

describe('DIME PORT in Thai', () => {
  it('finds the texts', () => { expect(texts.length).toBeGreaterThan(150); });
  it('every text has Thai with the same placeholders', () => {
    const missing = texts.filter((s) => !TH[s] || !THAI.test(TH[s]));
    expect(missing).toEqual([]);
    for (const s of texts) expect(vars(TH[s]), s).toEqual(vars(s));
  });
  it('no DIME PORT word means something else in the shared dictionary', () => {
    const clash = Object.keys(TH_DIMEPORT).filter((k) => TH[k] !== TH_DIMEPORT[k]).map((k) => `${k} → ${TH[k]} (DIME PORT: ${TH_DIMEPORT[k]})`);
    expect(clash).toEqual([]);
  });
});
