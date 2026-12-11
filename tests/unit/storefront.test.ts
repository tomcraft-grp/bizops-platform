// The Home page of the customer app as data (src/storefront): reading what is stored, links, days, colours, moving, ready-made pages, what is checked before publishing,
// the undo list, the crop, and that every word of the builder has its Thai.
import { readdirSync, readFileSync } from 'node:fs';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { TH_STOREFRONT } from '../../src/lib/i18n.storefront';
import { validateLayout } from '../../src/devapp/schema';
import {
  BLOCK_TYPES, type Block, type BlockType, checkStorefront, contrast, copyBlock, defaultStorefront, hasOwnContent, inkOn, isShown, linkOk, liveItems, lookVars, MAX_BLOCKS, MAX_ITEMS, moveTo, newBlock, newItem, parseLink,
  readable, readStorefront, type Storefront, todayTH, toConfig, TONES, toUrlLink, when,
} from '../../src/storefront/model';
import { applyTemplate, BLOCK_NAME, BUILT_IN, LIBRARY, TEMPLATES } from '../../src/storefront/templates';
import { step, type Hist } from '../../src/storefront/builder/draft';
import { advised, BANNER_RATIO, cropRect } from '../../src/storefront/builder/images';
import { placeAt } from '../../src/storefront/builder/sort';

const page = (...blocks: Block[]): Storefront => ({ look: { brand: '', corners: 'soft' }, blocks });
const types = (s: Storefront) => s.blocks.map((b) => b.type);

describe('what is stored', () => {
  it('comes back exactly, for the built-in page, every part and every ready-made page', () => {
    const all = [defaultStorefront(), ...TEMPLATES.map((t) => ({ look: t.look, blocks: t.blocks() })), ...LIBRARY.map((l) => page(...l.make()))];
    for (const s of all) expect(readStorefront(JSON.parse(JSON.stringify(toConfig(s))))).toEqual(s);
  });
  it('is still a layout the tables accept', () => { const { kind: _k, look: _l, home: _h, ...rest } = toConfig(defaultStorefront()); expect(rest).toHaveProperty('theme'); expect(rest).toHaveProperty('nav'); expect(validateLayout({ ...rest, home: [] }).filter((i) => /theme|nav|brand/i.test(i.path))).toEqual([]); });
  it('anything else is not a storefront', () => { for (const x of [null, undefined, 1, 'x', [], {}, { kind: 'other', home: [] }, { kind: 'storefront' }]) expect(readStorefront(x)).toBeNull(); });
  it('drops what it does not know and never throws', () => {
    const s = readStorefront({ kind: 'storefront', look: { brand: 'red;}', corners: 7 }, home: [null, 5, { type: 'script' }, { id: 'a', type: 'banners', props: { items: [{ id: 'x', image: 'javascript:alert(1)', link: 'javascript:x', tone: 'nope', bg: 'url(x)', from: 'soon', title: 'T'.repeat(300) }, { id: 'x' }], speed: 'warp' } }, { id: 'a', type: 'products', props: { skus: ['S', 'S', 4], count: 9999 } }] })!;
    expect(types(s)).toEqual(['banners', 'products']); expect(s.look).toEqual({ brand: '', corners: 'soft' }); expect(s.blocks[0].id).not.toBe(s.blocks[1].id);
    const b = s.blocks[0]; if (b.type !== 'banners') throw new Error();
    expect(b.props.items[0]).toMatchObject({ image: '', link: '', tone: 'blue', bg: '', from: '' }); expect(b.props.items[0].title).toHaveLength(80); expect(b.props.items[0].id).not.toBe(b.props.items[1].id); expect(b.props.speed).toBe('normal');
    const p = s.blocks[1]; if (p.type !== 'products') throw new Error(); expect(p.props.skus).toEqual(['S']); expect(p.props.count).toBe(8);
  });
  it('keeps at most the parts and pictures a page can hold', () => {
    const s = readStorefront({ kind: 'storefront', home: Array.from({ length: 60 }, () => ({ type: 'cards', props: { items: Array.from({ length: 50 }, () => ({})) } })) })!;
    expect(s.blocks).toHaveLength(MAX_BLOCKS); expect(s.blocks[0].type === 'cards' && s.blocks[0].props.items.length).toBe(MAX_ITEMS);
  });
});

