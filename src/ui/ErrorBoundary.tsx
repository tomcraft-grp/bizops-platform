// A screen that breaks while drawing must not take the whole app with it. Before this, one unknown value (2026-12-02: a bank movement type
// the bank book page did not know) turned the entire app into a white page. Now:
//   * scope "page" (around each back-office page, inside the shell): only the page shows the problem; the menu, the top bar and the Feedback
//     button keep working, and moving to another page (resetKey) clears it;
//   * scope "app" (around everything): the last line of defence for screens outside the shell (customer app, sign-in): a full-page message
//     with Reload.
// The message is in the person's language, with a short error code to give to the developer. Nothing is sent anywhere; the error is
// written to the browser console. A local save already made is never touched.
import { Component, type ErrorInfo, type ReactNode } from 'react';
import { AlertTriangle, RefreshCw, Home } from 'lucide-react';
import { useLang } from '../domain/store';

interface Props { children: ReactNode; scope: 'page' | 'app'; resetKey?: string }
interface State { error: Error | null; code: string }

/** A short code for the error (time + 4 letters): enough to find it in the console of the device and to quote it in a feedback. */
export function errorCode(now = new Date(), rnd = Math.random): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `E${p(now.getMonth() + 1)}${p(now.getDate())}-${p(now.getHours())}${p(now.getMinutes())}-${Math.floor(rnd() * 36 ** 4).toString(36).toUpperCase().padStart(4, '0')}`;
}

export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null, code: '' };
  static getDerivedStateFromError(error: Error): Partial<State> { return { error, code: errorCode() }; }
  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error(`[${this.state.code || 'E'}] screen error (${this.props.scope})`, error, info.componentStack);
  }
  componentDidUpdate(prev: Props) {
    if (this.state.error && prev.resetKey !== this.props.resetKey) this.setState({ error: null, code: '' });   // another page: start clean
  }
  render() {
    if (!this.state.error) return this.props.children;
    return <Fallback scope={this.props.scope} code={this.state.code} message={this.state.error.message} retry={() => this.setState({ error: null, code: '' })} />;
  }
}

function Fallback({ scope, code, message, retry }: { scope: 'page' | 'app'; code: string; message: string; retry: () => void }) {
  const lang = useLang();
  const T = (en: string, th: string) => (lang === 'th' ? th : en);
  const body = (
    <div className="eb-box" role="alert" data-testid="screen-error">
      <AlertTriangle size={28} />
      <h2>{scope === 'page' ? T('This page ran into a problem', 'หน้านี้เกิดข้อผิดพลาด') : T('The app ran into a problem', 'แอปเกิดข้อผิดพลาด')}</h2>
      <p className="muted">{scope === 'page'
        ? T('The rest of the app still works: use the menu, or try this page again. What you already saved is safe.', 'ส่วนอื่นของแอปยังใช้งานได้ตามปกติ เลือกเมนูอื่น หรือลองเปิดหน้านี้ใหม่ ข้อมูลที่บันทึกไว้แล้วไม่หายไป')
        : T('Reload to continue. What you already saved is safe.', 'กรุณาโหลดหน้าใหม่เพื่อใช้งานต่อ ข้อมูลที่บันทึกไว้แล้วไม่หายไป')}</p>
      <div className="row gap-8 eb-actions">
        {scope === 'page' && <button type="button" className="btn primary" onClick={retry}><RefreshCw size={15} /> {T('Try again', 'ลองใหม่')}</button>}
        {scope === 'page'
          ? <a className="btn" href="#/"><Home size={15} /> {T('Dashboard', 'กลับหน้าหลัก')}</a>
          : <button type="button" className="btn primary" onClick={() => window.location.reload()}><RefreshCw size={15} /> {T('Reload', 'โหลดหน้าใหม่')}</button>}
      </div>
      <p className="muted eb-code">{T('If it happens again, send this code with a feedback:', 'ถ้ายังเกิดซ้ำ ส่งรหัสนี้ผ่านปุ่ม Feedback:')} <b className="mono" data-testid="screen-error-code">{code}</b></p>
      <details className="eb-details"><summary>{T('Technical detail', 'รายละเอียดทางเทคนิค')}</summary><pre>{message}</pre></details>
    </div>
  );
  return scope === 'app' ? <div className="splash">{body}</div> : body;
}
