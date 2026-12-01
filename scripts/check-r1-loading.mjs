import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { assertHostedEnvironment } from './acquisition.mjs';
import { assertNoRootExtensions } from './bootstrap-policy.mjs';
import { assertReleaseBinding } from './release-binding.mjs';
import { publicationFetch } from './publication-fetch.mjs';
import { R1FirstUse, assertR1FirstUseBudget } from './r1-first-use.mjs';
import { pagesURL, sha256, safePath, publicPath, canonical, differenceMetadata, verifyReferenceRouteInput,
  normalizeScientificRows, normalizeScientificPayload, verifyModuleInventory, requireNativeR1, safeFailure,
  verifyPublicationReceipt } from './r1-deployed-proof.mjs';

const MiB = 1024 * 1024, terminalStates = ['succeeded', 'failed', 'cancelled', 'timed_out'];
const sourceFiles = ['scripts/check-r1-loading.mjs', 'scripts/r1-first-use.mjs', 'scripts/r1-deployed-proof.mjs',
  'scripts/prepare-published-verification.mjs', 'scripts/extract-publication-metadata.py', 'scripts/release-binding.mjs',
  'scripts/publication-fetch.mjs', '.github/workflows/r1-loading.yml', 'docs/r1-loading.md',
  'tests/contracts/r1-reference.ts', 'tests/contracts/r1-reference.json', 'package.json', 'package-lock.json'];
const report = { schema: 1, task: 'CD-054-R1-first-use-loading', kind: 'existing-publication-cold-warm', state: 'running',
  sourceRepository: process.env.GITHUB_REPOSITORY, sourceCommit: process.env.GITHUB_SHA, sourceRef: process.env.GITHUB_REF,
  workflowRunId: process.env.GITHUB_RUN_ID, workflowRunAttempt: process.env.GITHUB_RUN_ATTEMPT,
  checks: [], preflightFiles: [], httpRetries: [], cases: [], pageErrors: [], consoleErrors: [],
  unexpectedRequests: [], requestFailures: [], cleanupFailures: [],
  limitations: ['Read-only actual HTTPS Pages artifact selected by authenticated original publisher/deployment metadata. No build or deployment occurs.',
    'Four single observations: each entry has its own fresh context, cold then a fresh page in that same context. Studies are strictly sequential.',
    'HTTP cache is enabled without Playwright routing. Same-context HTTP cache/IndexedDB state is retained for warm; storage availability and individual cache hits are not inferred. Upstream caches may have been primed by independent Node preflight.',
    'Decoded browser response bytes are verified, deduplicated by public path and compressed per file at gzip level9. Their sum is not observed wire transfer bytes.',
    'Host-observed milestones include protocol roundtrips and concurrent hash/gzip audit overhead. First-reference inspection covers scientific data/descriptors, not first rendering of every view.',
    'Hosted Chromium without network or CPU throttling; no percentile, physical-device or reference-hardware timing claim. No R0 budget exception is inherited.',
    'The literal study is synthetic reference evidence. Public pack versions are reported exactly; no literature-pack publication or experimental manufacturing claim follows.',
    'Reports contain metadata only. Source, emitted code, project/export/response/scientific bodies and arbitrary errors/stacks remain in runner/browser memory.'] };
let phase = 'guards', browser, ownedContext;
function save() { const text = JSON.stringify(report, null, 2) + '\n'; assert.ok(Buffer.byteLength(text) <= 2 * MiB); mkdirSync('r1-loading-evidence', { recursive: true }); writeFileSync('r1-loading-evidence/report.json', text); }
function checkpoint(name) { assert.match(name, /^[a-z0-9-]{1,80}$/); phase = name; report.phase = name; save(); }
function pass(name, observation = {}) { report.checks.push({ name, state: 'passed', observation }); save(); }
function append(list, value, maximum = 256) { if (list.length < maximum) list.push(value); else report.observationOverflow = true; }
function equalData(left, right, scope) { const difference = differenceMetadata(left, right); if (difference) { report.difference = { scope, ...difference }; save(); } assert.equal(difference, undefined); }
let inventory;
const cached = new Map();
async function resource(relative, { inventoried = true, limit = 4 * MiB, mime, retain = true } = {}) {
  safePath(relative); if (cached.has(relative)) return cached.get(relative);
  const entry = inventoried ? inventory?.files.find(file => file.path === relative) : undefined;
  if (inventoried) { assert.ok(entry); assert.ok(entry.bytes <= limit); }
  const url = new URL(relative, pagesURL); url.searchParams.set('verify', process.env.EXPECTED_SOURCE_COMMIT);
  const response = await publicationFetch(url.href, relative, retry => { assert.ok(report.httpRetries.length < 100); report.httpRetries.push(retry); save(); });
  const chunks = []; let size = 0;
  for await (const chunk of response.body) { size += chunk.length; assert.ok(size <= limit); chunks.push(chunk); }
  const body = Buffer.concat(chunks), hash = sha256(body), type = response.headers.get('content-type') ?? '';
  if (mime) assert.match(type, mime);
  if (entry) { assert.equal(body.length, entry.bytes); assert.equal(hash, entry.sha256); }
  const value = { body, sha256: hash, type };
  append(report.preflightFiles, { path: relative, bytes: body.length, sha256: hash }, 5000);
  if (retain) { assert.ok(cached.size < 5000); cached.set(relative, value); }
  return value;
}
async function json(relative, options) { return JSON.parse((await resource(relative, { mime: /application\/json/i, ...options })).body); }

