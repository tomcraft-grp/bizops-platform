// The preview: the customer app's own Home inside a frame of the real size of a phone, a tablet or a computer, so its real styles and breakpoints apply. While staff edit, every
// block gets a border, a handle and its tools, and texts of the chosen block can be typed straight on the page. Nothing in the frame can place an order or leave the page.
import { type KeyboardEvent as RKeyboardEvent, type MouseEvent as RMouseEvent, type PointerEvent as RPointerEvent, type ReactNode, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowDown, ArrowUp, ClipboardList, Copy, Eye, EyeOff, GripVertical, Home, MoveVertical, Plus, ShoppingBag, ShoppingCart, Trash2, UserRound } from 'lucide-react';
import type { Device } from '../../devapp/schema';
import { ShopHeader } from '../../shop/Header';
import { useT } from '../../shop/i18n';
import { ShopHost } from '../../shop/nav';
import { cx } from '../../lib/util';
import { EditCtx, type EditApi } from '../edit';
import { type Block, lookVars, type Size, type Storefront, when } from '../model';
import { StorefrontHome } from '../StorefrontHome';
import { BLOCK_NAME, isBuiltIn } from '../templates';
import { placeAt, startDrag } from './sort';
import { useSay } from './words';

export const WIDTH: Record<Device, number> = { mobile: 390, tablet: 820, desktop: 1180 };
const HTML = '<!doctype html><html lang="th"><head><meta charset="utf-8"><title>Preview</title></head><body class="customer-app sf-frame"></body></html>';
const SIZES: Size[] = ['s', 'm', 'l'];

/** Copies the styles of the page into the frame and keeps them the same. */
function useFrameStyles(doc: Document | null) {
  useEffect(() => {
    if (!doc) return undefined;
    const copy = () => {
      const next = [...document.head.querySelectorAll('style, link[rel="stylesheet"]')].map((n) => { const c = doc.importNode(n, true) as HTMLElement; c.dataset.copy = ''; return c; });
      const old = [...doc.head.querySelectorAll('[data-copy]')];
      if (old.length === next.length && old.every((o, i) => o.isEqualNode(next[i]))) return;
      doc.head.append(...next); old.forEach((o) => o.remove());
    };
    copy();
    const mo = new MutationObserver(copy); mo.observe(document.head, { childList: true, subtree: true, characterData: true });
    return () => mo.disconnect();
  }, [doc]);
}

export interface FrameProps {
  sf: Storefront; device: Device; editing: boolean; dark: boolean; readOnly: boolean;
  selected: string | null; item: string | null;
  onSelect: (block: string | null, item?: string | null) => void;
  onText: (block: string, item: string | null, key: string, value: string) => void;
  onMove: (id: string, to: number) => void; onMoveItem: (block: string, id: string, to: number) => void;
  onCopy: (id: string) => void; onHide: (id: string) => void; onDelete: (id: string) => void; onSize: (id: string, s: Size) => void;
  onAdd: (at: number) => void;
  /** where a part dragged from the library would land */
  over: number | null;
  onKey: (e: KeyboardEvent) => void;
  /** the frame, for drags that start outside of it */
  api: { current: FrameApi | null };
}
export interface FrameApi { /** a point of the window → a place on the page (null = not over the page) */ placeOf: (x: number, y: number) => number | null; show: (id: string) => void }

