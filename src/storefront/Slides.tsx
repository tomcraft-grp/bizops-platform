// The pictures of a banner block: swipe, arrows, dots and (when staff switched it on) a slideshow. The slideshow stops for good when the customer touches it, waits while the
// page is not on screen, has a stop button, and never runs for people who asked their phone for less motion.
import { useCallback, useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Pause, Play } from 'lucide-react';
import { useT } from '../shop/i18n';
import { cx } from '../lib/util';
import { useEdit } from './edit';
import type { BannerProps, Item } from './model';
import { Picture } from './Picture';

export const SECONDS = { slow: 7, normal: 5, fast: 3 } as const;
const calm = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

export function Slides({ block, p, items, onOpen }: { block: string; p: BannerProps; items: Item[]; onOpen: (link: string) => void }) {
  const t = useT(), edit = useEdit();
  const box = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState(0);
  const now = useRef(0); now.current = at;
  const [run, setRun] = useState(() => p.auto && !calm());
  const [fits, setFits] = useState(false);                        // every banner is on the screen at once (a computer): nothing to slide
  useEffect(() => setRun(p.auto && !calm()), [p.auto]);

  const offsets = useCallback(() => {
    const el = box.current; if (!el) return [];
    const pad = parseFloat(getComputedStyle(el).paddingLeft) || 0;
    return [...el.children].map((c) => (c as HTMLElement).offsetLeft - el.offsetLeft - pad);
  }, []);
  const measure = useCallback(() => {
    const el = box.current; if (!el) return;
    const left = offsets().map((x) => Math.abs(x - el.scrollLeft)), end = el.scrollLeft > 0 && el.scrollLeft + el.clientWidth >= el.scrollWidth - 2;
    setFits(el.scrollWidth <= el.clientWidth + 2);
    setAt(end ? left.length - 1 : Math.max(0, left.indexOf(Math.min(...left))));
  }, [offsets]);
  useEffect(() => {
    const el = box.current; if (!el) return undefined;
    measure();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null; ro?.observe(el);
    return () => ro?.disconnect();
  }, [measure, items.length, p.size, p.width, p.wide]);
  const show = useCallback((i: number, smooth = true) => { box.current?.scrollTo({ left: offsets()[i] ?? 0, behavior: smooth && !calm() ? 'smooth' : 'auto' }); }, [offsets]);

  // the builder: stand on the banner being edited
  const focus = edit ? items.findIndex((x) => x.id === edit.item) : -1;
  useEffect(() => { if (focus >= 0) show(focus); }, [focus, show]);

  const going = run && items.length > 1 && !fits && !(edit && edit.selected === block);
  useEffect(() => {
    if (!going) return undefined;
    const h = setInterval(() => {
      const el = box.current; if (!el || el.ownerDocument.visibilityState !== 'visible') return;
      const r = el.getBoundingClientRect(), vh = el.ownerDocument.defaultView?.innerHeight ?? 0;
      if (r.bottom < 0 || r.top > vh) return;                      // scrolled away: no work, no surprise when coming back
      show((now.current + 1) % items.length);
    }, SECONDS[p.speed] * 1000);
    return () => clearInterval(h);
  }, [going, items.length, p.speed, show]);

  const stop = () => setRun(false);
  const step = (d: number) => { stop(); show((at + d + items.length) % items.length); };
  const many = items.length > 1 && !fits;
  return (
    <section className={cx('sf-slides', p.width, `size-${p.size}`, p.wide === 'one' && 'one', items.length === 1 && 'single')} aria-label={t('home.banners')} aria-roledescription="carousel" data-testid="sf-banners">
      <div className="sf-track" ref={box} tabIndex={many && (edit || !items.some((x) => x.link)) ? 0 : undefined} onScroll={measure} onPointerDown={stop} onTouchStart={stop} onWheel={(e) => { if (Math.abs(e.deltaX) > Math.abs(e.deltaY)) stop(); }} onFocus={stop}>
        {items.map((x, i) => <Picture key={x.id} block={block} x={x} look="over" eager={i === 0} className="sf-slide" onOpen={onOpen} />)}
      </div>
      {many && p.arrows && <>
        <button type="button" className="sf-arrow l" data-safe aria-label={t('home.prev')} onClick={() => step(-1)}><ChevronLeft size={20} /></button>
        <button type="button" className="sf-arrow r" data-safe aria-label={t('home.next')} onClick={() => step(1)}><ChevronRight size={20} /></button>
      </>}
      {many && (p.dots || p.auto) && (
        <div className="sf-dots">
          {p.dots && items.map((x, i) => <button key={x.id} type="button" data-safe className={cx(i === at && 'on')} aria-label={t('home.bannerOf', { i: i + 1, n: items.length })} aria-current={i === at ? 'true' : undefined} onClick={() => { stop(); show(i); }}><i /></button>)}
          {p.auto && !calm() && <button type="button" data-safe className="sf-pause" aria-label={t(run ? 'home.pause' : 'home.play')} onClick={() => setRun((r) => !r)}>{run ? <Pause size={12} /> : <Play size={12} />}</button>}
        </div>
      )}
    </section>
  );
}