// Exact restrictive policy is checked before executing any public entry. It
// permits only same-origin code/connections, with explicit local blob workers.
function inspectCSP(bytes) {
  const html = bytes.toString('utf8'), tags = html.match(/<meta\b[^>]*>/gi) ?? [];
  const policies = tags.filter(tag => /http-equiv\s*=\s*["']Content-Security-Policy["']/i.test(tag));
  if (policies.length === 0) throw Object.assign(new Error(), { code: 'ENTRY_CSP_REQUIRED' });
  assert.equal(policies.length, 1);
  const content = policies[0].match(/\bcontent\s*=\s*"([^"]*)"/i)?.[1]; assert.ok(content);
  const directives = new Map();
  for (const part of content.split(';').map(value => value.trim()).filter(Boolean)) {
    const [name, ...tokens] = part.split(/\s+/); assert.ok(!directives.has(name)); directives.set(name, tokens);
  }
  for (const [name, tokens] of Object.entries({ 'default-src': ["'self'"], 'script-src': ["'self'", "'wasm-unsafe-eval'"],
    'worker-src': ["'self'", 'blob:'], 'style-src': ["'self'", "'unsafe-inline'"], 'font-src': ["'self'"],
    'img-src': ["'self'", 'data:', 'blob:'], 'connect-src': ["'self'"], 'object-src': ["'none'"],
    'base-uri': ["'self'"], 'form-action': ["'none'"] })) assert.deepEqual(directives.get(name), tokens);
  assert.equal(directives.size, 10);
  assert.ok(html.indexOf(policies[0]) < html.search(/<script\b/i));
  return { sha256: sha256(content), sameOriginScriptAndConnect: true, externalCodeOrConnectionsAllowed: false, formSubmissionAllowed: false };
}

function client(page, visible) {
  let sequence = 0;
  const allowed = new Set(['getCapabilities', 'getSource', 'getInputs', 'setInputs', 'setSource', 'validate', 'submitRun', 'getRun', 'listArtifacts', 'readArtifact', 'exportProject']);
  return async (method, arguments_ = {}) => {
    assert.ok(allowed.has(method)); assert.ok(++sequence <= 6000);
    const requestId = 'loading:' + sequence, command = { protocolVersion: 1, requestId, method, arguments: arguments_ };
    assert.ok(Buffer.byteLength(JSON.stringify(command)) <= MiB); let result;
    if (visible) {
      await page.getByRole('textbox', { name: 'JSON request', exact: true }).fill(JSON.stringify(command));
      await page.getByRole('button', { name: 'Run command', exact: true }).click();
      const deadline = Date.now() + 90000;
      while (Date.now() < deadline) {
        const text = await page.getByRole('textbox', { name: 'JSON response', exact: true }).inputValue(); assert.ok(Buffer.byteLength(text) <= 2 * MiB);
        if (text) { const value = JSON.parse(text); if (value.requestId === requestId) { result = value; break; } }
        await page.waitForTimeout(25);
      }
    } else result = await page.evaluate(command => window.crystalDeveloper.dispatch(command), command);
    assert.equal(result?.requestId, requestId);
    if (result.ok !== true) throw Object.assign(new Error(), { code: safeFailure(result.error, 'command').code });
    return result.value;
  };
}
async function readArtifact(send, artifact) {
  let offset = 0, text = '', rows = [], total;
  for (let part = 0; part < 2500; part++) {
    const page = await send('readArtifact', { runId: artifact.runId, artifactId: artifact.id, offset, limit: 1000 });
    assert.equal(page.offset, offset); assert.ok(Array.isArray(page.rows) && page.rows.length <= 1000);
    total ??= page.total; assert.equal(page.total, total);
    if (page.rows[0]?.format === 'json-text') {
      assert.equal(page.rows.length, 1); const chunk = page.rows[0]; assert.equal(chunk.encoding, 'utf-16'); assert.equal(typeof chunk.text, 'string');
      assert.equal(chunk.nextOffset, offset + chunk.text.length); text += chunk.text; assert.ok(Buffer.byteLength(text) <= 2 * MiB);
      if (!page.truncated) { assert.equal(chunk.nextOffset, total); return JSON.parse(text); }
      assert.ok(chunk.nextOffset > offset); offset = chunk.nextOffset;
    } else { rows.push(...page.rows); assert.ok(rows.length <= 10000); offset += page.rows.length;
      if (!page.truncated) { assert.equal(rows.length, total); return rows; } assert.ok(page.rows.length > 0); }
  }
  throw Object.assign(new Error(), { code: 'ARTIFACT_PAGE_LIMIT' });
}
async function execute(send, source, inputs, mode, key, mark) {
  const previousSource = await send('getSource'), previousInput = await send('getInputs');
  const input = await send('setInputs', { expectedRevision: previousInput.revision, inputs });
  const captured = await send('setSource', { expectedRevision: previousSource.revision, source });
  assert.equal(captured.source, source); assert.equal(captured.hash, sha256(source)); assert.equal(input.hash, sha256(JSON.stringify(inputs)));
  const binding = { sourceRevision: captured.revision, inputRevision: input.revision };
  mark('validation-start'); const validated = await send('validate', binding);
  assert.equal(validated.accepted, true); assert.equal(validated.executed, false); assert.equal(validated.stale, false);
  assert.equal(validated.sourceHash, captured.hash); assert.equal(validated.inputHash, input.hash); mark('validation-complete');
  mark('submission-start'); const submitted = await send('submitRun', { ...binding, idempotencyKey: key, mode }); mark('submission-returned');
  let run; const deadline = Date.now() + 120000;
  while (Date.now() < deadline) { run = await send('getRun', { runId: submitted.runId }); if (terminalStates.includes(run.state)) break; await new Promise(resolve => setTimeout(resolve, 100)); }
  assert.equal(run?.state, 'succeeded'); mark('terminal-succeeded');
  assert.equal(run.sourceHash, captured.hash); assert.equal(run.inputHash, input.hash);
  assert.equal(run.sourceRevision, captured.revision); assert.equal(run.inputRevision, input.revision);
  const listed = await send('listArtifacts', { runId: run.runId }); assert.ok(listed.artifacts.length > 0 && listed.artifacts.length <= 64);
  const find = name => { const found = listed.artifacts.filter(value => value.name === name); assert.equal(found.length, 1); return found[0]; };
  const rows = await readArtifact(send, find('evaluations')), summary = await readArtifact(send, find('study-summary'));
  assert.equal(summary.frontierCount, 1); assert.equal(summary.unknownCount, 0);
  const descriptors = [], backingData = new Map();
  for (const artifact of listed.artifacts.filter(value => value.kind === 'view')) {
    const descriptor = await readArtifact(send, artifact); descriptors.push(descriptor);
    if (descriptor.dataArtifact) {
      const backing = listed.artifacts.find(value => value.id === descriptor.dataArtifact.id); assert.ok(backing); assert.equal(backing.hash, descriptor.dataArtifact.hash);
      const data = await readArtifact(send, backing); assert.equal(data.length, descriptor.dataArtifact.count);
      for (const row of data) assert.ok(rows.some(expected => canonical(row) === canonical(expected))); backingData.set(backing.id, data);
    }
  }
  mark('first-reference-inspected'); return { run, rows, summary, descriptors, backingData, source: captured, input };
}
async function savedRun(send, result) {
  const envelope = await readArtifact(send, await send('exportProject'));
  assert.equal(envelope.format, 'crystal-project-text'); assert.equal(envelope.version, 1); assert.equal(envelope.encoding, 'utf-8');
  assert.equal(sha256(envelope.text), envelope.sha256); assert.equal(Buffer.byteLength(envelope.text), envelope.bytes);
  const saved = JSON.parse(envelope.text).runs.find(value => value.runId === result.run.runId); assert.ok(saved);
  assert.equal(saved.source.hash, result.source.hash); assert.equal(sha256(saved.source.source), saved.source.hash);
  assert.equal(saved.input.hash, result.input.hash); assert.equal(sha256(JSON.stringify(saved.input.inputs)), saved.input.hash);
  assert.equal(saved.manifest.sourceHash, saved.source.hash); assert.equal(saved.manifest.inputHash, saved.input.hash);
  assert.equal(sha256(saved.emittedJavaScript), saved.manifest.emittedHash); return saved;
}
function identityNormalizer(saved) {
  const ids = new Map([[saved.runId, 'issued:run']]);
  for (const [kind, entries] of [['catalogue', saved.manifest.coverage.catalogues], ['scenario', saved.manifest.coverage.scenarios], ['collection', saved.manifest.coverage.collections]])
    entries.forEach((entry, index) => { const ref = entry.ref ?? entry; assert.equal(ref.runId, saved.runId); ids.set(ref.id, 'issued:' + kind + ':' + index); });
  const visit = value => typeof value === 'string' ? ids.get(value) ?? value : Array.isArray(value) ? value.map(visit)
    : value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).map(([key, child]) => [key, visit(child)])) : value;
  return visit;
}
function scientificPayload(result, saved, studies, referenceSHA256) {
  const normalize = identityNormalizer(saved), backingIDs = new Map();
  for (const descriptor of result.descriptors) if (descriptor.dataArtifact && !backingIDs.has(descriptor.dataArtifact.id)) backingIDs.set(descriptor.dataArtifact.id, 'issued:backing:' + backingIDs.size);
  const visit = value => typeof value === 'string' ? backingIDs.get(value) ?? value : Array.isArray(value) ? value.map(visit)
    : value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).map(([key, child]) => [key, visit(child)])) : value;
  const routeInputs = [];
  const views = result.descriptors.map(descriptor => {
    const { renderStatus, ...data } = descriptor; assert.ok(['pending', 'not_requested'].includes(renderStatus));
    const projection = visit(normalize(normalizeScientificPayload(data, result.rows)));
    if (data.dataArtifact) { const rows = result.backingData.get(data.dataArtifact.id); assert.ok(rows); projection.dataArtifact.hash = sha256(canonical(normalizeScientificPayload(rows, result.rows))); }
    if (descriptor.kind === 'routes') {
      const proof = verifyReferenceRouteInput({ descriptor, saved, studies, referenceSHA256 });
      const preimage = normalize(proof.preimage), normalizedSHA256 = sha256(canonical(preimage));
      projection.route.inputHash = normalizedSHA256; projection.verifiedRouteInputPreimage = preimage;
      routeInputs.push({ actualSHA256: proof.actualHash, normalizedSHA256, studyId: proof.studyId, materialCounts: proof.materialCounts });
    }
    return projection;
  });
  const manifest = saved.manifest;
  return { data: { rows: normalizeScientificRows(result.rows), summary: result.summary, views,
    manifest: normalize({ sourceHash: manifest.sourceHash, inputHash: manifest.inputHash, emittedHash: manifest.emittedHash, releaseId: manifest.releaseId,
      versions: manifest.versions, budget: manifest.budget, packs: manifest.packs, models: manifest.models, scenarios: manifest.scenarios, coverage: manifest.coverage }) }, routeInputs };
}

