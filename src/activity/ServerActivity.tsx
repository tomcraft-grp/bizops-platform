// Activity log → All activity: who did what, and when, from the server (lib/activityApi.ts), the same on every computer. Orders, payments, expenses,
// product data and prices (old → new), settings (old → new), sign-ins and sign-outs, rewards and feedback in one list, newest first. Read-only.
import { useCallback, useEffect, useRef, useState } from 'react';
import { useLang } from '../domain/store';
import { t } from '../lib/i18n';
import { actionLabel, activityFeed, bkkDay, detailLines, isActivityMissing, itemText, periodProblem, SOURCES, sourceLabel,
  type ActivityCursor, type ActivityItem, type ActivityQuery, type ActivitySource } from '../lib/activityApi';
import { Banner, Button, ErrText, Field, Input, Select, Tx } from '../ui/kit';
import { DataCsvButton } from '../ui/ReportTools';

const when = (iso: string) => new Date(iso).toLocaleString('en-GB', { timeZone: 'Asia/Bangkok', day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });

/** The server's refusal in words people understand. */
function problemText(message: string): string {
  if (/ACTIVITY_NOT_ALLOWED/.test(message)) return 'Only managers and the owner can read the activity log.';
  if (/ACTIVITY_PERIOD_TOO_LONG/.test(message)) return 'At most one year at a time.';
  if (/ACTIVITY_BAD_PERIOD/.test(message)) return 'Choose a start and an end date.';
  return 'The activity log could not be loaded. Try again.';
}

