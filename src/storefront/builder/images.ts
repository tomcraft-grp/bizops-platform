// Pictures in the browser: read what staff chose, make it small enough for a phone, cut out the part they want. Nothing here talks to the server.
import type { BannerProps, CardProps, Size } from '../model';

export const MAX_INPUT = 25 * 1024 * 1024, MAX_SIDE = 2000, MAX_OUT = 2 * 1024 * 1024 - 1;
/** width : height of a banner and of a card (storefront.css --shape) */
export const BANNER_RATIO: Record<Size, number> = { s: 3, m: 2, l: 4 / 3 };
export const CARD_RATIO: Record<Size, number> = { s: 1, m: 3 / 2, l: 2 };
export const ratioOf = (b: { type: 'banners'; props: BannerProps } | { type: 'cards'; props: CardProps }) => (b.type === 'banners' ? BANNER_RATIO : CARD_RATIO)[b.props.size];
/** The size to aim for, in points of the picture. */
export const advised = (ratio: number, big: boolean): [number, number] => { const w = big ? 1500 : 1000; return [w, Math.round(w / ratio / 10) * 10]; };

export type BadFile = 'type' | 'size' | 'broken';
export class PictureError extends Error { constructor(public why: BadFile) { super(why); } }

export function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((ok, no) => { const i = new Image(); if (!url.startsWith('blob:')) i.crossOrigin = 'anonymous'; i.onload = () => ok(i); i.onerror = () => no(new PictureError('broken')); i.src = url; });
}
const toBlob = (c: HTMLCanvasElement, type: string, q: number) => new Promise<Blob | null>((ok) => c.toBlob(ok, type, q));
/** Draws a part of the picture into `w` × `h` and packs it (WebP, or JPEG where a browser cannot write WebP), smaller and smaller until it fits the storage limit. */
async function pack(img: HTMLImageElement, from: Rect, w: number, h: number): Promise<Blob> {
  let scale = 1;
  for (let n = 0; n < 6; n++) {
    const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w * scale)); c.height = Math.max(1, Math.round(h * scale));
    const x = c.getContext('2d'); if (!x) throw new PictureError('broken');
    x.imageSmoothingQuality = 'high'; x.drawImage(img, from.x, from.y, from.w, from.h, 0, 0, c.width, c.height);
    const q = 0.86 - n * 0.08;
    let b = await toBlob(c, 'image/webp', q);
    if (!b || b.type !== 'image/webp') { x.globalCompositeOperation = 'destination-over'; x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); b = await toBlob(c, 'image/jpeg', q); }
    if (b && b.size <= MAX_OUT) return b;
    scale *= 0.85;
  }
  throw new PictureError('size');
}
export interface Rect { x: number; y: number; w: number; h: number }

/** The file staff chose, as a picture of at most MAX_SIDE points that is ready to upload. */
export async function optimise(file: File): Promise<Blob> {
  if (!/^image\//.test(file.type) || /svg/.test(file.type)) throw new PictureError('type');
  if (file.size > MAX_INPUT) throw new PictureError('size');
  const url = URL.createObjectURL(file);
  try {
    const img = await loadImage(url), k = Math.min(1, MAX_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
    if (!img.naturalWidth || !img.naturalHeight) throw new PictureError('broken');
    return await pack(img, { x: 0, y: 0, w: img.naturalWidth, h: img.naturalHeight }, img.naturalWidth * k, img.naturalHeight * k);
  } finally { URL.revokeObjectURL(url); }
}

/** The part of a picture that is cut out: `zoom` 1 = as much as fits the shape; `cx`, `cy` = the middle of the part (0–1). */
export function cropRect(iw: number, ih: number, ratio: number, zoom: number, cx: number, cy: number): Rect {
  const base = iw / ih > ratio ? { w: ih * ratio, h: ih } : { w: iw, h: iw / ratio }, w = base.w / zoom, h = base.h / zoom;
  const at = (c: number, size: number, all: number) => Math.min(all - size, Math.max(0, c * all - size / 2));
  return { x: at(cx, w, iw), y: at(cy, h, ih), w, h };
}
export async function cut(img: HTMLImageElement, r: Rect, maxW: number): Promise<Blob> { const k = Math.min(1, maxW / r.w); return pack(img, r, r.w * k, r.h * k); }
