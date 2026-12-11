// "Customer app design": staff arrange the Home page of the customer app without a developer. Left: the parts of the page, colours, ready-made pages. Middle: the page itself, as
// customers get it. Right: the settings of the chosen part. Every change is saved as a draft by itself; customers see it only after "Publish". See docs/storefront-builder.md.
import './builder.css';
import { type PointerEvent as RPointerEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { CheckCircle2, CircleHelp, Cloud, CloudOff, ExternalLink, Eye, History as HistoryIcon, LayoutList, LayoutTemplate, Loader2, Lock, Monitor, Moon, MousePointerClick, Palette, Pencil, Redo2, Rocket, Save, SlidersHorizontal, Smartphone, Sun, Tablet, Trash2, Undo2, UsersRound, X } from 'lucide-react';
import { toast } from '../../domain/store';
import { Banner, Button, Empty, ErrText, Modal, Skeleton, useConfirm } from '../../ui/kit';
import { cx } from '../../lib/util';
import type { Device } from '../../devapp/schema';
import { type Block, checkStorefront, clone, copyBlock, defaultStorefront, hasOwnContent, MAX_BLOCKS, moveTo, type Storefront } from '../model';
import { applyTemplate, BLOCK_NAME } from '../templates';
import { type AppRole, builder, Changed, devapp, type OwnTemplate, type Start } from './api';
import { AccessDialog, HistoryDialog, PublishDialog } from './Dialogs';
import { useDraft } from './draft';
import { Frame, type FrameApi } from './Frame';
import { hasWork, Library, partName, Structure, Style, type TemplateChoice, Templates } from './Panels';
import { InUse } from './ImagePicker';
import { editItem, Settings } from './Settings';
import { startDrag } from './sort';
import { useSay, useWhen } from './words';

const RANK: Record<AppRole, number> = { viewer: 1, designer: 2, approver: 3, publisher: 4, admin: 5 };
const HELP = 'tc.builder.help';
type Left = 'parts' | 'library' | 'style' | 'pages';

export default function Builder() {
  const w = useSay(), [start, setStart] = useState<Start | null>(null), [error, setError] = useState<string | null>(null);
  const load = useCallback(() => { setError(null); builder.start().then(setStart).catch((e: Error) => setError(e.message)); }, []);
  useEffect(load, [load]);
  if (error) return <div className="col"><h1>{w('Customer app design')}</h1><Banner tone="bad"><ErrText>{error}</ErrText></Banner><div><Button onClick={load}>{w('Try again')}</Button></div></div>;
  if (!start) return <div className="col" aria-busy="true"><h1>{w('Customer app design')}</h1><Skeleton h={48} /><Skeleton h={480} /></div>;
  if (!start.role) return <><h1>{w('Customer app design')}</h1><Empty icon={<Lock size={22} />} title={w('You cannot open this page yet')} hint={w('Ask the owner of the shop: on this page, under “Who may decorate”, they can let you look, edit or publish.')} /></>;
  return <Editor start={start} role={start.role} />;
}

function Editor({ start, role }: { start: Start; role: AppRole }) {
  const w = useSay(), at = useWhen(), ask = useConfirm(), wide = useWide(), rank = RANK[role], canEdit = rank >= 2, canPublish = rank >= 4;
  const [live, setLive] = useState(start.live), [advanced, setAdvanced] = useState(start.advanced);
  const d = useDraft({ name: 'Home', onError: (e) => toast('error', e.message) }), { sf, change } = d;
  const [selected, setSelected] = useState<string | null>(null), [item, setItem] = useState<string | null>(null);
  const [left, setLeft] = useState<Left>('parts'), [view, setView] = useState<'page' | 'left' | 'right'>('page');        // `view`: which of the three is on a small screen
  const [device, setDevice] = useState<Device>('mobile'), [dark, setDark] = useState(false), [preview, setPreview] = useState(false);
  const [dialog, setDialog] = useState<'' | 'publish' | 'history' | 'access' | 'help'>(''), [other, setOther] = useState(false), [own, setOwn] = useState<OwnTemplate[] | null>(null), [busy, setBusy] = useState(false);
  const [addAt, setAddAt] = useState<number | null>(null), [over, setOver] = useState<number | null>(null), [ghost, setGhost] = useState<{ x: number; y: number } | null>(null), spot = useRef<number | null>(null);
  const frame = useRef<FrameApi | null>(null);
  const problem = (e: unknown) => toast('error', (e as Error).message);

  useEffect(() => { d.open(start.draft?.sf ?? start.live?.sf ?? defaultStorefront(), start.draft, start.live?.id ?? null); }, []);   // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { try { if (canEdit && !localStorage.getItem(HELP)) setDialog('help'); } catch { /* private mode */ } }, [canEdit]);
  useEffect(() => { if (left === 'pages' && !own) builder.templates().then(setOwn).catch(problem); }, [left, own]);
  useEffect(() => { if (d.state === 'changed') setOther(true); }, [d.state]);

  // ---------------------------------------------------------------- changing the page
  const notes = useMemo(() => (sf ? checkStorefront(sf) : []), [sf]);
  const block = sf?.blocks.find((b) => b.id === selected) ?? null;
  const select = useCallback((id: string | null, it: string | null = null) => { setSelected(id); setItem(it); }, []);
  const patch = useCallback((id: string, fn: (b: Block) => void, key = '') => change((s) => { const b = s.blocks.find((x) => x.id === id); if (b) fn(b); }, key), [change]);
  const move = useCallback((id: string, to: number) => change((s) => ({ ...s, blocks: moveTo(s.blocks, id, to) })), [change]);
  const hide = useCallback((id: string) => patch(id, (b) => { b.on = !b.on; }), [patch]);
  const full = () => { if (sf!.blocks.length < MAX_BLOCKS) return false; toast('error', w('The page has {n} parts, which is the most it can hold.', { n: MAX_BLOCKS })); return true; };
  const remove = async (id: string) => {
    const b = sf?.blocks.find((x) => x.id === id); if (!b) return;
    if (hasOwnContent(b) && !(await ask({ title: w('Delete “{name}”?', { name: partName(b, w) }), body: w('Its pictures and texts go with it. If you only want to hide it for now, use “Hide”.'), confirmLabel: w('Delete'), danger: true })).ok) return;
    change((s) => ({ ...s, blocks: s.blocks.filter((x) => x.id !== id) })); if (selected === id) { select(null); setView('page'); }
    toast('info', w('Deleted. “Undo” brings it back.'));
  };
  const copy = (id: string) => { const b = sf?.blocks.find((x) => x.id === id); if (!b || full()) return; const c = copyBlock(b); change((s) => { s.blocks.splice(s.blocks.findIndex((x) => x.id === id) + 1, 0, c); }); select(c.id); };
  /** Example words in the person's language: they are only there to show where one's own words go. */
  const words = (list: Block[]) => list.map((b) => {
    const c = clone(b);
    if (c.type === 'banners' || c.type === 'cards') c.props.items.forEach((x) => { if (x.sample) { x.title = w(x.title); x.text = x.text && w(x.text); x.button = x.button && w(x.button); } });
    return c;
  });
  const add = (make: () => Block[], where?: number) => {
    if (!sf || full()) return;
    const made = words(make()), chosen = sf.blocks.findIndex((b) => b.id === selected), i = where ?? addAt ?? (chosen >= 0 ? chosen + 1 : sf.blocks.length), b = made[0];
    change((s) => { s.blocks.splice(i, 0, ...made); }); setAddAt(null); setLeft('parts');
    select(b.id, b.type === 'banners' || b.type === 'cards' ? b.props.items[0]?.id ?? null : null); setView('right');
    setTimeout(() => frame.current?.show(b.id), 120); toast('success', w('“{name}” was added', { name: w(BLOCK_NAME[b.type]) }));
  };
  /** A part dragged from the library onto the page. */
  const dragIn = (e: RPointerEvent, make: () => Block[]) => startDrag(e, {
    others: () => [], slop: 6, onMove: (m) => setGhost({ x: m.clientX, y: m.clientY }), onOver: () => undefined,
    point: (m) => { spot.current = frame.current?.placeOf(m.clientX, m.clientY) ?? null; setOver(spot.current); return spot.current === null ? null : { x: 0, y: 0 }; },
    onEnd: () => { setGhost(null); setOver(null); }, onDrop: () => { if (spot.current !== null) add(make, spot.current); },
  });
  const typed = (id: string, it: string | null, k: string, v: string) => patch(id, (b) => {
    if (b.type === 'banners' || b.type === 'cards') {
      const x = b.props.items.find((y) => y.id === it);
      if (x && k === 'button') x.button = v.slice(0, 30);
      else if (x && (k === 'title' || k === 'text')) editItem(x, k, v.slice(0, k === 'title' ? 80 : 160));
      else if (!it && b.type === 'cards') b.props.title = v.slice(0, 60);
    } else if (b.type === 'info' && (k === 'title' || k === 'text' || k === 'button')) b.props[k] = v.slice(0, { title: 80, text: 1500, button: 30 }[k]);
    else if ((b.type === 'products' || b.type === 'categories') && k === 'title') b.props.title = v.slice(0, 60);
  });

  // ---------------------------------------------------------------- ready-made pages
  const useTemplate = async (t: TemplateChoice) => {
    const keep = !!sf && hasWork(sf);
    if (keep && !(await ask({ title: w('Use the page “{name}”?', { name: t.name }), body: w('Your own pictures, texts and chosen products are kept and put into the new page. What finds no place stays at the end of the page, hidden. Nothing is deleted.'), confirmLabel: w('Use this page') })).ok) return;
    change((s) => applyTemplate(s, t.look, words(t.blocks), keep)); select(null); setView('page'); toast('success', w('The page was changed. “Undo” brings the old one back.'));
  };
  const saveTemplate = async (name: string) => { try { await builder.saveTemplate(name, sf!); setOwn(await builder.templates()); toast('success', w('Saved')); return true; } catch (e) { problem(e); return false; } };
  const dropTemplate = async (t: OwnTemplate) => {
    if (!(await ask({ title: w('Delete “{name}”?', { name: t.name }), body: w('Only this saved page is deleted. The page customers see does not change.'), confirmLabel: w('Delete'), danger: true })).ok) return;
    try { await devapp.deleteTemplate(t.id); setOwn((o) => o!.filter((x) => x.id !== t.id)); } catch (e) { problem(e); }
  };

  // ---------------------------------------------------------------- draft, publish, back
  const refresh = async () => { const s = await builder.start(); setLive(s.live); setAdvanced(s.advanced); return s; };
  const saveNow = async () => { if (await d.flush()) toast('success', w('The draft is saved. Customers do not see it yet.')); };
  const publish = async (message: string) => {
    try {
      const ok = await d.flush(), page = sf!, cur = d.now();
      if (!ok || !cur) { setDialog(''); return false; }
      await builder.publish(cur, message);
      d.settle(page, cur.id); setLive({ id: cur.id, no: cur.no, sf: page }); setAdvanced(false); setDialog('');
      toast('success', w('Published. Customers see the new page now.')); return true;
    } catch (e) { if (e instanceof Changed) { setDialog(''); setOther(true); } else problem(e); return false; }
  };
  const discard = async () => {
    if (!(await ask({ title: w('Throw away the changes?'), body: w('The page goes back to what customers see now.'), confirmLabel: w('Throw away'), danger: true })).ok) return;
    setBusy(true);
    try { await d.flush(); const cur = d.now(); if (cur) await builder.discard(cur.id); d.open(live?.sf ?? defaultStorefront(), null, live?.id ?? null, true); select(null); toast('info', w('The changes were thrown away. “Undo” brings them back.')); } catch (e) { problem(e); } finally { setBusy(false); }
  };
  const takeTheirs = async () => { setOther(false); try { const s = await refresh(); d.open(s.draft?.sf ?? s.live?.sf ?? defaultStorefront(), s.draft, s.live?.id ?? null); select(null); } catch (e) { problem(e); } };
  const keepMine = async () => { setOther(false); try { await refresh(); if (await d.force()) toast('success', w('Saved')); } catch (e) { problem(e); } };
  const openReal = async () => { if (!(await d.flush())) return; const id = d.now()?.id ?? live?.id; window.open(`#/app${id ? `?layout=${id}` : ''}`, '_blank', 'noopener'); };

  // ---------------------------------------------------------------- keys
  const key = (e: KeyboardEvent) => {
    const el = e.target as HTMLElement | null; if (el?.closest?.('input, textarea, select, [contenteditable], [role=dialog]') || document.querySelector('.overlay')) return;
    const k = e.key.toLowerCase(), z = k === 'z' && !e.shiftKey, y = k === 'y' || (k === 'z' && e.shiftKey);
    if ((e.ctrlKey || e.metaKey) && canEdit && !preview) { if (z || y || k === 's') e.preventDefault(); if (z) d.undo(); else if (y) d.redo(); else if (k === 's') void saveNow(); }
    else if (e.key === 'Escape') { if (preview) setPreview(false); else if (selected) select(null); }
  };
  const keyRef = useRef(key); keyRef.current = key;
  useEffect(() => { const h = (e: KeyboardEvent) => keyRef.current(e); window.addEventListener('keydown', h); return () => window.removeEventListener('keydown', h); }, []);
  // a part that went away (undo, another page) is not chosen any more
  useEffect(() => { if (selected && sf && !sf.blocks.some((b) => b.id === selected)) select(null); }, [sf, selected, select]);

  if (!sf) return <Skeleton h={480} />;
  const changed = !!d.draft || d.dirty;
  const devices = <div className="seg" role="group" aria-label={w('Size of the screen')}>{([['mobile', 'Phone', Smartphone], ['tablet', 'Tablet', Tablet], ['desktop', 'Computer', Monitor]] as const).map(([v, l, I]) => <button key={v} type="button" className={cx(device === v && 'on')} aria-pressed={device === v} aria-label={w(l)} title={w(l)} onClick={() => setDevice(v)}><I size={15} aria-hidden /> <span>{w(l)}</span></button>)}</div>;
  const theme = <button type="button" className="sfb-ic" aria-pressed={dark} aria-label={w('Show it as on a phone in dark mode')} title={w('Show it as on a phone in dark mode')} onClick={() => setDark(!dark)}>{dark ? <Sun size={17} /> : <Moon size={17} />}</button>;
  const [StateIcon, stateText] = ({
    same: [CheckCircle2, live ? 'Same as what customers see' : 'This is the original page'], saved: [Cloud, 'Draft saved, customers do not see it yet'], waiting: [Loader2, 'Saving…'], saving: [Loader2, 'Saving…'],
    failed: [CloudOff, 'Not saved yet. Trying again…'], changed: [CloudOff, 'Somebody else changed this draft'],
  } as const)[d.state];

  return (
    <div className={cx('sfb', preview && 'previewing', `show-${view}`)} data-testid="sf-builder">
      <header className="sfb-top">
        <div className="sfb-title"><h1>{w('Customer app design')}</h1><span className={cx('sfb-state', d.state)} role="status" data-testid="sf-state"><StateIcon size={14} aria-hidden /> {w(stateText)}</span></div>
        {preview ? <div className="sfb-acts">{devices}{theme}<Button onClick={() => void openReal()}><ExternalLink size={15} /> <span>{w('Open in the real app')}</span></Button><Button variant="primary" onClick={() => setPreview(false)}><Pencil size={15} /> <span>{w('Back to editing')}</span></Button></div> : (
          <div className="sfb-acts">
            {canEdit && <span className="sfb-undo"><button type="button" className="sfb-ic" aria-label={w('Undo')} title={`${w('Undo')} (Ctrl+Z)`} disabled={!d.canUndo} onClick={d.undo}><Undo2 size={17} /></button><button type="button" className="sfb-ic" aria-label={w('Redo')} title={`${w('Redo')} (Ctrl+Y)`} disabled={!d.canRedo} onClick={d.redo}><Redo2 size={17} /></button></span>}
            <button type="button" className="sfb-ic" aria-label={w('How it works')} title={w('How it works')} onClick={() => setDialog('help')}><CircleHelp size={17} /></button>
            <Button onClick={() => setDialog('history')} title={w('Earlier pages')}><HistoryIcon size={15} /> <span>{w('Earlier pages')}</span></Button>
            {rank >= 5 && <Button onClick={() => setDialog('access')} title={w('Who may decorate')}><UsersRound size={15} /> <span>{w('Who may decorate')}</span></Button>}
            <Button onClick={() => { setPreview(true); select(null); }} title={w('Preview')}><Eye size={15} /> <span>{w('Preview')}</span></Button>
            {canEdit && <Button disabled={!changed || busy} onClick={() => void discard()} title={w('Discard changes')}><Trash2 size={15} /> <span>{w('Discard changes')}</span></Button>}
            {canEdit && <Button disabled={!d.dirty} onClick={() => void saveNow()} title={w('Save draft')}><Save size={15} /> <span>{w('Save draft')}</span></Button>}
            {canEdit && <Button variant="primary" disabled={!canPublish || !changed || busy} onClick={() => setDialog('publish')} data-testid="sf-publish"><Rocket size={15} /> <span>{w('Publish')}</span></Button>}
          </div>)}
      </header>
      {!canEdit && <Banner>{w('You can look at the page, but not change it. Ask the owner if you want to decorate it.')}</Banner>}
      {canEdit && !canPublish && !preview && <Banner>{w('Your changes are saved as a draft. Somebody who may publish makes them visible to customers.')}</Banner>}
      {preview && sf.blocks.some((b) => b.on && (b.type === 'banners' || b.type === 'cards') && b.props.items.some((x) => x.on && x.sample)) && <Banner>{w('Example banners and cards are not shown here, because customers do not see them. Edit them first.')}</Banner>}
      {advanced && !preview && <Banner tone="warn">{w('A layout made in the advanced mode is live now. Publishing a page here replaces it.')}</Banner>}

      <div className="sfb-cols">
        {!preview && <section className="sfb-left" aria-label={w('Parts, colours and ready-made pages')}>
          <div className="sfb-tabs" role="group" aria-label={w('What to change')}>{([['parts', 'Page', LayoutList], ['style', 'Colours', Palette], ['pages', 'Ready-made', LayoutTemplate]] as const).map(([v, l, I]) => { const on = left === v || (v === 'parts' && left === 'library'); return <button key={v} type="button" aria-pressed={on} className={cx(on && 'on')} onClick={() => setLeft(v)}><I size={17} aria-hidden />{w(l)}</button>; })}</div>
          {left === 'parts' && <Structure sf={sf} selected={selected} notes={notes} readOnly={!canEdit} onSelect={(id) => { select(id); setView('right'); frame.current?.show(id); }} onMove={move} onHide={hide} onDelete={(id) => void remove(id)} onAdd={() => { setAddAt(null); setLeft('library'); }} />}
          {left === 'library' && <Library sf={sf} onAdd={(m) => add(m)} onDrag={dragIn} onBack={() => { setLeft('parts'); setAddAt(null); }} />}
          {left === 'style' && <Style look={sf.look} readOnly={!canEdit} set={(fn, k) => change((s) => fn(s.look), k)} />}
          {left === 'pages' && <Templates own={own} readOnly={!canEdit} onUse={(t) => void useTemplate(t)} onSave={saveTemplate} onDelete={(t) => void dropTemplate(t)} />}
        </section>}
        <section className="sfb-mid" aria-label={w('The page')}>
          {!preview && <div className="sfb-bar">{devices}{theme}</div>}
          <Frame api={frame} sf={sf} device={device} dark={dark} editing={!preview} readOnly={!canEdit} selected={selected} item={item} over={over} onKey={(e) => keyRef.current(e)} onText={typed}
            onSelect={(id, it) => { select(id, it ?? null); if (id && wide) setView('right'); }} onMove={move} onHide={hide} onCopy={copy} onDelete={(id) => void remove(id)}
            onMoveItem={(id, it, to) => patch(id, (b) => { if (b.type === 'banners' || b.type === 'cards') b.props.items = moveTo(b.props.items, it, to); })}
            onSize={(id, s) => patch(id, (b) => { if (b.type === 'banners' || b.type === 'cards') b.props.size = s; }, `${id}.size`)} onAdd={(i) => { setAddAt(i); setLeft('library'); setView('left'); }} />
        </section>
        {!preview && <section className="sfb-right" aria-label={w('Settings')}>
          {block ? <><button type="button" className="sfb-ic sfb-close" aria-label={w('Close')} onClick={() => { select(null); setView('page'); }}><X size={17} /></button>
            <InUse.Provider value={d.holds}><Settings key={block.id} b={block} readOnly={!canEdit} item={item} onItem={setItem} notes={notes.filter((n) => n.block === block.id)} patch={(fn, k) => patch(block.id, fn, k)} /></InUse.Provider></>
            : <div className="sfb-none"><MousePointerClick size={28} aria-hidden /><b>{w('Press a part of the page')}</b><span>{w('Its settings appear here. Texts can also be typed straight on the page.')}</span></div>}
        </section>}
      </div>
      {!preview && <nav className="sfb-foot" aria-label={w('What to show')}>{([['left', 'Parts and colours', LayoutList], ['page', 'The page', Smartphone], ['right', 'Settings', SlidersHorizontal]] as const).map(([v, l, I]) => <button key={v} type="button" className={cx(view === v && 'on', v === 'right' && block && 'ready')} aria-pressed={view === v} onClick={() => setView(v)}><I size={18} aria-hidden />{v === 'right' && block ? w('Edit this part') : w(l)}</button>)}</nav>}
      {rank >= 5 && !preview && <p className="sfb-adv"><Link to="/dev-app/advanced">{w('Advanced mode (the old designer)')}</Link></p>}

      {ghost && <div className="sfb-ghost" style={{ left: ghost.x + 10, top: ghost.y + 10 }}>{w(over === null ? 'Drag it onto the page' : 'Let go to add it here')}</div>}
      {dialog === 'publish' && <PublishDialog sf={sf} notes={notes} onClose={() => setDialog('')} onGo={publish} onShow={(id) => { setDialog(''); select(id); setView('right'); frame.current?.show(id); }} />}
      {dialog === 'history' && <HistoryDialog liveId={advanced ? 'advanced' : live?.id ?? null} canPublish={canPublish} canEdit={canEdit} onClose={() => setDialog('')}
        onEdit={(page) => { change(() => page); select(null); setDialog(''); toast('success', w('This page is now your draft. Customers do not see it yet.')); }}
        onLive={() => { setDialog(''); void refresh().then((s) => { if (!d.now() && !d.dirty) d.open(s.live?.sf ?? defaultStorefront(), null, s.live?.id ?? null); }).catch(problem); }} />}
      {dialog === 'access' && <AccessDialog onClose={() => setDialog('')} />}
      {dialog === 'help' && <Help onClose={() => { try { localStorage.setItem(HELP, '1'); } catch { /* private mode */ } setDialog(''); }} />}
      {other && <Modal size="sm" title={w('Somebody else changed this draft')} onClose={() => setOther(false)} footer={<><Button onClick={() => void keepMine()}>{w('Keep mine')}</Button><Button variant="primary" onClick={() => void takeTheirs()}>{w('Show theirs')}</Button></>}>
        <p>{w('While you were working, another person saved or published the page. Look at theirs, or keep yours (yours then replaces their draft).')}</p>{d.draft && <p className="muted">{w('Your last save: {at}', { at: at(d.draft.at) })}</p>}</Modal>}
    </div>
  );
}

const STEPS: [typeof Eye, string, string][] = [
  [LayoutList, 'Put the parts in order', 'Press “Add a part”, then drag the parts up and down, in the list or on the page.'], [Pencil, 'Write and add pictures', 'Press a part: its settings open on the right. Headlines can be typed straight on the page.'],
  [Eye, 'Look at it', '“Preview” shows the page as on a phone, a tablet or a computer.'], [Rocket, 'Publish', 'Customers see nothing until you press “Publish”. An earlier page can always be put back.']];
function Help({ onClose }: { onClose: () => void }) {
  const w = useSay();
  return <Modal title={w('Decorate the app in 4 steps')} onClose={onClose} footer={<Button variant="primary" onClick={onClose}>{w('Let’s start')}</Button>}><ol className="sfb-steps">{STEPS.map(([I, a, b]) => <li key={a}><I size={20} aria-hidden /><div><b>{w(a)}</b><span>{w(b)}</span></div></li>)}</ol></Modal>;
}

function useWide(): boolean {
  const q = '(min-width: 1001px)', [on, set] = useState(() => matchMedia(q).matches);
  useEffect(() => { const m = matchMedia(q), h = () => set(m.matches); m.addEventListener('change', h); return () => m.removeEventListener('change', h); }, []);
  return on;
}
