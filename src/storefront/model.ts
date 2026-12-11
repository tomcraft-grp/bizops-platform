// The customer app's Home page as data: an ordered list of blocks (banners, products, cards …) that staff arrange in the builder (storefront/builder) and
// StorefrontHome.tsx draws. Without a published storefront the app draws DEFAULT_STOREFRONT, which IS the built-in Home: there is one Home page, not two.
//
// Stored in customer_app_layouts.config (the DEV APP tables: draft → published, history, rollback) with kind = 'storefront'. Only Home and the colours can be
// changed here; the bottom menu, the cart, orders, payments and the account are never part of a storefront. The database checks the same rules again
// (customer_app_validate_storefront, migration 20261212120000). Text is text: nothing in a storefront is ever used as markup or code.
import { defaultLayout, type Device } from '../devapp/schema';

export const KIND = 'storefront' as const;
export const MAX_BLOCKS = 40, MAX_ITEMS = 20, MAX_PICKS = 24;

export type BlockType = 'search' | 'auto' | 'member' | 'quick' | 'banners' | 'products' | 'categories' | 'cards' | 'notice' | 'info' | 'recent' | 'all';
export type Size = 's' | 'm' | 'l';
/** The colour of a text banner or a card without a picture: fixed pairs that are always readable. */
export const TONES = ['blue', 'peach', 'mint', 'lilac', 'sand', 'ink', 'brand'] as const;
export type Tone = (typeof TONES)[number];

/** One picture of a banner block or one card. `from` / `to` are days in Thailand ('YYYY-MM-DD', both included); '' = no limit. */
export interface Item {
  id: string; on: boolean; image: string; /** the uncropped picture `image` was cut from ('' = the same) */ src: string;
  title: string; text: string; button: string; link: string; tone: Tone; /** a colour of one's own ('' = the tone) */ bg: string; ink: 'auto' | 'dark' | 'light';
  from: string; to: string;
  /** example content of a template: customers never see it; the first edit makes it real */
  sample?: boolean;
}
export interface BannerProps { items: Item[]; size: Size; width: 'peek' | 'card' | 'edge'; auto: boolean; speed: 'slow' | 'normal' | 'fast'; arrows: boolean; dots: boolean; wide: 'one' | 'many' }
export type ProductSource = 'newest' | 'featured' | 'popular' | 'category' | 'pick';
export interface ProductProps { title: string; source: ProductSource; category: string; skus: string[]; layout: 'slide' | 'grid'; count: number; more: boolean }
export interface CategoryProps { title: string; codes: string[]; layout: 'slide' | 'grid'; shape: 'circle' | 'square' }
export interface CardProps { title: string; items: Item[]; layout: 'slide' | 'grid'; size: Size; look: 'over' | 'under' | 'side' | 'image' }
export interface NoticeProps { lines: string; move: boolean; tone: Tone }
export interface InfoProps { title: string; text: string; image: string; src: string; button: string; link: string; align: 'left' | 'center' }
export interface PropsOf {
  search: object; auto: object; member: object; quick: object; recent: object; all: object;
  banners: BannerProps; products: ProductProps; categories: CategoryProps; cards: CardProps; notice: NoticeProps; info: InfoProps;
}
export interface BlockBase { id: string; on: boolean; /** devices this block is left out on */ hide: Device[]; from: string; to: string; gap: Size; bg: 'none' | 'tint' | 'grey' }
export type BlockOf<T extends BlockType> = BlockBase & { type: T; props: PropsOf[T] };
export type Block = { [T in BlockType]: BlockOf<T> }[BlockType];
export interface Look { /** the colour of buttons ('' = the shop's own blue) */ brand: string; corners: 'square' | 'soft' | 'round' }
export interface Storefront { look: Look; blocks: Block[] }

