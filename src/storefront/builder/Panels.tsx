// The left-hand side: 1 the parts of the page and the library to add from, 2 colours and corners of the whole app, 3 ready-made pages.
import { type PointerEvent as RPointerEvent, type ReactNode, useEffect, useRef, useState } from 'react';
import { ArrowLeft, Check as Tick, Eye, EyeOff, GripVertical, Plus, Trash2 } from 'lucide-react';
import { Button, Field, Input, Modal } from '../../ui/kit';
import { cx } from '../../lib/util';
import { type Block, type BlockType, hasOwnContent, inkOn, type Look, type Note, type Storefront, when } from '../model';
import { BLOCK_NAME, BUILT_IN, LIBRARY, TEMPLATES } from '../templates';
import type { OwnTemplate } from './api';
import { Pick } from './Settings';
import { startDrag } from './sort';
import { useSay, useWhen } from './words';

/** Small drawings of the parts (no pictures to load, they follow the colours of the theme). */
const R = (x: number, y: number, w: number, h: number, c = 'a', r = 2) => <rect key={`${x},${y},${w},${c}`} x={x} y={y} width={w} height={h} rx={r} className={c} />;
const O = (x: number, y: number, r: number, c = 'a') => <circle key={`${x},${y}`} cx={x} cy={y} r={r} className={c} />;
const ART: Record<string, ReactNode[]> = {
  hero: [R(2, 6, 60, 32), R(8, 22, 26, 4, 'd'), R(8, 29, 16, 4, 'c')], slides: [R(2, 6, 46, 26), R(51, 6, 13, 26, 'b'), O(26, 38, 1.6, 'c'), O(32, 38, 1.6, 'b'), O(38, 38, 1.6, 'b')],
  productSlide: [0, 1, 2].flatMap((i) => [R(3 + i * 22, 8, 19, 17), R(3 + i * 22, 28, 14, 3, 'b'), R(3 + i * 22, 33, 9, 3, 'c')]), productGrid: [0, 1, 2].flatMap((i) => [R(3 + i * 21, 4, 17, 11), R(3 + i * 21, 17, 10, 2.5, 'b'), R(3 + i * 21, 24, 17, 11), R(3 + i * 21, 37, 10, 2.5, 'b')]),
  picked: [0, 1].flatMap((i) => [R(3 + i * 24, 8, 20, 17), R(3 + i * 24, 28, 14, 3, 'b')]).concat([O(57, 17, 6, 'c'), R(54, 16, 6, 2, 'w'), R(56, 14, 2, 6, 'w')]), categories: [0, 1, 2, 3].flatMap((i) => [O(10 + i * 15, 17, 6), R(5 + i * 15, 27, 10, 2.5, 'b')]),
  promo: [R(2, 8, 29, 28), R(35, 8, 29, 28, 'b'), R(6, 27, 14, 3, 'd'), R(39, 27, 14, 3, 'd')], images: [R(2, 6, 19, 32), R(24, 6, 19, 32, 'b'), R(46, 6, 18, 32)], campaign: [R(2, 3, 62, 18), R(7, 13, 20, 3, 'd'), R(4, 25, 17, 14, 'b'), R(25, 25, 17, 14, 'b'), R(46, 25, 17, 14, 'b')],
  notice: [R(2, 16, 62, 12, 'c'), R(12, 20.5, 42, 3, 'w')], info: [R(2, 5, 62, 34, 'b'), R(8, 11, 24, 4, 'd'), R(8, 19, 46, 2.5), R(8, 24, 46, 2.5), R(8, 29, 30, 2.5)], free: [R(14, 4, 38, 15), R(20, 23, 26, 3, 'd'), R(15, 28, 36, 2.5, 'b'), R(24, 33, 18, 6, 'c')],
  search: [R(2, 15, 62, 14, 'b', 7), O(10, 22, 3, 'd')], member: [O(10, 12, 6), R(20, 9, 26, 4, 'd'), R(2, 23, 30, 15, 'b'), R(35, 23, 29, 15, 'b')], quick: [0, 1, 2, 3].map((i) => R(4 + i * 15, 12, 12, 12, i ? 'a' : 'c', 4)).concat([0, 1, 2, 3].map((i) => R(5 + i * 15, 28, 10, 2.5, 'b'))),
  recent: [R(2, 8, 62, 12, 'b'), R(2, 24, 62, 12, 'b'), R(6, 11, 6, 6), R(6, 27, 6, 6), R(16, 13, 24, 3, 'd'), R(16, 29, 24, 3, 'd')], all: [R(6, 15, 54, 14, 'b', 5), R(20, 20.5, 26, 3, 'd')],
};
/** Where each drawing begins and how tall it is: in the miniature of a page the parts stand close together. */
const CUT: Record<string, [number, number]> = { search: [14, 16], all: [14, 16], notice: [15, 14], quick: [11, 21], categories: [10, 21], hero: [5, 34], slides: [5, 36], productSlide: [7, 31], productGrid: [3, 38], picked: [7, 30], promo: [7, 30], images: [5, 34], campaign: [2, 38], member: [5, 34], recent: [7, 31], info: [4, 36], free: [3, 38] };
export const Art = ({ k, mini }: { k: string; mini?: boolean }) => <svg className="sfb-art" viewBox={mini ? `0 ${CUT[k][0]} 66 ${CUT[k][1]}` : '0 0 66 44'} aria-hidden>{ART[k]}</svg>;
const ART_OF: Record<BlockType, string> = { search: 'search', auto: 'slides', member: 'member', quick: 'quick', recent: 'recent', all: 'all', banners: 'slides', products: 'productSlide', categories: 'categories', cards: 'promo', notice: 'notice', info: 'info' };
const artOf = (b: Block) => (b.type === 'products' && b.props.layout === 'grid' ? 'productGrid' : b.type === 'banners' && b.props.size === 'l' ? 'hero' : b.type === 'cards' && b.props.look === 'image' ? 'images' : ART_OF[b.type]);

