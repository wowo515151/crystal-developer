import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import { createStaticModuleHandler } from './local-static-host.mjs';
export const chainEStaticFiles = Object.freeze([
  'apps/web/chain-e/index.html', 'apps/web/chain-e/entry.mjs', 'apps/web/chain-e/view.mjs', 'apps/web/chain-e/style.css',
  'packages/chains/src/chain-e-controller.ts', 'packages/chains/src/chain-e.ts', 'packages/chains/src/chain-executor.ts',
  'packages/chains/src/sha256.ts', 'packages/chains/src/chain-outcome.ts', 'packages/contracts/src/json.ts', 'packages/imports/src/json.ts',
  'packages/data/src/external-periodic-structure.ts',
  'packages/runner/src/scheduler.ts', 'packages/projects/src/owned-project-contracts.ts', 'packages/projects/src/store.ts',
  'dataviewer/crystal/lattice.mjs', 'dataviewer/crystal/record-geometry.mjs',
  'dataviewer/solvers/adapters/first-party-cell-reciprocal-plane-core.mjs',
  'dataviewer/solvers/adapters/first-party-cell-reciprocal-plane-contract.mjs'
]);
export function createChainEServer() {
  return createServer(createStaticModuleHandler(chainEStaticFiles, 'apps/web/chain-e/index.html'));
}
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const port = Number(process.argv[2] ?? 0);
  if (!Number.isSafeInteger(port) || port < 0 || port > 65535) throw new RangeError('Invalid port');
  const server = createChainEServer();
  server.listen(port, '127.0.0.1', () => console.log('Chain E http://127.0.0.1:' + server.address().port + '/'));
}
