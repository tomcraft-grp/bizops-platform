// The right-hand side: everything about the chosen part, in three steps: what it shows (Content), how it looks (Look), when and where (More). Choices are pictures and plain words.
import { type ReactNode, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, CalendarDays, ChevronDown, Copy, Eye, EyeOff, GripVertical, Monitor, Plus, Smartphone, Tablet, Trash2 } from 'lucide-react';
import type { Device } from '../../devapp/schema';
import { Banner, Button, Check, Field, Input, Select, Seg, Switch, Textarea } from '../../ui/kit';
import { toast } from '../../domain/store';
import { cx } from '../../lib/util';
import { useFacets } from '../../shop/ui';
import { type Block, type BlockOf, inkOn, type Item, MAX_ITEMS, moveTo, newId, newItem, type Note, type Size, TONES, when } from '../model';
import { BLOCK_NAME, isBuiltIn } from '../templates';
import { ImageField } from './ImagePicker';
import { ratioOf } from './images';
import { CategoryPicks, CategorySelect, LinkPicker, PickedProducts } from './Pickers';
import { startDrag } from './sort';
import { useSay } from './words';
import { DateInput } from '../../ui/DateInput';

/** Changes one part. `key` joins quick changes of the same field (typing) into one undo step. */
export type Patch = (fn: (b: Block) => void, key?: string) => void;

/** A row of picture-like choices: the simplest way to ask "which one". */
export function Pick<T extends string>({ label, value, onChange, options, hint }: { label: string; value: T; onChange: (v: T) => void; options: { v: T; label: string; draw?: ReactNode }[]; hint?: string }) {
  return (
    <fieldset className="sfb-pick"><legend>{label}</legend>
      <div>{options.map((o) => <button key={o.v} type="button" className={cx(value === o.v && 'on')} aria-pressed={value === o.v} onClick={() => onChange(o.v)}>{o.draw}<span>{o.label}</span></button>)}</div>
      {hint && <span className="hint">{hint}</span>}
    </fieldset>
  );
}
const Toggle = ({ label, hint, on, set }: { label: string; hint?: string; on: boolean; set: (v: boolean) => void }) => <label className="sfb-toggle"><span><b>{label}</b>{hint && <span className="hint">{hint}</span>}</span><Switch checked={on} onChange={set} label={label} /></label>;
const D = (cls: string, n = 1) => <i className={cx('sfb-draw', cls)} aria-hidden>{Array.from({ length: n }, (_, i) => <i key={i} />)}</i>;

function Days({ x, set }: { x: { from: string; to: string }; set: (k: 'from' | 'to', v: string) => void }) {
  const w = useSay(), [open, setOpen] = useState(!!(x.from || x.to)), state = when(x);
  return (
    <div className="col gap-6">
      <Toggle label={w('Show only on some days')} hint={w(open ? 'It appears and disappears by itself.' : 'Off = always shown.')} on={open} set={(v) => { setOpen(v); if (!v) { set('from', ''); set('to', ''); } }} />
      {open && <div className="sfb-two"><Field label={w('First day')}><DateInput value={x.from} max={x.to || undefined} onChange={(v) => set('from', v)} /></Field><Field label={w('Last day')}><DateInput value={x.to} min={x.from || undefined} onChange={(v) => set('to', v)} /></Field></div>}
      {open && x.from && x.to && x.from > x.to && <span className="hint sfb-bad" role="alert">{w('The last day is before the first day.')}</span>}
      {open && state !== 'now' && <span className="hint">{w(state === 'later' ? 'Not shown yet: it starts later.' : 'Not shown any more: its days are over.')}</span>}
    </div>
  );
}

