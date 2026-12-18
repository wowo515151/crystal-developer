import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { stripTypeScriptTypes } from 'node:module';

// Fixed first-party routes. Request paths never become filesystem paths.
const modules = [
  'packages/projects/src/owned-project-contracts.ts', 'packages/projects/src/store.ts',
  'packages/projects/src/native-indexeddb.ts', 'packages/contracts/src/json.ts',
  'packages/economics/src/decimal.ts', 'packages/economics/src/scenario.ts',
  'packages/data/src/pack.ts', 'packages/data/src/mgo-process-reference.ts',
  'apps/headless/src/project-session.ts', 'apps/headless/src/mgo-eia-reference-save.ts',
  'tests/cost-provenance/case.mjs', 'tests/cost-provenance/browser-probe.mjs',
];
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const routes = new Map(), sourceHashes = {}, servedHashes = {};
for (const path of modules) {
  const source = readFileSync(new URL('../' + path, import.meta.url));
  const javascript = path.endsWith('.ts') ? stripTypeScriptTypes(source.toString('utf8'), { mode: 'strip' }) : source;
  sourceHashes[path] = hash(source); servedHashes[path] = hash(javascript);
  routes.set('/' + path, ['text/javascript; charset=utf-8', javascript]);
}
const database = 'crystal-project-test-cost-' + randomUUID();
routes.set('/probe-config.mjs', ['text/javascript; charset=utf-8',
  'export const config = ' + JSON.stringify({ database, sourceHashes, servedHashes }) + ';']);
routes.set('/', ['text/html; charset=utf-8', `<!doctype html>
<html lang="en"><meta charset="utf-8"><title>Cost provenance check</title>
<body><h1>Cost provenance check</h1>
<p>Prepare, reload, reopen, then delete the isolated test database.</p>
<button id="prepare">Prepare</button> <button id="reload">Reload</button>
<button id="reopen">Reopen</button> <button id="cleanup">Delete test database</button>
<pre id="result" aria-live="polite">Ready</pre>
<script type="module" src="/tests/cost-provenance/browser-probe.mjs"></script></body></html>`]);
const server = createServer((request, response) => {
  const route = request.method === 'GET' ? routes.get(new URL(request.url ?? '/', 'http://127.0.0.1').pathname) : undefined;
  response.writeHead(route ? 200 : 404, { 'Content-Type': route?.[0] ?? 'text/plain; charset=utf-8',
    'Cache-Control': 'no-store', 'Content-Security-Policy': "default-src 'none'; script-src 'self'; connect-src 'none'; base-uri 'none'; frame-ancestors 'none'",
    'X-Content-Type-Options': 'nosniff' });
  response.end(route?.[1] ?? 'Not found');
});
server.listen(0, '127.0.0.1', () => {
  console.log('Cost provenance test: http://127.0.0.1:' + server.address().port + '/');
  console.log('Isolated database: ' + database);
});