describe('links', () => {
  it('only known places and safe web addresses', () => {
    for (const ok of ['', 'shop', 'new', 'cart', 'getreward', 'cat:น้ำกระท่อม', 'sku:FG-000001', 'url:https://line.me/R/ti/p/@shop?x=1']) expect(linkOk(ok), ok).toBe(true);
    for (const no of ['admin', 'url:http://x.com', 'url:javascript:alert(1)', 'url:https://x.com/"><script>', 'sku:a b', 'cat:', 'cat:<b>', 'shop\n']) expect(linkOk(no), no).toBe(false);
    expect(parseLink('cat:a:b')).toEqual({ kind: 'cat', value: 'a:b' }); expect(parseLink('what:x')).toEqual({ kind: '', value: '' });
  });
  it('understands what people type', () => {
    expect(toUrlLink('line.me/abc')).toBe('url:https://line.me/abc'); expect(toUrlLink(' http://shop.co.th ')).toBe('url:https://shop.co.th/'); expect(toUrlLink('https://shop.co.th/ปีใหม่')).toMatch(/^url:https:\/\/shop\.co\.th\/%E0/);
    for (const no of ['', 'hello', 'javascript:alert(1)', 'ftp://x.com']) expect(toUrlLink(no), no).toBe('');
  });
});

describe('days are days in Thailand, both included', () => {
  it('today', () => { expect(todayTH(Date.parse('2026-12-11T16:59:59Z'))).toBe('2026-12-11'); expect(todayTH(Date.parse('2026-12-11T17:00:00Z'))).toBe('2026-12-12'); });
  it('from and to', () => {
    const x = { from: '2026-12-12', to: '2026-12-13' };
    expect(['2026-12-11', '2026-12-12', '2026-12-13', '2026-12-14'].map((d) => when(x, d))).toEqual(['later', 'now', 'now', 'over']); expect(when({ from: '', to: '' })).toBe('now');
  });
  it('a customer sees only finished, switched on and current banners', () => {
    const items = [newItem({ title: 'A' }), newItem({ title: 'B', on: false }), newItem({ title: 'C', sample: true }), newItem({}), newItem({ title: 'D', to: '2020-01-01' }), newItem({ title: 'E', from: '2099-01-01' })];
    expect(liveItems(items, '2026-12-12').map((x) => x.title)).toEqual(['A']);
    expect(isShown(newBlock('notice', { hide: ['desktop'] }), 'desktop')).toBe(false); expect(isShown(newBlock('notice', { hide: ['desktop'] }), 'mobile')).toBe(true); expect(isShown(newBlock('notice', { on: false }), 'mobile')).toBe(false);
  });
});

describe('colours can always be read', () => {
  const some = ['#000000', '#ffffff', '#ffff00', '#ff0000', '#00ff00', '#0000ff', '#777777', '#767676', '#f2a65a', '#d6336c', '#0f766e', '#c2410c'];
  it('text on any colour', () => { for (const c of some) expect(contrast(inkOn(c), c), c).toBeGreaterThanOrEqual(4.4); });
  it('any colour as text', () => { for (const c of some) for (const on of ['#ffffff', '#1a1c1f', '#e8f1fb']) expect(contrast(readable(c, on), on), `${c} on ${on}`).toBeGreaterThanOrEqual(4.5); });
  it('no choice leaves the app exactly as it is', () => { expect(lookVars({ brand: '', corners: 'soft' })).toEqual({}); expect(lookVars({ brand: '#15803d', corners: 'round' })).toMatchObject({ '--brand': '#15803d', '--on-brand': '#ffffff', '--r-m': '18px' }); });
});

