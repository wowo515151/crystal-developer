import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { stripTypeScriptTypes } from 'node:module';

// Fixed first-party routes. Request paths never become filesystem paths.
const modules = [
  "apps/headless/src/project-session.ts",
  "literature-pipeline/adopted-pin.json",
  "literature-pipeline/facts.json",
  "literature-pipeline/sources.json",
  "packages/contracts/src/json.ts",
  "packages/core/src/composition.ts",
  "packages/core/src/formula.ts",
  "packages/core/src/material-flow.ts",
  "packages/core/src/process.ts",
  "packages/core/src/properties.ts",
  "packages/core/src/rational.ts",
  "packages/core/src/reaction-matrix.ts",
  "packages/core/src/reaction.ts",
  "packages/core/src/species.ts",
  "packages/core/src/structures.ts",
  "packages/data/src/catalogue.ts",
  "packages/data/src/literature-reference.ts",
  "packages/data/src/pack.ts",
  "packages/data/src/planning-reference-audit.ts",
  "packages/data/src/property-reference.ts",
  "packages/data/src/reference-extension.ts",
  "packages/data/src/shared-material-study.ts",
  "packages/economics/src/decimal.ts",
  "packages/economics/src/evaluate.ts",
  "packages/economics/src/replan.ts",
  "packages/economics/src/scenario.ts",
  "packages/planner/src/index.ts",
  "packages/planner/src/search.ts",
  "packages/projects/src/owned-project-contracts.ts",
  "packages/projects/src/store.ts",
  "recipe-pipeline/semantic-review.ts",
  "reference-pipeline/adopted-pins.json",
  "reference-pipeline/facts.json",
  "reference-pipeline/planning-assumptions.json",
  "apps/headless/src/shared-material-study-session.ts",
  "packages/projects/src/native-indexeddb.ts",
  "tests/native-catalogue/browser-probe.mjs"
];
const packs = [
  "apps/web/public/data-packs/index.json",
  "apps/web/public/data-packs/packs/real_v1-219006b53c2f7b748c840adb4fac417f4d003e109f66b36c704f396514a21955/manifest.json",
  "apps/web/public/data-packs/packs/real_v1-219006b53c2f7b748c840adb4fac417f4d003e109f66b36c704f396514a21955/compositions/compositions_000_ee73941431856fe4.json",
  "apps/web/public/data-packs/packs/real_v1-219006b53c2f7b748c840adb4fac417f4d003e109f66b36c704f396514a21955/compositions/literature_9372468ea2c73fcd.json",
  "apps/web/public/data-packs/packs/real_v1-219006b53c2f7b748c840adb4fac417f4d003e109f66b36c704f396514a21955/compositions/reference_9ef973f9ccdf8fef.json",
  "apps/web/public/data-packs/packs/real_v1-219006b53c2f7b748c840adb4fac417f4d003e109f66b36c704f396514a21955/index/index_000_5de9ff715fa83dea.json",
  "apps/web/public/data-packs/packs/real_v1-219006b53c2f7b748c840adb4fac417f4d003e109f66b36c704f396514a21955/index/reference_845be0244aeb321c.json",
  "apps/web/public/data-packs/packs/real_v1-219006b53c2f7b748c840adb4fac417f4d003e109f66b36c704f396514a21955/phases/literature_700b213397d14821.json",
  "apps/web/public/data-packs/packs/real_v1-219006b53c2f7b748c840adb4fac417f4d003e109f66b36c704f396514a21955/phases/phases_000_e948275631624d21.json",
  "apps/web/public/data-packs/packs/real_v1-219006b53c2f7b748c840adb4fac417f4d003e109f66b36c704f396514a21955/phases/reference_277fab0b1ce7d2ce.json",
  "apps/web/public/data-packs/packs/real_v1-219006b53c2f7b748c840adb4fac417f4d003e109f66b36c704f396514a21955/properties/literature_a25c4a12672b43b1.json",
  "apps/web/public/data-packs/packs/real_v1-219006b53c2f7b748c840adb4fac417f4d003e109f66b36c704f396514a21955/properties/properties_000_d22f24d1ea5c2287.json",
  "apps/web/public/data-packs/packs/real_v1-219006b53c2f7b748c840adb4fac417f4d003e109f66b36c704f396514a21955/properties/reference_b55f27c273624357.json",
  "apps/web/public/data-packs/packs/real_v1-219006b53c2f7b748c840adb4fac417f4d003e109f66b36c704f396514a21955/recipes/literature_01b250db5b435b5a.json",
  "apps/web/public/data-packs/packs/real_v1-219006b53c2f7b748c840adb4fac417f4d003e109f66b36c704f396514a21955/recipes/recipes_000_b9c51cd5822bb3d2.json",
  "apps/web/public/data-packs/packs/real_v1-219006b53c2f7b748c840adb4fac417f4d003e109f66b36c704f396514a21955/specimens/literature_e32f36d62c6df23d.json",
  "apps/web/public/data-packs/packs/real_v1-219006b53c2f7b748c840adb4fac417f4d003e109f66b36c704f396514a21955/structures/structures_000_bb9b5e88b383c3fc.json",
  "apps/web/public/data-packs/packs/synthetic_v1-1220224a2421b2b5497d5d02812d8cdd4f235893a213514749d78d51ecff180b/manifest.json",
  "apps/web/public/data-packs/packs/synthetic_v1-1220224a2421b2b5497d5d02812d8cdd4f235893a213514749d78d51ecff180b/compositions/compositions_000_f4a74373245bd203.json",
  "apps/web/public/data-packs/packs/synthetic_v1-1220224a2421b2b5497d5d02812d8cdd4f235893a213514749d78d51ecff180b/index/index_000_9d71c3fb6917668b.json",
  "apps/web/public/data-packs/packs/synthetic_v1-1220224a2421b2b5497d5d02812d8cdd4f235893a213514749d78d51ecff180b/phases/phases_000_861b9e520594ce7e.json",
  "apps/web/public/data-packs/packs/synthetic_v1-1220224a2421b2b5497d5d02812d8cdd4f235893a213514749d78d51ecff180b/properties/properties_000_a9a742ea46cdcf55.json",
  "apps/web/public/data-packs/packs/synthetic_v1-1220224a2421b2b5497d5d02812d8cdd4f235893a213514749d78d51ecff180b/recipes/recipes_000_d0f97ed00bcc432b.json",
  "apps/web/public/data-packs/packs/synthetic_v1-1220224a2421b2b5497d5d02812d8cdd4f235893a213514749d78d51ecff180b/specimens/specimens_000_d1c9dcd210b0c627.json"
];
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const routes = new Map(), sourceHashes = {}, servedHashes = {}, packHashes = {};
for (const path of modules) {
  const source = readFileSync(new URL('../' + path, import.meta.url));
  const served = path.endsWith('.ts') ? stripTypeScriptTypes(source.toString('utf8'), { mode: 'strip' }) : source;
  sourceHashes[path] = hash(source); servedHashes[path] = hash(served);
  routes.set('/' + path, [path.endsWith('.json') ? 'application/json' : 'text/javascript; charset=utf-8', served]);
}
for (const path of packs) {
  const source = readFileSync(new URL('../' + path, import.meta.url));
  packHashes[path] = hash(source);
  routes.set('/crystal-developer/data-packs/' + path.slice('apps/web/public/data-packs/'.length), ['application/json', source]);
}
const database = 'crystal-project-test-catalogue-' + randomUUID();
routes.set('/probe-config.mjs', ['text/javascript; charset=utf-8',
  'export const config = ' + JSON.stringify({ database, sourceHashes, servedHashes, packHashes }) + ';']);
