import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { stripTypeScriptTypes } from 'node:module';

// Serve only these reviewed first-party modules. No request path is used as a file path.
const modules = [
  'apps/headless/src/campaign-ledger.ts',
  'apps/headless/src/project-session.ts',
  'packages/projects/src/store.ts',
  'packages/projects/src/owned-project-contracts.ts',
  'packages/projects/src/native-indexeddb.ts',
  'packages/contracts/src/json.ts',
];
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const routes = new Map(), sourceHashes = {}, servedHashes = {};
for (const path of modules) {
  const source = readFileSync(new URL('../' + path, import.meta.url));
  const javascript = stripTypeScriptTypes(source.toString('utf8'), { mode: 'strip' });
  sourceHashes[path] = hash(source);
  servedHashes[path] = hash(javascript);
  routes.set('/' + path, ['text/javascript; charset=utf-8', javascript]);
}
const probe = 'tests/campaign-ledger/browser-probe.mjs';
const probeSource = readFileSync(new URL('../' + probe, import.meta.url));
sourceHashes[probe] = servedHashes[probe] = hash(probeSource);
routes.set('/' + probe, ['text/javascript; charset=utf-8', probeSource]);
const database = 'crystal-project-test-campaign-' + randomUUID();
routes.set('/probe-config.mjs', ['text/javascript; charset=utf-8',
  'export const config = ' + JSON.stringify({ database, sourceHashes, servedHashes }) + ';']);
routes.set('/', ['text/html; charset=utf-8', `<!doctype html>
<html lang="en"><meta charset="utf-8"><title>Campaign ledger persistence check</title>
<body><h1>Campaign ledger persistence check</h1>
<p>Use Prepare, Reload, Reopen, then Delete test database.</p>
<button id="prepare">Prepare</button> <button id="reload">Reload</button>
<button id="reopen">Reopen</button> <button id="cleanup">Delete test database</button>
<pre id="result" aria-live="polite">Ready</pre>
<script type="module" src="/tests/campaign-ledger/browser-probe.mjs"></script></body></html>`]);

const server = createServer((request, response) => {
  const route = request.method === 'GET' ? routes.get(new URL(request.url ?? '/', 'http://127.0.0.1').pathname) : undefined;
  response.writeHead(route ? 200 : 404, {
    'Content-Type': route?.[0] ?? 'text/plain; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Security-Policy': "default-src 'none'; script-src 'self'; connect-src 'none'; base-uri 'none'; frame-ancestors 'none'",
    'X-Content-Type-Options': 'nosniff',
  });
  response.end(route?.[1] ?? 'Not found');
});
server.listen(0, '127.0.0.1', () => {
  const address = server.address();
  console.log('Campaign ledger test: http://127.0.0.1:' + address.port + '/');
  console.log('Isolated database: ' + database);
});
