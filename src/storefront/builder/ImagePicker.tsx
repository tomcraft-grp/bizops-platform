// A picture for a banner, a card or a text part: upload (drag a file here or choose one), use one that was uploaded before, and move it inside its frame until it looks right.
import { createContext, type DragEvent, type PointerEvent as RPointerEvent, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { Crop, ImagePlus, RefreshCw, Trash2, Upload } from 'lucide-react';
import { toast } from '../../domain/store';
import { Banner, Button, Empty, ErrText, Modal, Skeleton, Tabs, useConfirm } from '../../ui/kit';
import { cx } from '../../lib/util';
import { type Asset, assets, PAGE } from './api';
import { advised, cropRect, cut, loadImage, optimise, PictureError } from './images';
import { useSay } from './words';

export interface Pic { image: string; src: string }
/** Does the page on the screen (saved or not) use this picture? Then it cannot be deleted. */
export const InUse = createContext<(path: string) => boolean>(() => false);
const WHY = { type: 'This file is not a picture that can be used. Please choose a JPG, PNG or WebP picture.', size: 'This file is too big. Please choose a picture under 25 MB.', broken: 'This picture could not be opened. Please try another one.' };

/** The picture of something, with its buttons. `ratio` null = any shape (nothing is cut off). */
export function ImageField({ pic, ratio, big, onChange, label }: { pic: Pic; ratio: number | null; big?: boolean; onChange: (p: Pic) => void; label: string }) {
  const w = useSay(), [open, setOpen] = useState<'' | 'choose' | 'crop'>(''), size = ratio ? advised(ratio, !!big) : null;
  const [given, setGiven] = useState<File | null>(null), [over, setOver] = useState(false);
  const drop = (e: DragEvent) => { e.preventDefault(); setOver(false); const f = e.dataTransfer.files[0]; if (f) { setGiven(f); setOpen('choose'); } };
  const zone = { onDragOver: (e: DragEvent) => { e.preventDefault(); setOver(true); }, onDragLeave: () => setOver(false), onDrop: drop };
  return (
    <div className="field"><span className="lbl-s">{label}</span>
      {pic.image ? (
        <div className={cx('sfb-image', over && 'over')} {...zone}>
          <img src={pic.image} alt="" style={ratio ? { aspectRatio: ratio } : undefined} />
          <div className="row wrap gap-6">
            <Button size="sm" onClick={() => setOpen('choose')}><RefreshCw size={14} /> {w('Change')}</Button>
            {ratio && <Button size="sm" onClick={() => setOpen('crop')}><Crop size={14} /> {w('Adjust the frame')}</Button>}
            <Button size="sm" variant="ghost" onClick={() => onChange({ image: '', src: '' })}><Trash2 size={14} /> {w('Take out')}</Button>
          </div>
        </div>
      ) : (
        <button type="button" className={cx('dropzone sfb-drop', over && 'over')} onClick={() => setOpen('choose')} {...zone}><ImagePlus size={22} /><b>{w('Add a picture')}</b>{size && <span>{w('Best size {w} × {h}', { w: size[0], h: size[1] })}</span>}</button>
      )}
      {open && <ImageDialog ratio={ratio} big={!!big} start={open === 'crop' ? pic.src || pic.image : null} given={given} onClose={() => { setOpen(''); setGiven(null); }} onDone={(p) => { onChange(p); setOpen(''); setGiven(null); toast('success', w('Picture added')); }} />}
    </div>
  );
}

function ImageDialog({ ratio, big, start, given, onClose, onDone }: { ratio: number | null; big: boolean; start: string | null; given: File | null; onClose: () => void; onDone: (p: Pic) => void }) {
  const w = useSay(), ask = useConfirm(), inUse = useContext(InUse);
  const [tab, setTab] = useState<'new' | 'old'>('new'), [chosen, setChosen] = useState<string | null>(start), [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null), [over, setOver] = useState(false);
  const [list, setList] = useState<Asset[] | null>(null), [more, setMore] = useState(false), pages = useRef(0), input = useRef<HTMLInputElement>(null);
  const size = ratio ? advised(ratio, big) : null;
  const load = useCallback((page: number) => assets.list(page).then((r) => { pages.current = page; setMore(r.length === PAGE); setList((l) => (page ? [...(l ?? []), ...r] : r)); }).catch((e: Error) => { setError(e.message); setList((l) => l ?? []); }), []);
  useEffect(() => { if (tab === 'old' && !list) void load(0); }, [tab, list, load]);
  const use = (url: string) => { if (ratio) setChosen(url); else onDone({ image: url, src: url }); };
  const take = async (f: File | undefined) => {
    if (!f || busy) return;
    setBusy(true); setError(null);
    try { use(await assets.put('library', await optimise(f))); } catch (e) { setError(e instanceof PictureError ? w(WHY[e.why]) : (e as Error).message); } finally { setBusy(false); }
  };
  const first = useRef(given);
  useEffect(() => { const f = first.current; first.current = null; if (f) void take(f); }, []);   // eslint-disable-line react-hooks/exhaustive-deps
  const remove = async (a: Asset) => {
    if (!(await ask({ title: w('Delete this picture?'), body: w('It is removed for everybody and cannot be brought back.'), confirmLabel: w('Delete'), danger: true })).ok) return;
    try {
      if (!inUse(a.path) && await assets.remove(a.path)) { setList((l) => l!.filter((x) => x.path !== a.path)); toast('success', w('Picture deleted')); }
      else toast('error', w('This picture is used on a page or in an earlier version, so it was not deleted.'));
    } catch (e) { toast('error', (e as Error).message); }
  };
  if (chosen && ratio) return <CropDialog url={chosen} ratio={ratio} big={big} onBack={() => (start ? onClose() : setChosen(null))} onClose={onClose} onDone={onDone} />;
  return (
    <Modal size="lg" title={w('Choose a picture')} onClose={onClose}>
      <div className="col">
        <Tabs value={tab} onChange={setTab} tabs={[{ v: 'new', label: w('Upload a new one') }, { v: 'old', label: w('Pictures uploaded before') }]} label={w('Where the picture comes from')} />
        {error && <Banner tone="bad"><ErrText>{error}</ErrText></Banner>}
        {tab === 'new' ? (
          <div className={cx('dropzone sfb-bigdrop', over && 'over')} role="button" tabIndex={0} aria-busy={busy} onClick={() => input.current?.click()} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); input.current?.click(); } }}
            onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={(e) => { e.preventDefault(); setOver(false); void take(e.dataTransfer.files[0]); }}>
            {busy ? <><div className="spinner" /><b>{w('Getting the picture ready…')}</b></> : <><Upload size={28} /><b>{w('Drag a picture here, or press to choose a file')}</b>
              <span>{w('JPG, PNG or WebP. Large pictures are made smaller by themselves.')}</span>{size && <span>{w('Best size {w} × {h}', { w: size[0], h: size[1] })}</span>}</>}
            <input ref={input} type="file" accept="image/png,image/jpeg,image/webp,image/*" hidden data-testid="sf-file" onClick={(e) => e.stopPropagation()} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; void take(f); }} />
          </div>
        ) : <>
          {!list && <Skeleton h={140} />}
          {list && !list.length && <Empty icon={<ImagePlus size={22} />} title={w('No picture yet')} hint={w('Pictures you upload are kept here, so they can be used again.')} />}
          {!!list?.length && <div className="sfb-assets">{list.map((a, i) => (
            <div key={a.path} className="sfb-asset"><button type="button" aria-label={w('Use picture {n}', { n: i + 1 })} onClick={() => use(a.url)}><img src={a.url} alt="" loading="lazy" /></button>
              <button type="button" className="sfb-ic" aria-label={w('Delete picture {n}', { n: i + 1 })} title={w('Delete')} onClick={() => void remove(a)}><Trash2 size={14} /></button></div>))}</div>}
          {more && <Button onClick={() => void load(pages.current + 1)}>{w('Show more')}</Button>}
        </>}
      </div>
    </Modal>
  );
}