export function Frame(p: FrameProps) {
  const w = useSay(), t = useT();
  const frame = useRef<HTMLIFrameElement>(null), box = useRef<HTMLDivElement>(null);
  const [doc, setDoc] = useState<Document | null>(null);
  const [room, setRoom] = useState({ w: 0, h: 0 });
  const [over, setOver] = useState<number | null>(null);
  useFrameStyles(doc);
  useLayoutEffect(() => {
    const el = box.current; if (!el) return undefined;
    const look = () => setRoom({ w: Math.max(0, el.clientWidth - 2), h: Math.max(0, el.clientHeight - 2) });   // 2 = the border of the device
    look(); const ro = new ResizeObserver(look); ro.observe(el);
    return () => ro.disconnect();
  }, []);
  useEffect(() => { if (doc) { doc.documentElement.dataset.theme = p.dark ? 'dark' : 'light'; doc.documentElement.lang = 'th'; } }, [doc, p.dark]);
  const onKey = useRef(p.onKey); onKey.current = p.onKey;
  useEffect(() => { if (!doc) return undefined; const h = (e: KeyboardEvent) => onKey.current(e); doc.addEventListener('keydown', h); return () => doc.removeEventListener('keydown', h); }, [doc]);

  const W = WIDTH[p.device], k = room.w ? Math.min(1, room.w / W) : 1, H = Math.max(420, Math.min(p.device === 'mobile' ? 844 : 1100, room.h / k || 700));
  const blocksEl = () => [...(doc?.querySelectorAll<HTMLElement>('.bx[data-block]') ?? [])];
  const scroller = () => doc?.querySelector<HTMLElement>('.phone-body') ?? null;
  p.api.current = {
    placeOf: (x, y) => {
      const r = frame.current?.getBoundingClientRect(); if (!r || x < r.left || x > r.right || y < r.top || y > r.bottom) return null;
      return placeAt(blocksEl().map((n) => n.getBoundingClientRect()), (x - r.left) / k, (y - r.top) / k, false);
    },
    show: (id) => { const el = blocksEl().find((n) => n.dataset.block === id), s = scroller(); if (el && s) { const a = el.getBoundingClientRect(), b = s.getBoundingClientRect(); if (a.top < b.top || a.top > b.bottom - 120) s.scrollTo({ top: s.scrollTop + a.top - b.top - 60, behavior: 'smooth' }); } },
  };

  const live = useRef(p); live.current = p;
  const api = useMemo<EditApi>(() => {
    const grab = (e: RPointerEvent, id: string) => {
      const at = live.current.sf.blocks.findIndex((b) => b.id === id);
      startDrag(e, { others: () => blocksEl().filter((n) => n.dataset.block !== id), scroller, onOver: (i) => setOver(i === null || i === at ? null : i > at ? i + 1 : i), onDrop: (i) => live.current.onMove(id, i) });
    };
    const keys = (e: RKeyboardEvent, id: string) => {
      const at = live.current.sf.blocks.findIndex((b) => b.id === id), d = e.key === 'ArrowUp' ? -1 : e.key === 'ArrowDown' ? 1 : 0;
      if (d) { e.preventDefault(); live.current.onMove(id, at + d); }
    };
    const size = (b: Block) => (b.type === 'banners' || b.type === 'cards' ? b.props.size : null);
    const stretch = (e: RPointerEvent<HTMLElement>, b: Block) => {
      e.preventDefault(); e.stopPropagation();
      const from = SIZES.indexOf(size(b)!), y0 = e.clientY, el = e.currentTarget, id = e.pointerId; el.setPointerCapture(id);
      const move = (m: PointerEvent) => { const s = SIZES[Math.min(2, Math.max(0, from + Math.round((m.clientY - y0) / 70)))]; live.current.onSize(b.id, s); };
      const up = () => { el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', up); el.removeEventListener('pointercancel', up); };
      el.addEventListener('pointermove', move); el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up);
    };
    return {
      selected: p.readOnly ? null : p.selected, item: p.item, setText: (...a) => live.current.onText(...a), hint: (key) => w(key === 'sample' ? 'Example' : key === 'title' ? 'Type a headline' : key === 'button' ? 'Type the button text' : 'Type a text'),
      frame: (b, content, shown) => {
        const at = live.current.sf.blocks.findIndex((x) => x.id === b.id), n = live.current.sf.blocks.length, sel = live.current.selected === b.id, name = w(BLOCK_NAME[b.type]);
        const state = !b.on ? w('Hidden') : when(b) === 'later' ? w('Starts later') : when(b) === 'over' ? w('Its days are over') : !shown ? w('Not on this device') : '';
        const tool = (icon: ReactNode, label: string, fn: () => void, off = false) => <button type="button" aria-label={`${label}: ${name}`} title={label} disabled={off} onClick={fn}>{icon}</button>;
        return (
          <div className={cx('bx', sel && 'sel', !shown && 'off')} data-block={b.id} data-type={b.type}>
            {!p.readOnly && <button type="button" data-tool className={cx('bx-add', at === 0 && 'first')} aria-label={w('Add a part here')} title={w('Add a part here')} onClick={() => live.current.onAdd(at)}><Plus size={14} /></button>}
            <div className="bx-tag" data-tool>
              {!p.readOnly && <button type="button" className="bx-grip" aria-label={w('Move {name}: drag, or use the arrow keys', { name })} title={w('Drag to move')} onPointerDown={(e) => { live.current.onSelect(b.id); grab(e, b.id); }} onKeyDown={(e) => keys(e, b.id)}><GripVertical size={15} /></button>}
              <span>{name}{state && <em>{state}</em>}</span>
              {sel && !p.readOnly && <>
                {tool(<ArrowUp size={15} />, w('Move up'), () => live.current.onMove(b.id, at - 1), at === 0)}{tool(<ArrowDown size={15} />, w('Move down'), () => live.current.onMove(b.id, at + 1), at === n - 1)}
                {!isBuiltIn(b.type) && tool(<Copy size={15} />, w('Make a copy'), () => live.current.onCopy(b.id))}
                {tool(b.on ? <EyeOff size={15} /> : <Eye size={15} />, b.on ? w('Hide') : w('Show'), () => live.current.onHide(b.id))}
                {tool(<Trash2 size={15} />, w('Delete'), () => live.current.onDelete(b.id))}
              </>}
            </div>
            <div className={cx('bx-in', (b.gap !== 'm' || b.bg !== 'none') && 'sf-box', `gap-${b.gap}`, `bg-${b.type === 'products' && b.bg === 'tint' ? 'none' : b.bg}`)}>
              {content || <div className="bx-empty">{emptyText(b, w)}</div>}
            </div>
            {sel && !p.readOnly && size(b) && <div className="bx-size" data-tool role="slider" tabIndex={0} aria-label={w('Height')} aria-valuemin={1} aria-valuemax={3} aria-valuenow={SIZES.indexOf(size(b)!) + 1} aria-valuetext={w(SIZE_NAME[size(b)!])}
              title={w('Drag to change the height')} onPointerDown={(e) => stretch(e, b)}
              onKeyDown={(e) => { const d = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0; if (d) { e.preventDefault(); const s = SIZES[SIZES.indexOf(size(b)!) + d]; if (s) live.current.onSize(b.id, s); } }}><MoveVertical size={13} /> {w(SIZE_NAME[size(b)!])}</div>}
          </div>
        );
      },
    };
    // the frame reads the newest page through `live`; these are the things it has to be drawn again for
  }, [p.selected, p.item, p.readOnly, p.sf, w, doc]);   // eslint-disable-line react-hooks/exhaustive-deps

  /** Every click on the page: in the editor it chooses the part, in the preview it does nothing (except slideshow buttons). */
  const click = (e: RMouseEvent) => {
    const el = e.target as HTMLElement;
    if (el.closest('[data-tool], [data-safe]')) return;
    e.preventDefault(); e.stopPropagation();
    if (!p.editing) return;
    const b = el.closest<HTMLElement>('.bx[data-block]');
    p.onSelect(b?.dataset.block ?? null, el.closest<HTMLElement>('[data-item]')?.dataset.item ?? null);
  };
  /** A banner or card of the chosen block can be dragged to another place. */
  const down = (e: RPointerEvent) => {
    if (!p.editing || p.readOnly || e.pointerType !== 'mouse') return;
    const it = (e.target as HTMLElement).closest<HTMLElement>('[data-item]'), b = it?.closest<HTMLElement>('.bx[data-block]');
    if (!it || !b || b.dataset.block !== p.selected || (e.target as HTMLElement).closest('.sf-type:focus')) return;
    const all = () => [...b.querySelectorAll<HTMLElement>('[data-item]')], others = () => all().filter((x) => x !== it), mark = (i: number | null) => { const o = others(); o.forEach((x) => x.classList.remove('drop-l', 'drop-r')); if (i !== null) (o[i] ? o[i].classList.add('drop-l') : o[o.length - 1]?.classList.add('drop-r')); };
    startDrag({ ...pick(e), currentTarget: it } as unknown as RPointerEvent, { others, grid: true, slop: 8, onOver: mark, onEnd: () => mark(null), onDrop: (i) => live.current.onMoveItem(b.dataset.block!, it.dataset.item!, i) });
  };
  const lv = useMemo(() => lookVars(p.sf.look), [p.sf.look]);
  const line = p.over ?? over;
  const host = useMemo(() => ({ goTab: () => undefined }), []);
  const nav = [[<Home key="h" />, 'nav.home'], [<ShoppingBag key="s" />, 'nav.shop'], [<ShoppingCart key="c" />, 'nav.cart'], [<ClipboardList key="o" />, 'nav.orders'], [<UserRound key="a" />, 'nav.account']] as const;
  useEffect(() => {                                                 // the blue line where a dragged part will land
    blocksEl().forEach((n, i, all) => { n.classList.toggle('line-top', line === i); n.classList.toggle('line-end', line === all.length && i === all.length - 1); });
  });

  return (
    <div className="sfb-stage" ref={box}>
      <div className={cx('sfb-device', p.device)} style={{ width: W * k, height: H * k }}>
        <iframe ref={frame} title={w('Preview of the customer app')} srcDoc={HTML} onLoad={() => setDoc(frame.current?.contentDocument ?? null)} style={{ width: W, height: H, transform: `scale(${k})` }} data-testid="sf-frame" />
      </div>
      {doc && createPortal(
        <div className="standalone roomy-page" style={{ ['--tool' as string]: Math.min(2, 1 / k) }} onClickCapture={click} onPointerDownCapture={down} onSubmitCapture={(e) => { e.preventDefault(); e.stopPropagation(); }}>
          <div className="cust-wrap roomy">
            <div className="phone shop-phone" style={lv} data-look={'--sf-soft-l' in lv || undefined}>
              <ShopHost.Provider value={host}>
                <ShopHeader />
                <div className="phone-body">
                  <EditCtx.Provider value={p.editing ? api : null}><StorefrontHome sf={p.sf} device={p.device} /></EditCtx.Provider>
                  {p.editing && !p.readOnly && <button type="button" data-tool className="bx-last" onClick={() => p.onAdd(p.sf.blocks.length)}><Plus size={16} /> {w('Add a part here')}</button>}
                </div>
                <nav className="phone-nav" style={{ gridTemplateColumns: 'repeat(5, 1fr)' }} aria-label={w('The bottom menu cannot be changed')}>
                  {nav.map(([icon, key], i) => <button key={key} type="button" tabIndex={-1} className={cx(i === 0 && 'on')}>{icon}<span className="sp-nav-l">{t(key)}</span></button>)}
                </nav>
              </ShopHost.Provider>
            </div>
          </div>
        </div>, doc.body)}
    </div>
  );
}
const pick = (e: RPointerEvent) => ({ button: e.button, pointerId: e.pointerId, clientX: e.clientX, clientY: e.clientY, preventDefault: () => undefined });
export const SIZE_NAME: Record<Size, string> = { s: 'Low', m: 'Medium', l: 'Tall' };
function emptyText(b: Block, w: (s: string) => string): string {
  switch (b.type) {
    case 'banners': case 'cards': return w('No picture yet. Press here, then add one on the right.');
    case 'notice': return w('No text yet. Press here and type your news on the right.');
    case 'info': return w('Empty. Press here to add a text, a picture or a button.');
    case 'products': return b.props.source === 'pick' && !b.props.skus.length ? w('No product chosen yet. Press here to choose.') : b.props.source === 'category' && !b.props.category ? w('No category chosen yet. Press here to choose.') : w('There is no product to show here now.');
    case 'categories': return w('There is no category to show here now.');
    default: return w('Shown only when there is something to show.');
  }
}
