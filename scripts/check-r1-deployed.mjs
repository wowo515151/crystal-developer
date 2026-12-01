import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { assertHostedEnvironment } from './acquisition.mjs';
import { assertNoRootExtensions } from './bootstrap-policy.mjs';
import { assertReleaseBinding } from './release-binding.mjs';
import { publicationFetch } from './publication-fetch.mjs';
import { R1FirstUse, assertR1FirstUseBudget } from './r1-first-use.mjs';
import { pagesURL, sha256, safePath, publicPath, canonical, differenceMetadata, verifyReferenceRouteInput, normalizeScientificRows, normalizeScientificPayload,
  verifyModuleInventory, loadedModuleProof, requireNativeR1, safeFailure, verifyPublicationReceipt } from './r1-deployed-proof.mjs';

const MiB = 1024 * 1024;
const terminal = new Set(['succeeded', 'failed', 'cancelled', 'timed_out']);
const report = {
  schema: 1, task: 'CD-052-deployed-R1', kind: 'actual-pages-r1-origin', state: 'running',
  sourceRepository: process.env.GITHUB_REPOSITORY, sourceCommit: process.env.GITHUB_SHA,
  sourceRef: process.env.GITHUB_REF, workflowRunId: process.env.GITHUB_RUN_ID,
  workflowRunAttempt: process.env.GITHUB_RUN_ATTEMPT, pagesURL: process.env.PAGES_URL,
  checks: [], fetchedFiles: [], httpRetries: [], pageErrors: [], consoleErrors: [],
  externalRequests: [], requestFailures: [], cleanupFailures: [],
  limitations: [
    'Read-only publication verification in hosted Chromium against the exact HTTPS Pages origin; no build, flag change, deploy or certificate bypass.',
    'Complements the preceding R0 compatibility/full-inventory gate. This gate fetches relevant documentation, pack manifests and actual loaded resources.',
    'Unchanged published synthetic reference; financial decimal strings are exact and physical hand examples use a declared 1e-12 tolerance.',
    'Independent runs normalize only issued evaluation/route/cost IDs and exact lineage references. Manifest comparison additionally normalizes issued catalogue/scenario/collection/run handles.',
    'Presentation descriptors differ by renderStatus; the scientific comparison retains all row conditions, units, evidence, source hashes and financial proof bindings.',
    'One quarantined structure import exercises inert user evidence; it does not promote the record or establish measured science.',
    'No source, emitted JavaScript, source map, artifact/project/result body, exception message or stack is written to the evidence report.',
  ],
};
let phase = 'guards', browser, context;
const checkpoint = name => { phase = name; report.phase = name; save(); };
function save() {
  const text = JSON.stringify(report, null, 2) + '\n';
  assert.ok(Buffer.byteLength(text) <= 2 * MiB);
  mkdirSync('r1-deployed-evidence', { recursive: true });
  writeFileSync('r1-deployed-evidence/report.json', text);
}
function pass(name, metadata = {}) {
  assert.match(name, /^[a-z0-9-]{1,100}$/);
  report.checks.push({ name, state: 'passed', ...metadata }); save();
}
function sameData(left, right, comparison) {
  const difference = differenceMetadata(left, right);
  if (difference) { report.comparisonDifference = { comparison, ...difference }; save(); }
  assert.equal(difference, undefined);
}
const cache = new Map();
let inventory;
function observation(list, value) {
  if (list.length < 256) list.push(value);
  else report.observationOverflow = true;
}
async function resource(relative, { limit = 4 * MiB, mime, inventoried = true } = {}) {
  safePath(relative);
  if (cache.has(relative)) return cache.get(relative);
  const entry = inventoried ? inventory?.files.find(item => item.path === relative) : undefined;
  if (inventoried) { assert.ok(entry); assert.ok(entry.bytes <= limit); }
  assert.ok(cache.size < 5000);
  const url = new URL(relative, pagesURL);
  url.searchParams.set('verify', process.env.EXPECTED_SOURCE_COMMIT);
  const response = await publicationFetch(url.href, relative, retry => {
    assert.ok(report.httpRetries.length < 100); report.httpRetries.push(retry); save();
  });
  const parts = []; let bytes = 0;
  for await (const part of response.body) { bytes += part.length; assert.ok(bytes <= limit); parts.push(part); }
  const body = Buffer.concat(parts), type = response.headers.get('content-type') ?? '';
  if (mime) assert.match(type, mime);
  const digest = sha256(body);
  if (inventoried) { assert.equal(body.length, entry.bytes); assert.equal(digest, entry.sha256); }
  const value = { body, type, sha256: digest };
  cache.set(relative, value);
  report.fetchedFiles.push({ path: relative, bytes: body.length, sha256: digest });
  return value;
}
async function json(relative, options) {
  return JSON.parse((await resource(relative, { mime: /application\/json/i, ...options })).body);
}

