import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { stripTypeScriptTypes } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';
const root = fileURLToPath(new URL('../', import.meta.url));
const files = [
  'apps/web/chain-campaign/index.html', 'apps/web/chain-campaign/entry.mjs', 'apps/web/chain-campaign/style.css',
  'packages/chains/src/chain-campaign-controller.ts', 'packages/chains/src/chain-campaign.ts',
  'packages/chains/src/chain-campaign-project.ts', 'packages/chains/src/chain-a.ts', 'packages/chains/src/chain-executor.ts',
  'packages/chains/src/sha256.ts', 'packages/contracts/src/json.ts', 'packages/imports/src/json.ts',
  'packages/runner/src/scheduler.ts', 'packages/projects/src/owned-project-contracts.ts', 'packages/projects/src/store.ts',
  'dataviewer/solvers/adapter-contract.mjs', 'dataviewer/solvers/adapters/molstar-view-contract.mjs',
  'dataviewer/solvers/adapters/first-party-pair-distance-histogram-core.mjs',
  'dataviewer/solvers/adapters/first-party-pair-distance-histogram-contract.mjs'
];
const routes = new Map(files.map(file => ['/' + file, file]));
routes.set('/', 'apps/web/chain-campaign/index.html');
const types = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.ts': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8' };
export function createCampaignServer() {
  return createServer(async (request, response) => {
    const file = routes.get(request.url ?? '');
    if (request.method !== 'GET' || !file) { response.writeHead(404); response.end(); return; }
    try {
      let body = await readFile(path.join(root, file), 'utf8');
      const ext = path.extname(file);
      if (ext === '.ts') body = stripTypeScriptTypes(body, { mode: 'strip' });
      response.writeHead(200, { 'Content-Type': types[ext], 'Cache-Control': 'no-store',
        'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'",
        'X-Content-Type-Options': 'nosniff' });
      response.end(body);
    } catch { response.writeHead(500); response.end(); }
  });
}
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const port = Number(process.argv[2] ?? 0);
  if (!Number.isSafeInteger(port) || port < 0 || port > 65535) throw new RangeError('Invalid port');
  const server = createCampaignServer();
  server.listen(port, '127.0.0.1', () => console.log('Campaign http://127.0.0.1:' + server.address().port + '/'));
}
