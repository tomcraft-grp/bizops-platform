// Publish, history and who may do what.
import { useEffect, useState } from 'react';
import { ExternalLink, History as HistoryIcon, Pencil, Rocket, RotateCcw } from 'lucide-react';
import { toast } from '../../domain/store';
import { Badge, Banner, Button, Empty, ErrText, Field, Input, Modal, Select, Skeleton, useConfirm } from '../../ui/kit';
import type { Note, Storefront } from '../model';
import { type AppRole, builder, type Deployment, devapp, type VersionRow } from './api';
import { partName } from './Panels';
import { useSay, useWhen } from './words';

export function PublishDialog({ sf, notes, onClose, onGo, onShow }: { sf: Storefront; notes: Note[]; onClose: () => void; onGo: (message: string) => Promise<boolean>; onShow: (block: string) => void }) {
  const w = useSay(), [msg, setMsg] = useState(''), [busy, setBusy] = useState(false), stop = notes.some((n) => n.level === 'stop');
  const go = async () => { setBusy(true); if (!(await onGo(msg.trim()))) setBusy(false); };
  return (
    <Modal title={w(stop ? 'Please correct this first' : 'Publish this page?')} onClose={onClose}
      footer={<><Button onClick={onClose} disabled={busy}>{w('Not yet')}</Button><Button variant="primary" loading={busy} disabled={busy || stop} onClick={() => void go()} data-testid="sf-publish-go"><Rocket size={15} /> {w(busy ? 'Publishing…' : 'Publish to customers')}</Button></>}>
      <div className="col">
        {!stop && <p>{w('Every customer sees the new page the next time they open the app or come back to it. The page of now is kept and can be put back at any time.')}</p>}
        {notes.length > 0 && <div className="col gap-6">
          {!stop && <b>{w('Good to know')}</b>}
          {notes.map((n, i) => {
            const b = sf.blocks.find((x) => x.id === n.block);
            return <Banner key={i} tone={n.level === 'stop' ? 'bad' : 'warn'}><span>{b && <b>{partName(b, w)}: </b>}{w(n.text)}</span> {b && <button type="button" className="sfb-link" onClick={() => onShow(b.id)}>{w('Show me')}</button>}</Banner>;
          })}
        </div>}
        {!stop && <Field label={w('What is new? (may stay empty)')} hint={w('Only staff see this, in the history.')}><Input value={msg} maxLength={200} placeholder={w('For example: New Year banners')} onChange={(e) => setMsg(e.target.value)} /></Field>}
      </div>
    </Modal>
  );
}