describe('moving', () => {
  const list = ['a', 'b', 'c', 'd'].map((id) => ({ id })), ids = (l: { id: string }[]) => l.map((x) => x.id).join('');
  it('to a place counted without the moved one', () => {
    expect(ids(moveTo(list, 'a', 2))).toBe('bcad'); expect(ids(moveTo(list, 'd', 0))).toBe('dabc'); expect(ids(moveTo(list, 'b', 99))).toBe('acdb'); expect(ids(moveTo(list, 'b', -3))).toBe('bacd');
    expect(moveTo(list, 'b', 1)).toBe(list); expect(moveTo(list, 'zz', 1)).toBe(list);
  });
  it('where the pointer is', () => {
    const row = [0, 1, 2].map((i) => ({ left: 0, right: 100, top: i * 50, bottom: i * 50 + 50 })); expect([10, 30, 80, 140].map((y) => placeAt(row, 50, y, false))).toEqual([0, 1, 2, 3]);
    const grid = [0, 1, 2, 3].map((i) => ({ left: (i % 2) * 100, right: (i % 2) * 100 + 100, top: Math.floor(i / 2) * 100, bottom: Math.floor(i / 2) * 100 + 100 }));
    expect(placeAt(grid, 10, 10, true)).toBe(0); expect(placeAt(grid, 90, 10, true)).toBe(1); expect(placeAt(grid, 190, 50, true)).toBe(2); expect(placeAt(grid, 10, 150, true)).toBe(2); expect(placeAt(grid, 190, 150, true)).toBe(4);
  });
  it('a copy shares no id', () => { const b = newBlock('cards', { props: { items: [newItem(), newItem()] } }), c = copyBlock(b); const all = [b, c].flatMap((x) => [x.id, ...(x.type === 'cards' ? x.props.items.map((i) => i.id) : [])]); expect(new Set(all).size).toBe(6); });
});

describe('ready-made pages', () => {
  it('each has every part once where the database wants it once, and hides no way to shop', () => {
    for (const t of TEMPLATES) { const s = t.blocks().map((b) => b.type); for (const x of BUILT_IN) expect(s.filter((y) => y === x.type).length, `${t.key} ${x.type}`).toBeLessThanOrEqual(1); expect(s).toContain('search'); expect(s).toContain('all'); expect(new Set(t.blocks().map((b) => b.id)).size).toBe(s.length); }
  });
  it('example words promise nothing: no price, no percent, no "free"', () => { for (const t of [...TEMPLATES.map((x) => x.blocks()), ...LIBRARY.map((x) => x.make())].flat()) if (t.type === 'banners' || t.type === 'cards') for (const i of t.props.items) { expect(i.sample).toBe(true); expect(`${i.title} ${i.text} ${i.button}`).not.toMatch(/\d\s*%|฿|\bfree\b|\bsale\b|discount/i); } });
  it('keep everything staff made, whatever page is chosen', () => {
    const mine = page(newBlock('banners', { props: { items: [newItem({ title: 'B1' }), newItem({ sample: true, title: 'x' })] } }), newBlock('banners', { props: { items: [newItem({ title: 'B2' })] } }), newBlock('info', { props: { title: 'I' } }), newBlock('products', { props: { source: 'pick', skus: ['S1'] } }), newBlock('notice', { props: { lines: 'N' }, on: false }));
    for (const t of TEMPLATES) {
      const out = applyTemplate(mine, t.look, t.blocks(), true), text = JSON.stringify(out); for (const x of ['"B1"', '"B2"', '"I"', '"S1"', '"N"']) expect(text, `${t.key} ${x}`).toContain(x);
      expect(new Set(out.blocks.map((b) => b.id)).size).toBe(out.blocks.length); expect(out.look).toEqual(t.look);
      const was = types({ ...mine, blocks: t.blocks() }); expect(types(out).slice(0, was.length)).toEqual(was);                        // the new page's own order
      for (const b of out.blocks.slice(was.length)) expect(b.on).toBe(false);
    }
    expect(types(applyTemplate(mine, TEMPLATES[0].look, TEMPLATES[0].blocks(), false))).toEqual(types(defaultStorefront()));
  });
  it('parts that fill themselves are not "work"; what people typed is', () => { expect(defaultStorefront().blocks.some(hasOwnContent)).toBe(false); expect(LIBRARY.filter((l) => l.make().some(hasOwnContent)).map((l) => l.key)).toEqual([]); expect(hasOwnContent(newBlock('notice', { props: { lines: 'x' } }))).toBe(true); });
});

