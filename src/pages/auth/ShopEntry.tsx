// The customer entry page (#/shop, docs/multichannel.md). Every link a customer gets (LINE, Facebook, Messenger, Instagram, a website) opens here when they are
// not signed in: Continue with LINE (the existing LIFF sign-in), or sign in / create an account with e-mail + password. Signed in = straight to the app.
// The staff sign-in (#/login) is a different page and does not change.
import { FormEvent, useEffect, useRef, useState } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import { useAuth } from '../../auth/AuthProvider';
import { AuthLayout } from '../../ui/Brand';
import { Banner, Button, Card, Field, Input, Tabs } from '../../ui/kit';
import { BRAND } from '../../brand';
import { useT } from '../../shop/i18n';   // Thai unless the customer chose English
import { signInCustomer, signUpCustomer, type SigninError, type SignupError } from '../../lib/customerAuth';
import { currentEntry, inAppBrowser, visitorKey } from '../../lib/channel';
import { supabase } from '../../lib/supabase';

type Mode = 'signin' | 'signup';

/** One landing per visit, before anyone signs in (no person in it): the channel report counts them. Errors are ignored (an old database has no such function). */
function noteLanding() {
  const { visit } = currentEntry();
  if (!visit) return;
  try { if (sessionStorage.getItem('tc.landing') === visit.at) return; sessionStorage.setItem('tc.landing', visit.at); } catch { /* count it anyway */ }
  void supabase.rpc('shop_note_landing', { p_visitor: visitorKey(), p_source: visit.source, p_campaign: visit.campaign, p_referrer: visit.referrer, p_landing: visit.landing })
    .then(() => undefined, () => undefined);
}

export default function ShopEntry() {
  const t = useT();
  const nav = useNavigate();
  const { session, loading } = useAuth();
  const [mode, setMode] = useState<Mode>('signin');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [show, setShow] = useState(false);
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [forgot, setForgot] = useState(false);
  const [copied, setCopied] = useState(false);
  const noted = useRef(false);

  useEffect(() => {
    if (!noted.current) { noted.current = true; noteLanding(); }
  }, []);

  if (loading) return <div className="auth-shell"><div className="spinner" /></div>;
  if (session) return <Navigate to="/app" replace />;

  const signupErr = (c: SignupError) => t(`en.err.${c}` as Parameters<typeof t>[0]);
  const signinErr = (c: SigninError) => t(`en.err.${c}` as Parameters<typeof t>[0]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setErr(null); setBusy(true);
    try {
      if (mode === 'signin') {
        const r = await signInCustomer(email, password);
        if (r.error) return setErr(signinErr(r.error));
        nav('/app', { replace: true });
      } else {
        const r = await signUpCustomer({ name, email, phone, password, consent });
        if (!r.ok) {
          if (r.code === 'exists') { setMode('signin'); setPassword(''); }
          return setErr(signupErr(r.code));
        }
        nav('/app', { replace: true });
      }
    } finally { setBusy(false); }
  };

  const copyLink = async () => {
    try { await navigator.clipboard.writeText(window.location.href); setCopied(true); } catch { /* the menu of the app still works */ }
  };

  return (
    <AuthLayout>
      <Card title={t('en.title')} sub={BRAND.name} className="auth-card shop-entry">
        <div className="col gap-12">
          <div className="muted" style={{ fontSize: 13 }}>{t('en.sub')}</div>
          {inAppBrowser() && (
            <Banner tone="warn">
              <div className="col gap-6">
                <b>{t('en.inApp')}</b>
                <span style={{ fontSize: 13 }}>{t('en.inAppHow')}</span>
                <Button type="button" size="sm" onClick={copyLink}>{copied ? t('en.copied') : t('en.copy')}</Button>
              </div>
            </Banner>
          )}
          <Button type="button" className="block line-btn" onClick={() => nav('/liff')}>{t('en.line')}</Button>
          <div className="muted center" style={{ fontSize: 12 }}>{t('en.or')}</div>
          <Tabs<Mode> value={mode} onChange={(m) => { setMode(m); setErr(null); }} label={t('en.tabs')}
            tabs={[{ v: 'signin', label: t('en.signin') }, { v: 'signup', label: t('en.signup') }]} />
          {err && <Banner tone="bad">{err}</Banner>}
          <form onSubmit={submit} className="col gap-12" noValidate>
            {mode === 'signup' && (
              <Field label={t('en.name')}><Input id="en-name" aria-label={t('en.name')} value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" maxLength={100} /></Field>
            )}
            <Field label={t('en.email')}><Input aria-label={t('en.email')} value={email} onChange={(e) => setEmail(e.target.value)} type="email" inputMode="email" autoComplete="email" maxLength={254} /></Field>
            {mode === 'signup' && (
              <Field label={t('en.phone')} hint={t('en.phoneHint')}>
                <Input aria-label={t('en.phone')} value={phone} onChange={(e) => setPhone(e.target.value)} type="tel" inputMode="numeric" autoComplete="tel" placeholder="08xxxxxxxx" maxLength={12} />
              </Field>
            )}
            <div className="row gap-6" style={{ alignItems: 'flex-end' }}>
              <div style={{ flex: 1 }}>
                <Field label={t('en.password')} hint={mode === 'signup' ? t('en.pwRule') : undefined}>
                  <Input aria-label={t('en.password')} value={password} onChange={(e) => setPassword(e.target.value)} type={show ? 'text' : 'password'}
                    autoComplete={mode === 'signup' ? 'new-password' : 'current-password'} maxLength={72} />
                </Field>
              </div>
              {/* outside the field's label: the button must not be read as "password" */}
              <Button type="button" variant="ghost" size="sm" onClick={() => setShow((s) => !s)} aria-pressed={show} style={{ marginBottom: mode === 'signup' ? 22 : 2 }}>{show ? t('en.hide') : t('en.show')}</Button>
            </div>
            {mode === 'signup' && <div className="muted" style={{ fontSize: 13 }}>{t('en.pwNote')}</div>}
            {mode === 'signup' && (
              <label className="row gap-6" style={{ alignItems: 'flex-start', fontSize: 13 }}>
                <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} style={{ marginTop: 3 }} />
                <span>{t('en.consent')}</span>
              </label>
            )}
            <Button type="submit" variant="primary" className="block" loading={busy} disabled={busy}>{mode === 'signin' ? t('en.signin') : t('en.create')}</Button>
            <div className="muted center" style={{ fontSize: 12 }}>{t('en.remember')}</div>
          </form>
          {mode === 'signin' && (
            <div className="col gap-6">
              <Button type="button" variant="ghost" size="sm" onClick={() => setForgot((f) => !f)} aria-expanded={forgot}>{t('en.forgot')}</Button>
              {forgot && <Banner tone="info">{t('en.forgotText')}</Banner>}
            </div>
          )}
        </div>
      </Card>
    </AuthLayout>
  );
}
