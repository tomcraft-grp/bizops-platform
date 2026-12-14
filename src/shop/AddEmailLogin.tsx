// A LINE member adds an e-mail + password to the SAME account (round 2, docs/multichannel.md), so they can also sign in from a web browser, Facebook or
// Instagram and keep one account, one set of points. Shown on the Account tab of a LINE member whose account has no e-mail sign-in yet.
import { FormEvent, useState } from 'react';
import { addEmailLogin, type AddLoginError } from '../lib/customerAuth';
import { Banner, Button, Field, Input } from '../ui/kit';
import { useT } from './i18n';

const MESSAGE = {
  email: 'en.err.email', password: 'en.err.password', password_like_email: 'en.err.password_like_email',
  exists: 'al.exists', has_login: 'al.has_login', too_many: 'en.err.too_many', unavailable: 'al.unavailable', failed: 'en.err.failed',
} as const satisfies Record<AddLoginError, string>;

export function AddEmailLogin({ onDone }: { onDone: (email: string) => void }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [email, setEmail] = useState('');
  const [pw, setPw] = useState('');
  const [again, setAgain] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setErr(null);
    if (pw.length < 8 || pw.length > 72) return setErr(t('en.err.password'));
    if (pw !== again) return setErr(t('pw.mismatch'));
    setBusy(true);
    try {
      const r = await addEmailLogin(email, pw);
      if (!r.ok) return setErr(t(MESSAGE[r.code]));
      setPw(''); setAgain('');
      onDone(r.email);
    } finally { setBusy(false); }
  };

  return (
    <div className="sp-panel col gap-12" data-testid="add-email-login">
      <h2>{t('al.title')}</h2>
      <div className="muted">{t('al.text')}</div>
      <Button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open}>{t('al.open')}</Button>
      {open && (
        <form onSubmit={submit} className="col gap-12" noValidate>
          {err && <Banner tone="bad">{err}</Banner>}
          <Field label={t('en.email')}><Input aria-label={t('en.email')} type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" maxLength={254} /></Field>
          <Field label={t('en.password')} hint={t('en.pwRule')}><Input aria-label={t('en.password')} type="password" value={pw} onChange={(e) => setPw(e.target.value)} autoComplete="new-password" maxLength={72} /></Field>
          <Field label={t('al.confirm')}><Input aria-label={t('al.confirm')} type="password" value={again} onChange={(e) => setAgain(e.target.value)} autoComplete="new-password" maxLength={72} /></Field>
          <div className="muted" style={{ fontSize: 13 }}>{t('en.pwNote')}</div>
          <Button type="submit" variant="primary" className="block" loading={busy} disabled={busy}>{t('al.save')}</Button>
        </form>
      )}
    </div>
  );
}