describe('before publishing', () => {
  const stops = (s: Storefront) => checkStorefront(s, '2026-12-12').filter((n) => n.level === 'stop').map((n) => n.text);
  it('the built-in page has nothing to say', () => { expect(checkStorefront(defaultStorefront())).toEqual([]); });
  it('stops an empty page, days the wrong way round and code', () => {
    expect(stops(page(newBlock('search', { on: false })))).toHaveLength(1);
    expect(stops(page(newBlock('search'), newBlock('notice', { from: '2026-12-20', to: '2026-12-10', props: { lines: 'x' } })))).toEqual(['The last day is before the first day.']);
    expect(stops(page(newBlock('notice', { props: { lines: '<script>x</script>' } })))).toHaveLength(1); expect(stops(page(newBlock('notice', { props: { lines: 'ราคา < 100 บาท, on sale = ลด' } })))).toEqual([]);
  });
  it('one hint per banner part, not two that contradict each other', () => {
    for (const items of [[newItem({ sample: true, title: 'x' })], [], [newItem({ title: 'x', to: '2020-01-01' })]]) expect(checkStorefront(page(newBlock('banners', { props: { items } })), '2026-12-12')).toHaveLength(1);
    expect(checkStorefront(page(newBlock('banners', { props: { items: [newItem({ title: 'x' })] } })), '2026-12-12')).toEqual([]);
  });
});

describe('the undo list', () => {
  const s = (n: number) => ({ ...page(), n }) as unknown as Storefront, start: Hist = { stack: [s(0)], i: 0, key: '', at: 0 };
  it('typing in one field is one step; another field or a pause is a new one', () => {
    let h = step(start, s(1), 'title', 1000); h = step(h, s(2), 'title', 1400); h = step(h, s(3), 'title', 2000); expect(h.stack).toEqual([s(0), s(3)]);
    h = step(h, s(4), 'text', 2100); expect(h.stack).toHaveLength(3); h = step(h, s(5), 'text', 9000); expect(h.stack).toHaveLength(4); h = step(h, s(6), '', 9001); h = step(h, s(7), '', 9002); expect(h.i).toBe(5);
  });
  it('a change after undo drops what was undone', () => { let h = step(step(start, s(1), '', 1), s(2), '', 2); h = step({ ...h, i: 1 }, s(9), '', 3); expect(h.stack).toEqual([s(0), s(1), s(9)]); });
  it('keeps the newest hundred', () => { let h = start; for (let i = 1; i < 250; i++) h = step(h, s(i), '', i); expect(h.stack).toHaveLength(100); expect(h.stack[h.i]).toEqual(s(249)); });
});

describe('the frame of a picture', () => {
  it('has the right shape and never leaves the picture', () => {
    for (const [w, h] of [[4000, 3000], [1000, 4000], [3000, 500], [200, 200]]) for (const r of Object.values(BANNER_RATIO)) for (const z of [1, 2, 4]) for (const c of [0, 0.5, 1]) {
      const x = cropRect(w, h, r, z, c, c); expect(x.w / x.h).toBeCloseTo(r, 5); expect(x.x).toBeGreaterThanOrEqual(0); expect(x.y).toBeGreaterThanOrEqual(0); expect(x.x + x.w).toBeLessThanOrEqual(w + 1e-6); expect(x.y + x.h).toBeLessThanOrEqual(h + 1e-6);
    }
    expect(advised(2, true)).toEqual([1500, 750]);
  });
});