/** What a part is called in the list: its own words when it has some. */
export function partName(b: Block, w: (s: string) => string): string {
  const own = b.type === 'banners' || b.type === 'cards' ? (b.type === 'cards' && b.props.title) || b.props.items.find((x) => !x.sample && x.title)?.title : b.type === 'notice' ? b.props.lines.split('\n')[0] : b.type === 'info' || b.type === 'products' || b.type === 'categories' ? b.props.title : '';
  if (own) return own;
  if (b.type === 'products') return w({ newest: 'New arrivals', featured: 'Recommended by the shop', popular: 'Best sellers', category: 'Products of one category', pick: 'Products I choose' }[b.props.source]);
  return w(BLOCK_NAME[b.type]);
}

export function Structure({ sf, selected, notes, readOnly, onSelect, onMove, onHide, onDelete, onAdd }: { sf: Storefront; selected: string | null; notes: Note[]; readOnly: boolean; onSelect: (id: string) => void; onMove: (id: string, to: number) => void; onHide: (id: string) => void; onDelete: (id: string) => void; onAdd: () => void }) {
  const w = useSay(), [over, setOver] = useState<number | null>(null), list = useRef<HTMLUListElement>(null), n = sf.blocks.length;
  // chosen on the page: its line in the list comes into view (only the list moves, never the whole window)
  useEffect(() => {
    const el = [...(list.current?.querySelectorAll<HTMLElement>('[data-sort]') ?? [])].find((x) => x.dataset.sort === selected), box = list.current?.closest<HTMLElement>('.sfb-left');
    if (!el || !box || box.scrollHeight <= box.clientHeight) return;
    const a = el.getBoundingClientRect(), b = box.getBoundingClientRect();
    if (a.top < b.top) box.scrollTop += a.top - b.top - 12; else if (a.bottom > b.bottom) box.scrollTop += a.bottom - b.bottom + 12;
  }, [selected, n]);
  return (
    <div className="col gap-6">
      {!readOnly && <Button variant="primary" onClick={onAdd} data-testid="sf-add"><Plus size={16} /> {w('Add a part')}</Button>}
      <ul className="sfb-list" ref={list} aria-label={w('Parts of the page, from top to bottom')}>
        {sf.blocks.map((b, i) => {
          const name = partName(b, w), bad = notes.find((x) => x.block === b.id);
          return (
            <li key={b.id} data-sort={b.id} data-part={b.type} className={cx('sfb-row sfb-part', selected === b.id && 'on', !b.on && 'off', over === i && 'line-top', over === n && i === n - 1 && 'line-end')}>
              {!readOnly && <button type="button" className="sfb-grip" aria-label={w('Move {name}: drag, or use the arrow keys', { name })} title={w('Drag to move')}
                onKeyDown={(e) => { const d = e.key === 'ArrowUp' ? -1 : e.key === 'ArrowDown' ? 1 : 0; if (d) { e.preventDefault(); onMove(b.id, i + d); } }}
                onPointerDown={(e) => startDrag(e, { others: () => [...list.current!.querySelectorAll<HTMLElement>('[data-sort]')].filter((x) => x.dataset.sort !== b.id), scroller: () => list.current!.closest<HTMLElement>('.sfb-left'), onOver: (p) => setOver(p === null || p === i ? null : p > i ? p + 1 : p), onDrop: (p) => onMove(b.id, p) })}><GripVertical size={15} /></button>}
              <button type="button" className="sfb-part-h" aria-current={selected === b.id || undefined} onClick={() => onSelect(b.id)}>
                <Art k={artOf(b)} /><span><b>{name}</b>{name !== w(BLOCK_NAME[b.type]) && <small>{w(BLOCK_NAME[b.type])}</small>}{!b.on ? <em>{w('Hidden')}</em> : when(b) !== 'now' ? <em>{w(when(b) === 'later' ? 'Starts later' : 'Its days are over')}</em> : bad ? <em className="warn">{w(bad.level === 'stop' ? 'Must be corrected' : 'Not finished yet')}</em> : null}</span>
              </button>
              {!readOnly && <>
                <button type="button" className="sfb-ic" aria-label={`${w(b.on ? 'Hide' : 'Show')}: ${name}`} title={w(b.on ? 'Hide' : 'Show')} onClick={() => onHide(b.id)}>{b.on ? <Eye size={16} /> : <EyeOff size={16} />}</button>
                <button type="button" className="sfb-ic" aria-label={`${w('Delete')}: ${name}`} title={w('Delete')} onClick={() => onDelete(b.id)}><Trash2 size={15} /></button>
              </>}
            </li>
          );
        })}
      </ul>
      {!n && <p className="muted">{w('The page is empty. Add a part, or choose a ready-made page.')}</p>}
      <p className="hint">{w('The header, the bottom menu, the cart and paying always stay as they are.')}</p>
    </div>
  );
}