export function HistoryDialog({ liveId, canPublish, canEdit, onClose, onEdit, onLive }: { liveId: string | null; canPublish: boolean; canEdit: boolean; onClose: () => void; onEdit: (sf: Storefront) => void; onLive: () => void }) {
  const w = useSay(), at = useWhen(), ask = useConfirm(), [d, setD] = useState<{ versions: VersionRow[]; log: Deployment[] } | null>(null), [error, setError] = useState<string | null>(null), [busy, setBusy] = useState('');
  const load = () => { setError(null); builder.history().then(setD).catch((e: Error) => setError(e.message)); };
  useEffect(load, []);
  const run = async (id: string, fn: () => Promise<unknown>, ok: string) => {
    setBusy(id);
    try { await fn(); toast('success', ok); onLive(); } catch (e) { toast('error', (e as Error).message); } finally { setBusy(''); }
  };
  const back = async (v: VersionRow) => {
    if ((await ask({ title: w('Put this page back?'), body: w('Customers see page {n} again. Your draft is not touched.', { n: v.version_no }), confirmLabel: w('Put it back') })).ok) void run(v.id, () => builder.restore(v.id), w('Page {n} is live again', { n: v.version_no }));
  };
  const original = async () => {
    if ((await ask({ title: w('Go back to the original page?'), body: w('Customers see the page the app had before it was decorated. Nothing is deleted.'), confirmLabel: w('Use the original page') })).ok) void run('0', () => builder.unpublish(), w('The original page is live again'));
  };
  const edit = async (v: VersionRow) => {
    setBusy(v.id);
    try { const sf = await builder.version(v.id); if (sf) onEdit(sf); } catch (e) { toast('error', (e as Error).message); } finally { setBusy(''); }
  };
  return (
    <Modal size="lg" title={w('Earlier pages')} desc={w('Every page that was published, who did it and when.')} onClose={onClose}>
      {error && <div className="col"><Banner tone="bad"><ErrText>{error}</ErrText></Banner><Button onClick={load}>{w('Try again')}</Button></div>}
      {!d && !error && <Skeleton h={160} />}
      {d && !d.versions.length && <Empty icon={<HistoryIcon size={22} />} title={w('Nothing was published yet')} hint={w('Customers see the original page of the app.')} />}
      {d && d.versions.length > 0 && <ul className="sfb-history">
        {d.versions.map((v) => {
          const last = d.log.find((x) => x.version_id === v.id), on = v.id === liveId;
          return (
            <li key={v.id} data-version={v.version_no}>
              <div className="grow"><b>{w('Page {n}', { n: v.version_no })}</b> {on && <Badge tone="good" dot>{w('Customers see this one')}</Badge>}
                <div className="muted">{w('Published {at} by {who}', { at: at(last?.created_at ?? v.published_at), who: last?.actor_email ?? '–' })}</div>
                <div className="muted">{w('Last edited by {who}', { who: v.updated_by_email ?? v.created_by_email ?? '–' })}</div>{last?.message && <div>“{last.message}”</div>}</div>
              <div className="row wrap gap-6">
                <a className="btn sm" href={`#/app?layout=${v.id}`} target="_blank" rel="noreferrer"><ExternalLink size={14} /> {w('Look at it')}</a>
                {canEdit && <Button size="sm" disabled={!!busy} onClick={() => void edit(v)}><Pencil size={14} /> {w('Start from this one')}</Button>}
                {canPublish && !on && <Button size="sm" variant="soft" loading={busy === v.id} disabled={!!busy} onClick={() => void back(v)}><RotateCcw size={14} /> {w('Put it back')}</Button>}
              </div>
            </li>
          );
        })}
        <li data-version="0"><div className="grow"><b>{w('The original page')}</b> {!liveId && <Badge tone="good" dot>{w('Customers see this one')}</Badge>}<div className="muted">{w('The page of the app before it was decorated.')}</div></div>
          {canPublish && liveId && <Button size="sm" variant="soft" disabled={!!busy} onClick={() => void original()}><RotateCcw size={14} /> {w('Put it back')}</Button>}</li>
      </ul>}
      {d && d.log.length > 0 && <details className="acc"><summary>{w('Everything that happened ({n})', { n: d.log.length })}</summary><ul className="sfb-log">
        {d.log.map((x) => <li key={x.id}><span>{at(x.created_at)}</span> {w(!x.version_id ? 'went back to the original page' : x.action === 'deploy' ? 'published a page' : 'put an earlier page back')} · {x.actor_email ?? '–'}</li>)}</ul></details>}
    </Modal>
  );
}

const LEVELS: [string, string][] = [['', 'No access'], ['viewer', 'May only look'], ['designer', 'May edit drafts'], ['publisher', 'May edit and publish'], ['admin', 'May do everything, also give access']];
export function AccessDialog({ onClose }: { onClose: () => void }) {
  const w = useSay(), [rows, setRows] = useState<Awaited<ReturnType<typeof devapp.staff>> | null>(null), [error, setError] = useState<string | null>(null), [busy, setBusy] = useState('');
  useEffect(() => { devapp.staff().then(setRows).catch((e: Error) => setError(e.message)); }, []);
  const set = async (id: string, v: string) => {
    setBusy(id); const role = (v || null) as AppRole | null;
    try { await devapp.setRole(id, role); setRows((r) => r!.map((x) => (x.user_id === id ? { ...x, app_role: role } : x))); toast('success', w('Saved')); } catch (e) { toast('error', (e as Error).message); } finally { setBusy(''); }
  };
  return (
    <Modal size="lg" title={w('Who may decorate the app')} desc={w('Only people you allow to publish can change what customers see.')} onClose={onClose}>
      {error && <Banner tone="bad"><ErrText>{error}</ErrText></Banner>}
      {!rows && !error && <Skeleton h={140} />}
      {rows && <ul className="sfb-history">{rows.map((x) => (
        <li key={x.user_id}><div className="grow"><b>{x.display_name || x.email}</b><div className="muted">{x.email}</div></div>
          {x.profile_role === 'SUPER_ADMIN' ? <span className="muted">{w('Owner: may always do everything')}</span>
            : <div className="sfb-level"><Select aria-label={w('Access of {name}', { name: x.display_name || x.email })} disabled={busy === x.user_id} value={x.app_role === 'approver' ? 'designer' : x.app_role ?? ''} onChange={(e) => void set(x.user_id, e.target.value)}>{LEVELS.map(([v, l]) => <option key={v} value={v}>{w(l)}</option>)}</Select></div>}</li>))}</ul>}
      {rows && !rows.some((x) => x.profile_role !== 'SUPER_ADMIN') && <p className="muted">{w('To add somebody, first give them back-office access on the page LINE members.')}</p>}
    </Modal>
  );
}
