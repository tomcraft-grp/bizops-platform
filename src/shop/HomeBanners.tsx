// The banner area at the top of Home: up to five slides, each made from something that is really there (the newest product, the shop's recommended product, its free
// delivery limit, a reward the points can buy, ordering ahead). Nothing is invented: no price cuts, no countdowns; with nothing to say the area is not drawn.
// The customer swipes it (or uses the arrow keys); it never moves by itself.
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { ChevronRight } from 'lucide-react';
import { ProductImage } from './ui';
import { useT } from './i18n';

export interface HomeSlide { id: string; tone: 'blue' | 'peach' | 'mint' | 'lilac' | 'sand'; kicker: string; text: string; cta: string; image?: string | null; icon?: ReactNode; onOpen: () => void }

export function HomeBanners({ slides, loading }: { slides: HomeSlide[]; loading?: boolean }) {
  const t = useT();
  const box = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState(0);
  // the slides arrive one answer at a time; a browser keeps the slide it was snapped to when others are put before it, so go back to the first one until the customer moves it
  const touched = useRef(false);
  const ids = slides.map((s) => s.id).join();
  useLayoutEffect(() => { if (!touched.current && box.current) { box.current.scrollLeft = 0; setAt(0); } }, [ids, loading]);
  const touch = () => { touched.current = true; };
  if (loading) return <div className="hb-wait" aria-busy="true" />;
  if (!slides.length) return null;
  const onScroll = () => {
    const el = box.current; if (!el) return;
    const left = [...el.children].map((c) => Math.abs((c as HTMLElement).offsetLeft - el.offsetLeft - el.scrollLeft - parseFloat(getComputedStyle(el).paddingLeft)));
    const end = el.scrollLeft + el.clientWidth >= el.scrollWidth - 2;                      // on a wide screen the last slides are on the screen together
    setAt(end && el.scrollLeft > 0 ? slides.length - 1 : left.indexOf(Math.min(...left)));
  };
  return (
    <section className="hb" aria-label={t('home.banners')} data-testid="home-banners">
      <div className="hb-track" ref={box} onScroll={onScroll} onPointerDown={touch} onTouchStart={touch} onWheel={touch} onKeyDown={touch}>
        {slides.map((s) => (
          <button key={s.id} type="button" className={`hb-slide ${s.tone}`} data-slide={s.id} onClick={s.onOpen}>
            <span className="hb-text"><b>{s.kicker}</b><span className="hb-sub">{s.text}</span><span className="hb-cta">{s.cta} <ChevronRight size={14} aria-hidden /></span></span>
            <span className="hb-art" aria-hidden>{s.image ? <ProductImage src={s.image} alt="" /> : s.icon}</span>
          </button>
        ))}
      </div>
      {slides.length > 1 && <span className="hb-count" aria-label={t('home.bannerOf', { i: at + 1, n: slides.length })}>{at + 1} / {slides.length}</span>}
    </section>
  );
}
