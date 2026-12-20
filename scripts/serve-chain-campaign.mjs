import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import { createStaticModuleHandler } from './local-static-host.mjs';
export const campaignStaticFiles = Object.freeze([
  'apps/web/chain-campaign/index.html', 'apps/web/chain-campaign/entry.mjs', 'apps/web/chain-campaign/style.css',
  'apps/web/chain-campaign/view.mjs', 'packages/chains/src/chain-a-result-cache.ts',
  'packages/chains/src/chain-campaign-controller.ts', 'packages/chains/src/chain-campaign.ts',
  'packages/chains/src/chain-campaign-project.ts', 'packages/chains/src/chain-a.ts', 'packages/chains/src/chain-executor.ts',
  'packages/chains/src/sha256.ts', 'packages/contracts/src/json.ts', 'packages/imports/src/json.ts',
  'packages/runner/src/scheduler.ts', 'packages/projects/src/owned-project-contracts.ts', 'packages/projects/src/store.ts',
  'dataviewer/solvers/adapter-contract.mjs', 'dataviewer/solvers/adapters/molstar-view-contract.mjs',
  'dataviewer/solvers/adapters/first-party-pair-distance-histogram-core.mjs',
  'dataviewer/solvers/adapters/first-party-pair-distance-histogram-contract.mjs'
]);
export function createCampaignServer() {
  return createServer(createStaticModuleHandler(campaignStaticFiles, 'apps/web/chain-campaign/index.html'));
}
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const port = Number(process.argv[2] ?? 0);
  if (!Number.isSafeInteger(port) || port < 0 || port > 65535) throw new RangeError('Invalid port');
  const server = createCampaignServer();
  server.listen(port, '127.0.0.1', () => console.log('Campaign http://127.0.0.1:' + server.address().port + '/'));
}
