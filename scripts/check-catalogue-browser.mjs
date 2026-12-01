import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { spawnSync } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { assertHostedEnvironment } from './acquisition.mjs';
import { assertNoRootExtensions } from './bootstrap-policy.mjs';
import { staticInventory, browserErrorMetadata } from './hosted-browser.mjs';

const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const base = '/crystal-developer/', localOrigin = 'http://127.0.0.1:4189';
const pagesURL = process.env.CATALOGUE_PAGES_URL || undefined;
const report = { schema: 1, tasks: ['CD-041', 'CD-042'], kind: 'published-numeric-catalogue-browser-query-cache', state: 'running',
  sourceRepository: process.env.GITHUB_REPOSITORY, sourceCommit: process.env.GITHUB_SHA, sourceRef: process.env.GITHUB_REF,
  workflowRunId: process.env.GITHUB_RUN_ID, workflowRunAttempt: process.env.GITHUB_RUN_ATTEMPT, startedAt: new Date().toISOString(), engines: [],
  limitations: ['Positive requests use actual public numeric JSON and native/generated validators; injected negative paths are labeled separately.',
    'Warm means actual IndexedDB catalogue-cache reuse across page reload, not an HTTP cache benchmark or a physical device measurement.',
    'Actual Pages mode injects the reviewed hosted-built native probe through automation into a fresh context; it tests deployed data/IndexedDB at that origin, not public R0/R1 application wiring or script-loading CSP. No CSP/header relaxation is used.'] };
const save = () => { const text = JSON.stringify(report, null, 2) + '\n'; assert.ok(Buffer.byteLength(text) <= 4 * 1024 * 1024); mkdirSync('catalogue-browser-evidence', { recursive: true }); writeFileSync('catalogue-browser-evidence/report.json', text); };
const summarize = result => ({ mode: result.mode, actualOrigin: result.actualOrigin, publishedSourceCommit: result.publishedSourceCommit, pointers: result.pointers,
  requests: result.requests, cache: result.cache, injected: result.injected, injection: result.injection,
  synthetic: { coverage: result.synthetic.description.coverage, chemicalSystems: result.synthetic.description.manifest.chemicalSystems,
    specimens: result.synthetic.specimens, structures: result.synthetic.structures, studies: result.synthetic.studies,
    matches: result.synthetic.matches.map(row => ({ id: row.id, subject: row.subject, phaseId: row.phaseId, compositionId: row.compositionId, zt: row.properties.zt,
      observationIds: row.properties.observationIds, inputHash: row.inputHash, catalogHash: row.catalogHash })),
    unknownCount: result.synthetic.unknown.length, unknownSubjectKinds: [...new Set(result.synthetic.unknown.map(row => row.subject.kind))], queryCoverage: result.synthetic.queryCoverage },
  real: { coverage: result.real.description.coverage, structures: result.real.structures, recipes: result.real.recipes,
    matchCount: result.real.matches.length, unknownCount: result.real.unknown.length, unknownOrigins: [...new Set(result.real.unknown.map(row => row.provenance.origin))], queryCoverage: result.real.queryCoverage } });