function trackPage(page, label) {
  const scripts = new Set(), workers = new Set(), resources = new Set(), pending = [], closings = [];
  const firstUse = new R1FirstUse({ mode: label === 'visual' ? 'visual-plain' : 'headless',
    inventory, binding: report.productionBinding });
  const firstUsePending = [];
  let measuringFirstUse = true, navigationStart;
  let closing = false;
  page.on('pageerror', error => { observation(report.pageErrors, { page: label, ...safeFailure(error, phase) }); });
  page.on('console', message => {
    if (message.type() === 'error') observation(report.consoleErrors, { page: label, phase, argumentCount: message.args().length });
  });
  page.on('worker', worker => {
    workers.add(worker.url());
    if (measuringFirstUse) firstUse.worker(publicPath(worker.url()));
  });
  page.on('requestfailed', request => {
    // Cancellation explicitly owns this request window. No network error text/body is copied.
    const text = request.failure()?.errorText;
    const code = typeof text === 'string' && /^net::ERR_[A-Z_]{1,64}$/.test(text) ? text : 'UNCLASSIFIED';
    observation(report.requestFailures, { page: label, phase, pathSHA256: sha256(request.url()), code,
      expectedCancellation: closing && /^(?:net::ERR_ABORTED|net::ERR_FAILED)$/.test(code) });
  });
  page.on('response', response => {
    if (pending.length >= 5000) { observation(report.pageErrors, { page: label, phase, code: 'RESPONSE_LIMIT' }); return; }
    const measure = measuringFirstUse;
    const observed = (async () => {
      const relative = publicPath(response.url()); resources.add(relative);
      assert.ok(response.status() === 200 || response.status() === 304);
      if (relative.endsWith('.js') || measure) {
        const body = await response.body(); assert.ok(body.length <= 100 * MiB);
        const entry = inventory.files.find(item => item.path === relative);
        assert.ok(entry); assert.equal(body.length, entry.bytes); assert.equal(sha256(body), entry.sha256);
        if (relative.endsWith('.js')) scripts.add(relative);
        if (measure) firstUse.observe({ path: relative, body, status: response.status(),
          contentEncoding: response.headers()['content-encoding'] });
      }
    })().catch(error => { observation(report.pageErrors, { page: label, ...safeFailure(error, phase) }); });
    pending.push(observed);
    if (measure) firstUsePending.push(observed);
  });
  return {
    scripts, workers, resources,
    startNavigation() {
      assert.equal(navigationStart, undefined); navigationStart = performance.now();
      firstUse.mark('entry-navigation-start', 0);
    },
    milestone(name) {
      assert.equal(typeof navigationStart, 'number');
      firstUse.mark(name, performance.now() - navigationStart);
    },
    async firstUseSnapshot(modules) {
      measuringFirstUse = false;
      await Promise.all(firstUsePending);
      assert.deepEqual(report.pageErrors, []);
      return firstUse.snapshot({ modules });
    },
    async proof(modules, minimal) {
      await Promise.all(pending);
      const paths = new Set([...scripts, ...[...workers].map(publicPath)]), loaded = [];
      for (const relative of paths) {
        const file = await resource(relative, { limit: 100 * MiB, mime: /(?:application|text)\/javascript/i });
        loaded.push({ path: relative, sha256: file.sha256 });
      }
      const result = loadedModuleProof(modules, loaded, { minimal });
      assert.ok(workers.size >= 2);
      return { ...result, workers: workers.size, files: loaded };
    },
    beginClosing() { closing = true; for (const worker of page.workers()) closings.push(worker.waitForEvent('close', { timeout: 15000 })); },
    async drained() { await Promise.all(closings); assert.equal(page.workers().length, 0); await Promise.all(pending); },
  };
}

function client(page, visible) {
  let sequence = 0;
  return async (method, args = {}) => {
    assert.ok(++sequence <= 6000);
    const requestId = 'deployed-r1:' + sequence;
    const command = { protocolVersion: 1, requestId, method, arguments: args };
    assert.ok(Buffer.byteLength(JSON.stringify(command)) <= MiB);
    let result;
    if (visible) {
      await page.getByRole('textbox', { name: 'JSON request', exact: true }).fill(JSON.stringify(command));
      await page.getByRole('button', { name: 'Run command', exact: true }).click();
      const deadline = Date.now() + 90000;
      while (Date.now() < deadline) {
        const text = await page.getByRole('textbox', { name: 'JSON response', exact: true }).inputValue();
        assert.ok(Buffer.byteLength(text) <= 2 * MiB);
        if (text) { const parsed = JSON.parse(text); if (parsed.requestId === requestId) { result = parsed; break; } }
        await page.waitForTimeout(25);
      }
    } else {
      result = await page.evaluate(async command => window.crystalDeveloper.dispatch(command), command);
    }
    assert.equal(result?.requestId, requestId);
    if (result.ok !== true) throw Object.assign(new Error(), { code: safeFailure(result.error, 'command').code });
    return result.value;
  };
}

async function readArtifact(send, artifact) {
  let offset = 0, text = '', rows = [], expectedTotal;
  for (let part = 0; part < 2500; part++) {
    const page = await send('readArtifact', { runId: artifact.runId, artifactId: artifact.id, offset, limit: 1000 });
    assert.equal(page.offset, offset); assert.ok(Array.isArray(page.rows) && page.rows.length <= 1000);
    if (expectedTotal === undefined) expectedTotal = page.total;
    assert.equal(page.total, expectedTotal);
    if (page.rows[0]?.format === 'json-text') {
      assert.equal(page.rows.length, 1);
      const chunk = page.rows[0]; assert.equal(chunk.encoding, 'utf-16'); assert.equal(typeof chunk.text, 'string');
      assert.equal(chunk.nextOffset, offset + chunk.text.length); text += chunk.text;
      assert.ok(Buffer.byteLength(text) <= 2 * MiB);
      if (!page.truncated) { assert.equal(chunk.nextOffset, page.total); return JSON.parse(text); }
      assert.ok(chunk.nextOffset > offset); offset = chunk.nextOffset;
    } else {
      rows.push(...page.rows); assert.ok(rows.length <= 10000);
      offset += page.rows.length;
      if (!page.truncated) { assert.equal(rows.length, page.total); return rows; }
      assert.ok(page.rows.length > 0);
    }
  }
  throw Object.assign(new Error(), { code: 'ARTIFACT_PAGE_LIMIT' });
}

