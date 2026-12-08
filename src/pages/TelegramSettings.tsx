// Settings → Telegram notifications: the same messages and buttons as the LINE admin group, in a Telegram group. The bot token (write-only), "Connect" (the bot
// starts answering this platform), the admin group, linking the signed-in staff member's Telegram, the linked staff, which events are sent and the delivery log.
// Quick approve and the reject reasons are the LINE settings above (one rule for both chats). The server says who may edit (can_edit = SUPER_ADMIN).
import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { toast, useLang } from '../domain/store';
import { useAuth } from '../auth/AuthProvider';
import { t } from '../lib/i18n';
import { isTgMissing, linkUrl, telegram, tgErrorText, validToken, type TgEvent, type TgOutboxEntry, type TgSettings } from '../lib/telegramApi';
import { Badge, Banner, Button, Card, Check, Field, Input, Seg, Switch, Tx } from '../ui/kit';

const EVENTS: { k: TgEvent; label: string }[] = [
  { k: 'order_new', label: 'New order (card with Accept / Accept + approve / Reject)' },
  { k: 'slip_new', label: 'New or replaced slip' },
  { k: 'order_status', label: 'Order accepted or cancelled in LINE or on the web' },
  { k: 'payment_issue', label: 'Payment problem (slip rejected, more evidence, AI check)' },
  { k: 'preorder', label: 'Preorder alerts for the group' },
  { k: 'preorder_staff', label: 'Tell the assigned employee on Telegram about their preorders' },
];
const EVENT_NAME: Record<string, string> = { order_new: 'New order', slip_new: 'New slip', order_status: 'Order status', payment_issue: 'Payment problem', preorder: 'Preorder', report: 'Scheduled report' };
const when = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleString('en-GB', { timeZone: 'Asia/Bangkok', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : '');
const tone = (s: TgOutboxEntry['status']) => (s === 'sent' ? 'good' : s === 'dead' ? 'bad' : s === 'failed' ? 'warn' : '');

export function TelegramSettingsCard() {
  const lang = useLang();
  const { profile } = useAuth();
  const [s, setS] = useState<TgSettings | null>(null);
  const [missing, setMissing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [token, setToken] = useState('');
  const [events, setEvents] = useState<Record<TgEvent, boolean>>({} as Record<TgEvent, boolean>);
  const [code, setCode] = useState<{ kind: 'staff' | 'group'; code: string } | null>(null);
  const [check, setCheck] = useState('');

  const show = useCallback((x: TgSettings) => { setS(x); setEvents({ ...x.events }); }, []);
  useEffect(() => {
    telegram.settings().then(show).catch((e: Error) => { if (isTgMissing(e.message)) setMissing(true); else toast('error', tgErrorText(lang, e)); });
  }, [show, lang]);

  const run = async (fn: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    try { await fn(); } catch (e) { toast('error', tgErrorText(lang, e)); } finally { setBusy(false); }
  };
  if (missing) return <Card title="Telegram notifications"><div data-tg-settings><Banner tone="warn"><Tx>The Telegram part of the database is not installed yet.</Tx></Banner></div></Card>;
  if (!s) return <Card title="Telegram notifications"><div data-tg-settings /></Card>;
  const edit = s.can_edit;
  const say = (r: { ok: boolean; name?: string | null; username?: string | null; error?: string | null; webhook_ok?: boolean }) =>
    setCheck(r.ok ? t(lang, 'Connected to {name}', { name: r.username ? `@${r.username}` : (r.name ?? 'Telegram') }) + (r.webhook_ok === false ? ` · ${t(lang, 'Press Connect again: the bot does not send its updates here yet.')}` : '')
      : t(lang, 'Connection failed: {error}', { error: r.error === 'TOKEN_MISSING' ? t(lang, 'Save the bot token first.') : (r.error ?? '') }));
  const myCodeLink = code?.kind === 'staff' ? linkUrl(s.bot_username, code.code) : null;

  return (
    <Card title="Telegram notifications" sub="The same cards as the LINE admin group, in a Telegram group: staff accept, approve or reject orders from either chat. The first tap wins.">
      <div data-tg-settings className="col" style={{ gap: 18, minWidth: 0 }}>
        <section className="col" style={{ gap: 10 }}>
          <h3><Tx>Connection</Tx></h3>
          <div className="row" style={{ gap: 10, flexWrap: 'wrap' }}>
            {edit ? <Switch checked={s.enabled} label="Telegram notifications on" onChange={(v) => run(async () => { show(await telegram.save({ enabled: v })); toast('success', v ? 'Telegram is on' : 'Telegram is off'); })} />
              : <Badge tone={s.enabled ? 'good' : ''}>{s.enabled ? 'On' : 'Off'}</Badge>}
            <span><Tx>Telegram notifications on</Tx></span>
          </div>
          <Field label="Bot token from @BotFather" hint={<span data-tg-token><Badge tone={s.token_set ? 'good' : 'warn'}>{s.token_set ? t(lang, 'Configured') : t(lang, 'Not set')}</Badge>{s.token_set && s.token_set_at ? <span className="muted"> {when(s.token_set_at)}</span> : null}{' · '}<Tx>Never shown again after saving</Tx></span>}>
            <Input type="password" autoComplete="off" aria-label={t(lang, 'Bot token from @BotFather')} disabled={!edit} value={token} placeholder="123456789:AA..." onChange={(e) => setToken(e.target.value)} data-testid="tg-token" />
          </Field>
          <div className="row" style={{ gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            <Button disabled={!edit || busy || !token.trim()} data-testid="tg-save-token" onClick={() => {
              if (!validToken(token)) { toast('error', t(lang, 'This does not look like a bot token from @BotFather.')); return; }
              void run(async () => { await telegram.setToken(token.trim()); setToken(''); const r = await telegram.connect(); say(r); show(await telegram.settings()); toast(r.ok ? 'success' : 'error', r.ok ? 'Token saved and bot connected' : 'Token saved, but the bot could not be connected'); });
            }}><Tx>Save token and connect</Tx></Button>
            <Button disabled={!edit || busy || !s.token_set} data-testid="tg-connect" onClick={() => run(async () => { const r = await telegram.connect(); say(r); show(await telegram.settings()); })}><Tx>Connect again</Tx></Button>
            <Button disabled={!edit || busy || !s.token_set} data-testid="tg-test" onClick={() => run(async () => say(await telegram.test()))}><Tx>Test connection</Tx></Button>
            {check && <span role="status" data-testid="tg-check">{check}</span>}
          </div>
          {s.bot_username && <div className="muted"><Tx vars={{ bot: `@${s.bot_username}`, date: when(s.webhook_set_at) }}>{'Bot {bot} · connected {date}'}</Tx></div>}
        </section>

        <section className="col" style={{ gap: 8 }}>
          <h3><Tx>Admin group</Tx></h3>
          {s.group ? <div data-testid="tg-group"><Tx vars={{ name: s.group.name ?? 'Telegram' }}>{'Bound to {name}'}</Tx></div> : <div className="muted"><Tx>No group is bound yet.</Tx></div>}
          {s.group_left_at && !s.group && <Banner tone="warn"><Tx vars={{ date: when(s.group_left_at) }}>{'The bot was removed from the group on {date}. Bind a group again.'}</Tx></Banner>}
          {edit && <div><Button disabled={busy || !s.token_set} data-testid="tg-group-code" onClick={() => run(async () => { const c = await telegram.linkCode('group'); setCode({ kind: 'group', code: c.code }); })}><Tx>Make a group code</Tx></Button></div>}
          {code?.kind === 'group' && <Banner tone="info"><span data-testid="tg-group-banner"><Tx vars={{ cmd: `/bind ${code.code}` }}>{'Add the bot to your Telegram admin group, then send this message in the group within 10 minutes: {cmd}'}</Tx></span></Banner>}
        </section>

        <section className="col" style={{ gap: 8 }}>
          <h3><Tx>My Telegram</Tx></h3>
          <div className="muted"><Tx vars={{ name: profile?.display_name || profile?.email || '' }}>{'Signed in as {name}. Every Telegram account linked here can accept orders as this staff account.'}</Tx></div>
          {s.my_links.length ? <ul className="col" style={{ gap: 6, margin: 0, paddingLeft: 18 }} data-testid="tg-my-links">
            {s.my_links.map((l) => (
              <li key={l.tg_user_id} className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
                <Tx vars={{ name: l.display_name ?? 'Telegram' }}>{'Linked as {name}'}</Tx>
                <Button size="sm" disabled={busy} onClick={() => run(async () => { await telegram.unlink(l.tg_user_id); show(await telegram.settings()); toast('success', 'Unlinked'); })}><Tx>Unlink</Tx></Button>
              </li>
            ))}
          </ul> : <div className="muted"><Tx>Your Telegram is not linked: you cannot act on cards in Telegram yet.</Tx></div>}
          <div><Button disabled={busy} data-testid="tg-my-code" onClick={() => run(async () => { const c = await telegram.linkCode('staff'); setCode({ kind: 'staff', code: c.code }); })}><Tx>{s.my_links.length ? 'Add another Telegram account' : 'Link my Telegram'}</Tx></Button></div>
          {code?.kind === 'staff' && <Banner tone="info"><span data-testid="tg-my-banner"><Tx vars={{ code: code.code }}>{'Open a private chat with the bot and send it this code within 10 minutes: {code}'}</Tx>
            {myCodeLink && <> · <a href={myCodeLink} target="_blank" rel="noreferrer" data-testid="tg-my-link"><Tx>Open the bot in Telegram (sends the code for you)</Tx></a></>}</span></Banner>}
        </section>

        {edit && s.links && (
          <section className="col" style={{ gap: 8 }}>
            <h3><Tx>Linked staff</Tx></h3>
            {s.links.length === 0 ? <div className="muted"><Tx>Nobody has linked a Telegram account yet.</Tx></div> : (
              <ul className="col" style={{ gap: 6, margin: 0, paddingLeft: 18 }} data-testid="tg-links">
                {s.links.map((l) => (
                  <li key={l.tg_user_id} className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
                    <span>{l.name}</span>{l.tg_name && <span className="muted">({l.tg_name})</span>}
                    <Button size="sm" disabled={busy} onClick={() => run(async () => { await telegram.unlink(l.tg_user_id); show(await telegram.settings()); toast('success', 'Unlinked'); })}><Tx>Unlink</Tx></Button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}

        <section className="col" style={{ gap: 8 }}>
          <h3><Tx>Events</Tx></h3>
          {EVENTS.map((e) => <Check key={e.k} checked={!!events[e.k]} onChange={(v) => edit && setEvents({ ...events, [e.k]: v })}>{e.label}</Check>)}
          <div className="muted"><Tx>Quick approve and the reject reasons are the LINE settings above: one rule for both chats. Customers keep getting their messages on LINE.</Tx></div>
          <div><Button variant="primary" disabled={!edit || busy} data-testid="tg-save-events" onClick={() => run(async () => { show(await telegram.save({ events })); toast('success', 'Settings saved'); })}><Tx>Save settings</Tx></Button></div>
        </section>

        {/* the delivery log is in Activity log now (a history, not a setting) */}
        <section className="col" style={{ gap: 6, minWidth: 0 }} data-testid="tg-log-link">
          <h3><Tx>Delivery log</Tx></h3>
          <div className="muted"><Tx>The messages sent and their results are in Activity log.</Tx>{' '}<Link to="/activity?tab=deliveries&ch=telegram"><Tx>Open the delivery log</Tx></Link></div>
        </section>
      </div>
    </Card>
  );
}

/** The Telegram delivery log: every message queued, its result and the error; "Send again" for one that failed. Shown on Activity log →
 *  Notification deliveries (moved out of Settings: it is a history, not a setting). The server decides who may read it and who may send again. */
export function TelegramDeliveryLog() {
  const lang = useLang();
  const [filter, setFilter] = useState<'all' | 'failed'>('all');
  const [log, setLog] = useState<TgOutboxEntry[] | null>(null);
  const [notInstalled, setNotInstalled] = useState(false);
  const [busy, setBusy] = useState(false);
  const load = useCallback(async (f: 'all' | 'failed') => {
    try { setLog(await telegram.outbox(f)); } catch (e) { if (isTgMissing((e as Error).message)) setNotInstalled(true); setLog([]); }
  }, []);
  useEffect(() => { void load(filter); }, [filter, load]);
  const again = async (id: string) => {
    if (busy) return;
    setBusy(true);
    try { await telegram.resend(id); toast('success', 'Queued again'); await load(filter); } catch (e) { toast('error', tgErrorText(lang, e)); } finally { setBusy(false); }
  };
  if (notInstalled) return <Banner tone="warn"><Tx>The Telegram part of the database is not installed yet.</Tx></Banner>;
  return (
    <section className="col" style={{ gap: 8, minWidth: 0 }} data-testid="tg-log">
      <div className="row" style={{ gap: 10, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
        <Seg value={filter} onChange={setFilter} options={[{ v: 'all', label: 'All' }, { v: 'failed', label: 'Failed' }]} />
      </div>
      {log === null ? <div className="spinner" /> : log.length === 0 ? <div className="muted"><Tx>{filter === 'failed' ? 'Nothing has failed.' : 'Nothing has been sent yet.'}</Tx></div> : (
        <div style={{ overflowX: 'auto', maxWidth: '100%' }}>
          <table className="t">
            <thead><tr><th><Tx>Time</Tx></th><th><Tx>Event</Tx></th><th><Tx>Order</Tx></th><th><Tx>Status</Tx></th><th><Tx>Tries</Tx></th><th><Tx>Error</Tx></th><th /></tr></thead>
            <tbody>
              {log.map((o) => (
                <tr key={o.id}>
                  <td>{when(o.created_at)}</td>
                  <td><Tx>{EVENT_NAME[o.event] ?? o.event}</Tx>{o.target_type === 'user' ? <span className="muted"> · <Tx>private</Tx></span> : null}</td>
                  <td>{o.order_no ?? ''}</td>
                  <td><Badge tone={tone(o.status)}>{t(lang, o.status)}</Badge></td>
                  <td>{o.attempts}</td>
                  <td style={{ overflowWrap: 'anywhere', maxWidth: 320 }}>{o.last_error ?? ''}</td>
                  <td>{['failed', 'dead', 'skipped'].includes(o.status) && (
                    <Button size="sm" disabled={busy} onClick={() => void again(o.id)}><Tx>Send again</Tx></Button>
                  )}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
