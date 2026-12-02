// Back office > Get Reward (the page lives in rewards/GetRewardAdmin.tsx). The demo build has no online shop behind it.
import { DEMO_SEED } from '../domain/demo';
import { Banner, PageHead, Tx } from '../ui/kit';
import GetRewardAdmin from '../rewards/GetRewardAdmin';

export default function GetReward() {
  if (DEMO_SEED) return <><PageHead title="Get Reward" /><Banner tone="info"><Tx>Get Reward runs on the online shop server; the demo build has none.</Tx></Banner></>;
  return <GetRewardAdmin />;
}