const TONE_NAME: Record<(typeof TONES)[number], string> = { blue: 'Light blue', peach: 'Peach', mint: 'Mint', lilac: 'Lilac', sand: 'Sand', ink: 'Black', brand: 'Shop colour' };
function Tones({ x, set, label, own }: { x: { tone: Item['tone']; bg?: string }; set: (tone: Item['tone'], bg: string) => void; label: string; own?: boolean }) {
  const w = useSay();
  return (
    <fieldset className="sfb-tones"><legend>{label}</legend>
      {TONES.map((c) => <button key={c} type="button" className={cx(`tone-${c}`, !x.bg && x.tone === c && 'on')} aria-pressed={!x.bg && x.tone === c} aria-label={w(TONE_NAME[c])} title={w(TONE_NAME[c])} onClick={() => set(c, '')}>{w('Aa')}</button>)}
      {own && <label className={cx('sfb-own', x.bg && 'on')} title={w('My own colour')} style={x.bg ? { background: x.bg, color: inkOn(x.bg) } : undefined}><input type="color" aria-label={w('My own colour')} value={x.bg || '#2068c4'} onChange={(e) => set(x.tone, e.target.value)} /><Plus size={14} /></label>}
    </fieldset>
  );
}

/** The fields of one banner or card. The first real content makes an example its own: the other example words go away. */
export function editItem(x: Item, key: 'title' | 'text' | 'button' | 'image', value: string) {
  if (x.sample) { delete x.sample; for (const k of ['title', 'text'] as const) if (k !== key) x[k] = ''; }
  x[key] = value;
}
function ItemForm({ b, x, patch }: { b: BlockOf<'banners'> | BlockOf<'cards'>; x: Item; patch: (fn: (x: Item) => void, key?: string) => void }) {
  const w = useSay(), words = b.type === 'banners' || b.props.look !== 'image';
  return (
    <div className="sfb-item-form">
      <ImageField label={w('Picture')} pic={x} ratio={b.type === 'cards' && b.props.look === 'side' ? 1 : ratioOf(b)} big={b.type === 'banners'} onChange={(p) => patch((i) => { if (p.image) editItem(i, 'image', p.image); else i.image = ''; i.src = p.src; })} />
      <Field label={w('Headline')} hint={words ? undefined : w('Not shown on the picture, but read aloud to people who cannot see it.')}><Input value={x.title} maxLength={80} onChange={(e) => patch((i) => editItem(i, 'title', e.target.value), 'title')} /></Field>
      {words && <>
        <Field label={w('Short text')}><Textarea rows={2} value={x.text} maxLength={160} onChange={(e) => patch((i) => editItem(i, 'text', e.target.value), 'text')} /></Field>
        <Field label={w('Button text')} hint={w('Leave empty for no button.')}><Input value={x.button} maxLength={30} onChange={(e) => patch((i) => { i.button = e.target.value; }, 'button')} /></Field>
      </>}
      <LinkPicker label={w('When a customer presses it, open')} value={x.link} onChange={(l) => patch((i) => { i.link = l; }, 'link')} />
      {!x.image && <Tones own label={w('Background colour')} x={x} set={(tone, bg) => patch((i) => { i.tone = tone; i.bg = bg; }, 'bg')} />}
      {x.image && words && (x.title || x.text || x.button) && <Pick label={w('Colour of the words')} value={x.ink === 'dark' ? 'dark' : 'auto'} onChange={(v) => patch((i) => { i.ink = v; })} options={[{ v: 'auto', label: w('White') }, { v: 'dark', label: w('Dark') }]} />}
      <Days x={x} set={(k, v) => patch((i) => { i[k] = v; }, k)} />
    </div>
  );
}