try {
  assertHostedEnvironment(); assertNoRootExtensions(process.cwd()); const env = process.env;
  assert.equal(env.GITHUB_REPOSITORY, 'wowo515151/crystal-developer'); assert.equal(env.GITHUB_REF, 'refs/heads/main'); assert.equal(env.GITHUB_EVENT_NAME, 'workflow_dispatch');
  assert.equal(env.PAGES_URL, pagesURL); assert.equal(env.VERIFIED_PUBLICATION_TARGET, 'true'); assert.equal(env.VERIFIED_PUBLICATION_R1, 'true');
  report.sourceHashes = Object.fromEntries(sourceFiles.map(file => [file, sha256(readFileSync(file))]));
  report.publicationTarget = verifyPublicationReceipt(readFileSync('published-target-evidence/report.json'), env, report); save();
  checkpoint('publication-binding');
  const releaseFile = await resource('release.json', { inventoried: false, mime: /application\/json/i });
  const inventoryFile = await resource('asset-inventory.json', { inventoried: false, mime: /application\/json/i });
  const workspace = JSON.parse(readFileSync('package.json'));
  const toolchain = { node: 'v' + workspace.engines.node, npm: workspace.engines.npm, vite: workspace.devDependencies.vite,
    typescript: workspace.dependencies.typescript, monaco: workspace.dependencies['monaco-editor'], quickjs: workspace.dependencies['quickjs-emscripten-core'], quickjsVariant: workspace.dependencies['@jitl/quickjs-wasmfile-release-sync'] };
  const bound = assertReleaseBinding({ releaseBytes: releaseFile.body, inventoryBytes: inventoryFile.body }, { repository: report.sourceRepository, ref: report.sourceRef,
    commit: env.EXPECTED_SOURCE_COMMIT, runId: env.EXPECTED_WORKFLOW_RUN_ID, attempt: env.EXPECTED_WORKFLOW_RUN_ATTEMPT, base: '/crystal-developer/', toolchain,
    releaseId: env.EXPECTED_RELEASE_ID, releaseSHA256: env.EXPECTED_RELEASE_SHA256, inventorySHA256: env.EXPECTED_INVENTORY_SHA256, lockSHA256: env.EXPECTED_LOCK_SHA256 });
  const release = bound.release; inventory = bound.inventory;
  const inputsManifest = await json(release.inputs.path); assert.equal(cached.get(release.inputs.path).sha256, release.inputs.sha256);
  const manifest = await json('agent-manifest.json'); requireNativeR1(release, inputsManifest, manifest);
  const moduleFile = await resource(release.moduleInventory.path); assert.equal(moduleFile.sha256, release.moduleInventory.sha256);
  const modules = verifyModuleInventory(JSON.parse(moduleFile.body), release);
  report.productionBinding = { releaseId: release.releaseId, sourceCommit: release.source.commit, releaseSHA256: releaseFile.sha256,
    inventorySHA256: inventoryFile.sha256, moduleInventorySHA256: moduleFile.sha256, builds: 1, r1Enabled: true, allowLoopbackTestOrigin: false };
  assert.equal(manifest.examples.length, 1); const example = manifest.examples[0]; assert.equal(example.evidence, 'synthetic_fixture');
  assert.equal(example.source, 'examples/synthetic-route-cost.ts'); assert.equal(manifest.headless.url, 'headless/index.html');
  const source = (await resource(example.source)).body.toString('utf8'), inputs = await json(example.inputs);
  const referenceSHA256 = JSON.parse(readFileSync('tests/contracts/r1-reference.json')).scriptSha256;
  assert.equal(sha256(source), referenceSHA256); assert.equal(sha256(readFileSync('tests/contracts/r1-reference.ts')), referenceSHA256);
  const studies = [], packs = [];
  for (const pack of manifest.dataManifests) {
    assert.equal(pack.enabled, true); const file = await resource(pack.url, { mime: /application\/json/i }); assert.equal(file.sha256, pack.sha256);
    const data = JSON.parse(file.body); assert.equal(data.id, pack.id); assert.equal(data.version, pack.version); packs.push({ id: pack.id, version: pack.version, manifestSHA256: pack.sha256 });
    if (data.content === 'synthetic') for (const shard of data.shards.filter(value => value.kind === 'recipes')) {
      const directory = pack.url.slice(0, pack.url.lastIndexOf('/') + 1), file = await resource(directory + safePath(shard.path), { limit: 2 * MiB });
      assert.equal(file.sha256, shard.sha256); assert.equal(file.body.length, shard.bytes); const rows = JSON.parse(file.body); assert.equal(rows.length, shard.records);
      for (const record of rows.filter(value => value.kind === 'synthetic-reference-study')) { assert.equal(record.content, 'synthetic'); assert.ok(studies.length < 16);
        studies.push({ id: record.id, specimenId: record.specimenId, phaseId: record.phaseId, recipeId: record.recipeId, binding: record.binding, catalogue: record.catalogue, context: record.context, costFlow: record.costFlow }); }
    }
  }
  assert.equal(packs.length, 2); report.publishedPacks = packs;
  checkpoint('preflight-restrictive-csp-and-code');
  report.metaCSP = {};
  for (const [label, relative] of [['visual', 'index.html'], ['headless', manifest.headless.url]]) {
    checkpoint('preflight-' + label + '-entry-csp');
    report.metaCSP[relative] = inspectCSP((await resource(relative, { mime: /text\/html/i })).body); save();
  }
  checkpoint('preflight-inventoried-code');
  for (const file of inventory.files.filter(value => /\.(?:[cm]?js|wasm|css)$/.test(value.path))) await resource(file.path, { limit: 100 * MiB, retain: false });
  pass('trusted-original-artifact-native-r1-csp-and-inventoried-code-preflight', { codeFiles: inventory.files.filter(value => /\.(?:[cm]?js|wasm|css)$/.test(value.path)).length, packs: packs.length });
  checkpoint('browser-provision');
  const provision = spawnSync(process.execPath, ['node_modules/playwright/cli.js', 'install', '--with-deps', 'chromium'], { stdio: 'inherit', timeout: 600000 }); assert.equal(provision.status, 0);
  const { chromium } = await import('@playwright/test'); browser = await chromium.launch({ headless: true }); report.browserVersion = browser.version();
  let baseline;
  for (const mode of ['visual-plain', 'headless']) {
    checkpoint(mode + '-fresh-context');
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, serviceWorkers: 'block' }); ownedContext = context;
    let active, expectedPage = false, closing = false;
    const requests = new WeakMap();
    const denyObservation = error => { append(report.unexpectedRequests, safeFailure(error, phase)); save(); void context.close().catch(error => append(report.cleanupFailures, safeFailure(error, 'network-stop'))); };
    context.on('page', page => { if (!expectedPage) denyObservation({ code: 'UNEXPECTED_PAGE' }); });
    context.on('request', request => {
      try { const relative = publicPath(request.url()); assert.ok(inventory.files.some(file => file.path === relative)); assert.equal(request.method(), 'GET'); assert.equal(request.redirectedFrom(), null);
        requests.set(request, { relative, measured: active?.measuring === true }); if (active?.measuring) active.requestedPaths.add(relative);
      } catch (error) { append(report.unexpectedRequests, { urlSHA256: sha256(request.url()), ...safeFailure(error, phase) }); denyObservation({ code: 'UNEXPECTED_INVENTORY_REQUEST' }); }
    });
    context.on('requestfailed', request => { if (!closing) append(report.requestFailures, { urlSHA256: sha256(request.url()), code: 'REQUEST_FAILED', phase }); });
    context.on('response', response => {
      const owner = active; if (!owner) return;
      const observed = (async () => {
        const binding = requests.get(response.request()); assert.ok(binding); assert.ok([200, 304].includes(response.status()));
        const entry = inventory.files.find(file => file.path === binding.relative); assert.ok(entry);
        const body = await response.body(); assert.ok(body.length <= 100 * MiB); assert.equal(body.length, entry.bytes); assert.equal(sha256(body), entry.sha256);
        if (binding.measured) owner.tracker.observe({ path: binding.relative, body, status: response.status(), contentEncoding: response.headers()['content-encoding'] });
      })().catch(error => { append(report.pageErrors, safeFailure(error, phase)); });
      if (owner.pending.length >= 5000) { denyObservation({ code: 'RESPONSE_OBSERVATION_LIMIT' }); return; }
      owner.pending.push(observed);
    });
    try {
      for (const warmth of ['cold', 'warm']) {
        checkpoint(mode + '-' + warmth); expectedPage = true; const page = await context.newPage(); expectedPage = false;
        const tracker = new R1FirstUse({ mode, inventory, binding: report.productionBinding });
        active = { tracker, pending: [], measuring: true, requestedPaths: new Set() }; const window = active;
        let started; const mark = name => tracker.mark(name, performance.now() - started);
        page.on('pageerror', error => append(report.pageErrors, safeFailure(error, phase)));
        page.on('console', message => { if (message.type() === 'error') append(report.consoleErrors, { phase, code: 'CONSOLE_ERROR', arguments: message.args().length }); });
        page.on('websocket', socket => { append(report.unexpectedRequests, { urlSHA256: sha256(socket.url()), code: 'UNEXPECTED_WEBSOCKET' }); denyObservation({ code: 'UNEXPECTED_WEBSOCKET' }); });
        page.on('worker', worker => { if (window.measuring) { try { tracker.worker(publicPath(worker.url())); } catch (error) { denyObservation(error); } } });
        const cdp = await context.newCDPSession(page); await cdp.send('Network.enable'); await cdp.send('Network.setCacheDisabled', { cacheDisabled: false });
        const cacheObservation = { httpCacheExplicitlyEnabled: true, routingInstalled: false,
          CDPScope: 'page-target-events-delivered-before-first-reference-marker; worker-internal-events-may-be-absent',
          indexedDB: { policy: 'same-context-state-retained; no-clear-or-delete', availabilityAndReuse: 'not-inferred; actual-pack-data-requests-reported-separately' },
          requests: 0, servedFromCacheEvents: 0, diskCacheResponses: 0,
          serviceWorkerResponses: 0, finishedRequests: 0, encodedDataLength: 0 };
        cdp.on('Network.requestWillBeSent', () => { if (window.measuring) cacheObservation.requests++; });
        cdp.on('Network.requestServedFromCache', () => { if (window.measuring) cacheObservation.servedFromCacheEvents++; });
        cdp.on('Network.responseReceived', event => { if (window.measuring) { if (event.response.fromDiskCache) cacheObservation.diskCacheResponses++; if (event.response.fromServiceWorker) cacheObservation.serviceWorkerResponses++; } });
        cdp.on('Network.loadingFinished', event => { if (window.measuring) { cacheObservation.finishedRequests++; if (Number.isFinite(event.encodedDataLength) && event.encodedDataLength >= 0) cacheObservation.encodedDataLength += event.encodedDataLength; } });
        const address = mode === 'visual-plain' ? pagesURL + '?mode=standalone' : new URL(manifest.headless.url, pagesURL).href;
        try {
          started = performance.now(); tracker.mark('entry-navigation-start', 0);
          await page.goto(address, { waitUntil: 'domcontentloaded' });
          if (mode === 'visual-plain') { await page.getByRole('heading', { name: 'JSON command console', exact: true }).waitFor({ timeout: 90000 }); mark('console-visible');
            await page.waitForFunction(() => Boolean(window.crystalDeveloper), null, { timeout: 90000 }); }
          else { await page.waitForFunction(() => document.documentElement.dataset.headlessState === 'ready', null, { timeout: 90000 }); assert.equal(await page.locator('canvas,.monaco-editor').count(), 0); }
          mark('facade-ready'); const send = client(page, mode === 'visual-plain'), capabilities = await send('getCapabilities');
          assert.equal(capabilities.identity.releaseId, release.releaseId); assert.equal(capabilities.identity.sdkVersion, manifest.identity.sdkVersion);
          assert.equal(capabilities.identity.runtimeVersion, manifest.identity.runtimeVersion);
          const result = await execute(send, source, inputs, mode === 'visual-plain' ? 'visual' : 'headless', 'loading:' + mode + ':' + warmth, mark);
          window.measuring = false;
          // Finish verification of responses requested inside the measured window.
          await page.waitForLoadState('networkidle', { timeout: 30000 }); await Promise.all(window.pending);
          const measurement = tracker.snapshot({ modules });
          measurement.environment = { runner: 'github-hosted', browser: 'chromium', browserVersion: report.browserVersion, viewport: { width: 1440, height: 1000 },
            throttling: 'none', scheduling: 'one-entry-per-context; one-page-and-study-at-a-time; modes-sequential',
            storage: warmth === 'cold' ? 'fresh-context; initially-empty-browser-HTTP-cache-and-IndexedDB' : 'same-context-fresh-page; HTTP-cache-and-IndexedDB-retained-from-cold-reference-and-provenance-inspection',
            HTTPPolicy: 'no-Playwright-routing; Network.setCacheDisabled(false); service-workers-blocked; exact-same-origin-inventory-request-audit',
            instrumentation: 'host-observed-await-milestones; protocol-roundtrips-and-concurrent-hash-gzip-overhead; later-network-settling-excluded-from-milestones', networkOrPhysicalDeviceGuarantee: false };
          const entry = { mode, warmth, measurement, cacheObservation }; report.cases.push(entry); save();
          checkpoint(mode + '-' + warmth + '-literal-payload');
          assert.equal(cacheObservation.serviceWorkerResponses, 0);
          for (const relative of window.requestedPaths) assert.ok(measurement.files.some(file => file.path === relative));
          assert.equal(result.run.releaseId, release.releaseId); assert.equal(result.run.registryHash, capabilities.registryHash);
          assert.equal(result.run.compilerVersion, toolchain.typescript); assert.equal(result.run.runtimeVersion, manifest.identity.runtimeVersion);
          assert.equal(result.rows.length, 2); assert.deepEqual(result.rows.map(row => row.cost.perKgAccepted.value).sort(), ['35', '40']);
          const zt = result.rows.map(row => row.properties.zt.value).sort((a, b) => a - b); assert.ok(Math.abs(zt[0] - 0.81) <= 1e-12 && Math.abs(zt[1] - 1) <= 1e-12);
          assert.ok(result.rows.every(row => row.properties.zt.status === 'known' && row.properties.conditions.temperature.value === 500 && row.properties.conditions.temperature.unit === 'K'
            && row.properties.conditions.form === 'dense-polycrystalline-pellet' && row.provenance.origin === 'synthetic_fixture' && row.cost.completeness === 'scenario_total'
            && row.cost.currency === 'CAD' && row.cost.quantityBasis === 'kg_accepted' && row.cost.perKgAccepted.status === 'known'));
          assert.ok(result.descriptors.length > 0 && result.descriptors.every(descriptor => descriptor.renderStatus === (mode === 'headless' ? 'not_requested' : 'pending')));
          checkpoint(mode + '-' + warmth + '-saved-manifest');
          const saved = await savedRun(send, result); equalData(saved.manifest.packs, packs, 'actual-published-packs');
          assert.equal(saved.manifest.releaseId, release.releaseId); assert.equal(saved.manifest.versions.sdk, manifest.identity.sdkVersion);
          assert.equal(saved.manifest.versions.compiler, toolchain.typescript); assert.equal(saved.manifest.versions.runtime, manifest.identity.runtimeVersion);
          for (const scenario of saved.manifest.scenarios) { let value = saved.input.inputs; for (const key of scenario.inputPath) value = value[key]; assert.equal(sha256(JSON.stringify(value)), scenario.inputHash); }
          checkpoint(mode + '-' + warmth + '-scientific-parity');
          const science = scientificPayload(result, saved, studies, referenceSHA256);
          if (baseline) equalData(science.data, baseline, 'literal-scientific-payload'); else baseline = science.data;
          entry.reference = { sourceSHA256: result.source.hash, inputSHA256: result.input.hash, sourceRevision: result.source.revision, inputRevision: result.input.revision,
            scientificPayloadSHA256: sha256(canonical(science.data)), rows: result.rows.length, views: result.descriptors.length, routeInputs: science.routeInputs,
            renderStatus: mode === 'headless' ? 'not_requested' : 'pending', emittedSHA256: saved.manifest.emittedHash }; save();
          pass(mode + '-' + warmth + '-literal-and-byte-proof', { scientificPayloadSHA256: entry.reference.scientificPayloadSHA256 });
        } finally {
          window.measuring = false;
          const workers = page.workers().map(worker => worker.waitForEvent('close', { timeout: 15000 }).then(() => true, () => false));
          try { if (mode === 'headless') { await page.getByRole('button', { name: 'Close session', exact: true }).click(); await page.waitForFunction(() => document.documentElement.dataset.headlessState === 'closed'); }
            else await page.evaluate(() => window.crystalWorkbench.dispose());
          } catch (error) { append(report.cleanupFailures, safeFailure(error, 'session-cleanup')); }
          if (!(await Promise.all(workers)).every(Boolean) || page.workers().length !== 0) append(report.cleanupFailures, { phase: 'session-cleanup', code: 'OWNED_WORKER_NOT_CLOSED' });
          await Promise.all(window.pending); await cdp.detach().catch(error => append(report.cleanupFailures, safeFailure(error, 'cdp-cleanup')));
          await page.close(); active = undefined; save();
        }
      }
    } finally { closing = true; await context.close(); ownedContext = undefined; }
  }
  checkpoint('all-four-measurements-before-original-budget');
  assert.equal(report.cases.length, 4); save();
  for (const key of ['pageErrors', 'consoleErrors', 'unexpectedRequests', 'requestFailures', 'cleanupFailures']) assert.deepEqual(report[key], []);
  assert.equal(report.observationOverflow, undefined);
  // A failed byte target remains a failed benchmark with every measurement saved.
  for (const entry of report.cases) assertR1FirstUseBudget(entry.measurement);
  pass('four-independent-entry-cache-cases-within-unchanged-three-mib-target');
  report.state = 'succeeded'; report.phase = 'complete'; save();
} catch (error) { report.state = 'failed'; report.failure = safeFailure(error, phase); save(); process.exitCode = 1; }
finally {
  for (const [name, close] of [['context', () => ownedContext?.close()], ['browser', () => browser?.close()]]) {
    try { await close(); } catch (error) { append(report.cleanupFailures, safeFailure(error, name + '-cleanup')); report.state = 'failed'; process.exitCode = 1; }
  }
  save();
}
