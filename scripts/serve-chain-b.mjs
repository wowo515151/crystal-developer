import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { createStaticModuleHandler } from './local-static-host.mjs';
import { chainDStaticFiles, chainDContentSecurityPolicy } from './serve-chain-d.mjs';

// The default standalone host serves first-party inspection only. A deployment
// must separately provision the fixed, verified B worker and OCL assets to run.
export const chainBStaticFiles = Object.freeze([...new Set([...chainDStaticFiles,
  'apps/web/chain-b/entry.mjs', 'apps/web/chain-b/index.html', 'apps/web/chain-b/view.mjs',
  'apps/web/chain-b/issued.mjs', 'packages/chains/src/chain-b-replay.ts',
  'dataviewer/solvers/adapters/chain-b-captured-browser-host.mjs',
  'dataviewer/solvers/adapters/openchemlib-ensemble-core.mjs',
  'dataviewer/solvers/adapters/rdkit-descriptors-contract.mjs',
  'packages/chains/src/chain-b-study.ts', 'packages/chains/src/chain-b-captured-source.ts',
  'packages/chains/src/ocl-neighbour-preparation.ts',
])]);
export function createChainBServer() {
  return createServer(createStaticModuleHandler(chainBStaticFiles, 'apps/web/chain-b/index.html', chainDContentSecurityPolicy));
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const port = Number(process.argv[2] ?? 0);
  if (!Number.isSafeInteger(port) || port < 0 || port > 65535) throw new RangeError('Invalid port');
  const server = createChainBServer();
  server.listen(port, '127.0.0.1', () => console.log('Chain B http://127.0.0.1:' + server.address().port + '/'));
}