async function waitRun(send, runId) {
  const deadline = Date.now() + 120000;
  while (Date.now() < deadline) {
    const run = await send('getRun', { runId });
    if (terminal.has(run.state)) return run;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw Object.assign(new Error(), { code: 'RUN_POLL_TIMEOUT' });
}

async function execute(send, source, inputs, mode, key, firstUse) {
  const previousSource = await send('getSource'), previousInput = await send('getInputs');
  const selectedInput = await send('setInputs', { expectedRevision: previousInput.revision, inputs });
  const selectedSource = await send('setSource', { expectedRevision: previousSource.revision, source });
  assert.equal(selectedSource.source, source); assert.equal(selectedSource.hash, sha256(source));
  assert.equal(selectedInput.hash, sha256(JSON.stringify(selectedInput.inputs)));
  const binding = { sourceRevision: selectedSource.revision, inputRevision: selectedInput.revision };
  firstUse?.milestone('validation-start');
  const validation = await send('validate', binding);
  assert.equal(validation.accepted, true); assert.equal(validation.executed, false); assert.equal(validation.stale, false);
  assert.equal(validation.sourceHash, selectedSource.hash); assert.equal(validation.inputHash, selectedInput.hash);
  firstUse?.milestone('validation-complete');
  firstUse?.milestone('submission-start');
  const submitted = await send('submitRun', { ...binding, idempotencyKey: key, mode });
  firstUse?.milestone('submission-returned');
  const run = await waitRun(send, submitted.runId); assert.equal(run.state, 'succeeded');
  firstUse?.milestone('terminal-succeeded');
  assert.equal(run.sourceHash, selectedSource.hash); assert.equal(run.inputHash, selectedInput.hash);
  assert.equal(run.sourceRevision, selectedSource.revision); assert.equal(run.inputRevision, selectedInput.revision);
  const listed = await send('listArtifacts', { runId: run.runId });
  assert.ok(listed.artifacts.length > 0 && listed.artifacts.length <= 64);
  const find = name => { const value = listed.artifacts.find(item => item.name === name); assert.ok(value); return value; };
  const rows = await readArtifact(send, find('evaluations'));
  const summary = await readArtifact(send, find('study-summary'));
  assert.equal(summary.frontierCount, 1); assert.equal(summary.unknownCount, 0);
  const descriptors = [], backingData = new Map();
  for (const artifact of listed.artifacts.filter(item => item.kind === 'view')) {
    const descriptor = await readArtifact(send, artifact); descriptors.push(descriptor);
    if (descriptor.dataArtifact) {
      const backing = listed.artifacts.find(item => item.id === descriptor.dataArtifact.id); assert.ok(backing);
      assert.equal(backing.hash, descriptor.dataArtifact.hash);
      const data = await readArtifact(send, backing); assert.equal(data.length, descriptor.dataArtifact.count);
      for (const row of data) assert.ok(rows.some(expected => canonical(row) === canonical(expected)));
      backingData.set(backing.id, data);
    }
  }
  firstUse?.milestone('first-reference-inspected');
  return { run, rows, summary, descriptors, backingData, input: selectedInput, source: selectedSource };
}

async function exported(send, runId, label) {
  checkpoint('project-export-' + label);
  const artifact = await send('exportProject');
  const envelope = await readArtifact(send, artifact);
  checkpoint('project-envelope-' + label);
  assert.equal(envelope.format, 'crystal-project-text'); assert.equal(envelope.version, 1); assert.equal(envelope.encoding, 'utf-8');
  assert.equal(sha256(envelope.text), envelope.sha256); assert.equal(Buffer.byteLength(envelope.text), envelope.bytes);
  const project = JSON.parse(envelope.text), saved = project.runs.find(item => item.runId === runId); assert.ok(saved);
  checkpoint('project-saved-hashes-' + label);
  assert.equal(saved.manifest.sourceHash, saved.source.hash); assert.equal(saved.manifest.inputHash, saved.input.hash);
  assert.equal(sha256(saved.source.source), saved.source.hash); assert.equal(sha256(JSON.stringify(saved.input.inputs)), saved.input.hash);
  assert.equal(sha256(saved.emittedJavaScript), saved.manifest.emittedHash);
  return { envelope, project, saved };
}

function manifestNormalizer(saved) {
  const manifest = saved.manifest, coverage = manifest.coverage;
  const ids = new Map([[saved.runId, 'issued:run']]);
  for (const [kind, entries] of [['catalogue', coverage.catalogues], ['scenario', coverage.scenarios], ['collection', coverage.collections]]) {
    assert.ok(Array.isArray(entries));
    entries.forEach((entry, index) => { const ref = entry.ref ?? entry; ids.set(ref.id, 'issued:' + kind + ':' + index); });
  }
  const visit = value => {
    if (typeof value === 'string') return ids.get(value) ?? value;
    if (Array.isArray(value)) return value.map(visit);
    if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, visit(item)]));
    return value;
  };
  return visit;
}

function manifestScience(saved) {
  const manifest = saved.manifest;
  return manifestNormalizer(saved)({ sourceHash: manifest.sourceHash, inputHash: manifest.inputHash, emittedHash: manifest.emittedHash,
    releaseId: manifest.releaseId, versions: manifest.versions, budget: manifest.budget,
    packs: manifest.packs, models: manifest.models, scenarios: manifest.scenarios, coverage: manifest.coverage });
}

