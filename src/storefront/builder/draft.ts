// The page being edited: undo / redo, saving by itself, and never losing work. One draft is shared by everybody who decorates the app; `at` (the moment it was saved last) goes
// with every save, so a change somebody else made meanwhile is never overwritten without asking.
import { useCallback, useEffect, useRef, useState } from 'react';
import { clone, type Storefront } from '../model';
import { builder, Changed, type Draft } from './api';

const KEEP = 100, WAIT = 1200, AGAIN = 8000;
export type SaveState = 'same' | 'saved' | 'waiting' | 'saving' | 'failed' | 'changed';

export interface Hist { stack: Storefront[]; i: number; key: string; at: number }
/** One change. `key` joins quick changes of one field (typing) into one step back. */
export function step(h: Hist, next: Storefront, key: string, now: number): Hist {
  const join = !!key && key === h.key && now - h.at < 1500, base = h.stack.slice(0, join ? h.i : h.i + 1), stack = [...base, next].slice(-KEEP);
  return { stack, i: stack.length - 1, key, at: now };
}

export function useDraft(opts: { name: string; onError: (e: Error) => void }) {
  const [h, setH] = useState<Hist | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null), [state, setState] = useState<SaveState>('same');
  const sf = h ? h.stack[h.i] : null;
  const r = useRef({ sf, draft, base: null as string | null, saved: null as Storefront | null, busy: null as Promise<boolean> | null, opts, off: false, blocked: false });
  r.current.sf = sf; r.current.opts = opts;
  const timer = useRef<ReturnType<typeof setTimeout>>();
  const dirty = !!sf && sf !== r.current.saved;

  const put = (d: Draft | null) => { r.current.draft = d; setDraft(d); };
  /** Begin with this page. `d` = the draft it was read from (null: there is none yet). `undoable` = it can be undone like any other change. */
  const open = useCallback((page: Storefront, d: Draft | null, base: string | null, undoable = false) => {
    clearTimeout(timer.current);
    r.current.saved = page; r.current.base = base; r.current.blocked = false; put(d); setState(d ? 'saved' : 'same');
    setH((o) => (undoable && o ? step(o, page, '', Date.now()) : { stack: [page], i: 0, key: '', at: 0 }));
  }, []);
  const change = useCallback((fn: (s: Storefront) => void | Storefront, key = '') => setH((o) => { if (!o) return o; const next = clone(o.stack[o.i]), out = fn(next) || next; return JSON.stringify(out) === JSON.stringify(o.stack[o.i]) ? o : step(o, out, key, Date.now()); }), []);
  const undo = useCallback(() => setH((o) => o && { ...o, i: Math.max(0, o.i - 1), key: '' }), []);
  const redo = useCallback(() => setH((o) => o && { ...o, i: Math.min(o.stack.length - 1, o.i + 1), key: '' }), []);

  /** Saves what is on the screen; true = the server has it. One save at a time. */
  const flush = useCallback(async (): Promise<boolean> => {
    clearTimeout(timer.current);
    const c = r.current;
    if (c.busy) { await c.busy; return flush(); }
    if (!c.sf || c.sf === c.saved) return true;
    if (c.blocked) return false;
    const page = c.sf;
    const run = (async () => {
      setState('saving');
      try {
        const d = await builder.save(page, c.draft, c.base, c.opts.name);
        c.saved = page; put(d); if (!c.off) setState(c.sf === page ? 'saved' : 'waiting');
        return true;
      } catch (e) {
        if (e instanceof Changed) { c.blocked = true; if (!c.off) setState('changed'); } else if (!c.off) { setState('failed'); c.opts.onError(e as Error); }
        return false;
      }
    })();
    c.busy = run; const ok = await run; c.busy = null;
    return ok;
  }, []);
  useEffect(() => {
    if (!dirty || r.current.blocked) return;
    setState((s) => (s === 'saving' || s === 'failed' ? s : 'waiting'));
    clearTimeout(timer.current); timer.current = setTimeout(() => void flush(), WAIT);
  }, [sf, dirty, flush]);
  // undone back to exactly what is saved: nothing is waiting
  useEffect(() => { if (!dirty) setState((s) => (s === 'waiting' ? (r.current.draft ? 'saved' : 'same') : s)); }, [dirty, sf]);
  // a save that failed (no connection) is tried again by itself
  useEffect(() => { if (state !== 'failed') return undefined; const i = setInterval(() => void flush(), AGAIN); return () => clearInterval(i); }, [state, flush]);
  // leaving: the browser asks, and going to another page of the back office still saves the last change
  useEffect(() => {
    const ask = (e: BeforeUnloadEvent) => { if (r.current.sf && r.current.sf !== r.current.saved) { e.preventDefault(); e.returnValue = ''; } };
    window.addEventListener('beforeunload', ask); return () => window.removeEventListener('beforeunload', ask);
  }, []);
  useEffect(() => { const c = r.current; c.off = false; return () => { c.off = true; clearTimeout(timer.current); void flush(); }; }, [flush]);

  /** Keep mine: save over what somebody else saved (or into a new draft when theirs is gone). */
  const force = useCallback(async () => { const d = await builder.draft(); r.current.blocked = false; put(d); return flush(); }, [flush]);
  /** The draft is live now: what is on the screen is what customers have. */
  const settle = useCallback((page: Storefront, base: string | null) => { r.current.saved = page; r.current.base = base; r.current.blocked = false; put(null); setState('same'); }, []);
  /** The draft as the server has it now (after an awaited save the `draft` of the last drawing is already old). */
  const now = useCallback(() => r.current.draft, []);
  /** Is this text (the address of a picture) anywhere on the page, also where undo or redo would bring it back? The server only knows what was saved. */
  const all = useRef<Storefront[]>([]); all.current = h?.stack ?? [];
  const holds = useCallback((s: string) => JSON.stringify(all.current).includes(s), []);
  return { sf, draft, now, holds, state, dirty, open, change, undo, redo, canUndo: !!h && h.i > 0, canRedo: !!h && h.i < h.stack.length - 1, flush, force, settle };
}