/** The component library: a drawing, a name and one line about it. One press adds it; with a mouse it can also be dragged onto the page. */
export function Library({ sf, onAdd, onDrag, onBack }: { sf: Storefront; onAdd: (make: () => Block[]) => void; onDrag: (e: RPointerEvent, make: () => Block[]) => void; onBack: () => void }) {
  const w = useSay(), missing = BUILT_IN.filter((x) => !sf.blocks.some((b) => b.type === x.type));
  const tile = (key: string, name: string, desc: string, art: string, make: () => Block[]) => (
    <button key={key} type="button" className="sfb-tile" data-part={key} onClick={() => onAdd(make)} onPointerDown={(e) => { if (e.pointerType === 'mouse') onDrag(e, make); }}><Art k={art} /><span><b>{w(name)}</b><small>{w(desc)}</small></span><Plus size={16} aria-hidden /></button>);
  return (
    <div className="col gap-6" data-testid="sf-library">
      <Button variant="ghost" size="sm" className="sfb-back" onClick={onBack}><ArrowLeft size={15} /> {w('Back to the parts of the page')}</Button>
      <p className="hint">{w('Press a part to add it, or drag it to its place on the page.')}</p>
      {LIBRARY.map((x) => tile(x.key, x.name, x.desc, x.thumb, x.make))}
      {missing.length > 0 && <><h3>{w('Parts of the app that are not on the page')}</h3>{missing.map((x) => tile(x.type, x.name, x.desc, x.thumb, () => [{ ...emptyOf(x.type) }]))}</>}
    </div>
  );
}
const emptyOf = (type: BlockType): Block => ({ id: type, type, on: true, hide: [], from: '', to: '', gap: 'm', bg: 'none', props: {} }) as unknown as Block;

