// M13: what the back office shows when the working data saved in this browser cannot be opened, or when a change could not be saved.
import { useState } from 'react';
import { DatabaseZap, RotateCw, TriangleAlert } from 'lucide-react';
import { retrySave, useLang, useStore } from '../domain/store';
import { t } from '../lib/i18n';
import { Button } from './kit';

/** Shown instead of the page: no work may be typed into a copy that would not be kept, and the saved data stays exactly as it is. */
export function LocalDbBlocked() {
  const lang = useLang();
  const block = useStore((s) => s.localDb.blocked);
  if (!block) return null;
  const newer = block.reason === 'newer';
  return (
    <div className="card" role="alert" data-testid="local-db-blocked" style={{ maxWidth: 680, margin: '40px auto', padding: 24 }}>
      <div className="row" style={{ gap: 12, alignItems: 'flex-start' }}>
        <DatabaseZap size={28} style={{ color: 'var(--crit)', flex: 'none' }} aria-hidden />
        <div className="col" style={{ gap: 10 }}>
          <h2 style={{ margin: 0, fontSize: 18 }}>{newer ? t(lang, 'This computer holds data saved by a newer version of the app') : t(lang, 'The data saved on this computer could not be opened')}</h2>
          <div><b>{t(lang, 'Nothing was changed: your data is still on this computer.')}</b> {t(lang, 'The back office is stopped so that no work is typed into a copy that would not be kept.')}</div>
          {newer
            ? <div>{t(lang, 'Press Try again to load the newest version of the app.')}</div>
            : <ul style={{ margin: 0, paddingLeft: 18 }}>
                <li>{t(lang, 'Press Try again.')}</li>
                <li>{t(lang, 'If it keeps happening: close the other back-office tabs, restart the browser, then try again.')}</li>
                <li>{t(lang, 'Do not clear the browser data or site data: that would delete the saved data. Call the person who looks after the system.')}</li>
              </ul>}
          <div className="muted" style={{ fontSize: 12 }}>{t(lang, 'Technical detail')}: {block.detail}</div>
          <div><Button variant="primary" onClick={() => window.location.reload()}><RotateCw size={15} />{' '}{t(lang, 'Try again')}</Button></div>
        </div>
      </div>
    </div>
  );
}

/** Stays on screen from a failed save until a save works; "Try again" saves everything on screen now. */
export function LocalDbSaveWarning() {
  const lang = useLang();
  const failed = useStore((s) => s.localDb.saveFailed);
  const [busy, setBusy] = useState(false);
  if (!failed) return null;
  return (
    <div className="banner bad mb16" role="alert" data-testid="local-db-save-failed" style={{ position: 'sticky', top: 8, zIndex: 30 }}>
      <TriangleAlert size={17} aria-hidden />
      <div className="grow">
        <b>{t(lang, 'The last change was NOT saved on this computer.')}</b> {t(lang, 'It is still on the screen, but it will be lost if this page is closed or reloaded. Press Try again. If saving keeps failing, the disk may be full: free some space, then export a backup from Settings.')}
        <div style={{ fontSize: 12, opacity: 0.85, marginTop: 2 }}>{t(lang, 'Technical detail')}: {failed.detail}</div>
      </div>
      <Button size="sm" loading={busy} onClick={async () => { setBusy(true); try { await retrySave(); } finally { setBusy(false); } }}>{t(lang, 'Try again')}</Button>
    </div>
  );
}
