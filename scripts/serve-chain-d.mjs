import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import { createStaticModuleHandler } from './local-static-host.mjs';
export const chainDContentSecurityPolicy = "default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self' https://pubchem.ncbi.nlm.nih.gov; object-src 'none'; base-uri 'none'; frame-ancestors 'none'";
export const chainDStaticFiles = Object.freeze([
  'apps/web/chain-d/capture-source.mjs',
  'apps/web/chain-d/entry.mjs',
  'apps/web/chain-d/index.html',
  'apps/web/chain-d/style.css',
  'apps/web/chain-d/view.mjs',
  'apps/web/owned-workbench/pubchem-lookup.mjs',
  'apps/web/project-feedback.mjs',
  'packages/data/src/pubchem-lookup.mjs',
  'dataviewer/clients/http.mjs',
  'dataviewer/clients/pubchem.mjs',
  'dataviewer/clients/pubchem-pacing.mjs',
  'dataviewer/clients/provider-pacing.mjs',
  'dataviewer/clients/query.mjs',
  'dataviewer/solvers/adapter-contract.mjs',
  'dataviewer/solvers/adapters/first-party-gnm-contract.mjs',
  'dataviewer/solvers/adapters/first-party-gnm-core.mjs',
  'dataviewer/solvers/adapters/first-party-pair-distance-histogram-contract.mjs',
  'dataviewer/solvers/adapters/first-party-pair-distance-histogram-core.mjs',
  'dataviewer/solvers/adapters/first-party-symmetric-eigen.mjs',
  'dataviewer/solvers/adapters/molstar-view-contract.mjs',
  'packages/chains/src/chain-a-data.ts',
  'packages/chains/src/chain-a-result-cache.ts',
  'packages/chains/src/chain-a-study.ts',
  'packages/chains/src/chain-a.ts',
  'packages/chains/src/chain-d-acquired.ts',
  'packages/chains/src/chain-d-controller.ts',
  'packages/chains/src/chain-d.ts',
  'packages/chains/src/chain-executor.ts',
  'packages/chains/src/chain-outcome.ts',
  'packages/chains/src/sha256.ts',
  'packages/contracts/src/json.ts',
  'packages/imports/src/json.ts',
  'packages/projects/src/owned-project-contracts.ts',
  'packages/projects/src/research-package.ts',
  'packages/projects/src/store.ts',
  'packages/runner/src/scheduler.ts',
]);
export function createChainDServer() {
  return createServer(createStaticModuleHandler(chainDStaticFiles, 'apps/web/chain-d/index.html', chainDContentSecurityPolicy));
}
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const port = Number(process.argv[2] ?? 0);
  if (!Number.isSafeInteger(port) || port < 0 || port > 65535) throw new RangeError('Invalid port');
  const server = createChainDServer();
  server.listen(port, '127.0.0.1', () => console.log('Chain D http://127.0.0.1:' + server.address().port + '/'));
}
