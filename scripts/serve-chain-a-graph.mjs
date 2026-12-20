import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import { createStaticModuleHandler } from './local-static-host.mjs';

// Fixed first-party routes for the standalone graph view.
export const graphStaticFiles = Object.freeze([
  'apps/web/chain-a-graph/index.html', 'apps/web/chain-a-graph/entry.mjs', 'apps/web/chain-a-graph/view.mjs',
  'apps/web/chain-campaign/style.css', 'packages/chains/src/chain-a-graph-controller.ts',
  'packages/chains/src/chain-a-graph.ts', 'packages/chains/src/chain-a-result-cache.ts',
  'packages/chains/src/chain-a.ts', 'packages/chains/src/chain-executor.ts', 'packages/chains/src/chain-outcome.ts',
  'packages/chains/src/sha256.ts', 'packages/contracts/src/json.ts', 'packages/imports/src/json.ts',
  'packages/runner/src/scheduler.ts', 'dataviewer/solvers/adapter-contract.mjs',
  'packages/runner/src/browser-histogram-host.mjs',
  'dataviewer/solvers/adapters/molstar-view-contract.mjs',
  'dataviewer/solvers/adapters/first-party-pair-distance-histogram-adapter.mjs',
  'dataviewer/solvers/adapters/first-party-pair-distance-histogram-pool.mjs',
  'dataviewer/solvers/adapters/first-party-pair-distance-histogram-validation.mjs',
  'dataviewer/solvers/adapters/first-party-pair-distance-histogram-worker.mjs',
  'dataviewer/solvers/adapters/first-party-pair-distance-histogram-core.mjs',
  'dataviewer/solvers/adapters/first-party-pair-distance-histogram-contract.mjs'
]);
export function createChainAGraphServer() {
  return createServer(createStaticModuleHandler(graphStaticFiles, 'apps/web/chain-a-graph/index.html'));
}
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const port = Number(process.argv[2] ?? 0);
  if (!Number.isSafeInteger(port) || port < 0 || port > 65535) throw new RangeError('Invalid port');
  const server = createChainAGraphServer();
  server.listen(port, '127.0.0.1', () => console.log('Typed graph http://127.0.0.1:' + server.address().port + '/'));
}