function Items({ b, patch, item, onItem }: { b: BlockOf<'banners'> | BlockOf<'cards'>; patch: Patch; item: string | null; onItem: (id: string | null) => void }) {
  const w = useSay(), items = b.props.items, [over, setOver] = useState<number | null>(null), list = useRef<HTMLUListElement>(null);
  const word = (k: 'add' | 'one') => w(b.type === 'banners' ? (k === 'add' ? 'Add a banner' : 'Banner {n}') : k === 'add' ? 'Add a card' : 'Card {n}');
  const all = (fn: (l: Item[]) => Item[]) => patch((x) => { if (x.type === 'banners' || x.type === 'cards') x.props.items = fn(x.props.items); });
  const one = (id: string, fn: (x: Item) => void, key?: string) => patch((x) => { if (x.type === 'banners' || x.type === 'cards') { const i = x.props.items.find((y) => y.id === id); if (i) fn(i); } }, key && `${b.id}.${id}.${key}`);
  const move = (id: string, to: number) => all((l) => moveTo(l, id, to));
  return (
    <div className="col gap-6">
      <ul className="sfb-list" ref={list}>
        {items.map((x, i) => {
          const name = x.title || word('one').replace('{n}', String(i + 1)), open = item === x.id;
          return (
            <li key={x.id} data-sort={x.id} className={cx('sfb-item', open && 'open', !x.on && 'off', over === i && 'line-top', over === items.length && i === items.length - 1 && 'line-end')}>
              <div className="sfb-row">
                <button type="button" className="sfb-grip" aria-label={w('Move {name}: drag, or use the arrow keys', { name })} title={w('Drag to move')} onKeyDown={(e) => { const d = e.key === 'ArrowUp' ? -1 : e.key === 'ArrowDown' ? 1 : 0; if (d) { e.preventDefault(); move(x.id, i + d); } }}
                  onPointerDown={(e) => startDrag(e, { others: () => [...list.current!.querySelectorAll<HTMLElement>('[data-sort]')].filter((n) => n.dataset.sort !== x.id), onOver: (p) => setOver(p === null || p === i ? null : p > i ? p + 1 : p), onDrop: (p) => move(x.id, p) })}><GripVertical size={15} /></button>
                <button type="button" className="sfb-item-h" aria-expanded={open} onClick={() => onItem(open ? null : x.id)}>
                  {x.image ? <img src={x.image} alt="" /> : <i className={cx('sfb-thumb', `tone-${x.tone}`)} style={x.bg ? { background: x.bg } : undefined} />}
                  <span><b>{name}</b>{x.sample ? <em>{w('Example, customers do not see it')}</em> : !x.on ? <em>{w('Hidden')}</em> : when(x) !== 'now' ? <em>{w(when(x) === 'later' ? 'Starts later' : 'Its days are over')}</em> : null}</span><ChevronDown size={16} aria-hidden />
                </button>
              </div>
              {open && <>
                <div className="sfb-item-tools">
                  <button type="button" disabled={i === 0} onClick={() => move(x.id, i - 1)}><ArrowUp size={14} /> {w('Up')}</button><button type="button" disabled={i === items.length - 1} onClick={() => move(x.id, i + 1)}><ArrowDown size={14} /> {w('Down')}</button>
                  <button type="button" onClick={() => one(x.id, (y) => { y.on = !y.on; })}>{x.on ? <><EyeOff size={14} /> {w('Hide')}</> : <><Eye size={14} /> {w('Show')}</>}</button>
                  <button type="button" disabled={items.length >= MAX_ITEMS} onClick={() => { const c = { ...x, id: newId('i') }; all((l) => [...l.slice(0, i + 1), c, ...l.slice(i + 1)]); onItem(c.id); }}><Copy size={14} /> {w('Copy')}</button>
                  <button type="button" className="bad" onClick={() => { all((l) => l.filter((y) => y.id !== x.id)); onItem(null); toast('info', w('Deleted. “Undo” brings it back.')); }}><Trash2 size={14} /> {w('Delete')}</button>
                </div>
                <ItemForm b={b} x={x} patch={(fn, key) => one(x.id, fn, key)} />
              </>}
            </li>
          );
        })}
      </ul>
      <Button variant="soft" disabled={items.length >= MAX_ITEMS} onClick={() => { const n = newItem({ tone: TONES[items.length % 5], link: 'shop' }); all((l) => [...l, n]); onItem(n.id); }}><Plus size={15} /> {word('add')}</Button>
      {items.length >= MAX_ITEMS && <span className="hint">{w('At most {n}.', { n: MAX_ITEMS })}</span>}
    </div>
  );
}

const sizes = (w: (s: string) => string, shape: string) => (['s', 'm', 'l'] as Size[]).map((v) => ({ v, label: w({ s: 'Low', m: 'Medium', l: 'Tall' }[v]), draw: D(`${shape} ${v}`) }));
const COUNTS = [4, 6, 8, 12, 16, 24];

