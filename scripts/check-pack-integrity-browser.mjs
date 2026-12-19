import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { stripTypeScriptTypes } from 'node:module';
import { canonicalPackJson } from '../packages/data/src/pack.ts';
import { generateNativeContracts } from './generate-contracts-native.mjs';

const modules = ['packages/contracts/src/json.ts', 'packages/data/src/pack.ts', 'packages/data/src/cache.ts',
  'packages/artifacts/src/store.ts', 'packages/artifacts/src/indexeddb.ts', 'tests/data-packs/browser-integrity-probe.mjs'];
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const routes = new Map(), sourceHashes = {}, servedHashes = {};
for (const path of modules) {
  const raw = readFileSync(new URL('../' + path, import.meta.url));
  const served = path.endsWith('.ts') ? stripTypeScriptTypes(raw.toString('utf8'), { mode: 'strip' }) : raw;
  sourceHashes[path] = sha(raw); servedHashes[path] = sha(served);
  routes.set('/' + path, ['text/javascript; charset=utf-8', served]);
}
const validators = generateNativeContracts()['packages/contracts/generated/validators.mjs'];
servedHashes['packages/contracts/generated/validators.mjs'] = sha(validators);
routes.set('/packages/contracts/generated/validators.mjs', ['text/javascript; charset=utf-8', validators]);
const encode = value => Buffer.from(canonicalPackJson(value));
const available = encode([{ id: 'synthetic:row', value: 7 }]);
const missing = encode([{ id: 'synthetic:missing', value: 9 }]);
const manifest = encode({ schema: 1, id: 'pack:synthetic', version: '1', label: 'Synthetic browser fixture',
  content: 'synthetic', recordSchema: 'fixture:1', sources: [{ id: 'source:fixture', version: '1',
    sha256: sha(available), url: 'https://example.org/fixtures', license: 'MIT',
    licenseURL: 'https://example.org/license', attribution: 'Hand-authored synthetic fixture' }],
  chemicalSystems: [], coverage: ['Synthetic only'], limitations: ['No scientific measurements'], planningDomains: [],
  shards: [ ['shard:available', 'available.json', available], ['shard:missing', 'missing.json', missing] ].map(([id, path, bytes]) =>
    ({ id, path, sha256: sha(bytes), bytes: bytes.length, compressedBytes: null, records: 1,
      kind: 'index', elements: [], propertyIds: [], sourceIds: ['source:fixture'] })) });
routes.set('/pack/manifest.json', ['application/json', manifest]);
routes.set('/pack/available.json', ['application/json', available]);
const database = 'crystal-test-pack-integrity-' + randomUUID();
routes.set('/', ['text/html; charset=utf-8', `<!doctype html><html lang="en"><meta charset="utf-8">
<title>Pack integrity check</title><body><h1>Pack integrity check</h1>
<button id="check">Check isolated pack cache</button><pre id="result" aria-live="polite">Ready</pre>
<script type="module" src="/tests/data-packs/browser-integrity-probe.mjs"></script></body></html>`]);
const server = createServer((request, response) => {
  const route = request.method === 'GET' ? routes.get(new URL(request.url ?? '/', 'http://127.0.0.1').pathname) : undefined;
  response.writeHead(route ? 200 : 404, { 'Content-Type': route?.[0] ?? 'text/plain; charset=utf-8',
    'Cache-Control': 'no-store', 'Content-Security-Policy': "default-src 'none'; script-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'",
    'X-Content-Type-Options': 'nosniff' });
  response.end(route?.[1] ?? 'Not found');
});
server.listen(0, '127.0.0.1', () => {
  const baseURL = 'http://127.0.0.1:' + server.address().port + '/pack/';
  const pointer = { baseURL, manifestPath: 'manifest.json', manifestSHA256: sha(manifest), id: 'pack:synthetic', version: '1' };
  routes.set('/probe-config.mjs', ['text/javascript; charset=utf-8',
    'export const config = ' + JSON.stringify({ database, pointer, sourceHashes, servedHashes }) + ';']);
  console.log('Pack integrity test: http://127.0.0.1:' + server.address().port + '/');
  console.log('Isolated database: ' + database);
  console.log(JSON.stringify({ sourceHashes, servedHashes, pointer }));
});
