// Activity log (บันทึกกิจกรรม): who did what, and when. A place to LOOK, never to configure: the histories that used to sit inside Settings and
// Team & access live here. All activity: every history the server keeps, the same on every computer (phase 2, activity/ServerActivity.tsx);
// the LINE / Telegram delivery logs (moved from Settings) and the audit trail kept by this computer (moved from Team & access). Each tab keeps the permission it had where it came from, so nobody sees more than before; the server still checks every read.
import { useSearchParams } from 'react-router-dom';
import { Card, PageHead, Seg, Tabs, useHas, Tx } from '../ui/kit';
import { LineDeliveryLog } from '../pages/LineSettings';
import { TelegramDeliveryLog } from '../pages/TelegramSettings';
import { DeviceAuditLog } from '../pages/Admin';
import ServerActivity from './ServerActivity';

type Tab = 'all' | 'deliveries' | 'device';
type Channel = 'line' | 'telegram';

export default function ActivityPage() {
  const canDeliveries = useHas('settings:view');     // where the delivery logs were (Settings)
  const canDevice = useHas('team:view');             // where the device audit log was (Team & access)
  const [sp, setSp] = useSearchParams();
  const tabs = [
    ...(canDevice ? [{ v: 'all' as Tab, label: 'All activity' }] : []),          // the server lets only ADMIN / SUPER_ADMIN read it, the people with team:view
    ...(canDeliveries ? [{ v: 'deliveries' as Tab, label: 'Notification deliveries' }] : []),
    ...(canDevice ? [{ v: 'device' as Tab, label: 'On this computer' }] : []),
  ];
  const want = sp.get('tab') as Tab | null;
  const tab: Tab | undefined = tabs.find((x) => x.v === want)?.v ?? tabs[0]?.v;
  const ch: Channel = sp.get('ch') === 'telegram' ? 'telegram' : 'line';
  const go = (next: { tab?: Tab; ch?: Channel }) => setSp({ tab: next.tab ?? tab ?? 'device', ...(((next.tab ?? tab) === 'deliveries') ? { ch: next.ch ?? ch } : {}) });

  return (
    <div data-testid="activity-page">
      <PageHead title="Activity log" desc="Who did what, and when: a history to check. Nothing here changes how the system works; settings are on the Settings page." />
      {tabs.length > 1 && <Tabs value={tab!} onChange={(v) => go({ tab: v })} tabs={tabs} label="Activity log" />}
      {tab === 'all' && (
        <Card title="All activity" sub="Orders, payments, expenses, product data and prices, settings, sign-ins, rewards and feedback: who did it and when, with the old and new value of every change.">
          <ServerActivity />
        </Card>
      )}
      {tab === 'deliveries' && (
        <Card title="Notification deliveries" sub="Every message the system sent to LINE or Telegram, its result and the error when it failed. A failed message can be sent again."
          actions={<Seg label="Channel" value={ch} onChange={(v) => go({ tab: 'deliveries', ch: v })} options={[{ v: 'line', label: 'LINE' }, { v: 'telegram', label: 'Telegram' }]} />}>
          {ch === 'line' ? <LineDeliveryLog key="line" /> : <TelegramDeliveryLog key="telegram" />}
        </Card>
      )}
      {tab === 'device' && (
        <>
          <p className="muted mb16" style={{ maxWidth: 760 }}><Tx>Sensitive actions done on this computer: voids, reversals, manual journals, resets and permission changes. Each computer keeps its own list.</Tx></p>
          <DeviceAuditLog />
        </>
      )}
    </div>
  );
}
