import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { stripTypeScriptTypes } from 'node:module';
import { generateNativeContracts } from './generate-contracts-native.mjs';

// Fixed reviewed routes only. Request paths never become filesystem paths.
const modules = [
  'packages/contracts/src/json.ts', 'packages/imports/src/json.ts',
  'packages/projects/src/research-package.ts', 'packages/artifacts/src/store.ts',
  'packages/artifacts/src/indexeddb.ts', 'apps/headless/src/import-package-archive.ts',
  'tests/research-archive/browser-probe.mjs'
];
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const routes = new Map(), sourceHashes = {}, servedHashes = {};
for (const path of modules) {
  const source = readFileSync(new URL('../' + path, import.meta.url));
  const served = path.endsWith('.ts') ? stripTypeScriptTypes(source.toString('utf8'), { mode: 'strip' }) : source;
  sourceHashes[path] = sha(source); servedHashes[path] = sha(served);
  routes.set('/' + path, ['text/javascript; charset=utf-8', served]);
}
const generated = generateNativeContracts()['packages/contracts/generated/validators.mjs'];
servedHashes['packages/contracts/generated/validators.mjs'] = sha(generated);
routes.set('/packages/contracts/generated/validators.mjs', ['text/javascript; charset=utf-8', generated]);
const database = 'crystal-test-research-archive-' + randomUUID();
routes.set('/probe-config.mjs', ['text/javascript; charset=utf-8',
  'export const config = ' + JSON.stringify({ database, sourceHashes, servedHashes }) + ';']);
routes.set('/', ['text/html; charset=utf-8', `<!doctype html><html lang="en"><meta charset="utf-8">
<title>Research archive persistence check</title><body><h1>Research archive persistence check</h1>
<p>Prepare, reload, then verify for persistence. Concurrent checks use another fresh synthetic database.</p>
<button id="prepare">Prepare</button> <button id="reload">Reload</button> <button id="verify">Verify</button>
<button id="concurrent">Check concurrent archive writes</button>
<pre id="result" aria-live="polite">Ready</pre>
<script type="module" src="/tests/research-archive/browser-probe.mjs"></script></body></html>`]);
const server = createServer((request, response) => {
  const route = request.method === 'GET' ? routes.get(new URL(request.url ?? '/', 'http://127.0.0.1').pathname) : undefined;
  response.writeHead(route ? 200 : 404, { 'Content-Type': route?.[0] ?? 'text/plain; charset=utf-8',
    'Cache-Control': 'no-store', 'Content-Security-Policy': "default-src 'none'; script-src 'self'; connect-src 'none'; base-uri 'none'; frame-ancestors 'none'",
    'X-Content-Type-Options': 'nosniff' });
  response.end(route?.[1] ?? 'Not found');
});
server.listen(0, '127.0.0.1', () => {
  console.log('Research archive test: http://127.0.0.1:' + server.address().port + '/');
  console.log('Isolated database prefix: ' + database);
  console.log(JSON.stringify({ sourceHashes, servedHashes }));
});