describe('Thai', () => {
  const dir = 'src/storefront/builder', files = readdirSync(dir).filter((f) => /\.tsx?$/.test(f)), say = new Set<string>();
  for (const f of files) {
    const src = ts.createSourceFile(f, readFileSync(`${dir}/${f}`, 'utf8'), ts.ScriptTarget.Latest, true, f.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
    /** the words a w(…) call can say: literals, also in a ? b : c, a list {…}[key], and not the comparisons of a condition */
    const words = (n: ts.Node): void => {
      if (ts.isStringLiteralLike(n)) { if (n.text) say.add(n.text); } else if (ts.isConditionalExpression(n)) { words(n.whenTrue); words(n.whenFalse); } else if (ts.isParenthesizedExpression(n) || ts.isAsExpression(n)) words(n.expression);
      else if (ts.isElementAccessExpression(n)) words(n.expression); else if (ts.isObjectLiteralExpression(n)) n.properties.forEach((p) => ts.isPropertyAssignment(p) && words(p.initializer)); else if (ts.isBinaryExpression(n)) { words(n.left); words(n.right); }
    };
    const walk = (n: ts.Node): void => { if (ts.isCallExpression(n) && n.expression.getText() === 'w' && n.arguments[0]) words(n.arguments[0]); ts.forEachChild(n, walk); }; walk(src);
    // lists of words that are said later: their names are in capitals
    const lists = (n: ts.Node): void => { if (ts.isVariableDeclaration(n) && /^(KINDS|STEPS|LEVELS|TONE_NAME|AUTO_TEXT|SIZE_NAME|COLOURS|WHY|DEVICES)$/.test(n.name.getText()) && n.initializer) { const lit = (m: ts.Node): void => { if (ts.isStringLiteralLike(m) && /^[A-Z].*[a-z]/.test(m.text)) say.add(m.text); ts.forEachChild(m, lit); }; lit(n.initializer); } ts.forEachChild(n, lists); }; lists(src);
  }
  it('for every word of the screens', () => { expect(say.size).toBeGreaterThan(250); expect([...say].filter((s) => !TH_STOREFRONT[s])).toEqual([]); });
  it('for every name, description and example of the parts and pages', () => {
    const all = [...LIBRARY, ...BUILT_IN, ...TEMPLATES].flatMap((x) => [x.name, x.desc]).concat(Object.values(BLOCK_NAME));
    for (const b of [...LIBRARY.map((x) => x.make()), ...TEMPLATES.map((x) => x.blocks())].flat()) if (b.type === 'banners' || b.type === 'cards') for (const i of b.props.items) all.push(i.title, i.text, i.button);
    expect([...new Set(all)].filter((s) => s && !TH_STOREFRONT[s])).toEqual([]);
  });
  it('for everything that is checked before publishing', () => { const src = readFileSync('src/storefront/model.ts', 'utf8'); const t = [...src.matchAll(/add\('(?:stop|look)', (?:''|b\.id), '([^']+)'/g)].map((m) => m[1]); expect(t.length).toBeGreaterThan(8); expect(t.filter((s) => !TH_STOREFRONT[s])).toEqual([]); });
  it('keeps the places of numbers and names, and says nothing in English by accident', () => {
    for (const [k, v] of Object.entries(TH_STOREFRONT)) { expect([...v.matchAll(/\{\w+\}/g)].map(String).sort(), k).toEqual([...k.matchAll(/\{\w+\}/g)].map(String).sort()); if (k !== 'Aa') expect(v, k).toMatch(/[\u0e00-\u0e7f]/); }
  });
  it('every kind of part and colour has a name', () => { expect(Object.keys(BLOCK_NAME).sort()).toEqual([...BLOCK_TYPES].sort() as BlockType[]); expect(TONES.length).toBe(7); });
});