function Content({ b, patch, item, onItem }: { b: Block; patch: Patch; item: string | null; onItem: (id: string | null) => void }) {
  const w = useSay(), { facets } = useFacets();
  const title = (hint: string) => (b.type === 'products' || b.type === 'categories' || b.type === 'cards' || b.type === 'info') && (
    <Field label={w('Heading')} hint={hint}><Input value={b.props.title} maxLength={b.type === 'info' ? 80 : 60} onChange={(e) => patch((x) => { if ('title' in x.props) x.props.title = e.target.value; }, `${b.id}.title`)} /></Field>);
  switch (b.type) {
    case 'banners': return <Items b={b} patch={patch} item={item} onItem={onItem} />;
    case 'cards': return <>{title(w('Leave empty for no heading.'))}<Items b={b} patch={patch} item={item} onItem={onItem} /></>;
    case 'products': {
      const set = (fn: (p: BlockOf<'products'>['props']) => void, key?: string) => patch((x) => { if (x.type === 'products') fn(x.props); }, key);
      return <>
        <Field label={w('Which products')}><Select value={b.props.source} onChange={(e) => set((p) => { p.source = e.target.value as typeof p.source; if (p.source === 'category' && !p.category) p.category = facets?.categories[0]?.code ?? ''; })}>
          <option value="newest">{w('New arrivals')}</option><option value="featured">{w('Recommended by the shop')}</option><option value="popular">{w('Best sellers')}</option><option value="category">{w('One category')}</option><option value="pick">{w('Products I choose myself')}</option></Select></Field>
        {b.props.source === 'category' && <CategorySelect value={b.props.category} onChange={(c) => set((p) => { p.category = c; })} />}
        {b.props.source === 'pick' && <PickedProducts skus={b.props.skus} onChange={(s) => set((p) => { p.skus = s; })} />}
        {b.props.source === 'featured' && <span className="hint">{w('Choose them in Online shop: the star of a product.')}</span>}
        {title(w('Leave empty for the normal heading.'))}
        {b.props.source !== 'pick' && <Field label={w('How many at most')} hint={b.props.source === 'category' ? undefined : w('The shop has at most 8 in this list.')}><Select value={String(b.props.count)} onChange={(e) => set((p) => { p.count = Number(e.target.value); })}>{[...new Set([...COUNTS.filter((n) => b.props.source === 'category' || n <= 8), b.props.count])].sort((x, y) => x - y).map((n) => <option key={n} value={n}>{n}</option>)}</Select></Field>}
        <Toggle label={w('“See all” link')} hint={w('Leads to the product list.')} on={b.props.more} set={(v) => set((p) => { p.more = v; })} />
      </>;
    }
    case 'categories': return <>{title(w('Leave empty for the normal heading.'))}<CategoryPicks codes={b.props.codes} onChange={(c) => patch((x) => { if (x.type === 'categories') x.props.codes = c; })} /></>;
    case 'notice': return <Field label={w('Text')} hint={w('Each line is one message.')}><Textarea rows={4} maxLength={400} value={b.props.lines} placeholder={w('For example: closed on Monday 15 December')} onChange={(e) => patch((x) => { if (x.type === 'notice') x.props.lines = e.target.value; }, `${b.id}.lines`)} /></Field>;
    case 'info': {
      const set = (fn: (p: BlockOf<'info'>['props']) => void, key?: string) => patch((x) => { if (x.type === 'info') fn(x.props); }, key && `${b.id}.${key}`);
      return <>
        {title('')}
        <Field label={w('Text')}><Textarea rows={6} maxLength={1500} value={b.props.text} onChange={(e) => set((p) => { p.text = e.target.value; }, 'text')} /></Field>
        <ImageField label={w('Picture')} pic={b.props} ratio={null} onChange={(x) => set((p) => { p.image = x.image; p.src = x.src; })} />
        <Field label={w('Button text')} hint={w('Leave empty for no button.')}><Input value={b.props.button} maxLength={30} onChange={(e) => set((p) => { p.button = e.target.value; }, 'button')} /></Field>
        {b.props.button && <LinkPicker label={w('When a customer presses it, open')} value={b.props.link} onChange={(l) => set((p) => { p.link = l; }, 'link')} />}
        {b.props.button && !b.props.link && <span className="hint">{w('The button appears once you choose where it leads.')}</span>}
      </>;
    }
    default: return <Banner>{w(AUTO_TEXT[b.type])}</Banner>;
  }
}
const AUTO_TEXT = {
  search: 'The search box of the shop. There is nothing to set: move it, hide it, or leave it at the top.', auto: 'These banners make themselves from the newest product, free delivery and rewards. For your own pictures, add “Banner slideshow”.',
  member: 'Each customer sees their own name, wallet and points here. It fills itself in.', quick: 'Shortcuts to orders, rewards, addresses and help. They follow what is switched on in the shop.',
  recent: 'Each customer sees their own last orders here. Somebody without orders sees nothing.', all: 'A wide button that opens the product list.',
} as const;

