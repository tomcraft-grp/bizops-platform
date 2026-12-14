// The password of an e-mail member (members who sign in with LINE have none). `forced` = staff set a temporary password (customer-admin Edge Function):
// nothing else opens until the customer chose a new one. The change happens right after signing in with the temporary password, so the project's
// "re-authenticate before a password change" rule is met; an older session gets a plain "sign in again" message.
import { FormEvent, useState } from 'react';
import { useAuth } from '../auth/AuthProvider';
import { supabase } from '../lib/supabase';
import { Banner, Button, Field, Input } from '../ui/kit';
import { useT } from './i18n';

export function ChangePassword({ forced, onDone }: { forced?: boolean; onDone?: () => void }) {
  const t = useT();
  const { profile } = useAuth();
  const [pw, setPw] = useState('');
  const [again, setAgain] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setErr(null); setDone(false);
    const email = (profile?.email ?? '').toLowerCase();
    if (pw.length < 8 || pw.length > 72) return setErr(t('en.err.password'));
    if (pw.toLowerCase() === email || pw.toLowerCase() === email.split('@')[0]) return setErr(t('en.err.password_like_email'));
    if (pw !== again) return setErr(t('pw.mismatch'));
    setBusy(true);
    try {
      const { error } = await supabase.auth.updateUser({ password: pw });
      if (error) return setErr(t(/reauth|recent|nonce/i.test(error.message) ? 'pw.reauth' : 'pw.failed'));
      await supabase.rpc('shop_password_changed').then(() => undefined, () => undefined);      // an old database has no such function: nothing to clear
      setPw(''); setAgain(''); setDone(true);
      onDone?.();
    } finally { setBusy(false); }
  };

  return (
    <form onSubmit={submit} className="col gap-12" noValidate>
      {forced && <h2>{t('pw.title')}</h2>}
      {forced && <Banner tone="info">{t('pw.forced')}</Banner>}
      {err && <Banner tone="bad">{err}</Banner>}
      {done && !forced && <Banner tone="good">{t('pw.done')}</Banner>}
      <Field label={t('pw.new')} hint={t('en.pwRule')}><Input aria-label={t('pw.new')} type="password" value={pw} onChange={(e) => setPw(e.target.value)} autoComplete="new-password" maxLength={72} /></Field>
      <Field label={t('pw.confirm')}><Input aria-label={t('pw.confirm')} type="password" value={again} onChange={(e) => setAgain(e.target.value)} autoComplete="new-password" maxLength={72} /></Field>
      <div className="muted" style={{ fontSize: 13 }}>{t('en.pwNote')}</div>
      <Button type="submit" variant="primary" className="block" loading={busy} disabled={busy}>{t('pw.save')}</Button>
    </form>
  );
}