/** The picture behind a window of the right shape: drag it, make it bigger, done. */
function CropDialog({ url, ratio, big, onBack, onClose, onDone }: { url: string; ratio: number; big: boolean; onBack: () => void; onClose: () => void; onDone: (p: Pic) => void }) {
  const w = useSay(), [img, setImg] = useState<HTMLImageElement | null>(null), [error, setError] = useState<string | null>(null), [busy, setBusy] = useState(false);
  const [v, setV] = useState({ zoom: 1, cx: 0.5, cy: 0.5 }), box = useRef<HTMLDivElement>(null);
  useEffect(() => { let on = true; loadImage(url).then((i) => { if (on) setImg(i); }).catch(() => { if (on) setError(w(WHY.broken)); }); return () => { on = false; }; }, [url]);   // eslint-disable-line react-hooks/exhaustive-deps
  const iw = img?.naturalWidth ?? 1, ih = img?.naturalHeight ?? 1, r = cropRect(iw, ih, ratio, v.zoom, v.cx, v.cy), [bestW] = advised(ratio, big);
  const small = !!img && r.w < bestW * 0.45;
  const put = (x: number, y: number, zoom = v.zoom) => { const c = cropRect(iw, ih, ratio, zoom, x, y); setV({ zoom, cx: (c.x + c.w / 2) / iw, cy: (c.y + c.h / 2) / ih }); };
  const drag = (e: RPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || !box.current) return; e.preventDefault();
    const el = e.currentTarget, id = e.pointerId, k = r.w / box.current.clientWidth, x0 = e.clientX, y0 = e.clientY, from = v; el.setPointerCapture(id);
    const move = (m: PointerEvent) => put(from.cx - ((m.clientX - x0) * k) / iw, from.cy - ((m.clientY - y0) * k) / ih, from.zoom);
    const up = () => { el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', up); el.removeEventListener('pointercancel', up); };
    el.addEventListener('pointermove', move); el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up);
  };
  const done = async () => {
    if (!img || busy) return; setBusy(true); setError(null);
    try { onDone({ image: await assets.put('crop', await cut(img, r, big ? 1600 : 1200)), src: url }); } catch (e) { setError(e instanceof PictureError ? w(WHY[e.why]) : (e as Error).message); setBusy(false); }
  };
  return (
    <Modal size="lg" title={w('Place the picture in its frame')} desc={w('Drag the picture. What is inside the frame is what customers see.')} onClose={onClose}
      footer={<><Button onClick={onBack} disabled={busy}>{w('Back')}</Button><Button variant="primary" loading={busy} disabled={busy || !img} onClick={() => void done()}>{w(busy ? 'Saving…' : 'Use this picture')}</Button></>}>
      <div className="col">
        {error && <Banner tone="bad"><ErrText>{error}</ErrText></Banner>}
        {!img && !error && <Skeleton h={220} />}
        {img && <>
          <div className="sfb-crop" ref={box} style={{ aspectRatio: ratio }} role="group" tabIndex={0} aria-label={w('The picture: drag it, or use the arrow keys')} data-testid="sf-crop" onPointerDown={drag}
            onKeyDown={(e) => { const s = 0.02, d = { ArrowLeft: [-s, 0], ArrowRight: [s, 0], ArrowUp: [0, -s], ArrowDown: [0, s] }[e.key]; if (d) { e.preventDefault(); put(v.cx + d[0], v.cy + d[1]); } }}>
            <img src={url} alt="" draggable={false} style={{ width: `${(iw / r.w) * 100}%`, left: `${(-r.x / r.w) * 100}%`, top: `${(-r.y / r.h) * 100}%` }} />
          </div>
          <label className="sfb-zoom"><span>{w('Bigger')}</span><input type="range" min={1} max={4} step={0.02} value={v.zoom} onChange={(e) => put(v.cx, v.cy, Number(e.target.value))} /></label>
          {small && <Banner tone="warn">{w('This picture is small and may look unclear. A wider one (about {n} points) is better.', { n: bestW })}</Banner>}
        </>}
      </div>
    </Modal>
  );
}