// ---------------------------------------------------------------- small helpers
let seq = 0;
export const newId = (p = 'b') => `${p}${Date.now().toString(36)}${(seq++).toString(36)}${Math.random().toString(36).slice(2, 6)}`;
export const clone = <T,>(x: T): T => JSON.parse(JSON.stringify(x));
export const isImage = (u: string) => /^https:\/\/[^\s"'<>\\]+$/i.test(u);
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const HEX = /^#[0-9a-f]{6}$/i, DAY = /^\d{4}-\d{2}-\d{2}$/;

// ---------------------------------------------------------------- links
/** Where a tap leads. Product and category codes come from the shop; anything else is refused, also by the database. */
export type LinkKind = '' | 'shop' | 'new' | 'cat' | 'sku' | 'cart' | 'orders' | 'account' | 'wallet' | 'points' | 'getreward' | 'url';
const PLAIN: LinkKind[] = ['', 'shop', 'new', 'cart', 'orders', 'account', 'wallet', 'points', 'getreward'];
export const LINK = /^(|shop|new|cart|orders|account|wallet|points|getreward|cat:[^"'<>\\\r\n]{1,120}|sku:[A-Za-z0-9._-]{1,60}|url:https:\/\/[^\s"'<>\\]{3,500})$/;
export const linkOk = (l: string) => LINK.test(l);
export function parseLink(l: string): { kind: LinkKind; value: string } {
  if ((PLAIN as string[]).includes(l)) return { kind: l as LinkKind, value: '' };
  const i = l.indexOf(':'), kind = l.slice(0, i);
  return kind === 'cat' || kind === 'sku' || kind === 'url' ? { kind, value: l.slice(i + 1) } : { kind: '', value: '' };
}
/** What somebody typed as a web address, as a link that can be stored ('' = not an address). */
export function toUrlLink(typed: string): string {
  const s = typed.trim(); if (!s) return '';
  const u = /^https?:\/\//i.test(s) ? s.replace(/^http:/i, 'https:') : `https://${s}`;
  try { const p = new URL(u); return p.hostname.includes('.') && linkOk('url:' + p.href) ? 'url:' + p.href : ''; } catch { return ''; }
}

// ---------------------------------------------------------------- time
/** Today in Thailand, 'YYYY-MM-DD' (the shop's days do not depend on the clock zone of a phone). */
export const todayTH = (now = Date.now()) => new Date(now + 7 * 3_600_000).toISOString().slice(0, 10);
export type When = 'now' | 'later' | 'over';
export function when(x: { from: string; to: string }, day = todayTH()): When {
  if (x.to && day > x.to) return 'over';
  return x.from && day < x.from ? 'later' : 'now';
}

// ---------------------------------------------------------------- colours
const rgb = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const hex = (c: number[]) => '#' + c.map((x) => Math.round(Math.min(255, Math.max(0, x))).toString(16).padStart(2, '0')).join('');
const lum = (h: string) => { const [r, g, b] = rgb(h).map((v) => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
export const contrast = (a: string, b: string) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
/** White or ink, whichever reads better on this colour (one of them always reaches 4.5:1). */
export const inkOn = (bg: string) => (contrast(bg, '#ffffff') >= 4.5 || contrast(bg, '#ffffff') > contrast(bg, '#15181d') ? '#ffffff' : '#15181d');
const mix = (a: string, b: string, k: number) => { const x = rgb(a), y = rgb(b); return hex(x.map((v, i) => v + (y[i] - v) * k)); };
/** The colour made darker (or lighter) until text in it can be read on `on`. */
export function readable(c: string, on: string): string {
  const to = lum(on) > 0.4 ? '#000000' : '#ffffff';
  for (let k = 0; k <= 1; k += 0.06) { const x = mix(c, to, k); if (contrast(x, on) >= 4.6) return x; }
  return to;
}
/** The CSS variables a storefront puts on the app's frame. Empty = exactly the app's own look. */
export function lookVars(l: Look): Record<string, string> {
  const v: Record<string, string> = {};
  if (HEX.test(l.brand)) {
    const softL = mix(l.brand, '#ffffff', 0.9), softD = mix(l.brand, '#1a1c1f', 0.8);
    Object.assign(v, { '--brand': l.brand, '--brand-hover': mix(l.brand, '#000000', 0.12), '--on-brand': inkOn(l.brand),
      '--sf-soft-l': softL, '--sf-soft-d': softD, '--sf-text-l': readable(l.brand, softL), '--sf-text-d': readable(l.brand, softD) });
  }
  if (l.corners === 'square') Object.assign(v, { '--r-s': '2px', '--r-m': '3px', '--r-l': '4px', '--radius': '3px' });
  if (l.corners === 'round') Object.assign(v, { '--r-s': '12px', '--r-m': '18px', '--r-l': '22px', '--radius': '20px' });
  return v;
}

// ---------------------------------------------------------------- new blocks
export const newItem = (o: Partial<Item> = {}): Item => ({ id: newId('i'), on: true, image: '', src: '', title: '', text: '', button: '', link: '', tone: 'blue', bg: '', ink: 'auto', from: '', to: '', ...o });
const DEFAULTS: { [T in BlockType]: () => PropsOf[T] } = {
  search: () => ({}), auto: () => ({}), member: () => ({}), quick: () => ({}), recent: () => ({}), all: () => ({}),
  banners: () => ({ items: [], size: 'm', width: 'peek', auto: true, speed: 'normal', arrows: false, dots: true, wide: 'many' }),
  products: () => ({ title: '', source: 'newest', category: '', skus: [], layout: 'slide', count: 8, more: true }),
  categories: () => ({ title: '', codes: [], layout: 'slide', shape: 'circle' }),
  cards: () => ({ title: '', items: [], layout: 'slide', size: 'm', look: 'over' }),
  notice: () => ({ lines: '', move: false, tone: 'brand' }),
  info: () => ({ title: '', text: '', image: '', src: '', button: '', link: '', align: 'left' }),
};
export const BLOCK_TYPES = Object.keys(DEFAULTS) as BlockType[];
type Extra<T extends BlockType> = Partial<BlockBase> & { props?: Partial<PropsOf[T]> };
export function newBlock<T extends BlockType>(type: T, o: Extra<T> = {}): Block {
  const { props, ...base } = o;
  return { id: newId(), type, on: true, hide: [], from: '', to: '', gap: 'm', bg: 'none', ...base, props: { ...DEFAULTS[type](), ...props } } as unknown as Block;
}
/** Blocks whose content people type or upload: they are never thrown away without asking. */
export const hasOwnContent = (b: Block): boolean => {
  switch (b.type) {
    case 'banners': case 'cards': return b.props.items.some((x) => !x.sample);
    case 'notice': return !!b.props.lines.trim();
    case 'info': return !!(b.props.title || b.props.text || b.props.image);
    case 'products': return (b.props.source === 'pick' && b.props.skus.length > 0) || b.props.source === 'category';
    case 'categories': return b.props.codes.length > 0;
    default: return false;
  }
};

/** The built-in Home, as it looks without any change. Fixed ids: the same list every time. */
export function defaultStorefront(): Storefront {
  const b = <T extends BlockType>(type: T, id: string, o: Extra<T> = {}) => newBlock(type, { id, ...o });
  return {
    look: { brand: '', corners: 'soft' },
    blocks: [
      b('search', 'search'), b('auto', 'auto'), b('member', 'member'), b('quick', 'quick'),
      b('products', 'new', { bg: 'tint' }), b('categories', 'categories'), b('products', 'featured', { props: { source: 'featured' } }),
      b('recent', 'recent'), b('products', 'popular', { props: { source: 'popular' } }), b('all', 'all'),
    ],
  };
}

// ---------------------------------------------------------------- reading a stored storefront (tolerant: a block this version does not know is left out, never a blank page)
const str = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : '');
const pick = <T extends string>(v: unknown, all: readonly T[], d: T): T => ((all as readonly unknown[]).includes(v) ? (v as T) : d);
const day = (v: unknown) => (typeof v === 'string' && DAY.test(v) ? v : '');
const img = (v: unknown) => (typeof v === 'string' && isImage(v) ? v : '');
const link = (v: unknown) => (typeof v === 'string' && linkOk(v) ? v : '');
const bool = (v: unknown, d: boolean) => (typeof v === 'boolean' ? v : d);
const SIZES = ['s', 'm', 'l'] as const;
const codes = (v: unknown, max: number) => [...new Set((Array.isArray(v) ? v : []).filter((x): x is string => typeof x === 'string' && x.length > 0 && x.length <= 120))].slice(0, max);
function readItems(v: unknown): Item[] {
  const seen = new Set<string>();
  return (Array.isArray(v) ? v : []).filter(isObj).slice(0, MAX_ITEMS).map((x) => {
    let id = str(x.id, 40) || newId('i'); if (seen.has(id)) id = newId('i'); seen.add(id);
    return { id, on: bool(x.on, true), image: img(x.image), src: img(x.src), title: str(x.title, 80), text: str(x.text, 160), button: str(x.button, 30), link: link(x.link),
      tone: pick(x.tone, TONES, 'blue'), bg: typeof x.bg === 'string' && HEX.test(x.bg) ? x.bg : '', ink: pick(x.ink, ['auto', 'dark', 'light'] as const, 'auto'), from: day(x.from), to: day(x.to), ...(x.sample === true ? { sample: true } : {}) };
  });
}
function readProps(type: BlockType, p: Record<string, unknown>): Block['props'] {
  switch (type) {
    case 'banners': return { items: readItems(p.items), size: pick(p.size, SIZES, 'm'), width: pick(p.width, ['peek', 'card', 'edge'] as const, 'peek'), auto: bool(p.auto, true), speed: pick(p.speed, ['slow', 'normal', 'fast'] as const, 'normal'),
      arrows: bool(p.arrows, false), dots: bool(p.dots, true), wide: pick(p.wide, ['one', 'many'] as const, 'many') };
    case 'products': return { title: str(p.title, 60), source: pick(p.source, ['newest', 'featured', 'popular', 'category', 'pick'] as const, 'newest'), category: str(p.category, 120), skus: codes(p.skus, MAX_PICKS),
      layout: pick(p.layout, ['slide', 'grid'] as const, 'slide'), count: typeof p.count === 'number' && p.count >= 2 && p.count <= 24 ? Math.round(p.count) : 8, more: bool(p.more, true) };
    case 'categories': return { title: str(p.title, 60), codes: codes(p.codes, 40), layout: pick(p.layout, ['slide', 'grid'] as const, 'slide'), shape: pick(p.shape, ['circle', 'square'] as const, 'circle') };
    case 'cards': return { title: str(p.title, 60), items: readItems(p.items), layout: pick(p.layout, ['slide', 'grid'] as const, 'slide'), size: pick(p.size, SIZES, 'm'), look: pick(p.look, ['over', 'under', 'side', 'image'] as const, 'over') };
    case 'notice': return { lines: str(p.lines, 400), move: bool(p.move, false), tone: pick(p.tone, TONES, 'brand') };
    case 'info': return { title: str(p.title, 80), text: str(p.text, 1500), image: img(p.image), src: img(p.src), button: str(p.button, 30), link: link(p.link), align: pick(p.align, ['left', 'center'] as const, 'left') };
    default: return {};
  }
}
export const isStorefront = (c: unknown): boolean => isObj(c) && c.kind === KIND;
/** null = not a storefront at all. Everything inside it is cleaned: unknown blocks, broken links and unsafe picture addresses are dropped. */
export function readStorefront(c: unknown): Storefront | null {
  if (!isObj(c) || c.kind !== KIND || !Array.isArray(c.home)) return null;
  const look = isObj(c.look) ? c.look : {}, seen = new Set<string>();
  const blocks = c.home.filter((b): b is Record<string, unknown> => isObj(b) && (BLOCK_TYPES as unknown[]).includes(b.type)).slice(0, MAX_BLOCKS).map((b) => {
    let id = str(b.id, 40) || newId(); if (seen.has(id)) id = newId(); seen.add(id);
    const hide = (Array.isArray(b.hide) ? b.hide : []).filter((d): d is Device => ['mobile', 'tablet', 'desktop'].includes(d as string));
    return { id, type: b.type, on: bool(b.on, true), hide: [...new Set(hide)], from: day(b.from), to: day(b.to), gap: pick(b.gap, SIZES, 'm'), bg: pick(b.bg, ['none', 'tint', 'grey'] as const, 'none'), props: readProps(b.type as BlockType, isObj(b.props) ? b.props : {}) } as Block;
  });
  return { look: { brand: typeof look.brand === 'string' && HEX.test(look.brand) ? look.brand : '', corners: pick(look.corners, ['square', 'soft', 'round'] as const, 'soft') }, blocks };
}
/** What is stored. The parts a DEV APP layout must have are the built-in ones, so every check of the tables keeps working (an app older than the builder finds blocks it does not know and shows its own Home). */
export function toConfig(s: Storefront): Record<string, unknown> {
  const { pages: _p, customPages: _c, ...base } = defaultLayout();
  return { ...base, kind: KIND, look: s.look, home: s.blocks };
}

// ---------------------------------------------------------------- what customers see
/** Is there something to show (a picture or words)? */
export const filled = (x: Item) => !!(x.image || x.title.trim() || x.text.trim());
/** The banners or cards a customer sees today: on, within their days, with content, and never an example of a template. */
export const liveItems = (items: Item[], today = todayTH()) => items.filter((x) => x.on && !x.sample && filled(x) && when(x, today) === 'now');
export const isShown = (b: Block, device: Device, today = todayTH()) => b.on && !b.hide.includes(device) && when(b, today) === 'now';

// ---------------------------------------------------------------- check before publishing
export interface Note { level: 'stop' | 'look'; block: string; /** English key; Thai in lib/i18n.storefront.ts */ text: string }
export function checkStorefront(s: Storefront, today = todayTH()): Note[] {
  const out: Note[] = [];
  const add = (level: Note['level'], block: string, text: string) => out.push({ level, block, text });
  if (!s.blocks.some((b) => b.on)) add('stop', '', 'Every part of the page is hidden. Show at least one.');
  if (/(<\s*script|javascript:|\bon[a-z]+\s*=\s*\\?["']|<\s*iframe)/i.test(JSON.stringify(s))) add('stop', '', 'A text contains computer code. Please write normal words only.');
  for (const b of s.blocks) {
    if (!b.on) continue;
    if (b.from && b.to && b.from > b.to) add('stop', b.id, 'The last day is before the first day.');
    else if (when(b, today) === 'over') add('look', b.id, 'Its days are over, so customers do not see it.');
    if (b.hide.length === 3) add('look', b.id, 'It is switched off for phones, tablets and computers, so nobody sees it.');
    if (b.type === 'banners' || b.type === 'cards') {
      if (b.props.items.some((x) => x.from && x.to && x.from > x.to)) add('stop', b.id, 'The last day is before the first day.');
      const example = b.props.items.some((x) => x.sample && x.on);
      if (example) add('look', b.id, 'It still has example text. Customers do not see examples; edit them to show them.');
      else if (!b.props.items.some((x) => x.on && filled(x))) add('look', b.id, 'It has no picture and no text yet, so customers do not see it.');
      if (b.props.items.some((x) => x.on && !x.sample && filled(x)) && !liveItems(b.props.items, today).length) add('look', b.id, 'Nothing in it is shown today (check the days).');
    }
    if (b.type === 'products' && b.props.source === 'pick' && !b.props.skus.length) add('look', b.id, 'No product is chosen yet, so customers do not see it.');
    if (b.type === 'products' && b.props.source === 'category' && !b.props.category) add('look', b.id, 'No category is chosen yet, so customers do not see it.');
    if (b.type === 'notice' && !b.props.lines.trim()) add('look', b.id, 'It has no text yet, so customers do not see it.');
    if (b.type === 'info' && !(b.props.title || b.props.text || b.props.image)) add('look', b.id, 'It has no text yet, so customers do not see it.');
  }
  return out;
}

// ---------------------------------------------------------------- moving things
/** Move the entry `id` so that it stands at `to` (its place in the list without it). */
export function moveTo<T extends { id: string }>(list: T[], id: string, to: number): T[] {
  const i = list.findIndex((x) => x.id === id); if (i < 0) return list;
  const rest = list.filter((x) => x.id !== id), j = Math.min(rest.length, Math.max(0, to));
  return j === i ? list : [...rest.slice(0, j), list[i], ...rest.slice(j)];
}
export function copyBlock(b: Block): Block {
  const c = { ...clone(b), id: newId() } as Block;
  if (c.type === 'banners' || c.type === 'cards') c.props.items = c.props.items.map((x) => ({ ...x, id: newId('i') }));
  return c;
}