const COLOURS: [string, string][] = [['', 'Blue (original)'], ['#0f766e', 'Teal'], ['#15803d', 'Green'], ['#c2410c', 'Orange'], ['#dc2626', 'Red'], ['#d6336c', 'Pink'], ['#7c3aed', 'Purple'], ['#111827', 'Black']];
export function Style({ look, set, readOnly }: { look: Look; set: (fn: (l: Look) => void, key?: string) => void; readOnly: boolean }) {
  const w = useSay(), own = !!look.brand && !COLOURS.some(([c]) => c === look.brand);
  return (
    <fieldset className="sfb-body" disabled={readOnly}>
      <fieldset className="sfb-colours"><legend>{w('Colour of the shop')}</legend>
        {COLOURS.map(([c, name]) => <button key={name} type="button" className={cx(look.brand === c && 'on')} aria-pressed={look.brand === c} onClick={() => set((l) => { l.brand = c; })}><i style={{ background: c || '#2068c4', color: '#fff' }}>{look.brand === c && <Tick size={16} />}</i>{w(name)}</button>)}
        <label className={cx(own && 'on')}><i style={{ background: own ? look.brand : 'conic-gradient(#e11,#ee1,#1c1,#1ce,#11e,#e1e,#e11)', color: own ? inkOn(look.brand) : '#fff' }}>{own && <Tick size={16} />}</i>{w('My own colour')}<input type="color" aria-label={w('My own colour')} value={look.brand || '#2068c4'} onChange={(e) => set((l) => { l.brand = e.target.value; }, 'brand')} /></label>
      </fieldset>
      <p className="hint">{w('Used for buttons, links and prices in the whole customer app. The colour of the text on it is chosen by itself so it can always be read.')}</p>
      <Pick label={w('Corners')} value={look.corners} onChange={(v) => set((l) => { l.corners = v; })} options={[{ v: 'square', label: w('Square'), draw: <i className="sfb-draw one sq" aria-hidden><i /></i> }, { v: 'soft', label: w('Slightly round'), draw: <i className="sfb-draw one" aria-hidden><i /></i> }, { v: 'round', label: w('Very round'), draw: <i className="sfb-draw one rd" aria-hidden><i /></i> }]} />
    </fieldset>
  );
}

export interface TemplateChoice { name: string; look: Look; blocks: Block[]; sample: boolean }
/** A page in miniature: the drawings of its parts one under the other. */
const Mini = ({ blocks, look }: { blocks: Block[]; look: Look }) => <span className="sfb-mini" style={look.brand ? { ['--brand' as string]: look.brand } : undefined} aria-hidden>{blocks.slice(0, 7).map((b) => <Art key={b.id} k={artOf(b)} mini />)}</span>;
export function Templates({ own, readOnly, onUse, onSave, onDelete }: { own: OwnTemplate[] | null; readOnly: boolean; onUse: (t: TemplateChoice) => void; onSave: (name: string) => Promise<boolean>; onDelete: (t: OwnTemplate) => void }) {
  const w = useSay(), at = useWhen(), [made] = useState(() => TEMPLATES.map((x) => ({ ...x, list: x.blocks() }))), [naming, setNaming] = useState(false), [name, setName] = useState(''), [busy, setBusy] = useState(false);
  const save = async () => { setBusy(true); const ok = await onSave(name.trim()); setBusy(false); if (ok) { setNaming(false); setName(''); } };
  return (
    <div className="col">
      <p className="hint">{w('Start from a ready-made page. Your own pictures and texts are kept, and you can always undo.')}</p>
      <div className="sfb-temps">{made.map((x) => <button key={x.key} type="button" disabled={readOnly} data-template={x.key} onClick={() => onUse({ name: w(x.name), look: x.look, blocks: x.blocks(), sample: true })}><Mini blocks={x.list} look={x.look} /><b>{w(x.name)}</b><small>{w(x.desc)}</small></button>)}</div>
      <h3>{w('Pages we saved')}</h3>
      {own && !own.length && <p className="muted">{w('Nothing saved yet. Save a page here to use it again, for example every New Year.')}</p>}
      {!!own?.length && <div className="sfb-temps">{own.map((x) => <div key={x.id}><button type="button" disabled={readOnly} onClick={() => onUse({ name: x.name, look: x.sf.look, blocks: x.sf.blocks, sample: false })}><Mini blocks={x.sf.blocks} look={x.sf.look} /><b>{x.name}</b><small>{at(x.at)}</small></button>
        {!readOnly && <button type="button" className="sfb-ic" aria-label={`${w('Delete')}: ${x.name}`} title={w('Delete')} onClick={() => onDelete(x)}><Trash2 size={14} /></button>}</div>)}</div>}
      {!readOnly && <Button onClick={() => setNaming(true)}><Plus size={15} /> {w('Save this page as a ready-made page')}</Button>}
      {naming && <Modal size="sm" title={w('Save this page as a ready-made page')} onClose={() => setNaming(false)} footer={<><Button onClick={() => setNaming(false)}>{w('Cancel')}</Button><Button variant="primary" loading={busy} disabled={!name.trim() || busy} onClick={() => void save()}>{w('Save')}</Button></>}>
        <Field label={w('Name')}><Input autoFocus value={name} maxLength={60} placeholder={w('For example: New Year page')} onChange={(e) => setName(e.target.value)} /></Field></Modal>}
    </div>
  );
}
/** Does the page hold something staff made (and not only parts that fill themselves in)? */
export const hasWork = (sf: Storefront) => sf.blocks.some(hasOwnContent);