let stage = 'hosted-guards', server;
try {
  assertHostedEnvironment(); assertNoRootExtensions(process.cwd()); save();
  assert.equal(process.version, 'v24.22.3');
  if (pagesURL) assert.equal(pagesURL, 'https://wowo515151.github.io/crystal-developer/', 'fixed actual Pages target only');
  const engines = (process.env.CATALOGUE_BROWSER_ENGINES ?? 'chromium').split(',');
  assert.ok(engines.length > 0 && engines.length <= 3 && new Set(engines).size === engines.length && engines.every(name => ['chromium', 'firefox', 'webkit'].includes(name)));
  report.requestedEngines = engines; report.unmeasuredEngines = ['chromium', 'firefox', 'webkit'].filter(name => !engines.includes(name));
  const configBytes = readFileSync('packages/data/published-packs.json'), publicIndex = readFileSync('apps/web/public/data-packs/index.json');
  assert.equal(sha(configBytes), sha(publicIndex), 'native pointer configuration must bind exact served index bytes');
  const published = JSON.parse(configBytes); report.publishedIndex = { sha256: sha(configBytes), sourceCommit: published.sourceCommit, packs: published.packs };
  stage = 'strict-semantics';
  const { default: ts } = await import('typescript'); assert.equal(ts.version, '5.9.3');
  const roots = ['data-packs-fixture/main.ts', 'data-packs-fixture/pages-entry.ts'];
  const program = ts.createProgram(roots, { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler,
    strict: true, noEmit: true, skipLibCheck: false, allowImportingTsExtensions: true, resolveJsonModule: true, allowSyntheticDefaultImports: true,
    lib: ['lib.es2022.d.ts', 'lib.dom.d.ts'], types: [] });
  const diagnostics = ts.getPreEmitDiagnostics(program);
  report.typeDiagnosticCount = diagnostics.length;
  report.typeDiagnosticsTruncated = diagnostics.length > 64;
  report.typeDiagnostics = diagnostics.slice(0, 64).map(item => {
    const relative = item.file ? path.relative(process.cwd(), item.file.fileName).replaceAll('\\', '/') : undefined;
    const file = relative && !relative.startsWith('/') && relative.split('/').every(part => /^[A-Za-z0-9_@.+-]+$/.test(part) && part !== '.' && part !== '..') ? relative : undefined;
    const position = item.file && item.start !== undefined ? item.file.getLineAndCharacterOfPosition(item.start) : undefined;
    return { code: item.code, ...(file ? { file } : {}), ...(position ? { line: position.line + 1, column: position.character + 1 } : {}) };
  }); save(); assert.deepEqual(report.typeDiagnostics, []);
  stage = 'build';
  const { build } = await import('vite');
  await build({ configFile: path.resolve(pagesURL ? 'data-packs-fixture/pages.config.mjs' : 'data-packs-fixture/vite.config.mjs') });
  const dist = path.resolve(pagesURL ? '.catalogue-pages-probe' : '.data-packs-dist');
  report.assets = staticInventory(dist); save();
  const probeBytes = pagesURL ? readFileSync(path.join(dist, 'catalogue-probe.js')) : null;
  if (probeBytes) { assert.ok(probeBytes.length <= 8 * 1024 * 1024); report.injectedProbe = { sha256: sha(probeBytes), bytes: probeBytes.length, source: 'reviewed first-party hosted build only; executable bundle is not an evidence artifact' }; }
  stage = 'browser-provision';
  const provision = spawnSync(process.execPath, ['node_modules/playwright/cli.js', 'install', '--with-deps', ...engines], { stdio: 'inherit', timeout: 600000 });
  report.provision = { status: provision.status }; save(); assert.equal(provision.status, 0);
  if (!pagesURL) {
    const mime = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json', '.css': 'text/css' };
    server = createServer((request, response) => {
      try {
        const url = new URL(request.url, localOrigin); assert.ok(url.pathname.startsWith(base));
        const relative = decodeURIComponent(url.pathname.slice(base.length)) || 'index.html';
        assert.ok(relative.split('/').every(part => part && part !== '.' && part !== '..') && !relative.includes('\\'));
        const filename = path.resolve(dist, relative); assert.ok(filename.startsWith(dist + path.sep));
        if (!existsSync(filename)) { response.writeHead(404); response.end(); return; }
        const stat = lstatSync(filename); assert.ok(stat.isFile() && !stat.isSymbolicLink() && stat.nlink === 1);
        response.writeHead(200, { 'Content-Type': mime[path.extname(filename)] ?? 'application/octet-stream', 'Cache-Control': 'no-store' }); response.end(readFileSync(filename));
      } catch { response.writeHead(400); response.end(); }
    });
    await new Promise(resolve => server.listen(4189, '127.0.0.1', resolve));
  }
  const playwright = await import('@playwright/test');
  for (const name of engines) {
    stage = name + ':launch';
    const browser = await playwright[name].launch({ headless: true });
    const observation = { engine: name, version: browser.version(), mode: pagesURL ? 'actual-pages-injected-native-probe' : 'hosted-loopback-published-asset-fixture',
      target: pagesURL ? pagesURL + '?mode=headless' : localOrigin + base, phases: [], dataResponses: [], pageErrors: [] };
    report.engines.push(observation); save();
    try {
      const context = await browser.newContext(), page = await context.newPage(); page.setDefaultTimeout(60000);
      let positive = true;
      page.on('pageerror', error => { if (observation.pageErrors.length < 64) observation.pageErrors.push({ phase: stage, ...browserErrorMetadata(error, 'page') }); });
      page.on('response', response => {
        if (response.url().includes('/data-packs/')) observation.dataResponses.push({ url: response.url(), status: response.status(),
          type: response.headers()['content-type'] ?? null, encoding: response.headers()['content-encoding'] ?? null,
          cacheControl: response.headers()['cache-control'] ?? null, etag: response.headers()['etag'] ?? null, positive });
      });
      const boot = async () => {
        if (probeBytes) await page.evaluate(probeBytes.toString('utf8'));
        await page.waitForFunction(() => Boolean(window.catalogueBrowserProbe?.ready));
      };
      stage = name + ':navigate'; const documentResponse = await page.goto(observation.target, { waitUntil: 'domcontentloaded' });
      assert.ok(documentResponse && documentResponse.status() === 200);
      const documentHeaders = documentResponse.headers();
      observation.document = { url: documentResponse.url(), status: documentResponse.status(), headers: Object.fromEntries(['content-type', 'content-security-policy', 'cross-origin-opener-policy', 'cross-origin-embedder-policy', 'cross-origin-resource-policy', 'x-content-type-options'].map(key => [key, documentHeaders[key] ?? null])) };
      if (pagesURL) {
        stage = name + ':deployed-index-binding';
        const actual = await page.evaluate(async () => { const response = await fetch('/crystal-developer/data-packs/index.json', { credentials: 'omit', redirect: 'error', cache: 'no-cache' });
          const bytes = await response.arrayBuffer(), digest = await crypto.subtle.digest('SHA-256', bytes);
          return { url: response.url, status: response.status, bytes: bytes.byteLength, sha256: [...new Uint8Array(digest)].map(value => value.toString(16).padStart(2, '0')).join('') }; });
        assert.equal(actual.status, 200); assert.equal(actual.sha256, sha(configBytes)); observation.deployedIndex = actual;
      }
      await boot();
      observation.originPolicy = await page.evaluate(() => window.catalogueBrowserProbe.origins());
      stage = name + ':cold'; const cold = await page.evaluate(() => window.catalogueBrowserProbe.load('cold'));
      assert.ok(cold.requests.length > 0 && cold.cache.writes > 0); observation.phases.push(summarize(cold)); save();
      stage = name + ':reload'; await page.reload({ waitUntil: 'domcontentloaded' }); await boot();
      const warm = await page.evaluate(() => window.catalogueBrowserProbe.load('warm'));
      assert.equal(warm.requests.length, 0); assert.ok(warm.cache.reads > 0 && warm.cache.hits === warm.cache.reads); observation.phases.push(summarize(warm)); save();
      stage = name + ':preservation-prepare'; const token = await page.evaluate(() => window.catalogueBrowserProbe.preparePreservation());
      await page.evaluate(() => window.catalogueBrowserProbe.clear());
      await page.reload({ waitUntil: 'domcontentloaded' }); await boot();
      observation.preservation = await page.evaluate(token => window.catalogueBrowserProbe.verifyPreservation(token), token);
      for (const key of ['separateDatabases', 'artifactHashPreserved', 'sourceHashPreserved', 'sourcePreserved', 'partialStatusPreserved', 'projectExportHashPreserved']) assert.equal(observation.preservation[key], true);
      assert.equal(observation.preservation.pinnedPackCount, 2);
      assert.equal(observation.preservation.page.rows[0].value.decimal, '123.00000000000000000001');
      assert.equal(observation.preservation.page.rows[0].value.unknown.status, 'unknown');
      stage = name + ':after-clear'; const cleared = await page.evaluate(() => window.catalogueBrowserProbe.load('after-clear'));
      assert.ok(cleared.requests.length > 0); assert.deepEqual(cleared.requests.map(record => [record.url, record.hash]).sort(), cold.requests.map(record => [record.url, record.hash]).sort());
      observation.phases.push(summarize(cleared)); save();
      positive = false;
      for (const mode of ['missing-properties', 'corrupt-properties', 'quota-injected']) {
        stage = name + ':' + mode; const result = await page.evaluate(mode => window.catalogueBrowserProbe.load(mode), mode);
        assert.equal(result.injected, true); if (mode === 'quota-injected') assert.ok(result.cache.deniedWrites > 0);
        observation.phases.push(summarize(result)); save();
      }
      const verifiedRequests = [...cold.requests, ...cleared.requests];
      assert.ok(verifiedRequests.every(request => request.status === 200 && request.bytes > 0 && /^[a-f0-9]{64}$/.test(request.hash)));
      const verifiedURLs = new Set(verifiedRequests.map(request => request.url));
      if (observation.deployedIndex) verifiedURLs.add(observation.deployedIndex.url);
      const positiveResponses = observation.dataResponses.filter(response => response.positive);
      assert.ok(positiveResponses.every(response => verifiedURLs.has(response.url) && (response.status === 200 || response.status === 304)), 'positive network responses must bind verified complete native fetches');
      observation.revalidations = positiveResponses.filter(response => response.status === 304).map(response => ({ url: response.url, status: response.status,
        verification: 'Browser network revalidation; native fetch returned complete status-200 bytes and PackLoader verified the pinned SHA256.' }));
      await context.close();
      assert.deepEqual(observation.pageErrors, [], 'unexpected page errors must fail the catalogue probe');
      observation.state = 'succeeded';
    } finally { await browser.close(); }
  }
  assert.deepEqual(staticInventory(dist), report.assets, 'browser checks changed tested static files');
  report.sourceHashes = Object.fromEntries(['data-packs-fixture/catalogue.ts', 'data-packs-fixture/main.ts', 'data-packs-fixture/pages-entry.ts', 'data-packs-fixture/vite.config.mjs',
    'data-packs-fixture/pages.config.mjs', 'scripts/check-catalogue-browser.mjs', 'packages/data/src/catalogue.ts', 'packages/data/src/pack.ts', 'packages/data/src/cache.ts',
    'packages/data/src/query.ts', 'packages/projects/src/store.ts', 'packages/projects/src/dexie.ts', 'packages/contracts/generated/manifest.json', 'packages/data/published-packs.json'].map(file => [file, sha(readFileSync(file))]));
  report.state = 'succeeded';
} catch (error) { report.state = 'failed'; report.error = { stage, ...browserErrorMetadata(error) }; process.exitCode = 1; }
finally { if (server?.listening) await new Promise(resolve => server.close(resolve)); report.finishedAt = new Date().toISOString(); save(); }
