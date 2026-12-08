// Reports → Scheduled reports: summaries from the SERVER's data (online shop, money received, expenses, bank & cash, activity) sent by themselves to the
// LINE / Telegram admin group, daily, weekly or monthly at a chosen hour (Bangkok). The owner (Super Admin) creates, changes, switches off, previews and
// sends a test; managers see them and the history. Every send is kept with the exact text and each channel's delivery result. lib/reportScheduleApi.ts.
import { useCallback, useEffect, useState } from 'react';
import { CalendarClock, Eye, Pencil, Plus, Send } from 'lucide-react';
import { toast, useLang } from '../domain/store';
import { t } from '../lib/i18n';
import { errorToastText } from '../lib/errorText';
import { coversText, draftProblem, isScheduleMissing, NEW_DRAFT, schedules, SECTIONS, WEEKDAYS, type Delivery, type Draft, type Schedule, type ScheduleList } from '../lib/reportScheduleApi';
import { Badge, Banner, Button, Card, Check, ErrText, Field, Input, Modal, Seg, Select, Switch, Tx } from '../ui/kit';

const when = (iso: string) => new Date(iso).toLocaleString('en-GB', { timeZone: 'Asia/Bangkok', day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
const DELIVERY_TONE: Record<string, 'good' | 'warn' | 'bad' | ''> = { sent: 'good', queued: '', sending: '', failed: 'warn', dead: 'bad', skipped: 'bad' };
const DELIVERY_WORD: Record<string, string> = { sent: 'Sent', queued: 'Waiting to send', sending: 'Sending', failed: 'Will try again', dead: 'Not sent', skipped: 'Not sent' };

export default function ScheduledReports() {
  const lang = useLang();
  const [data, setData] = useState<ScheduleList | null>(null);
  const [missing, setMissing] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [edit, setEdit] = useState<Draft | null>(null);
  const [preview, setPreview] = useState<{ title: string; label: string; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try { setData(await schedules.list()); setErr(null); }
    catch (e) { const m = (e as Error).message; if (isScheduleMissing(m)) setMissing(true); else setErr(errorToastText(lang, m)); }
  }, [lang]);
  useEffect(() => { void load(); }, [load]);

  if (missing) return <Banner tone="warn"><Tx>The scheduled reports part of the database is not installed yet.</Tx></Banner>;
  if (err) return <Banner tone="bad">{err}</Banner>;
  if (!data) return <div className="spinner" />;
  const can = data.can_edit;

  const run = async (fn: () => Promise<unknown>, ok?: string) => {
    if (busy) return;
    setBusy(true);
    try { await fn(); if (ok) toast('success', t(lang, ok)); await load(); }
    catch (e) { toast('error', errorToastText(lang, (e as Error).message)); }
    finally { setBusy(false); }
  };
  const showPreview = (d: Draft) => run(async () => { const p = await schedules.preview(d); setPreview({ title: d.name || t(lang, 'Report'), label: p.label, text: p.text }); });
  const sendNow = (s: Schedule) => run(async () => {
    const r = await schedules.sendNow(s.id);
    if (r.status === 'skipped') toast('error', `${t(lang, 'Not sent')}: ${r.note ?? ''}`);
    else toast('success', t(lang, 'Sent to the queue: it reaches the group within a minute.'));
  });

  return (
    <div className="col" style={{ gap: 16 }} data-testid="scheduled-reports">
      <Banner tone="info">
        <Tx>A summary sent by itself to the LINE / Telegram admin group. It uses the server's data only: the online shop, money received, expenses, bank and cash books, and the activity log. POS sales, stock and the accounting books are kept on each computer and are not in it.</Tx>
      </Banner>
      {(!data.channels.line || !data.channels.telegram) && (
        <div className="muted" style={{ fontSize: 13 }} data-testid="sched-channels">
          {!data.channels.line && <div><Tx>LINE is not ready (switched off or no admin group): reports for LINE are recorded as not sent.</Tx></div>}
          {!data.channels.telegram && <div><Tx>Telegram is not ready (switched off or no admin group): reports for Telegram are recorded as not sent.</Tx></div>}
        </div>
      )}

      <Card title="Scheduled reports" sub={can ? 'Add a report, choose when it goes and what it contains. Switch one off to stop it; its history stays.' : 'Only the owner (Super Admin) can change them.'}
        actions={can && <Button variant="primary" size="sm" onClick={() => setEdit({ ...NEW_DRAFT })} data-testid="sched-add"><Plus size={14} />{' '}<Tx>Add a scheduled report</Tx></Button>}>
        {data.schedules.length === 0 ? <div className="muted"><Tx>No scheduled report yet.</Tx></div> : (
          <div className="col" style={{ gap: 10 }}>
            {data.schedules.map((s) => (
              <div key={s.id} className="row" style={{ gap: 12, alignItems: 'flex-start', flexWrap: 'wrap', padding: '10px 0', borderBottom: '1px solid var(--border)' }} data-testid="sched-row">
                <CalendarClock size={18} style={{ marginTop: 2, flex: 'none' }} aria-hidden />
                <div style={{ flex: '1 1 260px', minWidth: 0 }}>
                  <div style={{ fontWeight: 650 }}>{s.name} {!s.active && <Badge><Tx>Off</Tx></Badge>}</div>
                  <div className="muted" style={{ fontSize: 13 }}>{s.when_text} · {t(lang, coversText(s.frequency, s.covers))}</div>
                  <div style={{ fontSize: 13, marginTop: 4 }}>
                    {s.sections.map((x) => <span key={x} className="chip" style={{ marginRight: 4 }}><Tx>{SECTIONS.find((o) => o.v === x)?.label ?? x}</Tx></span>)}
                    <span className="muted"> → {[s.send_line && 'LINE', s.send_telegram && 'Telegram'].filter(Boolean).join(' + ')}</span>
                  </div>
                  {s.last_run && <div className="muted" style={{ fontSize: 12, marginTop: 2 }}><Tx>Last sent</Tx>: {when(s.last_run.at)} · {s.last_run.label}</div>}
                </div>
                <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                  <Button size="sm" onClick={() => void showPreview(s)} disabled={busy} data-testid="sched-preview"><Eye size={14} />{' '}<Tx>Preview</Tx></Button>
                  {can && <Button size="sm" onClick={() => void sendNow(s)} disabled={busy} data-testid="sched-send"><Send size={14} />{' '}<Tx>Send now</Tx></Button>}
                  {can && <Button size="sm" onClick={() => setEdit({ ...s })} disabled={busy} data-testid="sched-edit"><Pencil size={14} />{' '}<Tx>Edit</Tx></Button>}
                  {can && <Switch checked={s.active} label={s.active ? 'Switch off' : 'Switch on'} onChange={(v) => void run(() => schedules.setActive(s.id, v), v ? 'Switched on' : 'Switched off')} />}
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>

      <Card title="Sent reports" sub="The last 50: which period, the exact text, and whether LINE / Telegram received it.">
        {data.runs.length === 0 ? <div className="muted"><Tx>Nothing has been sent yet.</Tx></div> : (
          <div style={{ overflowX: 'auto', maxWidth: '100%' }}>
            <table className="t act-table" data-testid="sched-runs">
              <thead><tr><th><Tx>Time</Tx></th><th><Tx>Report</Tx></th><th><Tx>Period</Tx></th><th>LINE</th><th>Telegram</th><th /></tr></thead>
              <tbody>
                {data.runs.map((r) => (
                  <tr key={r.id} data-testid="sched-run">
                    <td className="act-when" style={{ whiteSpace: 'nowrap' }}>{when(r.created_at)}</td>
                    <td>{r.name}{r.trigger === 'manual' && <span className="muted"> · <Tx>test</Tx></span>}{r.note && <div className="muted" style={{ fontSize: 12 }}>{r.note}</div>}</td>
                    <td>{r.label}</td>
                    <td><span className="act-chan">LINE: </span><DeliveryBadge d={r.line} /></td>
                    <td><span className="act-chan">Telegram: </span><DeliveryBadge d={r.telegram} /></td>
                    <td><Button size="sm" variant="ghost" onClick={() => setPreview({ title: r.name, label: r.label, text: r.message })}><Tx>Show text</Tx></Button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {edit && <EditModal draft={edit} onClose={() => setEdit(null)} onPreview={(d) => void showPreview(d)}
        onSave={(d) => run(async () => { await schedules.save(d); setEdit(null); }, 'Saved')} busy={busy} />}
      {preview && (
        <Modal title={preview.title} desc={preview.label} onClose={() => setPreview(null)} footer={<Button onClick={() => setPreview(null)}><Tx>Close</Tx></Button>}>
          <pre style={{ whiteSpace: 'pre-wrap', fontFamily: 'inherit', margin: 0, fontSize: 14, lineHeight: 1.55 }} data-testid="sched-text">{preview.text}</pre>
        </Modal>
      )}
    </div>
  );
}

function DeliveryBadge({ d }: { d: Delivery }) {
  if (!d) return <span className="muted">—</span>;
  return <span title={d.error ?? undefined}><Badge tone={DELIVERY_TONE[d.status] ?? ''}><Tx>{DELIVERY_WORD[d.status] ?? d.status}</Tx></Badge></span>;
}

function EditModal({ draft, onClose, onSave, onPreview, busy }: { draft: Draft; onClose: () => void; onSave: (d: Draft) => void; onPreview: (d: Draft) => void; busy: boolean }) {
  const lang = useLang();
  const [d, setD] = useState<Draft>(draft);
  const [tried, setTried] = useState(false);
  const set = (p: Partial<Draft>) => setD((o) => ({ ...o, ...p }));
  const problem = draftProblem(d);
  const save = () => { setTried(true); if (!problem) onSave(d); };
  const toggle = (v: Draft['sections'][number], on: boolean) => set({ sections: on ? [...new Set([...d.sections, v])] : d.sections.filter((x) => x !== v) });
  return (
    <Modal title={draft.id ? 'Edit scheduled report' : 'Add a scheduled report'} onClose={onClose} size="lg"
      footer={<>
        <Button onClick={() => onPreview(d)} disabled={busy || !d.sections.length}><Eye size={14} />{' '}<Tx>Preview</Tx></Button>
        <Button onClick={onClose}><Tx>Cancel</Tx></Button>
        <Button variant="primary" onClick={save} loading={busy} disabled={busy} data-testid="sched-save"><Tx>Save</Tx></Button>
      </>}>
      <div className="col" style={{ gap: 14 }} data-testid="sched-form">
        <Field label="Name"><Input value={d.name} maxLength={80} onChange={(e) => set({ name: e.target.value })} placeholder={t(lang, 'e.g. Yesterday\'s summary')} data-testid="sched-name" /></Field>
        <Field label="How often"><Seg value={d.frequency} onChange={(v) => set({ frequency: v })} label="How often" options={[{ v: 'daily', label: 'Every day' }, { v: 'weekly', label: 'Every week' }, { v: 'monthly', label: 'Every month' }]} /></Field>
        <div className="row" style={{ gap: 12, flexWrap: 'wrap' }}>
          {d.frequency === 'weekly' && (
            <Field label="Day"><Select value={String(d.weekday ?? 1)} onChange={(e) => set({ weekday: Number(e.target.value) })} data-testid="sched-weekday" aria-label={t(lang, 'Day')}>
              {WEEKDAYS.map((w, i) => <option key={w} value={i + 1}>{w}</option>)}
            </Select></Field>
          )}
          {d.frequency === 'monthly' && (
            <Field label="Day of the month"><Select value={String(d.month_day ?? 1)} onChange={(e) => set({ month_day: Number(e.target.value) })} data-testid="sched-monthday" aria-label={t(lang, 'Day of the month')}>
              {Array.from({ length: 28 }, (_, i) => <option key={i} value={i + 1}>{String(i + 1)}</option>)}
            </Select></Field>
          )}
          <Field label="Time (Bangkok)"><Select value={String(d.hour)} onChange={(e) => set({ hour: Number(e.target.value) })} data-testid="sched-hour" aria-label={t(lang, 'Time (Bangkok)')}>
            {Array.from({ length: 24 }, (_, h) => <option key={h} value={h}>{`${String(h).padStart(2, '0')}:00`}</option>)}
          </Select></Field>
        </div>
        <Field label="Covers">
          <Seg value={d.covers} onChange={(v) => set({ covers: v })} label="Covers" options={[{ v: 'previous', label: coversText(d.frequency, 'previous') }, { v: 'current', label: coversText(d.frequency, 'current') }]} />
        </Field>
        <Field label="What it contains">
          <div className="col" style={{ gap: 6 }}>
            {SECTIONS.map((s) => (
              <div key={s.v}><Check checked={d.sections.includes(s.v)} onChange={(on) => toggle(s.v, on)}>{s.label}</Check>
                <div className="muted" style={{ fontSize: 12, marginLeft: 26 }}><Tx>{s.hint}</Tx></div></div>
            ))}
          </div>
        </Field>
        <Field label="Send to">
          <div className="row" style={{ gap: 16 }}>
            <Check checked={d.send_line} onChange={(v) => set({ send_line: v })}>LINE</Check>
            <Check checked={d.send_telegram} onChange={(v) => set({ send_telegram: v })}>Telegram</Check>
          </div>
        </Field>
        {tried && problem && <ErrText>{t(lang, problem)}</ErrText>}
      </div>
    </Modal>
  );
}
