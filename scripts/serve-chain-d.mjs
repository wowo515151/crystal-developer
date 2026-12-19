import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import { createStaticModuleHandler } from './local-static-host.mjs';
export const chainDStaticFiles = Object.freeze([
  'apps/web/chain-d/index.html','apps/web/chain-d/entry.mjs','apps/web/chain-d/view.mjs','apps/web/chain-d/style.css',
  'packages/chains/src/chain-d-controller.ts','packages/chains/src/chain-d.ts','packages/chains/src/chain-executor.ts',
  'packages/chains/src/sha256.ts','packages/contracts/src/json.ts','packages/imports/src/json.ts',
  'packages/runner/src/scheduler.ts','packages/projects/src/owned-project-contracts.ts','packages/projects/src/store.ts',
  'dataviewer/solvers/adapters/first-party-gnm-core.mjs','dataviewer/solvers/adapters/first-party-gnm-contract.mjs',
  'dataviewer/solvers/adapters/first-party-symmetric-eigen.mjs'
]);
export function createChainDServer() {
  return createServer(createStaticModuleHandler(chainDStaticFiles, 'apps/web/chain-d/index.html'));
}
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const port = Number(process.argv[2] ?? 0);
  if (!Number.isSafeInteger(port) || port < 0 || port > 65535) throw new RangeError('Invalid port');
  const server = createChainDServer();
  server.listen(port, '127.0.0.1', () => console.log('Chain D http://127.0.0.1:' + server.address().port + '/'));
}