function scientificViews(result, saved, { studies, referenceSHA256, label }) {
  const identities = new Map();
  // These are immutable artifact envelope identities, independently verified
  // against the actual stored row bytes before their semantic comparison.
  for (const descriptor of result.descriptors) {
    const ref = descriptor.dataArtifact;
    if (ref && !identities.has(ref.id)) identities.set(ref.id, 'issued:backing:' + identities.size);
  }
  const visit = value => {
    if (typeof value === 'string') return identities.get(value) ?? value;
    if (Array.isArray(value)) return value.map(visit);
    if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, child]) => [key, visit(child)]));
    return value;
  };
  return result.descriptors.map(descriptor => {
    const { renderStatus, ...data } = descriptor;
    assert.ok(renderStatus === 'pending' || renderStatus === 'not_requested');
    const projection = visit(manifestNormalizer(saved)(normalizeScientificPayload(data, result.rows)));
    if (data.dataArtifact) {
      const rows = result.backingData.get(data.dataArtifact.id); assert.ok(rows);
      // A raw artifact hash changes with issued IDs. Compare its full verified
      // backing rows after only the declared identity normalization instead.
      projection.dataArtifact.hash = sha256(canonical(normalizeScientificPayload(rows, result.rows)));
    }
    if (descriptor.kind === 'routes') {
      checkpoint('route-preimage-' + label);
      const proof = verifyReferenceRouteInput({ descriptor, saved, studies, referenceSHA256,
        onCheckpoint(step, metadata = {}) {
          report.routePreimageChecks ??= [];
          assert.ok(report.routePreimageChecks.length < 64);
          report.routePreimageChecks.push({ mode: label, checkpoint: step, ...metadata });
          checkpoint('route-preimage-' + label + '-' + step);
        },
      });
      const preimage = manifestNormalizer(saved)(proof.preimage);
      const normalizedHash = sha256(canonical(preimage));
      // This comparison receipt is created only after verifying the exact raw
      // native hash. Preserve and compare the entire normalized preimage too.
      projection.route.inputHash = normalizedHash;
      projection.verifiedRouteInputPreimage = preimage;
      report.routeInputBindings ??= [];
      assert.ok(report.routeInputBindings.length < 4);
      report.routeInputBindings.push({ mode: label, actualInputHash: proof.actualHash,
        normalizedPreimageSHA256: normalizedHash, studyId: proof.studyId,
        materialSearch: { ...proof.materialCounts, scope: 'saved-native-query-references',
          catalogueManifestSHA256: saved.manifest.coverage.catalogues[0].manifestSHA256 } });
    }
    return projection;
  });
}

async function stopAndRecover(send, page, visible, inputs, source) {
  const loop = 'import type {StudyContext} from "@crystal/sdk";\nexport default async function main(ctx:StudyContext):Promise<void>{await ctx.log({level:"info",message:"deployed-r1-active"});while(true){}}\n';
  const current = await send('getSource'), input = await send('getInputs');
  const changed = await send('setSource', { expectedRevision: current.revision, source: loop });
  const submitted = await send('submitRun', { sourceRevision: changed.revision, inputRevision: input.revision,
    idempotencyKey: 'deployed-r1:stop:' + (visible ? 'visual' : 'headless'), mode: visible ? 'visual' : 'headless' });
  const deadline = Date.now() + 30000; let active = false;
  while (Date.now() < deadline) {
    const events = await send('readEvents', { runId: submitted.runId, after: 0, limit: 128 });
    if (events.events.some(event => event.type === 'log' && event.payload?.message === 'deployed-r1-active')) { active = true; break; }
    await page.waitForTimeout(25);
  }
  assert.equal(active, true);
  const began = Date.now();
  if (visible) await page.getByRole('button', { name: 'Stop', exact: true }).click();
  else await send('cancelRun', { runId: submitted.runId });
  const stopped = await waitRun(send, submitted.runId); assert.equal(stopped.state, 'cancelled');
  const acknowledgementMs = Date.now() - began; assert.ok(acknowledgementMs < 5000);
  await send('cancelRun', { runId: submitted.runId });
  const recovered = await execute(send, source, inputs, visible ? 'visual' : 'headless', 'deployed-r1:recovery:' + (visible ? 'visual' : 'headless'));
  return { cancelled: true, recovery: recovered.run.state, acknowledgementMs,
    scientificDataSHA256: sha256(canonical(normalizeScientificRows(recovered.rows))) };
}