routes.set('/', ['text/html; charset=utf-8', `<!doctype html>
<html lang="en"><meta charset="utf-8"><title>Native catalogue study check</title>
<body><h1>Native catalogue study check</h1>
<p>Prepare, reload, reopen the source-bound study, then delete the isolated test database.</p>
<button id="prepare">Prepare</button> <button id="reload">Reload</button>
<button id="reopen">Reopen</button> <button id="cleanup">Delete test database</button>
<pre id="result" aria-live="polite">Ready</pre>
<script type="module" src="/tests/native-catalogue/browser-probe.mjs"></script></body></html>`]);
const server = createServer((request, response) => {
  const route = request.method === 'GET' ? routes.get(new URL(request.url ?? '/', 'http://127.0.0.1').pathname) : undefined;
  response.writeHead(route ? 200 : 404, { 'Content-Type': route?.[0] ?? 'text/plain; charset=utf-8',
    'Cache-Control': 'no-store', 'Content-Security-Policy': "default-src 'none'; script-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'",
    'X-Content-Type-Options': 'nosniff' });
  response.end(route?.[1] ?? 'Not found');
});
server.listen(0, '127.0.0.1', () => {
  console.log('Native catalogue study test: http://127.0.0.1:' + server.address().port + '/');
  console.log('Isolated database: ' + database);
});