function LookOf({ b, patch }: { b: Block; patch: Patch }) {
  const w = useSay();
  const lay = [{ v: 'slide' as const, label: w('In a row, slides sideways'), draw: D('row', 3) }, { v: 'grid' as const, label: w('Side by side, all visible'), draw: D('grid4', 4) }];
  return <>
    {b.type === 'banners' && <>
      <Pick label={w('Height')} value={b.props.size} onChange={(v) => patch((x) => { if (x.type === 'banners') x.props.size = v; })} options={sizes(w, 'ban')} hint={w('After changing it, press “Adjust the frame” on your pictures if something is cut off.')} />
      <Pick label={w('Width on a phone')} value={b.props.width} onChange={(v) => patch((x) => { if (x.type === 'banners') x.props.width = v; })} options={[{ v: 'peek', label: w('The next one peeks in'), draw: D('peek', 2) }, { v: 'card', label: w('One at a time'), draw: D('one') }, { v: 'edge', label: w('Edge to edge'), draw: D('edge') }]} />
      {b.props.width !== 'edge' && <Pick label={w('On tablets and computers')} value={b.props.wide} onChange={(v) => patch((x) => { if (x.type === 'banners') x.props.wide = v; })} options={[{ v: 'many', label: w('Several side by side'), draw: D('row', 3) }, { v: 'one', label: w('One large'), draw: D('one') }]} />}
      <Toggle label={w('Change by itself')} hint={w('It stops when a customer touches it.')} on={b.props.auto} set={(v) => patch((x) => { if (x.type === 'banners') x.props.auto = v; })} />
      {b.props.auto && <Field label={w('Speed')}><Seg value={b.props.speed} onChange={(v) => patch((x) => { if (x.type === 'banners') x.props.speed = v; })} label={w('Speed')} options={[{ v: 'slow', label: w('Slow (7 s)') }, { v: 'normal', label: w('Normal (5 s)') }, { v: 'fast', label: w('Fast (3 s)') }]} /></Field>}
      <Toggle label={w('Dots under the banners')} on={b.props.dots} set={(v) => patch((x) => { if (x.type === 'banners') x.props.dots = v; })} />
      <Toggle label={w('Arrows at the sides')} on={b.props.arrows} set={(v) => patch((x) => { if (x.type === 'banners') x.props.arrows = v; })} />
    </>}
    {b.type === 'cards' && <>
      <Pick label={w('Style')} value={b.props.look} onChange={(v) => patch((x) => { if (x.type === 'cards') x.props.look = v; })} options={[{ v: 'over', label: w('Words on the picture'), draw: D('over') }, { v: 'under', label: w('Words under the picture'), draw: D('under', 2) }, { v: 'side', label: w('Words beside the picture'), draw: D('side', 2) }, { v: 'image', label: w('Picture only'), draw: D('one') }]} />
      <Pick label={w('Arrangement')} value={b.props.layout} onChange={(v) => patch((x) => { if (x.type === 'cards') x.props.layout = v; })} options={lay} />
      <Pick label={w('Size')} value={b.props.size} onChange={(v) => patch((x) => { if (x.type === 'cards') x.props.size = v; })} options={[{ v: 's', label: w('Small'), draw: D('card s') }, { v: 'm', label: w('Medium'), draw: D('card m') }, { v: 'l', label: w('Wide'), draw: D('card l') }]} />
    </>}
    {b.type === 'products' && <Pick label={w('Arrangement')} value={b.props.layout} onChange={(v) => patch((x) => { if (x.type === 'products') x.props.layout = v; })} options={lay} />}
    {b.type === 'categories' && <>
      <Pick label={w('Arrangement')} value={b.props.layout} onChange={(v) => patch((x) => { if (x.type === 'categories') x.props.layout = v; })} options={lay} />
      <Pick label={w('Shape')} value={b.props.shape} onChange={(v) => patch((x) => { if (x.type === 'categories') x.props.shape = v; })} options={[{ v: 'circle', label: w('Round'), draw: D('circle') }, { v: 'square', label: w('Square'), draw: D('card s') }]} />
    </>}
    {b.type === 'notice' && <>
      <Tones label={w('Colour')} x={b.props} set={(tone) => patch((x) => { if (x.type === 'notice') x.props.tone = tone; })} />
      <Toggle label={w('Running text')} hint={w('The text moves from right to left.')} on={b.props.move} set={(v) => patch((x) => { if (x.type === 'notice') x.props.move = v; })} />
    </>}
    {b.type === 'info' && <Pick label={w('Position of the text')} value={b.props.align} onChange={(v) => patch((x) => { if (x.type === 'info') x.props.align = v; })} options={[{ v: 'left', label: w('Left'), draw: D('left', 3) }, { v: 'center', label: w('Middle'), draw: D('mid', 3) }]} />}
    {b.type !== 'notice' && <Pick label={w('Background')} value={b.bg} onChange={(v) => patch((x) => { x.bg = v; })} options={[{ v: 'none', label: w('None'), draw: D('bg-n') }, { v: 'tint', label: w('Shop colour, light'), draw: D('bg-t') }, { v: 'grey', label: w('Grey'), draw: D('bg-g') }]} />}
    <Pick label={w('Distance to the part above')} value={b.gap} onChange={(v) => patch((x) => { x.gap = v; })} options={[{ v: 's', label: w('Near'), draw: D('gap s', 2) }, { v: 'm', label: w('Normal'), draw: D('gap m', 2) }, { v: 'l', label: w('Far'), draw: D('gap l', 2) }]} />
  </>;
}

