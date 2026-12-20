import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import { createStaticModuleHandler } from './local-static-host.mjs';

/** Fixed first-party source routes for the standalone synthetic screening view. */
export const syntheticSLMEStaticFiles = Object.freeze([
  'apps/web/chain-slme/index.html', 'apps/web/chain-slme/entry.mjs', 'apps/web/chain-slme/view.mjs',
  'apps/web/owned-workbench/workbench.css',
  'packages/chains/src/chain-slme-controller.ts', 'packages/chains/src/chain-slme.ts',
  'packages/chains/src/chain-executor.ts', 'packages/chains/src/chain-outcome.ts', 'packages/chains/src/sha256.ts',
  'packages/contracts/src/json.ts', 'packages/imports/src/json.ts', 'packages/runner/src/scheduler.ts',
  'packages/solar/src/illumination.ts', 'packages/solar/src/referenced-slme.ts', 'packages/solar/src/thermal-tail.ts',
  'packages/spectra/src/constants.ts', 'packages/spectra/src/series.ts'
]);
export function createSyntheticSLMEServer() {
  const handle = createStaticModuleHandler(syntheticSLMEStaticFiles);
  return createServer((request, response) => {
    if (request.method === 'GET' && request.url === '/') {
      response.writeHead(302, { Location:'/apps/web/chain-slme/index.html', 'Cache-Control':'no-store' });
      response.end(); return;
    }
    void handle(request, response);
  });
}
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const port = Number(process.argv[2] ?? 0);
  if (!Number.isSafeInteger(port) || port < 0 || port > 65535) throw new RangeError('Invalid port.');
  const server = createSyntheticSLMEServer();
  server.listen(port, '127.0.0.1', () => console.log('Synthetic SLME http://127.0.0.1:' + server.address().port + '/'));
}