export default function ServerActivity() {
  const lang = useLang();
  const [qy, setQy] = useState<ActivityQuery>({ from: bkkDay(-6), to: bkkDay(0), source: '', actor: '', q: '' });
  const [typed, setTyped] = useState('');
  const [items, setItems] = useState<ActivityItem[] | null>(null);
  const [next, setNext] = useState<ActivityCursor | null>(null);
  const [people, setPeople] = useState<{ id: string; name: string }[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [missing, setMissing] = useState(false);
  const seq = useRef(0);
  const bad = periodProblem(qy.from, qy.to);
  // only the system's own words are translated; names and recorded values stay as they were written (a status is a word of the system)
  const who = (s: string) => (s === 'System' ? t(lang, s) : s);
  const val = (k: string, s: string) => (s === 'On' || s === 'Off' || k === 'Status' || s === 'All products' ? t(lang, s) : s);

  const load = useCallback(async (q: ActivityQuery, cursor: ActivityCursor | null) => {
    const mine = ++seq.current;
    setBusy(true); setErr(null);
    try {
      const page = await activityFeed(q, cursor);
      if (mine !== seq.current) return;                       // a newer search has started: this answer is stale
      setItems((old) => (cursor ? [...(old ?? []), ...page.items] : page.items));
      setNext(page.more ? page.next : null);
      if (page.people) setPeople(page.people);
    } catch (e) {
      if (mine !== seq.current) return;
      const m = (e as Error).message;
      if (isActivityMissing(m)) setMissing(true); else setErr(problemText(m));
      if (!cursor) setItems([]);
    } finally { if (mine === seq.current) setBusy(false); }
  }, []);

  useEffect(() => { if (!periodProblem(qy.from, qy.to)) void load(qy, null); }, [qy, load]);
  // typing searches after a short pause, not on every key
  useEffect(() => { const h = setTimeout(() => setQy((o) => (o.q === typed ? o : { ...o, q: typed })), 400); return () => clearTimeout(h); }, [typed]);

  if (missing) return <Banner tone="warn"><Tx>The activity log part of the database is not installed yet.</Tx></Banner>;
  const set = (patch: Partial<ActivityQuery>) => setQy((o) => ({ ...o, ...patch }));
  const csvRows = () => [
    [t(lang, 'Time'), t(lang, 'Who'), t(lang, 'Source'), t(lang, 'What'), t(lang, 'Item'), t(lang, 'Details')],
    ...(items ?? []).map((it) => [when(it.at), who(it.who), t(lang, sourceLabel(it.src)), t(lang, actionLabel(it.action)), itemText(it, (s) => t(lang, s)),
      detailLines(it).map((l) => `${t(lang, l.k)}: ${l.old !== undefined ? `${val(l.k, l.old)} → ` : ''}${val(l.k, l.v)}`).join('; ')]),
  ];

  return (
    <section className="col" style={{ gap: 12, minWidth: 0 }} data-testid="server-activity">
      <div className="row" style={{ gap: 10, flexWrap: 'wrap', alignItems: 'flex-end' }}>
        <Field label="From"><Input type="date" value={qy.from} max={qy.to} onChange={(e) => set({ from: e.target.value })} data-testid="act-from" /></Field>
        <Field label="To"><Input type="date" value={qy.to} min={qy.from} onChange={(e) => set({ to: e.target.value })} data-testid="act-to" /></Field>
        <Field label="Source">
          <Select value={qy.source} onChange={(e) => set({ source: e.target.value as ActivitySource | '' })} data-testid="act-source" aria-label={t(lang, 'Source')}>
            <option value="">All sources</option>
            {SOURCES.map((s) => <option key={s.v} value={s.v}>{s.label}</option>)}
          </Select>
        </Field>
        <Field label="Person">
          <Select value={qy.actor} onChange={(e) => set({ actor: e.target.value })} data-testid="act-person" aria-label={t(lang, 'Person')}>
            <option value="">Everyone</option>
            {people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </Select>
        </Field>
        <Field label="Search"><Input style={{ width: 280, maxWidth: '70vw' }} value={typed} onChange={(e) => setTyped(e.target.value)} placeholder={t(lang, 'Order number, name, what changed…')} maxLength={100} data-testid="act-q" /></Field>
        <div className="row" style={{ gap: 8, marginLeft: 'auto' }}>
          <DataCsvButton name="activity-log" rows={csvRows} />
        </div>
      </div>
      {bad && <ErrText>{t(lang, bad)}</ErrText>}
      {err && <Banner tone="bad">{t(lang, err)}</Banner>}
      {items === null ? <div className="spinner" /> : items.length === 0 ? <div className="muted"><Tx>Nothing happened in this period.</Tx></div> : (
        <div style={{ overflowX: 'auto', maxWidth: '100%' }}>
          <table className="t act-table" data-testid="act-table">
            <thead><tr><th><Tx>Time</Tx></th><th><Tx>Who</Tx></th><th><Tx>What</Tx></th><th><Tx>Item</Tx></th><th><Tx>Details</Tx></th></tr></thead>
            <tbody>
              {items.map((it) => (
                <tr key={`${it.src}-${it.id}`} data-testid="act-row">
                  <td className="act-when" style={{ whiteSpace: 'nowrap' }}>{when(it.at)}</td>
                  <td>{who(it.who)}</td>
                  <td><div>{t(lang, actionLabel(it.action))}</div><div className="muted" style={{ fontSize: 12 }}>{t(lang, sourceLabel(it.src))}</div></td>
                  <td style={{ overflowWrap: 'anywhere', maxWidth: 220 }}>{itemText(it, (s) => t(lang, s))}</td>
                  <td style={{ overflowWrap: 'anywhere', maxWidth: 420, fontSize: 13 }}>
                    {detailLines(it).map((l, i) => (
                      <div key={i}><span className="muted">{t(lang, l.k)}:</span>{' '}
                        {l.old !== undefined && <><s className="muted">{val(l.k, l.old)}</s>{' → '}</>}<b>{val(l.k, l.v)}</b></div>
                    ))}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {next && <div><Button size="sm" loading={busy} disabled={busy} onClick={() => void load(qy, next)} data-testid="act-more"><Tx>Show more</Tx></Button></div>}
      <div className="muted" style={{ fontSize: 12 }}><Tx>Kept on the server and the same on every computer. Nothing here can be changed or deleted.</Tx></div>
    </section>
  );
}