try {
  assertHostedEnvironment(); assertNoRootExtensions(process.cwd());
  assert.equal(process.argv.length, 2); assert.equal(report.pagesURL, pagesURL);
  assert.equal(report.sourceRepository, 'wowo515151/crystal-developer'); assert.equal(report.sourceRef, 'refs/heads/main');
  const env = process.env;
  assert.match(env.EXPECTED_SOURCE_COMMIT, /^[a-f0-9]{40}$/);
  for (const name of ['EXPECTED_WORKFLOW_RUN_ID', 'EXPECTED_WORKFLOW_RUN_ATTEMPT', 'EXPECTED_PAGES_ARTIFACT_ID']) assert.match(env[name], /^[1-9][0-9]*$/);
  report.expectedBuild = { sourceCommit: env.EXPECTED_SOURCE_COMMIT, runId: env.EXPECTED_WORKFLOW_RUN_ID,
    attempt: env.EXPECTED_WORKFLOW_RUN_ATTEMPT, pagesArtifactId: env.EXPECTED_PAGES_ARTIFACT_ID };
  if (env.VERIFIED_PUBLICATION_TARGET === 'true') {
    report.publicationTarget = verifyPublicationReceipt(readFileSync('published-target-evidence/report.json'), env, report);
    if (env.VERIFIED_PUBLICATION_R1 !== undefined) assert.equal(env.VERIFIED_PUBLICATION_R1, 'true');
  } else {
    assert.equal(env.EXPECTED_SOURCE_COMMIT, report.sourceCommit); assert.equal(env.EXPECTED_WORKFLOW_RUN_ID, report.workflowRunId);
    assert.equal(env.EXPECTED_WORKFLOW_RUN_ATTEMPT, report.workflowRunAttempt);
  }
  checkpoint('publication-binding');
  const releaseFile = await resource('release.json', { inventoried: false, mime: /application\/json/i });
  const inventoryFile = await resource('asset-inventory.json', { inventoried: false, mime: /application\/json/i });
  const packageJSON = JSON.parse(readFileSync('package.json', 'utf8'));
  const toolchain = { node: 'v' + packageJSON.engines.node, npm: packageJSON.engines.npm, vite: packageJSON.devDependencies.vite,
    typescript: packageJSON.dependencies.typescript, monaco: packageJSON.dependencies['monaco-editor'],
    quickjs: packageJSON.dependencies['quickjs-emscripten-core'], quickjsVariant: packageJSON.dependencies['@jitl/quickjs-wasmfile-release-sync'] };
  const bound = assertReleaseBinding({ releaseBytes: releaseFile.body, inventoryBytes: inventoryFile.body }, {
    repository: report.sourceRepository, ref: report.sourceRef, commit: env.EXPECTED_SOURCE_COMMIT,
    runId: env.EXPECTED_WORKFLOW_RUN_ID, attempt: env.EXPECTED_WORKFLOW_RUN_ATTEMPT, base: '/crystal-developer/', toolchain,
    releaseId: env.EXPECTED_RELEASE_ID, releaseSHA256: env.EXPECTED_RELEASE_SHA256,
    inventorySHA256: env.EXPECTED_INVENTORY_SHA256, lockSHA256: env.EXPECTED_LOCK_SHA256,
  });
  const release = bound.release; inventory = bound.inventory;
  const inputs = await json(release.inputs.path); assert.equal(cache.get(release.inputs.path).sha256, release.inputs.sha256);
  const manifest = await json('agent-manifest.json'); requireNativeR1(release, inputs, manifest);
  report.productionBinding = { releaseId: release.releaseId, releaseSHA256: releaseFile.sha256,
    inventorySHA256: inventoryFile.sha256, moduleInventorySHA256: release.moduleInventory.sha256,
    builds: 1, r1Enabled: true, allowLoopbackTestOrigin: false };
  pass('trusted-publication-native-r1-enabled');

  checkpoint('published-documents');
  assert.equal(manifest.examples.length, 1); assert.equal(manifest.examples[0].evidence, 'synthetic_fixture');
  for (const [key, address] of Object.entries(manifest.documents)) {
    safePath(address); assert.ok(['guide', 'help', 'sdk', 'api', 'errors', 'units', 'coverage'].includes(key));
    await resource(address, { mime: key === 'help' ? /text\/html/i : undefined });
  }
  const api = await json(manifest.documents.api), coverage = await json(manifest.documents.coverage);
  assert.equal(api.profile, 'r1'); assert.equal(coverage.profile, 'r1'); assert.equal(coverage.scientificServicesEnabled, true);
  assert.equal(api.identity.releaseId, release.releaseId); assert.equal(api.identity.sourceCommit, release.source.commit);
  assert.ok(api.methods.length > 20 && api.methods.length <= 256);
  const schemaNames = new Set();
  async function schemaReference(ref) {
    assert.match(ref, /^urn:crystal:v1:[A-Z][A-Za-z0-9]*$/);
    if (schemaNames.has(ref)) return;
    assert.ok(schemaNames.size < 512); schemaNames.add(ref);
    const title = ref.slice('urn:crystal:v1:'.length), schema = await json('schemas/v1/' + title + '.schema.json');
    assert.equal(schema.$id, ref); assert.equal(schema.title, title);
    const references = new Set();
    const find = value => {
      if (!value || typeof value !== 'object') return;
      if (typeof value.$ref === 'string') references.add(value.$ref);
      for (const child of Object.values(value)) find(child);
    };
    find(schema);
    for (const reference of references) await schemaReference(reference);
  }
  for (const method of api.methods) {
    for (const ref of [method.requestSchema, method.responseSchema]) {
      await schemaReference(ref);
    }
    await resource('docs/methods/' + method.name + '.txt');
  }
  const example = manifest.examples[0]; assert.equal(example.source, 'examples/synthetic-route-cost.ts');
  const source = (await resource(example.source)).body.toString('utf8'), exampleInputs = await json(example.inputs);
  const expectedReference = JSON.parse(readFileSync('tests/contracts/r1-reference.json', 'utf8')).scriptSha256;
  assert.equal(sha256(source), expectedReference); assert.equal(sha256(readFileSync('tests/contracts/r1-reference.ts')), expectedReference);
  assert.equal(manifest.headless.url, 'headless/index.html');
  const packs = [], studies = [];
  assert.equal(manifest.dataManifests.length, 2);
  for (const pack of manifest.dataManifests) {
    assert.equal(pack.enabled, true); const file = await resource(pack.url, { mime: /application\/json/i });
    assert.equal(file.sha256, pack.sha256);
    const data = JSON.parse(file.body); assert.equal(data.id, pack.id); assert.equal(data.version, pack.version);
    packs.push({ id: pack.id, version: pack.version, manifestSHA256: pack.sha256 });
    if (data.content === 'synthetic') {
      assert.ok(Array.isArray(data.shards) && data.shards.length <= 256);
      const directory = pack.url.slice(0, pack.url.lastIndexOf('/') + 1);
      for (const shard of data.shards.filter(item => item.kind === 'recipes')) {
        safePath(shard.path);
        const file = await resource(directory + shard.path, { limit: 2 * MiB, mime: /application\/json/i });
        assert.equal(file.sha256, shard.sha256); assert.equal(file.body.length, shard.bytes);
        const records = JSON.parse(file.body); assert.ok(Array.isArray(records) && records.length <= 2000);
        for (const record of records.filter(item => item.kind === 'synthetic-reference-study')) {
          assert.equal(record.content, 'synthetic'); assert.ok(studies.length < 16);
          // Only exact binding/preimage ingredients; never source oracle fields.
          studies.push({ id: record.id, specimenId: record.specimenId, phaseId: record.phaseId,
            recipeId: record.recipeId, binding: record.binding, catalogue: record.catalogue,
            context: record.context, costFlow: record.costFlow });
        }
      }
    }
  }
  assert.equal(release.moduleInventory.path, 'module-inventory.json');
  const moduleFile = await resource(release.moduleInventory.path); assert.equal(moduleFile.sha256, release.moduleInventory.sha256);
  const modules = verifyModuleInventory(JSON.parse(moduleFile.body), release);
  pass('published-help-sdk-schemas-packs-and-literal-example', { documents: Object.keys(manifest.documents).length,
    methods: api.methods.length, schemas: schemaNames.size, packs: packs.length, exampleSHA256: expectedReference });

  checkpoint('browser-provision');
  const provision = spawnSync(process.execPath, ['node_modules/playwright/cli.js', 'install', '--with-deps', 'chromium'], { stdio: 'inherit', timeout: 600000 });
  assert.equal(provision.status, 0);
  const { chromium } = await import('@playwright/test');
  browser = await chromium.launch({ headless: true }); report.browserVersion = browser.version();
  context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  await context.route('**/*', route => {
    const address = route.request().url();
    if (!address.startsWith(pagesURL)) {
      observation(report.externalRequests, { addressSHA256: sha256(address) }); return route.abort();
    }
    return route.continue();
  });
  const visual = await context.newPage(), headless = await context.newPage();
  const visualRequests = trackPage(visual, 'visual'), headlessRequests = trackPage(headless, 'headless');
  const visualSend = client(visual, true), headlessSend = client(headless, false);
  try {
    checkpoint('public-entries');
    visualRequests.startNavigation();
    await visual.goto(pagesURL + '?mode=standalone');
    await visual.getByRole('heading', { name: 'JSON command console', exact: true }).waitFor({ timeout: 90000 });
    visualRequests.milestone('console-visible');
    await visual.waitForFunction(() => Boolean(window.crystalDeveloper), null, { timeout: 90000 });
    visualRequests.milestone('facade-ready');
    headlessRequests.startNavigation();
    await headless.goto(new URL(manifest.headless.url, pagesURL).href);
    await headless.waitForFunction(() => document.documentElement.dataset.headlessState === 'ready', null, { timeout: 90000 });
    headlessRequests.milestone('facade-ready');
    assert.equal(await headless.locator('canvas,.monaco-editor').count(), 0);
    const caps = [];
    for (const send of [visualSend, headlessSend]) {
      const capability = await send('getCapabilities'); caps.push(capability);
      assert.equal(capability.protocolVersion, 1); assert.equal(capability.r2, 'unavailable');
      assert.equal(capability.identity.releaseId, release.releaseId);
      assert.equal(capability.identity.sdkVersion, manifest.identity.sdkVersion);
      assert.equal(capability.identity.runtimeVersion, manifest.identity.runtimeVersion);
      assert.ok(capability.methods.includes('submitRun') && capability.methods.includes('importScientificRecord'));
      const reference = await send('getApiReference', { section: 'host' }); assert.ok(reference.methods.length >= 20);
    }
    assert.deepEqual(caps[0], caps[1]);
    pass('actual-default-visual-and-minimal-public-facades');

    checkpoint('exact-reference');
    // Align real revisions through CAS; revision/hash mismatches are never normalized away.
    const sources = await Promise.all([visualSend('getSource'), headlessSend('getSource')]);
    const targetRevision = Math.max(...sources.map(item => item.revision)) + 2;
    for (const send of [visualSend, headlessSend]) {
      let current = await send('getSource');
      while (current.revision < targetRevision - 1) current = await send('setSource', {
        expectedRevision: current.revision, source: '// bounded public verification alignment ' + current.revision });
    }
    const a = await execute(visualSend, source, exampleInputs, 'visual', 'deployed-r1:reference', visualRequests);
    report.r1FirstUse = { visualPlain: await visualRequests.firstUseSnapshot(modules) }; save();
    const b = await execute(headlessSend, source, exampleInputs, 'headless', 'deployed-r1:reference', headlessRequests);
    report.r1FirstUse.headless = await headlessRequests.firstUseSnapshot(modules); save();
    assert.equal(a.source.revision, b.source.revision); assert.equal(a.input.revision, b.input.revision);
    assert.equal(a.source.hash, b.source.hash); assert.equal(a.input.hash, b.input.hash);
    for (const result of [a, b]) {
      assert.equal(result.run.releaseId, release.releaseId); assert.equal(result.run.registryHash, caps[0].registryHash);
      assert.equal(result.run.compilerVersion, toolchain.typescript); assert.equal(result.run.runtimeVersion, manifest.identity.runtimeVersion);
      assert.equal(result.rows.length, 2);
      assert.deepEqual(result.rows.map(row => row.cost.perKgAccepted.value).sort(), ['35', '40']);
      const zt = result.rows.map(row => { assert.equal(row.properties.zt.status, 'known'); return row.properties.zt.value; }).sort((x, y) => x - y);
      assert.ok(Math.abs(zt[0] - 0.81) <= 1e-12 && Math.abs(zt[1] - 1) <= 1e-12);
      assert.ok(result.rows.every(row => row.properties.conditions.temperature.value === 500
        && row.properties.conditions.temperature.unit === 'K' && row.properties.conditions.form === 'dense-polycrystalline-pellet'
        && row.provenance.origin === 'synthetic_fixture' && row.cost.completeness === 'scenario_total'));
    }
    const scientific = canonical(normalizeScientificRows(a.rows));
    assert.equal(canonical(normalizeScientificRows(b.rows)), scientific); assert.deepEqual(a.summary, b.summary);
    assert.ok(a.descriptors.length > 0 && a.descriptors.every(item => item.renderStatus === 'pending'));
    assert.ok(b.descriptors.length > 0 && b.descriptors.every(item => item.renderStatus === 'not_requested'));
    report.equivalence = { sourceHash: a.source.hash, inputHash: a.input.hash, sourceRevision: a.source.revision,
      inputRevision: a.input.revision, scientificDataSHA256: sha256(scientific), rows: a.rows.length,
      summarySHA256: sha256(canonical(a.summary)), headlessViewCount: b.descriptors.length };
    pass('literal-published-reference-full-scientific-equivalence');
    pass('headless-durable-view-data-not-requested');

    checkpoint('r1-first-use-budget');
    assertR1FirstUseBudget(report.r1FirstUse.visualPlain); assertR1FirstUseBudget(report.r1FirstUse.headless);
    pass('actual-r1-first-reference-bytes-and-milestones');

    checkpoint('saved-manifest');
    const visualExport = await exported(visualSend, a.run.runId, 'visual'), headlessExport = await exported(headlessSend, b.run.runId, 'headless');
    for (const [label, result, saved] of [['visual', a, visualExport.saved], ['headless', b, headlessExport.saved]]) {
      checkpoint('manifest-bindings-' + label);
      assert.equal(saved.source.hash, result.source.hash); assert.equal(saved.input.hash, result.input.hash);
      assert.equal(saved.manifest.releaseId, release.releaseId); assert.equal(saved.manifest.versions.sdk, manifest.identity.sdkVersion);
      assert.equal(saved.manifest.versions.compiler, toolchain.typescript); assert.equal(saved.manifest.versions.runtime, manifest.identity.runtimeVersion);
      checkpoint('manifest-packs-' + label);
      sameData(saved.manifest.packs, packs, 'published-pack-bindings-' + label);
      assert.ok(saved.manifest.scenarios.length > 0);
      checkpoint('manifest-scenarios-' + label);
      for (const scenario of saved.manifest.scenarios) {
        let value = saved.input.inputs; for (const key of scenario.inputPath) value = value[key];
        assert.equal(sha256(JSON.stringify(value)), scenario.inputHash); assert.match(scenario.normalizedHash, /^[a-f0-9]{64}$/);
      }
      checkpoint('manifest-coverage-' + label);
      assert.ok(saved.manifest.coverage.catalogues.length > 0);
      for (const catalogue of saved.manifest.coverage.catalogues) assert.ok(packs.some(pack => pack.manifestSHA256 === catalogue.manifestSHA256));
    }
    checkpoint('manifest-scientific-comparison');
    const manifestA = manifestScience(visualExport.saved), manifestB = manifestScience(headlessExport.saved);
    sameData(manifestA, manifestB, 'manifest-science');
    const viewsA = scientificViews(a, visualExport.saved, { studies, referenceSHA256: expectedReference, label: 'visual' });
    const viewsB = scientificViews(b, headlessExport.saved, { studies, referenceSHA256: expectedReference, label: 'headless' });
    assert.equal(viewsA.length, viewsB.length);
    for (let index = 0; index < viewsA.length; index++) {
      const kind = viewsA[index].kind;
      assert.ok(['table', 'scatter', 'line', 'routes', 'costs', 'crystal'].includes(kind));
      checkpoint('view-scientific-' + kind);
      sameData(viewsA[index], viewsB[index], 'view-science-' + kind);
    }
    const viewScience = canonical(viewsA);
    report.equivalence.viewScientificDataSHA256 = sha256(viewScience);
    report.manifestBinding = { scientificManifestSHA256: sha256(canonical(manifestA)), emittedHash: visualExport.saved.manifest.emittedHash,
      packs, scenarios: visualExport.saved.manifest.scenarios.map(item => ({ inputHash: item.inputHash, normalizedHash: item.normalizedHash })) };
    pass('immutable-source-input-manifest-and-pack-binding');

    checkpoint('visible-result-and-transfer');
    await visual.getByRole('tab', { name: 'Table', exact: true }).click();
    await visual.locator('#output-panel table').first().waitFor({ timeout: 30000 });
    assert.ok(await visual.locator('#output-panel table tbody tr').count() > 0);
    const before = await visualSend('getSource'), beforeInput = await visualSend('getInputs');
    const imported = await visualSend('importProject', { data: visualExport.envelope });
    assert.equal(imported.imported, true); assert.equal(imported.executed, false); assert.equal(imported.activeProjectUnchanged, true);
    assert.equal(imported.transferSHA256, visualExport.envelope.sha256); assert.equal(imported.transferBytes, visualExport.envelope.bytes);
    assert.deepEqual(imported.revisionHashes, visualExport.project.revisions.map(item => item.hash));
    assert.deepEqual(imported.inputHashes, visualExport.project.revisions.map(item => item.document.input.hash));
    assert.deepEqual(imported.runHashes, visualExport.project.runs.map(item => item.hash));
    assert.deepEqual(imported.runInputHashes, visualExport.project.runs.map(item => item.input.hash));
    assert.deepEqual(await visualSend('getSource'), before); assert.deepEqual(await visualSend('getInputs'), beforeInput);
    pass('visible-result-project-export-exact-text-inert-import', { transferSHA256: imported.transferSHA256,
      bytes: imported.transferBytes, revisions: imported.revisionHashes.length, runs: imported.runHashes.length });

    checkpoint('quarantined-scientific-import');
    const panel = visual.locator('.scientific-imports');
    const fixtureText = readFileSync('tests/r1-deployed/quarantine-structure.json', 'utf8');
    await panel.getByRole('textbox', { name: 'Canonical scientific JSON (512 KiB UTF-8 maximum)', exact: true }).fill(fixtureText);
    await panel.getByRole('button', { name: 'Retain scientific JSON', exact: true }).click();
    await panel.getByRole('status').filter({ hasText: /^(Record retained|Existing record retained)/ }).waitFor({ timeout: 30000 });
    const evidence = await visualSend('listImportedEvidence', { offset: 0, limit: 20 });
    const retained = evidence.rows.find(item => item.sourceHash === sha256(fixtureText)); assert.ok(retained);
    assert.equal(retained.eligibility, 'quarantined');
    assert.deepEqual(await visualSend('getSource'), before); assert.deepEqual(await visualSend('getInputs'), beforeInput);
    assert.equal((await visualSend('getRun', { runId: a.run.runId })).state, 'succeeded');
    pass('visible-scientific-import-remains-quarantined-and-inert', { sourceSHA256: sha256(fixtureText), records: evidence.total });

    checkpoint('stop-recovery');
    report.stop = { visual: await stopAndRecover(visualSend, visual, true, exampleInputs, source),
      headless: await stopAndRecover(headlessSend, headless, false, exampleInputs, source) };
    assert.equal(report.stop.visual.scientificDataSHA256, sha256(scientific));
    assert.equal(report.stop.headless.scientificDataSHA256, sha256(scientific));
    pass('public-stop-idempotent-cancel-and-full-scientific-recovery');

    checkpoint('public-module-receipts');
    report.headlessLoaded = await headlessRequests.proof(modules, true);
    report.visualLoaded = await visualRequests.proof(modules, false);
    assert.ok(report.visualLoaded.packages.includes('react'));
    pass('loaded-public-js-and-worker-hashes-prove-minimal-module-inventory');

    checkpoint('owned-cleanup');
    headlessRequests.beginClosing(); visualRequests.beginClosing();
    await headless.getByRole('button', { name: 'Close session', exact: true }).click();
    await headless.waitForFunction(() => document.documentElement.dataset.headlessState === 'closed');
    assert.equal(await headless.evaluate(() => window.crystalDeveloper === undefined), true);
    // Native session is used solely to dispose resources owned by this page, never for a science command.
    await visual.evaluate(() => window.crystalWorkbench.dispose());
    await Promise.all([headlessRequests.drained(), visualRequests.drained()]);
    pass('owned-session-workers-drain-and-facade-closes');
  } finally {
    for (const page of [headless, visual]) {
      try { await page.close(); } catch (error) { report.cleanupFailures.push(safeFailure(error, 'page-close')); }
    }
  }
  checkpoint('final-observations');
  assert.deepEqual(report.pageErrors, []); assert.deepEqual(report.consoleErrors, []); assert.deepEqual(report.externalRequests, []);
  assert.deepEqual(report.requestFailures.filter(item => !item.expectedCancellation), []); assert.deepEqual(report.cleanupFailures, []);
  assert.notEqual(report.observationOverflow, true);
  report.caseCount = report.checks.length; report.state = 'succeeded';
} catch (error) {
  report.state = 'failed'; report.failure = safeFailure(error, phase); process.exitCode = 1;
} finally {
  for (const [name, item] of [['context', context], ['browser', browser]]) {
    try { await item?.close(); } catch (error) { report.cleanupFailures.push(safeFailure(error, name + '-close')); report.state = 'failed'; process.exitCode = 1; }
  }
  report.sourceHashes = Object.fromEntries(['scripts/check-r1-deployed.mjs', 'scripts/r1-deployed-proof.mjs',
    'scripts/r1-deployed-proof.test.mjs', 'tests/r1-deployed/quarantine-structure.json', 'docs/r1-deployed.md',
    'scripts/r1-first-use.mjs', 'scripts/r1-first-use.test.mjs', 'docs/r1-first-use.md',
    'scripts/release-binding.mjs', 'scripts/publication-fetch.mjs', 'tests/contracts/r1-reference.ts', 'tests/contracts/r1-reference.json']
    .map(file => [file, sha256(readFileSync(file))]));
  save();
}