const DEVICES: [Device, string, ReactNode][] = [['mobile', 'Phones', <Smartphone key="m" size={15} />], ['tablet', 'Tablets', <Tablet key="t" size={15} />], ['desktop', 'Computers', <Monitor key="d" size={15} />]];
function More({ b, patch }: { b: Block; patch: Patch }) {
  const w = useSay();
  return <>
    <Toggle label={w('Show this part')} hint={w('Off = it stays here, customers do not see it.')} on={b.on} set={(v) => patch((x) => { x.on = v; })} />
    <fieldset className="sfb-checks"><legend>{w('Show it on')}</legend>{DEVICES.map(([d, label, icon]) => <Check key={d} checked={!b.hide.includes(d)} onChange={(v) => patch((x) => { x.hide = v ? x.hide.filter((y) => y !== d) : [...x.hide, d]; })}><span className="row gap-6">{icon} {w(label)}</span></Check>)}</fieldset>
    <div className="row gap-6 muted"><CalendarDays size={15} aria-hidden /> {w('Days')}</div>
    <Days x={b} set={(k, v) => patch((x) => { x[k] = v; }, `${b.id}.${k}`)} />
  </>;
}

type Tab = 'content' | 'look' | 'more';
export function Settings({ b, patch, item, onItem, notes, readOnly }: { b: Block; patch: Patch; item: string | null; onItem: (id: string | null) => void; notes: Note[]; readOnly: boolean }) {
  const w = useSay(), [tab, setTab] = useState<Tab>('content');
  return (
    <div className="sfb-settings">
      <h2>{w(BLOCK_NAME[b.type])}</h2>
      {isBuiltIn(b.type) && tab === 'content' && <span className="muted">{w('A part of the app itself')}</span>}
      <Seg value={tab} onChange={setTab} label={w('Settings of this part')} options={[{ v: 'content', label: w('Content') }, { v: 'look', label: w('Look') }, { v: 'more', label: w('More') }]} />
      {notes.map((n, i) => <Banner key={i} tone={n.level === 'stop' ? 'bad' : 'warn'}>{w(n.text)}</Banner>)}
      <fieldset className="sfb-body" disabled={readOnly} key={b.id + tab}>
        {tab === 'content' ? <Content b={b} patch={patch} item={item} onItem={onItem} /> : tab === 'look' ? <LookOf b={b} patch={patch} /> : <More b={b} patch={patch} />}
      </fieldset>
    </div>
  );
}
