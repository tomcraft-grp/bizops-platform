// Dragging with a mouse, a finger or a pen (pointer events, so it works on tablets too). Everything is measured in the window the entries live in: the same code sorts the list in
// the side panel and the blocks inside the preview frame. Whatever can be dragged also has up / down buttons and arrow keys.
import type { PointerEvent as RPointerEvent } from 'react';

/** Where the pointer would put the dragged entry: its place in the list without it. `grid` = entries stand side by side. */
export function placeAt(rects: { left: number; right: number; top: number; bottom: number }[], x: number, y: number, grid: boolean): number {
  return rects.filter((r) => (grid ? y > r.bottom || (y >= r.top && x > (r.left + r.right) / 2) : y > (r.top + r.bottom) / 2)).length;
}
export interface DragOpts {
  /** the entries in order, without the dragged one */
  others: () => HTMLElement[];
  grid?: boolean;
  /** the box that scrolls when the pointer is near its edge */
  scroller?: () => HTMLElement | null;
  onOver: (index: number | null) => void;
  onDrop: (index: number) => void;
  /** only start after the pointer moved this far (for things that are also clicked) */
  slop?: number;
  /** the pointer in the coordinates of the entries; null = outside, dropping there does nothing */
  point?: (e: PointerEvent) => { x: number; y: number } | null;
  onMove?: (e: PointerEvent) => void;
  onEnd?: () => void;
}
export function startDrag(ev: RPointerEvent | PointerEvent, o: DragOpts) {
  if (ev.button !== 0) return;
  const el = ev.currentTarget as HTMLElement, win = el.ownerDocument.defaultView!, doc = el.ownerDocument, id = ev.pointerId, x0 = ev.clientX, y0 = ev.clientY;
  let on = !o.slop, at: number | null = null, last: PointerEvent | null = null, raf = 0;
  const look = () => {
    const p = last && (o.point ? o.point(last) : { x: last.clientX, y: last.clientY });
    const next = p && placeAt(o.others().map((n) => n.getBoundingClientRect()), p.x, p.y, !!o.grid);
    if (next !== at) { at = next ?? null; o.onOver(at); }
  };
  const roll = () => {                                              // near the edge: the page moves along
    const s = o.scroller?.(), p = last && (o.point ? o.point(last) : { x: last.clientX, y: last.clientY });
    if (s && p) {
      const r = s.getBoundingClientRect(), d = p.y < r.top + 48 ? -1 : p.y > r.bottom - 48 ? 1 : 0;
      if (d) { s.scrollTop += d * 9; look(); }
    }
    raf = win.requestAnimationFrame(roll);
  };
  const move = (e: PointerEvent) => {
    if (e.pointerId !== id) return;
    if (!on) { if (Math.hypot(e.clientX - x0, e.clientY - y0) < (o.slop ?? 0)) return; on = true; begin(); }
    e.preventDefault(); last = e; o.onMove?.(e); look();
  };
  const begin = () => { try { el.setPointerCapture(id); } catch { /* the pointer is already gone */ } doc.body.classList.add('sf-dragging'); raf = win.requestAnimationFrame(roll); };
  const end = (drop: boolean) => {
    win.cancelAnimationFrame(raf); doc.body.classList.remove('sf-dragging');
    doc.removeEventListener('pointermove', move); doc.removeEventListener('pointerup', up); doc.removeEventListener('pointercancel', cancel); doc.removeEventListener('keydown', key, true);
    if (!on) return;
    const to = at; o.onOver(null); o.onEnd?.();
    if (drop && to !== null) o.onDrop(to);
    // the click that follows the drag is part of the drag
    const eat = (e: Event) => { e.stopPropagation(); e.preventDefault(); }; doc.addEventListener('click', eat, { capture: true, once: true }); setTimeout(() => doc.removeEventListener('click', eat, true), 60);
  };
  const up = (e: PointerEvent) => { if (e.pointerId === id) end(true); };
  const cancel = (e: PointerEvent) => { if (e.pointerId === id) end(false); };
  const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); end(false); } };
  doc.addEventListener('pointermove', move); doc.addEventListener('pointerup', up); doc.addEventListener('pointercancel', cancel); doc.addEventListener('keydown', key, true);
  if (on) { ev.preventDefault(); begin(); }
}
