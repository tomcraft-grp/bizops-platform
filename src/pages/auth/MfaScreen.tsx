// Two-step sign-in for SUPER_ADMIN (docs/mfa.md). Shown instead of any page while the server refuses the session for want of the code
// (AuthProvider.mfa). 'enroll' = first time: scan the QR (or type the key) into Google / Microsoft Authenticator, then the first code.
// 'verify' = the app is set up: type its current 6-digit code. The code is checked by Supabase Auth; once accepted the session is aal2,
// AuthProvider reloads the profile and the page the person asked for opens.
import { FormEvent, useEffect, useRef, useState } from 'react';
import { supabase } from '../../lib/supabase';
import { useAuth } from '../../auth/AuthProvider';
import { cleanCode, qrImageSrc } from '../../auth/mfa';
import { Banner, Button, Card, Field, Input } from '../../ui/kit';
import { AuthLayout } from '../../ui/Brand';
import { BRAND } from '../../brand';

interface Setup { factorId: string; qr: string; secret: string }

export default function MfaScreen({ mode }: { mode: 'enroll' | 'verify' }) {
  const { signOut } = useAuth();
  const [setup, setSetup] = useState<Setup | null>(null);
  const [factorId, setFactorId] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const started = useRef(false);                       // React dev mode runs effects twice: one set-up, not two

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void (async () => {
      const { data, error } = await supabase.auth.mfa.listFactors();
      if (error) { setErr('โหลดข้อมูลการยืนยันตัวตนไม่ได้ กรุณาโหลดหน้าใหม่'); return; }
      if (mode === 'verify') {
        const f = data.totp[0];
        if (f) setFactorId(f.id); else setErr('ไม่พบแอปยืนยันตัวตนที่ตั้งไว้ กรุณาโหลดหน้าใหม่');
        return;
      }
      // a set-up left half-way (QR shown, page closed before the code) is removed first, so the new one is the only one
      for (const f of data.all) if (f.status === 'unverified') await supabase.auth.mfa.unenroll({ factorId: f.id });
      const { data: e, error: ee } = await supabase.auth.mfa.enroll({ factorType: 'totp', friendlyName: `Authenticator ${new Date().toISOString().slice(0, 10)}`, issuer: BRAND.name });
      if (ee || !e) { setErr('เริ่มตั้งค่าไม่ได้ กรุณาโหลดหน้าใหม่ แล้วลองอีกครั้ง'); return; }
      setSetup({ factorId: e.id, qr: qrImageSrc(e.totp.qr_code), secret: e.totp.secret });
      setFactorId(e.id);
    })();
  }, [mode]);

  const submit = async (ev: FormEvent) => {
    ev.preventDefault();
    if (busy || !factorId) return;
    const c = cleanCode(code);
    if (c.length !== 6) { setErr('กรุณาใส่รหัสให้ครบ 6 หลัก'); return; }
    setBusy(true); setErr(null);
    const { error } = await supabase.auth.mfa.challengeAndVerify({ factorId, code: c });
    setBusy(false);
    if (error) { setCode(''); setErr('รหัสไม่ถูกต้อง หรือหมดเวลาแล้ว กรุณาใส่รหัสล่าสุดจากแอปอีกครั้ง'); }
    // accepted: supabase-js keeps the new session and AuthProvider opens the page
  };

  const enroll = mode === 'enroll';
  return (
    <AuthLayout>
      <div data-testid="mfa-screen">
        <Card title={enroll ? 'ตั้งค่ายืนยันตัวตน 2 ขั้น' : 'ยืนยันตัวตน 2 ขั้น'} sub={enroll ? 'Set up two-step sign-in' : 'Two-step sign-in'} className="auth-card">
          <form onSubmit={submit} className="col gap-12">
            {enroll ? (
              <>
                <p style={{ margin: 0 }}>บัญชี SUPER_ADMIN ต้องใช้รหัส 6 หลักจากแอปบนมือถือทุกครั้งที่เข้าระบบ ตั้งค่าครั้งเดียว:</p>
                <ol style={{ margin: 0, paddingLeft: 20 }} className="col gap-6">
                  <li>ติดตั้งแอป <b>Google Authenticator</b> หรือ <b>Microsoft Authenticator</b> บนมือถือ (ฟรี)</li>
                  <li>
                    ในแอป กด + แล้วสแกน QR นี้
                    {setup ? (
                      <div className="col gap-6" style={{ alignItems: 'center', marginTop: 8 }}>
                        <img src={setup.qr} alt="QR สำหรับแอป Authenticator" width={180} height={180} style={{ background: '#fff', padding: 8, borderRadius: 8 }} />
                        <div className="muted" style={{ fontSize: 13 }}>สแกนไม่ได้? พิมพ์รหัสนี้ในแอปแทน:</div>
                        <code data-testid="mfa-secret" style={{ fontSize: 15, letterSpacing: 1, wordBreak: 'break-all' }}>{setup.secret}</code>
                      </div>
                    ) : !err && <div className="spinner" role="status" aria-label="กำลังโหลด" />}
                  </li>
                  <li>ใส่รหัส 6 หลักที่แอปแสดง แล้วกดยืนยัน</li>
                </ol>
              </>
            ) : (
              <p style={{ margin: 0 }}>เปิดแอป Authenticator บนมือถือ แล้วใส่รหัส 6 หลักของ {BRAND.name} (รหัสเปลี่ยนทุก 30 วินาที)</p>
            )}
            {err && <div role="alert"><Banner tone="bad">{err}</Banner></div>}
            <Field label="รหัส 6 หลัก">
              <Input inputMode="numeric" autoComplete="one-time-code" autoFocus={!enroll} maxLength={7} placeholder="123456" value={code}
                onChange={(e) => setCode(e.target.value.replace(/[^\d ]/g, '').slice(0, 7))} style={{ fontSize: 20, letterSpacing: 4, textAlign: 'center' }} />
            </Field>
            <Button type="submit" variant="primary" className="block" loading={busy} disabled={busy || !factorId}>ยืนยัน</Button>
            <Button type="button" variant="ghost" className="block" onClick={() => void signOut()}>ออกจากระบบ</Button>
          </form>
        </Card>
      </div>
    </AuthLayout>
  );
}
