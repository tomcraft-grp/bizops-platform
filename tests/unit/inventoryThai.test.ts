// Every text of the inventory screens has its Thai (lib/i18n.inventory.ts and the shared dictionary), with the same placeholders.
import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { TH } from '../../src/lib/i18n';
import { TH_INVENTORY } from '../../src/lib/i18n.inventory';
import { bilingualError } from '../../src/lib/errorText';
import { MOVE_LABEL, REASONS, STOCK_VIEWS } from '../../src/inventory/model';

const THAI = /[ก-๿]/;
const SOURCES = [...readdirSync('src/inventory').map((f) => join('src/inventory', f)), 'src/pages/Inventory.tsx']
  .map((f) => readFileSync(f, 'utf8').replace(/^import .*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, ''));
const SKIP = /^(ArrowDown|ArrowUp|Home|End|Enter|Escape|Tab)$/;
const texts = [...new Set(SOURCES.flatMap((src) => [
  ...[...src.matchAll(/'((?:[^'\\\n]|\\.)*)'/g)].map((m) => m[1].replace(/\\'/g, "'")),
  ...[...src.matchAll(/\b(?:title|sub|label|hint|header|placeholder|desc|confirmLabel|body)="([^"]+)"/g)].map((m) => m[1]),
]))].filter((s) => /^[A-Z+][a-z ]/.test(s) && !SKIP.test(s) && !/^[A-Z][A-Za-z]+$/.test(s) || /^\{\w+\} /.test(s) || /^(Stock|History|Moves|Counts|Move|Adjust|Waste|Save|Cancel|Close|View|Receive|Sent|Item|Warehouse|Status|Value|Qty|Time|By|Reference|Route|Items|Lot|Expiry|Remaining|Expires|Count|Started|Counted|Difference|Show|From|To|Quantity|Purchasing|Everything|Posted|Enough|Inactive|Reserved|Available|Outstanding)$/.test(s));
const called = SOURCES.flatMap((src) => [...src.matchAll(/\bT\('((?:[^'\\]|\\.)*)'/g)].map((m) => m[1].replace(/\\'/g, "'")));
const all = [...new Set([...texts, ...called, ...Object.values(MOVE_LABEL), ...Object.values(REASONS).flat(), ...STOCK_VIEWS.map((v) => v.label)])]
  .filter((s) => !/^(menu|count|waste|adjust|move|all|low|out|transit|expiring|stock|movements|transfers|counts|lots|valuation)$/.test(s));

describe('Thai of the inventory screens', () => {
  it('finds the texts it is meant to check', () => { expect(all.length).toBeGreaterThan(120); });
  it('every text has Thai', () => { expect(all.filter((s) => !THAI.test(TH[s] ?? '') && !bilingualError(s)).join('\n')).toBe(''); });
  it('the placeholders are the same in both languages', () => {
    const ph = (s: string) => [...s.matchAll(/\{\w+\}/g)].map((m) => m[0]).sort().join();
    expect(Object.entries(TH_INVENTORY).filter(([en, th]) => ph(en) !== ph(th))).toEqual([]);
  });
  it('a word that another screen already translates means the same here', () => {
    expect(Object.keys(TH_INVENTORY).filter((k) => TH[k] !== TH_INVENTORY[k])).toEqual([]);
  });
});
