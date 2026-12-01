import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { cpus, totalmem } from 'node:os';
import { randomBytes } from 'node:crypto';
import { assertHostedEnvironment } from './acquisition.mjs';
import { assertNoRootExtensions } from './bootstrap-policy.mjs';
import { assertReleaseBinding } from './release-binding.mjs';
import { publicationFetch } from './publication-fetch.mjs';
import { installCanvasPresentationObserver } from './canvas-presentation-observer.mjs';
import { R1FirstUse, assertR1FirstUseBudget, R1RenderedUse, assertR1RenderedUseBudget, r1GraphicsPolicy, withR1Deadline, resolveR1WorkerIdentity } from './r1-first-use.mjs';
import { pagesURL, sha256, safePath, publicPath, canonical, differenceMetadata, verifyReferenceRouteInput, normalizeScientificRows, normalizeScientificPayload,
  verifyModuleInventory, loadedModuleProof, requireNativeR1, safeFailure, verifyPublicationReceipt,
  buildViewerReferenceSource, verifyViewerReferenceRouteInput, viewerTailSHA256 } from './r1-deployed-proof.mjs';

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
    'Read-only publication verification in the selected hosted Playwright engine against the exact HTTPS Pages origin; no build, flag change, deploy or certificate bypass.',
    'Complements the preceding R0 compatibility/full-inventory gate. This gate fetches relevant documentation, pack manifests and actual loaded resources.',
    'Unchanged published synthetic reference; financial decimal strings are exact and physical hand examples use a declared 1e-12 tolerance.',
    'Additional viewer study preserves the literal science and binds independent real JARVIS geometry; no geometry/property/phase transfer to the synthetic pellet is claimed.',
    'Independent runs normalize only issued evaluation/route/cost IDs and exact lineage references. Manifest comparison additionally normalizes issued catalogue/scenario/collection/run handles.',
    'Presentation descriptors differ by renderStatus; the scientific comparison retains all row conditions, units, evidence, source hashes and financial proof bindings.',
    'One quarantined structure import exercises inert user evidence; it does not promote the record or establish measured science.',
    'Responsive checks resize the same desktop browser page; no touch, physical-device, Safari/iOS, Android or reference-hardware observation is claimed.',
    'Stop host roundtrip includes driver/actionability/public polling; DOM acknowledgement uses one page clock. Neither proves the unknown hard-Worker-termination latency.',
    'No source, emitted JavaScript, source map, artifact/project/result body, exception message or stack is written to the evidence report.',
  ],
};
let phase = 'guards', browser, context, browserEngine, networkProfile, canvasObserver;
const networkControllers = [];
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
function requireCheck(condition, code) { if (!condition) throw Object.assign(new Error(), { code }); }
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
    inventory, binding: report.productionBinding, browser: browserEngine });
  const firstUsePending = [];
  let measuringFirstUse = true, navigationStart;
  let viewer; const viewerPending = [];
  const initialCodeBodies = new Map(); let viewerJournalActive = true;
  let closing = false;
  const workerIdentityPending = [];
  async function responsesReady() {
    await withR1Deadline(async () => {
      let offset = 0;
      while (offset < pending.length) { const next = pending.length; await Promise.all(pending.slice(offset, next)); offset = next; }
    }, { code: 'R1_RESPONSE_DRAIN_TIMEOUT' });
    assert.deepEqual(report.pageErrors, []);
  }
  async function workerIdentityReady() {
    let offset = 0;
    while (offset < workerIdentityPending.length) { const next = workerIdentityPending.length; await Promise.all(workerIdentityPending.slice(offset, next)); offset = next; }
  }
  page.on('pageerror', error => { observation(report.pageErrors, { page: label, ...safeFailure(error, phase) }); });
  page.on('console', message => {
    if (message.type() === 'error') observation(report.consoleErrors, { page: label, phase, argumentCount: message.args().length });
  });
  page.on('worker', worker => {
    const measure = measuringFirstUse;
    let ownedPageURL;
    try { ownedPageURL = page.url(); } catch { /* A root-relative event fails closed without its captured owned base. */ }
    if (workerIdentityPending.length >= 64) { observation(report.pageErrors, { page: label, phase: 'worker-identity', code: 'R1_WORKER_IDENTITY_LIMIT' }); return; }
    const task = resolveR1WorkerIdentity(worker, inventory, metadata => {
      report.workerIdentityObservations ??= []; observation(report.workerIdentityObservations, { page: label, ...metadata });
    }, { ownedPageURL }).then(identity => {
      workers.add(identity.url); if (measure) firstUse.worker(identity.path);
      report.workerIdentities ??= [];
      observation(report.workerIdentities, { page: label, path: identity.path, source: identity.source, inventorySHA256: identity.inventorySHA256,
        ...(identity.eventBinding ? { eventBinding: identity.eventBinding, baseURLSHA256: identity.baseURLSHA256 } : {}),
        measuredFirstUseWindow: measure, byteProof: 'required-in-first-use-or-final-loaded-module-proof' });
    }).catch(error => observation(report.pageErrors, { page: label, ...safeFailure(error, 'worker-identity') }));
    workerIdentityPending.push(task);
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
    const measuredViewer = viewer;
    const observed = (async () => {
      const relative = publicPath(response.url()); resources.add(relative);
      assert.ok(response.status() === 200 || response.status() === 304);
      const code = /\.(?:[cm]?js|wasm|css)$/.test(relative);
      if (code || measure || measuredViewer) {
        const body = await response.body(); assert.ok(body.length <= 100 * MiB);
        const entry = inventory.files.find(item => item.path === relative);
        assert.ok(entry); assert.equal(body.length, entry.bytes); assert.equal(sha256(body), entry.sha256);
        if (relative.endsWith('.js')) scripts.add(relative);
        if (measure) firstUse.observe({ path: relative, body, status: response.status(),
          contentEncoding: response.headers()['content-encoding'] });
        const recorded = { path: relative, body, status: response.status(), contentEncoding: response.headers()['content-encoding'] };
        // Journal independently of window ownership, including responses whose
        // bodies complete after an older owner's immutable snapshot.
        if (label === 'visual' && viewerJournalActive && code && !initialCodeBodies.has(relative)) initialCodeBodies.set(relative, recorded);
        if (measuredViewer) measuredViewer.observe(recorded);
      }
    })().catch(error => { observation(report.pageErrors, { page: label, ...safeFailure(error, phase) }); });
    pending.push(observed);
    if (measure) firstUsePending.push(observed);
    if (measuredViewer) viewerPending.push(observed);
  });
  return {
    scripts, workers, resources,
    workerIdentityReady,
    elapsed() { assert.equal(typeof navigationStart, 'number'); return performance.now() - navigationStart; },
    beginViewers(baseline, reuse = 'initial-viewer-window') {
      assert.equal(measuringFirstUse, false); assert.equal(viewer, undefined);
      viewer = new R1RenderedUse({ baseline, inventory, graphics: report.graphics, reuse });
      viewer.includeCodeTails(initialCodeBodies.values()); return viewer;
    },
    async viewerSnapshot(stage, modules) {
      await page.waitForLoadState('networkidle', { timeout: 30000 }); await responsesReady(); await Promise.all(viewerPending);
      viewer.includeCodeTails(initialCodeBodies.values()); return viewer.snapshot({ stage, modules });
    },
    async endViewers() { await responsesReady(); viewer?.includeCodeTails(initialCodeBodies.values()); viewer = undefined; },
    async finishViewerJournal() { assert.equal(viewer, undefined); await responsesReady(); initialCodeBodies.clear(); viewerJournalActive = false; },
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
      await workerIdentityReady();
      await Promise.all(firstUsePending);
      assert.deepEqual(report.pageErrors, []);
      const measured = firstUse.snapshot({ modules }); measured.environment.browserVersion = report.browserVersion;
      measured.environment.throttling = networkProfile === 'unthrottled' ? 'none' : networkProfile;
      measured.environment.networkSimulation = networkProfile === 'unthrottled' ? 'none' : 'requested-closed-profile; actual-main-and-Worker-rule-proof-reported-separately';
      measured.environment.CPUThrottlingRate = 1; return measured;
    },
    async proof(modules, minimal) {
      await workerIdentityReady();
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
    async drained() { await Promise.all(closings); assert.equal(page.workers().length, 0); await workerIdentityReady(); await Promise.all(pending); },
  };
}

function client(page, visible) {
  let sequence = 0;
  return async (method, args = {}, publicDispatchTiming) => {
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
    } else if (publicDispatchTiming) {
      const measured = await page.evaluate(async command => {
        const began = performance.now();
        const response = await window.crystalDeveloper.dispatch(command);
        return { response, elapsedMs: performance.now() - began };
      }, command);
      assert.ok(Number.isFinite(measured.elapsedMs) && measured.elapsedMs >= 0);
      Object.assign(publicDispatchTiming, { state: 'observed', publicDispatchResponseMs: measured.elapsedMs,
        clock: 'owned-page-performance.now', scope: 'public-facade-dispatch-call-through-resolved-response; not-UI-ack-or-Worker-termination' });
      result = measured.response;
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

function scientificViews(result, saved, { studies, referenceSHA256, label, viewerSource }) {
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
      const verify = viewerSource ? verifyViewerReferenceRouteInput : verifyReferenceRouteInput;
      const proof = verify({ descriptor, saved, studies, referenceSHA256, ...viewerSource,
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

// Passed to Playwright as first-party external observation; it calls no app services.
function installStopAcknowledgement(button) {
  if (!(button instanceof HTMLButtonElement) || !button.isConnected || button.disabled)
    throw Object.assign(new Error(), { code: 'R1_STOP_BUTTON_NOT_ACTIVE' });
  let started, settled = false, timer, resolveResult;
  const result = new Promise(resolve => { resolveResult = resolve; });
  const observer = new MutationObserver(inspect);
  const cleaned = { observer: false, listener: false, timer: false }, cleanupFailures = new Set();
  function cleanup() {
    for (const [step, release] of [
      ['observer', () => observer.disconnect()],
      ['listener', () => button.removeEventListener('click', clicked, true)],
      ['timer', () => clearTimeout(timer)],
    ]) {
      if (cleaned[step]) continue;
      try { release(); cleaned[step] = true; } catch { cleanupFailures.add(step); }
    }
    const cleanupComplete = Object.values(cleaned).every(Boolean);
    return { disposed: cleanupComplete && cleanupFailures.size === 0, cleanupComplete, failedSteps: [...cleanupFailures] };
  }
  function finish(value) {
    if (settled) return;
    settled = true;
    const cleanupState = cleanup();
    resolveResult({ ...value, clock: 'owned-page-performance.now',
      scope: 'trusted-visible-Stop-click-to-original-button-disabled-DOM-observation; not-paint-or-Worker-termination',
      trustedClickObserved: started !== undefined, originalButtonRetained: button.isConnected,
      targetMs: 250, targetComparisonOnly: true, cleanup: cleanupState });
  }
  function inspect() {
    if (settled || started === undefined) return;
    if (!button.isConnected) { finish({ state: 'unavailable', reason: 'original-button-detached-or-replaced', targetMet: null }); return; }
    if (button.disabled) {
      const trustedClickToDisabledMs = performance.now() - started;
      finish({ state: 'observed', trustedClickToDisabledMs, disabledObserved: true, targetMet: trustedClickToDisabledMs <= 250 });
    }
  }
  function clicked(event) {
    if (settled || !event.isTrusted || started !== undefined) return;
    started = performance.now(); clearTimeout(timer);
    timer = setTimeout(() => finish({ state: 'unavailable', reason: 'DOM-ack-observation-deadline', targetMet: null }), 5000);
    // React may commit during this click. Read only the retained original button.
    queueMicrotask(inspect);
  }
  observer.observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['disabled'] });
  button.addEventListener('click', clicked, true);
  timer = setTimeout(() => finish({ state: 'unavailable', reason: 'trusted-click-not-observed', targetMet: null }), 30000);
  return { read: () => result, dispose: () => { finish({ state: 'unavailable', reason: 'observer-disposed', targetMet: null }); return cleanup(); } };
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
  const mode = visible ? 'visual' : 'headless', publicDispatchTiming = {}, stopButton = page.getByRole('button', { name: 'Stop', exact: true });
  let acknowledgementObserver, hostObservedTerminalRoundtripMs, uiAcknowledgement;
  try {
    if (visible) acknowledgementObserver = await withR1Deadline(() => stopButton.evaluateHandle(installStopAcknowledgement), { code: 'R1_STOP_OBSERVER_SETUP_TIMEOUT' });
    const began = Date.now();
    if (visible) await stopButton.click();
    else await send('cancelRun', { runId: submitted.runId }, publicDispatchTiming);
    const stopped = await waitRun(send, submitted.runId);
    hostObservedTerminalRoundtripMs = Date.now() - began;
    if (visible) uiAcknowledgement = await withR1Deadline(() => acknowledgementObserver.evaluate(observer => observer.read()), { code: 'R1_STOP_DOM_ACK_READ_TIMEOUT' });
    report.stop ??= {};
    report.stop[mode] = { cancelled: stopped.state === 'cancelled', hostObservedTerminalRoundtripMs,
      acknowledgementMs: hostObservedTerminalRoundtripMs, acknowledgementMsAlias: 'deprecated-alias-of-hostObservedTerminalRoundtripMs',
      hostRoundtripClock: 'driver-Node-Date.now',
      hostRoundtripScope: 'before-Playwright-click-or-public-dispatch-through-public-getRun-terminal-poll; includes-driver-actionability-and-polling',
      integrationDeadlineMs: 5000, integrationDeadlineMet: hostObservedTerminalRoundtripMs < 5000,
      uiAcknowledgement: visible ? uiAcknowledgement : { state: 'not-applicable', reason: 'minimal-headless-entry-has-no-visible-Stop-control' },
      publicCancelResponse: visible ? { state: 'not-measured', reason: 'visible-Stop-uses-product-click-handler' } : publicDispatchTiming,
      hardWorkerTermination: { state: 'unknown', targetMs: 1000, targetMet: null,
        reason: 'no-clock-aligned-current-runtime-Worker-termination-observation; terminal-state-and-response-do-not-prove-termination-latency' } };
    save();
    assert.equal(stopped.state, 'cancelled'); assert.ok(hostObservedTerminalRoundtripMs < 5000);
  } finally {
    if (acknowledgementObserver) {
      try {
        const disposed = await withR1Deadline(() => acknowledgementObserver.evaluate(observer => observer.dispose()), { code: 'R1_STOP_OBSERVER_CLEANUP_TIMEOUT' });
        report.stopObserverCleanup ??= {}; report.stopObserverCleanup[mode] = disposed; save();
        requireCheck(disposed.disposed === true, 'R1_STOP_OBSERVER_CLEANUP_FAILED');
      } finally { await withR1Deadline(() => acknowledgementObserver.dispose(), { code: 'R1_STOP_OBSERVER_HANDLE_CLOSE_TIMEOUT' }); }
    }
  }
  await send('cancelRun', { runId: submitted.runId });
  const recovered = await execute(send, source, inputs, visible ? 'visual' : 'headless', 'deployed-r1:recovery:' + (visible ? 'visual' : 'headless'));
  return { ...report.stop[mode], cancelled: true, recovery: recovered.run.state,
    scientificDataSHA256: sha256(canonical(normalizeScientificRows(recovered.rows))) };
}

async function responsiveConsole(page, send, expectedCapabilities) {
  const beforeSource = await send('getSource'), beforeInput = await send('getInputs');
  const profiles = [{ name: 'desktop', width: 1440, height: 1000 }, { name: 'phone-viewport', width: 390, height: 844 }, { name: 'tablet-viewport', width: 768, height: 1024 }];
  report.responsive = { engine: browserEngine, browserVersion: report.browserVersion, kind: 'same-page-viewport-resize',
    input: 'Playwright mouse-and-keyboard; no-touch-emulation', hostedHardware: 'github-hosted-ubuntu-24.04',
    networkProfile, CPUThrottlingRate: 1, HTTPPolicy: 'existing-same-origin-routing; HTTP-cache-disabled-by-Playwright-routing', profiles: [] };
  try {
    const usePlain = page.getByRole('button', { name: 'Use plain editor', exact: true });
    if (await usePlain.count()) await usePlain.click();
    for (const profile of profiles) {
      checkpoint('responsive-' + profile.name);
      await page.setViewportSize({ width: profile.width, height: profile.height });
      await page.getByRole('button', { name: 'Restore split', exact: true }).click();
      const editor = page.getByRole('textbox', { name: 'Study source, plain editor', exact: true });
      await editor.waitFor(); assert.equal(await editor.inputValue(), beforeSource.source);
      await page.getByRole('button', { name: 'Focus source', exact: true }).click();
      assert.equal(await page.locator('#source-pane').isVisible(), true); assert.equal(await page.locator('#results-pane').isVisible(), false);
      assert.equal(await page.getByRole('button', { name: 'Focus source', exact: true }).getAttribute('aria-pressed'), 'true');
      await page.getByRole('button', { name: 'Focus results', exact: true }).click();
      assert.equal(await page.locator('#source-pane').isVisible(), false); assert.equal(await page.locator('#results-pane').isVisible(), true);
      await page.getByRole('button', { name: 'Restore split', exact: true }).click();
      assert.equal(await page.locator('#source-pane').isVisible(), true); assert.equal(await page.locator('#results-pane').isVisible(), true);
      const separator = page.getByRole('separator', { name: 'Resize source and results', exact: true });
      if (profile.width > 1100) {
        await separator.focus(); assert.equal(await separator.evaluate(element => element === document.activeElement), true);
        for (const [key, value] of [['ArrowRight', '55'], ['End', '70'], ['Home', '30'], ['Enter', '50']]) {
          await separator.press(key); assert.equal(await separator.getAttribute('aria-valuenow'), value);
        }
      } else assert.equal(await separator.isVisible(), false);

      // Exercise the real browser clipboard or the application's labelled
      // fallback. No API is stubbed and no unrelated clipboard text is used.
      await page.getByRole('button', { name: 'Copy source', exact: true }).click();
      await page.waitForFunction(() => /^(Source copied\.|Clipboard access is unavailable\.)/.test(document.querySelector('.notice')?.textContent ?? ''));
      const copyField = page.getByRole('textbox', { name: 'Source to copy', exact: true });
      const copyFallback = await copyField.count() > 0;
      if (copyFallback) { assert.equal(await copyField.inputValue(), beforeSource.source); await page.getByRole('button', { name: 'Close clipboard field', exact: true }).click(); }
      await page.getByRole('button', { name: 'Paste source', exact: true }).click();
      await page.waitForFunction(() => /^(Source replaced\.|Paste into the field below)/.test(document.querySelector('.notice')?.textContent ?? ''));
      const pasteField = page.getByRole('textbox', { name: 'Source to paste', exact: true });
      const pasteFallback = await pasteField.count() > 0;
      if (pasteFallback) { await pasteField.fill(beforeSource.source); await page.getByRole('button', { name: 'Replace source', exact: true }).click(); }
      assert.equal(await editor.inputValue(), beforeSource.source);

      const request = page.getByRole('textbox', { name: 'JSON request', exact: true });
      await request.scrollIntoViewIfNeeded(); await request.focus();
      assert.equal(await request.evaluate(element => element === document.activeElement), true);
      await request.press('Tab');
      const runCommand = page.getByRole('button', { name: 'Run command', exact: true });
      assert.equal(await runCommand.evaluate(element => element === document.activeElement), true);
      sameData(await send('getCapabilities'), expectedCapabilities, 'responsive-public-capabilities');
      const response = page.getByRole('textbox', { name: 'JSON response', exact: true });
      await response.focus(); assert.equal(await response.evaluate(element => element === document.activeElement && element.readOnly), true);
      const requestBox = await request.boundingBox(), responseBox = await response.boundingBox(), buttonBox = await runCommand.boundingBox();
      for (const box of [requestBox, responseBox, buttonBox]) { assert.ok(box && box.width > 0 && box.x >= -1 && box.x + box.width <= profile.width + 1); }
      const layout = await page.evaluate(() => ({ viewportWidth: window.innerWidth, documentWidth: document.documentElement.scrollWidth }));
      assert.equal(layout.viewportWidth, profile.width); assert.ok(layout.documentWidth <= profile.width + 1);
      assert.deepEqual(await send('getSource'), beforeSource); assert.deepEqual(await send('getInputs'), beforeInput);
      report.responsive.profiles.push({ ...profile, copyFallback, pasteFallback, sourceSHA256: beforeSource.hash,
        inputSHA256: beforeInput.hash, consoleKeyboardFocus: true, sourceResultsFocusRestore: true,
        splitter: profile.width > 1100 ? 'actual-keyboard-30-to-70-restored50' : 'hidden-stacked-layout',
        documentWidth: layout.documentWidth, additionalStudiesSubmitted: 0 }); save();
    }
  } finally { await page.setViewportSize({ width: 1440, height: 1000 }); }
}

async function observeGraphics(page) {
  checkpoint('observed-graphics-capability');
  const probe = await withR1Deadline(() => page.evaluate(async () => {
    const canvas = document.createElement('canvas');
    const value = { available: false, attempted: [], selectedContext: null, contextAPIErrors: 0,
      contextLossSupported: false, lossRequested: false, lossObserved: null, detachedAndBufferReset: false };
    let gl;
    try {
      for (const kind of ['webgl2', 'webgl']) {
        value.attempted.push(kind);
        try { gl = canvas.getContext(kind); } catch { value.contextAPIErrors++; }
        if (gl) { value.selectedContext = kind; break; }
      }
      value.available = Boolean(gl && !gl.isContextLost());
      if (gl) {
        const loss = gl.getExtension('WEBGL_lose_context'); value.contextLossSupported = Boolean(loss);
        if (loss) { loss.loseContext(); value.lossRequested = true; await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))); value.lossObserved = gl.isContextLost(); }
      }
    } finally { canvas.width = 0; canvas.height = 0; canvas.remove(); value.detachedAndBufferReset = !canvas.isConnected && canvas.width === 0 && canvas.height === 0; }
    return value;
  }), { code: 'GRAPHICS_CAPABILITY_TIMEOUT' });
  assert.equal(typeof probe.available, 'boolean'); assert.equal(probe.detachedAndBufferReset, true);
  report.graphicsCapability = { engine: browserEngine, browserVersion: report.browserVersion, requiredGraphicsBaseline: browserEngine === 'chromium',
    method: 'separate-owned-capability-canvas; WebGL2-then-WebGL1; not-a-crystal-render',
    scope: 'observed-in-this-hosted-page; precedes-viewer-windows-and-may-initialize-the-graphics-driver', probe,
    contextDisposition: probe.lossObserved === true ? 'owned-context-loss-requested-and-observed' : 'canvas-detached-and-buffer-reset; context-final-release-at-owned-page-close-if-allocated' }; save();
  if (probe.contextLossSupported && probe.lossObserved !== true) throw Object.assign(new Error(), { code: 'R1_GRAPHICS_PROBE_CLEANUP_FAILED' });
  report.graphics = r1GraphicsPolicy({ browser: browserEngine, available: probe.available }); save();
}

async function renderReference(page, tracked, baseline, modules, result, { warm = false } = {}) {
  checkpoint(warm ? 'warm-actual-renderers' : 'first-actual-renderers');
  const step = name => checkpoint((warm ? 'warm-viewer-' : 'first-viewer-') + name);
  const measured = tracked.beginViewers(baseline, warm ? 'same-page-viewer-reopen' : 'initial-viewer-window'), started = performance.now(); measured.mark('viewer-window-start', 0);
  const mark = name => measured.mark(name, performance.now() - started);
  const navigationMarkers = {}, ownedHandles = new Set();
  const receipt = { kind: warm ? 'same-page-warm-viewer-reopen' : 'separate-first-actual-viewer-window', baselineSnapshotSHA256: sha256(JSON.stringify(baseline)),
    timingScope: warm ? 'second-real-viewer-instantiation-after-owned-cold-viewer-disposal; same-page-modules-and-run-data-retained; no-new-navigation-or-study'
      : 'host-observed-real-UI-actions-after-original-A/B-science-and-separate-composite-C-study; navigation-elapsed-values-include-all-earlier-work; later-network-settling-excluded-from-render-markers',
    fileScope: warm ? 'verified-cold-all-renderer-file-baseline-plus-actual-post-cold-tails-and-warm-browser-responses'
      : 'immutable-original-literal-data-baseline-plus-every-actual-code-tail-through-additional-composite-study-and-independent-real-crystal; no-asset-gap-omitted',
    ...(warm ? { reopenedFromOriginalNavigationMs: navigationMarkers } : { firstRenderedFromNavigationMs: navigationMarkers }),
    cacheScope: warm ? 'same-context-and-page; verified-cold-ES-modules/libraries/run-data-retained; no-new-navigation-or-study; HTTP-cache-disabled-by-routing; IndexedDB-state-retained'
      : 'first-feature-use-after-initial-data; deferred-responses-as-observed; same-context/page; HTTP-cache-disabled-by-routing',
    graphics: report.graphics, disposal: [], immutableDataBaselinePreserved: true };
  if (warm) report.renderedWarmUse = receipt; else report.renderedFirstUse = receipt;
  const hold = async locator => { const handle = await locator.elementHandle(); assert.ok(handle); ownedHandles.add(handle); return handle; };
  const released = async (name, element, crystal = false) => {
    await page.waitForFunction(crystal ? element => !element.isConnected && element.childElementCount === 0
      : element => !element.isConnected && !element.dataset.renderer, element, { timeout: 15000 });
    receipt.disposal.push({ viewer: name, disconnected: true, ...(crystal ? { canvasChildrenCleared: true } : { rendererCleanupMarkerRemoved: true }) });
  };
  try {
    step('table-selection');
    await page.getByRole('tab', { name: 'Table', exact: true }).click();
    await page.locator('#output-panel').getByRole('button', { name: /^Select / }).first().click();
    step('linked-selection');
    const linked = page.getByTestId('linked-selection'), evaluationId = await linked.getAttribute('data-evaluation-id'), routeId = await linked.getAttribute('data-route-id');
    receipt.selection = { evaluationPresent: typeof evaluationId === 'string' && evaluationId.length > 0,
      routePresent: typeof routeId === 'string' && routeId.length > 0,
      matchingEvaluationRows: result.rows.filter(row => row.id === evaluationId && row.routeId === routeId).length };
    save(); requireCheck(receipt.selection.matchingEvaluationRows > 0, 'R1_VIEWER_SELECTION_NOT_EVALUATION');
    let crystalElement, gl, realContextLossSupported;
    if (report.graphics.available) {
      step('crystal-descriptor');
      const crystal = result.descriptors.find(descriptor => descriptor.kind === 'crystal'); requireCheck(crystal, 'R1_CRYSTAL_DESCRIPTOR_MISSING');
      const atoms = crystal.structure.sites.length * (crystal.repeat ?? [1, 1, 1]).reduce((n, count) => n * count, 1);
      receipt.crystalExpected = { originalSites: crystal.structure.sites.length, displayedSites: atoms }; save();
      requireCheck(atoms > 0 && atoms <= 5000, 'R1_CRYSTAL_SITE_LIMIT');
      // This real geometry is independent of the synthetic pellet row. Clear
      // the UI link before opening it, then restore the actual C evaluation.
      await linked.getByRole('button', { name: 'Clear selection', exact: true }).click(); await linked.waitFor({ state: 'hidden' });
      step('crystal-ui-render');
      mark('crystal-selected'); await page.getByRole('tab', { name: 'Crystal', exact: true }).click();
      const rendered = page.locator('#output-panel [data-testid="crystal-view"][data-render-status="rendered"]');
      await rendered.waitFor({ timeout: 90000 }).catch(() => { throw Object.assign(new Error(), { code: 'R1_AVAILABLE_WEBGL_CRYSTAL_RENDER_FAILED' }); });
      const webgl = await rendered.getAttribute('data-webgl'), originalMatches = await rendered.getAttribute('data-original-id') === crystal.structure.id;
      const displayed = Number(await rendered.getAttribute('data-atom-count')), canvases = await rendered.locator('canvas').count();
      const geometrySHA256 = await rendered.getAttribute('data-geometry-hash');
      receipt.crystalDOM = { liveWebGLMarker: webgl === 'true', originalStructureMatches: originalMatches,
        displayedSites: Number.isSafeInteger(displayed) && displayed >= 0 && displayed <= 5000 ? displayed : null,
        canvases, geometryHashValid: typeof geometrySHA256 === 'string' && /^[a-f0-9]{64}$/.test(geometrySHA256) }; save();
      step('crystal-live-webgl'); requireCheck(webgl === 'true', 'R1_CRYSTAL_WEBGL_MARKER_INVALID');
      step('crystal-original-identity'); requireCheck(originalMatches, 'R1_CRYSTAL_ORIGINAL_ID_MISMATCH');
      step('crystal-site-count'); requireCheck(displayed === atoms, 'R1_CRYSTAL_SITE_COUNT_MISMATCH');
      step('crystal-canvas'); requireCheck(canvases > 0, 'R1_CRYSTAL_CANVAS_MISSING');
      step('crystal-geometry-hash'); requireCheck(receipt.crystalDOM.geometryHashValid, 'R1_CRYSTAL_GEOMETRY_HASH_INVALID');
      mark('first-crystal-rendered'); navigationMarkers.crystal = tracked.elapsed();
      receipt.crystal = { state: 'rendered', displayedSites: atoms, structureSHA256: sha256(canonical(crystal.structure)), geometrySHA256, liveWebGL: true };
      step('crystal-owned-context');
      crystalElement = await hold(rendered); const crystalCanvas = await hold(rendered.locator('canvas').first());
      // One capture holds this exact observed frame/context together. No
      // queried getContext call or later lookup can substitute another source.
      const captured = await withR1Deadline(() => canvasObserver.evaluateHandle((observer, canvas) => observer.capture(canvas), crystalCanvas), { code: 'R1_CRYSTAL_CONTEXT_INSPECTION_TIMEOUT' });
      ownedHandles.add(captured);
      const binding = await withR1Deadline(() => captured.evaluate(frame => frame.metadata), { code: 'R1_CRYSTAL_CONTEXT_INSPECTION_TIMEOUT' });
      receipt.crystalCanvasBinding = binding; save();
      requireCheck(binding.statistics.methodsIntact && !binding.statistics.recordingError && binding.statistics.attributeObserverAvailable, 'R1_CANVAS_OBSERVER_INTEGRITY_FAILED');
      requireCheck(['direct-html-webgl', 'transferred-offscreen', 'bitmap-transfer-imageBitmap'].includes(binding.route), 'R1_CRYSTAL_PRESENTATION_ROUTE_UNSUPPORTED');
      requireCheck(binding.actualHTML && binding.htmlConnected && binding.nativeWebGLInstance && binding.exactSourceCanvasIdentity, 'R1_CRYSTAL_CONTEXT_CANVAS_MISMATCH');
      requireCheck(binding.live && binding.contextLost === false, 'R1_CRYSTAL_OWNED_CONTEXT_NOT_LIVE');
      if (binding.route === 'bitmap-transfer-imageBitmap') {
        requireCheck(binding.latestWriteKind === 'bitmap-transfer' && binding.latestSourceKind === 'imageBitmap' && binding.sourceObjectRecorded
          && binding.receiverContextRecorded && binding.htmlGetContextReturnCategory === 'bitmaprenderer'
          && binding.observedSourceCanvasType === 'offscreen-canvas' && binding.sourceCanvasType === 'offscreen-canvas'
          && Number.isSafeInteger(binding.bitmapCreationSequence) && binding.bitmapCreationSequence > 0
          && binding.bitmapCreationSequence < binding.latestWriteSequence, 'R1_CRYSTAL_BITMAP_PRESENTATION_INVALID');
        requireCheck(Number.isSafeInteger(binding.sourceWidth) && Number.isSafeInteger(binding.sourceHeight) && binding.sourceWidth > 0 && binding.sourceHeight > 0
          && binding.sourceWidth === binding.htmlWidth && binding.sourceHeight === binding.htmlHeight, 'R1_CRYSTAL_BITMAP_DIMENSIONS_MISMATCH');
      }
      gl = await withR1Deadline(() => captured.evaluateHandle(frame => frame.context), { code: 'R1_CRYSTAL_CONTEXT_INSPECTION_TIMEOUT' });
      ownedHandles.add(gl); const context = await withR1Deadline(() => gl.evaluate((context, canvas) => ({
        contextPresent: Boolean(context), canvasMatchesHTML: Boolean(context && context.canvas === canvas),
        live: Boolean(context && !context.isContextLost()), lossSupported: Boolean(context?.getExtension('WEBGL_lose_context')),
        contextLost: context ? context.isContextLost() : null,
        contextType: typeof WebGL2RenderingContext !== 'undefined' && context instanceof WebGL2RenderingContext ? 'webgl2'
          : typeof WebGLRenderingContext !== 'undefined' && context instanceof WebGLRenderingContext ? 'webgl1' : context ? 'unrecognized' : 'absent',
        contextCanvasType: context?.canvas instanceof HTMLCanvasElement ? 'html-canvas'
          : typeof OffscreenCanvas !== 'undefined' && context?.canvas instanceof OffscreenCanvas ? 'offscreen-canvas' : 'none',
        width: context?.canvas.width ?? null, height: context?.canvas.height ?? null,
      }), crystalCanvas), { code: 'R1_CRYSTAL_CONTEXT_INSPECTION_TIMEOUT' });
      const exactRecordedHandle = await withR1Deadline(() => captured.evaluate((frame, context) => Boolean(frame.context && frame.context === context), gl), { code: 'R1_CRYSTAL_CONTEXT_INSPECTION_TIMEOUT' });
      const { captureStillLatest, htmlStillConnected } = await withR1Deadline(() => captured.evaluate((frame, canvas) => ({ captureStillLatest: frame.isCurrent(), htmlStillConnected: canvas.isConnected }), crystalCanvas), { code: 'R1_CRYSTAL_CONTEXT_INSPECTION_TIMEOUT' });
      receipt.crystalCanvasBinding.captureStillLatest = captureStillLatest;
      receipt.crystalContext = { ...context, exactRecordedHandle, captureStillLatest, htmlStillConnected,
        inspectionWorld: 'single-recorded-standard-presentation-capture; exact-DOM/source/native-context-object-chain',
        claim: 'object-lineage-and-live-context; no-pixel-coverage-or-GPU-completion-inferred' }; save();
      requireCheck(['webgl1', 'webgl2'].includes(context.contextType), 'R1_CRYSTAL_CONTEXT_TYPE_INVALID');
      requireCheck(exactRecordedHandle && captureStillLatest && htmlStillConnected, 'R1_CRYSTAL_PRESENTATION_CAPTURE_STALE');
      requireCheck(binding.contextType === context.contextType && exactRecordedHandle && (binding.route === 'direct-html-webgl' && context.canvasMatchesHTML && context.contextCanvasType === 'html-canvas'
        || ['transferred-offscreen', 'bitmap-transfer-imageBitmap'].includes(binding.route) && !context.canvasMatchesHTML && context.contextCanvasType === 'offscreen-canvas'), 'R1_CRYSTAL_CONTEXT_CANVAS_MISMATCH');
      if (binding.route === 'bitmap-transfer-imageBitmap') requireCheck(context.width === binding.sourceWidth && context.height === binding.sourceHeight, 'R1_CRYSTAL_BITMAP_DIMENSIONS_MISMATCH');
      requireCheck(context.live && !context.contextLost, 'R1_CRYSTAL_OWNED_CONTEXT_NOT_LIVE'); realContextLossSupported = context.lossSupported;
      if (report.graphics.required && !realContextLossSupported) throw Object.assign(new Error(), { code: 'R1_REQUIRED_CONTEXT_LOSS_UNAVAILABLE' });
      step('crystal-byte-proof'); receipt.oneCrystal = await tracked.viewerSnapshot('one-crystal', modules); save();
    } else {
      mark('crystal-unavailable'); receipt.crystal = { state: 'unavailable', required: false, reason: 'observed-WebGL-unavailable-in-this-hosted-page' };
      receipt.oneCrystal = { state: 'unavailable', budget: { state: 'not-applicable', reason: 'no-rendered-crystal' } }; save();
    }

    step('restore-synthetic-evaluation-selection');
    await page.getByRole('tab', { name: 'Table', exact: true }).click();
    await page.locator('#output-panel').getByRole('button', { name: 'Select ' + evaluationId, exact: true }).click();
    requireCheck(await linked.getAttribute('data-evaluation-id') === evaluationId && await linked.getAttribute('data-route-id') === routeId, 'R1_VIEWER_EVALUATION_RESTORE_FAILED');
    step('routes-ui-render'); mark('routes-selected'); await page.getByRole('tab', { name: 'Routes', exact: true }).click();
    const graph = page.locator('#output-panel [data-renderer="cytoscape"]'); await graph.waitFor({ timeout: 90000 });
    if (crystalElement) {
      step('crystal-cleanup');
      await released('crystal', crystalElement, true);
      receipt.disposal.at(-1).contextLossSupported = realContextLossSupported;
      if (realContextLossSupported) { await page.waitForFunction(context => context.isContextLost(), gl, { timeout: 15000 }); receipt.disposal.at(-1).ownedWebGLContextLost = true; }
      else receipt.disposal.at(-1).contextLossProof = 'unavailable-extension; DOM-and-container-cleanup-verified';
    }
    step('routes-identity-and-canvas');
    requireCheck(await graph.locator('canvas').count() > 0, 'R1_ROUTE_CANVAS_MISSING'); requireCheck(await linked.getAttribute('data-route-id') === routeId, 'R1_ROUTE_SELECTION_CHANGED');
    const graphElement = await hold(graph);
    const route = result.descriptors.find(descriptor => descriptor.kind === 'routes'); assert.ok(route);
    const nodes = route.graph.stocks.length + route.graph.operations.length + route.graph.targets.length + route.graph.operations.reduce((n, operation) => n + operation.outputs.length, 0); assert.ok(nodes > 0 && nodes <= 300);
    mark('first-graph-rendered'); navigationMarkers.graph = tracked.elapsed(); receipt.graph = { visibleTopologyNodeBound: nodes, routeGraphSHA256: sha256(canonical(route.graph)), renderer: 'cytoscape' };

    step('cost-chart-ui-render'); mark('costs-selected'); await page.getByRole('tab', { name: 'Costs', exact: true }).click();
    await page.locator('#output-panel canvas[data-renderer="chartjs"]').waitFor({ timeout: 90000 });
    await released('routes', graphElement);
    const costCanvas = await hold(page.locator('#output-panel canvas[data-renderer="chartjs"]'));
    assert.equal(await linked.getAttribute('data-evaluation-id'), evaluationId);
    mark('first-cost-chart-rendered'); navigationMarkers.costChart = tracked.elapsed();
    step('scatter-ui-render'); mark('scatter-selected'); await page.getByRole('tab', { name: 'Scatter', exact: true }).click();
    const plot = page.locator('#output-panel canvas[data-renderer="chartjs"]'); await plot.waitFor({ timeout: 90000 });
    await released('costs', costCanvas); const scatterCanvas = await hold(plot);
    const scatter = result.descriptors.find(descriptor => descriptor.kind === 'scatter'); assert.ok(scatter && scatter.points.length > 0 && scatter.points.length <= 10000);
    const dimensions = await plot.evaluate(canvas => ({ width: canvas.width, height: canvas.height })); assert.ok(dimensions.width > 0 && dimensions.height > 0);
    mark('first-scatter-rendered'); navigationMarkers.scatter = tracked.elapsed(); receipt.scatter = { points: scatter.points.length, renderer: 'chartjs', ...dimensions };
    step('complete-byte-proof');
    if (report.graphics.available) receipt.allRenderers = await tracked.viewerSnapshot('all-renderers', modules);
    else receipt.availableRenderers = await tracked.viewerSnapshot('available-renderers', modules); save();
    assert.equal(sha256(JSON.stringify(baseline)), receipt.baselineSnapshotSHA256);
    step('return-table-and-cleanup'); await page.getByRole('tab', { name: 'Table', exact: true }).click();
    await released('scatter', scatterCanvas); assert.equal(receipt.disposal.length, report.graphics.available ? 4 : 3); save();
    return receipt;
  } finally {
    let boundaryFailure;
    try { await tracked.endViewers(); } catch (error) { boundaryFailure = error; }
    for (const handle of ownedHandles) { try { await withR1Deadline(() => handle.dispose(), { code: 'VIEWER_HANDLE_CLOSE_TIMEOUT' }); } catch (error) { observation(report.cleanupFailures, safeFailure(error, 'viewer-handle-close')); } }
    save();
    if (boundaryFailure) throw boundaryFailure;
  }
}

async function exactRenderData(send, result) {
  sameData(await send('getSource'), result.source, 'viewer-reopen-preserves-current-source');
  sameData(await send('getInputs'), result.input, 'viewer-reopen-preserves-current-input');
  const run = await send('getRun', { runId: result.run.runId }); assert.equal(run.state, 'succeeded');
  assert.equal(run.sourceHash, result.source.hash); assert.equal(run.inputHash, result.input.hash);
  const listed = await send('listArtifacts', { runId: run.runId }); assert.ok(listed.artifacts.length > 0 && listed.artifacts.length <= 64);
  const actual = [];
  for (const artifact of listed.artifacts) actual.push({ artifact, value: await readArtifact(send, artifact) });
  assert.equal(new Set(actual.map(item => item.artifact.id)).size, actual.length);
  sameData(actual.find(item => item.artifact.name === 'evaluations')?.value, result.rows, 'reopened-original-evaluation-rows');
  sameData(actual.find(item => item.artifact.name === 'study-summary')?.value, result.summary, 'reopened-original-study-summary');
  sameData(actual.filter(item => item.artifact.kind === 'view').map(item => item.value), result.descriptors, 'reopened-original-view-descriptors');
  const serialized = canonical(actual); assert.ok(Buffer.byteLength(serialized) <= 4 * MiB);
  return { runId: run.runId, artifacts: actual.length, rows: result.rows.length, views: result.descriptors.length,
    completeArtifactsSHA256: sha256(serialized), rowsSHA256: sha256(canonical(result.rows)), descriptorsSHA256: sha256(canonical(result.descriptors)) };
}

async function configureNetworkProfile(page, label) {
  if (networkProfile === 'unthrottled') return { verify: () => ({ state: 'unthrottled', engine: browserEngine }), close: async () => {} };
  assert.equal(browserEngine, 'chromium');
  const profile = networkProfile === 'desktop-20mbps-100ms' ? { downloadThroughput: 2500000, latency: 100 } : { downloadThroughput: 625000, latency: 0 };
  let root; const states = new Map(), commands = new Map(), failures = [], attachments = [];
  let record;
  let sequence = 0, closing = false;
  const state = { type: 'page', requests: new Map(), configured: false }; states.set('', state);
  record = { page: label, profile: networkProfile, engine: browserEngine, downloadBitsPerSecond: profile.downloadThroughput * 8,
    configuredMinimumLatencyMs: profile.latency, uploadThroughput: 'unthrottled', CPUThrottlingRate: 1,
    method: 'CDP-rule-per-page-and-paused-direct-native-Worker; actual-applied-rule-receipts-required',
    effectiveReceiptPolicy: 'single-exact-request-ID-owner-and-ExtraInfo-provider; measured-owned-page-WASM-routing-or-owned-worker-startup-response-echo-only',
    bandwidthScope: 'per-target-CDP-rule; one-shared-cross-target-bottleneck-not-independently-verified', sharedAggregateBandwidthVerified: false,
    navigatorConnectionOverride: false, physicalHardwareEquivalence: false, state: 'setting-up', commandTimeoutMs: 30000, failures };
  report.networkSimulation ??= []; report.networkSimulation.push(record); save();
  const rootSend = (method, params) => withR1Deadline(() => root.send(method, params), { code: 'CDP_ROOT_COMMAND_TIMEOUT' });
  const bad = error => { observation(failures, safeFailure(error, 'network-profile')); if (record) { record.state = 'profile-instrumentation-failed'; save(); } };
  function childSend(sessionId, method, params = {}) {
    assert.ok(++sequence <= 2000 && commands.size < 128);
    return new Promise((resolve, reject) => {
      const key = sessionId + ':' + sequence, id = sequence;
      const timer = setTimeout(() => { commands.delete(key); reject(Object.assign(new Error(), { code: 'CDP_COMMAND_TIMEOUT' })); }, 30000);
      commands.set(key, { resolve: value => { clearTimeout(timer); commands.delete(key); resolve(value); }, reject: error => { clearTimeout(timer); commands.delete(key); reject(error); } });
      rootSend('Target.sendMessageToTarget', { sessionId, message: JSON.stringify({ id, method, params }) }).catch(error => commands.get(key)?.reject(error));
    });
  }
  const configure = async (send, target) => {
    await send('Network.enable');
    await send('Network.setCacheDisabled', { cacheDisabled: true }); target.cacheDisabled = true;
    const conditions = { offline: false, matchedNetworkConditions: [{ urlPattern: '', offline: false,
      downloadThroughput: profile.downloadThroughput, uploadThroughput: -1, latency: profile.latency }] };
    const result = await send('Network.emulateNetworkConditionsByRule', conditions);
    assert.ok(Array.isArray(result.ruleIds) && result.ruleIds.length === 1 && typeof result.ruleIds[0] === 'string');
    target.ruleId = result.ruleIds[0]; target.profileSHA256 = sha256(canonical(conditions)); target.configured = true;
  };
  function observeEvent(target, method, params) {
    if (!['Network.requestWillBeSent', 'Network.requestWillBeSentExtraInfo', 'Network.responseReceived'].includes(method)) {
      if (method === 'Target.attachedToTarget') throw Object.assign(new Error(), { code: 'NESTED_WORKER_PROFILE_UNSUPPORTED' });
      return;
    }
    requireCheck(typeof params.requestId === 'string' && params.requestId.length > 0 && params.requestId.length <= 256, 'CDP_REQUEST_ID_INVALID');
    assert.ok(target.requests.size < 5000); const entry = target.requests.get(params.requestId) ?? {};
    if (method === 'Network.requestWillBeSent') {
      entry.path = publicPath(params.request.url); assert.ok(inventory.files.some(file => file.path === entry.path));
      assert.equal(params.request.method, 'GET'); entry.seen = true; entry.requestEvents = (entry.requestEvents ?? 0) + 1;
    } else if (method === 'Network.requestWillBeSentExtraInfo') {
      entry.extraInfoEvents = (entry.extraInfoEvents ?? 0) + 1; entry.rule = params.appliedNetworkConditionsId;
    } else {
      entry.responseEvents = (entry.responseEvents ?? 0) + 1;
      entry.responseType = ['Document', 'Stylesheet', 'Image', 'Media', 'Font', 'Script', 'TextTrack', 'XHR', 'Fetch', 'Prefetch', 'EventSource', 'WebSocket', 'Manifest', 'SignedExchange', 'Ping', 'CSPViolationReport', 'Preflight', 'Other'].includes(params.type) ? params.type : 'unrecognized';
      entry.responseStatus = Number.isInteger(params.response?.status) && params.response.status >= 0 && params.response.status <= 599 ? params.response.status : null;
      entry.fromDiskCache = typeof params.response?.fromDiskCache === 'boolean' ? params.response.fromDiskCache : null;
      entry.fromServiceWorker = typeof params.response?.fromServiceWorker === 'boolean' ? params.response.fromServiceWorker : null;
    }
    target.requests.set(params.requestId, entry);
  }
  try {
  root = await withR1Deadline(() => context.newCDPSession(page), { code: 'CDP_ROOT_SESSION_TIMEOUT' });
  root.on('Network.requestWillBeSent', params => { try { observeEvent(state, 'Network.requestWillBeSent', params); } catch (error) { bad(error); } });
  root.on('Network.requestWillBeSentExtraInfo', params => { try { observeEvent(state, 'Network.requestWillBeSentExtraInfo', params); } catch (error) { bad(error); } });
  root.on('Network.responseReceived', params => { try { observeEvent(state, 'Network.responseReceived', params); } catch (error) { bad(error); } });
  root.on('Target.receivedMessageFromTarget', event => {
    try {
      assert.ok(typeof event.message === 'string' && Buffer.byteLength(event.message) <= MiB);
      const message = JSON.parse(event.message), target = states.get(event.sessionId); assert.ok(target);
      if (message.id !== undefined) {
        const command = commands.get(event.sessionId + ':' + message.id); assert.ok(command);
        if (message.error) command.reject(Object.assign(new Error(), { code: 'CDP_PROFILE_COMMAND_REJECTED' })); else command.resolve(message.result);
      } else observeEvent(target, message.method, message.params ?? {});
    } catch (error) { if (!closing) bad(error); }
  });
  root.on('Target.attachedToTarget', event => {
    if (closing) return;
    const task = (async () => {
      assert.ok(states.size < 65); assert.equal(event.targetInfo.type, 'worker'); assert.equal(event.waitingForDebugger, true);
      const target = { type: 'worker', path: publicPath(event.targetInfo.url), requests: new Map(), configured: false, pausedBeforeConfiguration: true };
      states.set(event.sessionId, target); const send = (method, params) => childSend(event.sessionId, method, params);
      await configure(send, target);
      // A direct native Worker may not create an unprofiled child Worker.
      await send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: true, flatten: false });
      await send('Runtime.runIfWaitingForDebugger'); target.resumedAfterConfiguration = true;
    })().catch(bad); attachments.push(task);
  });
  await configure(rootSend, state);
  await rootSend('Emulation.setCPUThrottlingRate', { rate: 1 });
  await rootSend('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: true, flatten: false,
    filter: [{ type: 'worker', exclude: false }, { exclude: true }] });
  record.state = 'pending-actual-coverage'; save();
  } catch (error) {
    bad(error); record.state = 'setup-failed'; closing = true;
    for (const command of [...commands.values()]) command.reject(Object.assign(new Error(), { code: 'CDP_PROFILE_SETUP_ABORTED' }));
    try { if (root) await withR1Deadline(() => root.detach(), { code: 'CDP_ROOT_DETACH_TIMEOUT' }); }
    catch (cleanup) { record.setupCleanupFailure = safeFailure(cleanup, 'network-profile-setup-close'); observation(report.cleanupFailures, record.setupCleanupFailure); }
    save(); throw error;
  }
  return {
    async verify(workers, resources) {
      await Promise.all(attachments); record.failures = failures;
      const details = [], correlations = new Map(), rawGroups = new Map(), targets = [...states.values()];
      targets.forEach((target, targetIndex) => {
        for (const [requestId, entry] of target.requests) {
          const group = rawGroups.get(requestId) ?? []; group.push({ target, targetIndex, entry }); rawGroups.set(requestId, group);
        }
      });
      const ruleEvidence = (entry, target) => !(entry.extraInfoEvents > 0) ? 'extra-info-not-observed'
        : typeof entry.rule !== 'string' || entry.rule.length === 0 ? 'applied-id-absent'
          : entry.rule !== target.ruleId ? 'configured-rule-mismatch' : 'matched';
      function effectiveEvidence(requestId, owner) {
        const group = rawGroups.get(requestId), seen = group.filter(member => member.entry.seen === true);
        const rejected = reason => ({ state: 'rejected', reason });
        if (seen.length !== 1 || seen[0].target !== owner.target || owner.entry.requestEvents !== 1) return rejected('request-owner-or-event-count-ambiguous');
        const providers = group.filter(member => (member.entry.extraInfoEvents ?? 0) > 0);
        if (providers.length !== 1) return rejected(providers.length ? 'extra-info-provider-ambiguous' : 'extra-info-provider-missing');
        const provider = providers[0];
        if (provider.entry.extraInfoEvents !== 1) return rejected('extra-info-event-count-ambiguous');
        const local = provider.target === owner.target, rootRouted = provider.target === state && provider.target.type === 'page' && owner.target.type === 'worker';
        if (!local && !rootRouted) return rejected('extra-info-provider-not-owner-or-owned-page');
        let responseEcho;
        if (local && group.length === 2 && owner.target === state && owner.target.type === 'page') {
          const echo = group.find(member => member.target !== owner.target);
          // Actual desktop run46696434488 kept the startup request/ExtraInfo on
          // the page and delivered only its Script response to the attached Worker.
          if (!owner.entry.path?.endsWith('.js') || !inventory.files.some(file => file.path === owner.entry.path)
            || (owner.entry.responseEvents ?? 0) !== 0 || !echo || echo.target.type !== 'worker'
            || echo.target.path !== owner.entry.path || echo.entry.seen || (echo.entry.requestEvents ?? 0) !== 0
            || (echo.entry.extraInfoEvents ?? 0) !== 0 || echo.entry.rule !== undefined || echo.entry.path !== undefined
            || echo.entry.responseEvents !== 1 || echo.entry.responseType !== 'Script' || echo.entry.responseStatus !== 200
            || echo.entry.fromDiskCache !== false || echo.entry.fromServiceWorker !== false)
            return rejected('startup-response-echo-shape-not-observed');
          if (!echo.target.configured || !echo.target.cacheDisabled || !owner.target.profileSHA256
            || echo.target.profileSHA256 !== owner.target.profileSHA256
            || echo.target.pausedBeforeConfiguration !== true || echo.target.resumedAfterConfiguration !== true)
            return rejected('startup-response-echo-target-not-identically-configured');
          responseEcho = { targetIndex: echo.targetIndex, role: 'owned-worker-startup-response-only',
            correlation: 'exact-literal-request-id-and-attached-worker-module-path' };
        } else if (group.length !== (local ? 1 : 2)) return rejected('unexpected-correlated-target-record');
        if (!owner.target.configured || !provider.target.configured || !owner.target.cacheDisabled || !provider.target.cacheDisabled
          || !owner.target.profileSHA256 || owner.target.profileSHA256 !== provider.target.profileSHA256) return rejected('provider-profile-not-identically-configured');
        if (ruleEvidence(provider.entry, provider.target) !== 'matched') return rejected('provider-applied-rule-id-missing-or-mismatched');
        if (rootRouted) {
          // Actual run46693941456 routed this exact Worker WASM request's ExtraInfo
          // to its owned page. A same-path request or another Worker's ID cannot substitute.
          if (provider.entry.seen || provider.entry.path !== undefined || (provider.entry.requestEvents ?? 0) !== 0
            || (provider.entry.responseEvents ?? 0) !== 0) return rejected('owned-page-provider-is-not-extra-info-only');
          if (!owner.entry.path?.endsWith('.wasm') || !inventory.files.some(file => file.path === owner.entry.path)
            || owner.entry.responseEvents !== 1 || owner.entry.responseType !== 'Fetch' || owner.entry.responseStatus !== 200
            || owner.entry.fromDiskCache !== false || owner.entry.fromServiceWorker !== false) return rejected('worker-response-not-measured-uncached-WASM-fetch');
        }
        return { state: 'matched', providerTargetIndex: provider.targetIndex,
          providerRole: local ? 'request-owner' : 'owned-page-routed-extra-info',
          correlation: 'exact-literal-request-id-single-owner-single-extra-info', profileSHA256: provider.target.profileSHA256,
          ...(responseEcho ? { responseEcho } : {}) };
      }
      targets.forEach((target, targetIndex) => {
        for (const [requestId, entry] of target.requests) {
          const detail = { targetIndex, requestIdSHA256: sha256(requestId), ...(entry.path ? { path: entry.path } : {}),
            requestWillBeSentObserved: entry.seen === true, requestWillBeSentCount: entry.requestEvents ?? 0,
            extraInfoObserved: (entry.extraInfoEvents ?? 0) > 0, extraInfoCount: entry.extraInfoEvents ?? 0,
            appliedIdPresent: typeof entry.rule === 'string' && entry.rule.length > 0, ruleEvidence: ruleEvidence(entry, target),
            effectiveRuleEvidence: entry.seen ? effectiveEvidence(requestId, { target, targetIndex, entry }) : { state: 'not-request-owner' },
            responseObserved: (entry.responseEvents ?? 0) > 0, responseCount: entry.responseEvents ?? 0,
            ...(entry.responseEvents ? { responseType: entry.responseType, responseStatus: entry.responseStatus,
              fromDiskCache: entry.fromDiskCache, fromServiceWorker: entry.fromServiceWorker } : {}) };
          details.push(detail);
          const matching = correlations.get(requestId) ?? []; matching.push(detail); correlations.set(requestId, matching);
        }
      });
      record.requestDiagnosticsTotal = details.length; record.requestDiagnosticsTruncated = details.length > 256;
      record.requestDiagnostics = details.slice(0, 256);
      const crossTarget = [...correlations.values()].filter(members => members.length > 1).map(members => ({
        requestIdSHA256: members[0].requestIdSHA256,
        knownPathsAgree: members.some(member => member.path) && new Set(members.flatMap(member => member.path ? [member.path] : [])).size === 1,
        allMembersHaveRequestPath: members.every(member => typeof member.path === 'string'),
        memberCount: members.length, membersTruncated: members.length > 8,
        members: members.slice(0, 8).map(member => ({ targetIndex: member.targetIndex, ...(member.path ? { path: member.path } : {}),
          requestWillBeSentObserved: member.requestWillBeSentObserved, extraInfoObserved: member.extraInfoObserved,
          appliedIdPresent: member.appliedIdPresent, ruleEvidence: member.ruleEvidence })),
      }));
      record.crossTargetRequestIdCorrelationCount = crossTarget.length; record.crossTargetRequestIdCorrelationsTruncated = crossTarget.length > 128;
      record.crossTargetRequestIdCorrelations = crossTarget.slice(0, 128);
      record.targets = targets.map((target, targetIndex) => {
        const requests = [...target.requests.values()].filter(value => value.seen);
        const effective = details.filter(detail => detail.targetIndex === targetIndex && detail.requestWillBeSentObserved);
        return { type: target.type, ...(target.path ? { path: target.path } : {}), configured: target.configured,
          cacheDisabled: target.cacheDisabled === true, profileSHA256: target.profileSHA256,
          ...(target.type === 'worker' ? { pausedBeforeConfiguration: target.pausedBeforeConfiguration, resumedAfterConfiguration: target.resumedAfterConfiguration } : {}),
          requests: requests.length, appliedRuleRequests: requests.filter(value => value.rule === target.ruleId).length,
          extraInfoNotObservedRequests: requests.filter(value => ruleEvidence(value, target) === 'extra-info-not-observed').length,
          appliedIdAbsentRequests: requests.filter(value => ruleEvidence(value, target) === 'applied-id-absent').length,
          mismatchedRuleRequests: requests.filter(value => ruleEvidence(value, target) === 'configured-rule-mismatch').length,
          missingRuleRequests: requests.filter(value => value.rule !== target.ruleId).length,
          effectiveAppliedRuleRequests: effective.filter(value => value.effectiveRuleEvidence.state === 'matched').length,
          effectiveMissingRuleRequests: effective.filter(value => value.effectiveRuleEvidence.state !== 'matched').length,
          ownedPageRoutedExtraInfoRequests: effective.filter(value => value.effectiveRuleEvidence.providerRole === 'owned-page-routed-extra-info').length,
          ownedWorkerStartupResponseEchoRequests: effective.filter(value => value.effectiveRuleEvidence.responseEcho?.role === 'owned-worker-startup-response-only').length };
      }); save();
      requireCheck(failures.length === 0, 'R1_NETWORK_PROFILE_INSTRUMENTATION_FAILED'); requireCheck(record.targets[0].requests > 0, 'R1_NETWORK_PAGE_REQUESTS_MISSING');
      requireCheck(record.targets.filter(target => target.type === 'worker').length >= 2, 'R1_NETWORK_WORKER_TARGETS_MISSING');
      requireCheck(record.targets.some(target => target.type === 'worker' && target.requests > 0), 'R1_NETWORK_WORKER_REQUESTS_MISSING');
      for (const target of record.targets) {
        requireCheck(target.configured === true && target.cacheDisabled === true, 'R1_NETWORK_TARGET_NOT_CONFIGURED');
        requireCheck(target.effectiveMissingRuleRequests === 0, 'R1_NETWORK_APPLIED_RULE_RECEIPT_MISSING');
        if (target.type === 'worker') requireCheck(target.resumedAfterConfiguration === true, 'R1_NETWORK_WORKER_NOT_RESUMED');
      }
      for (const address of workers) requireCheck(record.targets.some(target => target.type === 'worker' && target.path === publicPath(address)), 'R1_NETWORK_WORKER_IDENTITY_UNCORRELATED');
      const observedPaths = new Set([...states.values()].flatMap(target => [...target.requests.values()].filter(value => value.seen).map(value => value.path)));
      for (const path of resources) requireCheck(observedPaths.has(path), 'R1_NETWORK_BROWSER_RESPONSE_UNCORRELATED');
      record.correlatedBrowserResponsePaths = resources.size;
      record.state = 'actual-main-and-worker-rule-coverage-verified'; save();
    },
    async close() {
      if (closing) return; closing = true;
      for (const command of [...commands.values()]) command.reject(Object.assign(new Error(), { code: 'CDP_PROFILE_CLOSED' }));
      await withR1Deadline(() => root.detach(), { code: 'CDP_ROOT_DETACH_TIMEOUT' }); record.cleanup = 'detached'; save();
    },
  };
}

try {
  assertHostedEnvironment(); assertNoRootExtensions(process.cwd());
  assert.equal(process.argv.length, 2); assert.equal(report.pagesURL, pagesURL);
  assert.equal(report.sourceRepository, 'wowo515151/crystal-developer'); assert.equal(report.sourceRef, 'refs/heads/main');
  const env = process.env;
  const selectedEngine = env.R1_BROWSER_ENGINE ?? 'chromium';
  assert.ok(['chromium', 'firefox', 'webkit'].includes(selectedEngine)); browserEngine = selectedEngine; report.browserEngine = browserEngine;
  networkProfile = env.R1_NETWORK_PROFILE ?? 'unthrottled'; assert.ok(['unthrottled', 'desktop-20mbps-100ms', 'simple-5mbps'].includes(networkProfile));
  if (networkProfile !== 'unthrottled') assert.equal(browserEngine, 'chromium'); report.networkProfile = networkProfile;
  const processors = cpus(), model = processors[0]?.model ?? ''; report.host = { runner: 'github-hosted-ubuntu-24.04', logicalCPUs: processors.length, memoryBytes: totalmem(),
    architecture: process.arch, cpuModel: /^[A-Za-z0-9 ()@.,+_-]{1,160}$/.test(model) ? model : 'withheld',
    cpuModelSHA256: sha256(model), CPUThrottlingRate: 1, physicalFourCoreEightGBEquivalence: false };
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
  const packs = [], studies = [], realStructures = [];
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
    } else if (data.content === 'real') {
      const sources = data.sources.filter(item => item.id === 'jarvis-dft-6815699-v11'); assert.equal(sources.length, 1);
      assert.match(sources[0].sha256, /^[a-f0-9]{64}$/); assert.equal(sources[0].license, 'CC BY 4.0');
      const directory = pack.url.slice(0, pack.url.lastIndexOf('/') + 1);
      for (const shard of data.shards.filter(item => item.kind === 'structures')) {
        safePath(shard.path); const file = await resource(directory + shard.path, { limit: 4 * MiB, mime: /application\/json/i });
        assert.equal(file.sha256, shard.sha256); assert.equal(file.body.length, shard.bytes);
        const records = JSON.parse(file.body); assert.equal(records.length, shard.records); assert.ok(records.length > 0 && records.length <= 64);
        for (const structure of records) {
          assert.equal(structure.kind, 'structure'); assert.match(structure.id, /^jarvis:v11:[a-f0-9]{64}:JVASP-[1-9][0-9]*:structure$/);
          assert.equal(structure.provenance.origin, 'first_principles'); assert.equal(structure.provenance.phaseMatch, 'unresolved');
          assert.ok(structure.provenance.sources.some(item => item.id === sources[0].id && item.snapshotHash === sources[0].sha256));
          assert.ok(structure.sites.length > 0 && structure.sites.length <= 64); assert.ok(realStructures.length < 64);
          realStructures.push({ structure, structureBinding: { structureId: structure.id, sourceSnapshotSHA256: sources[0].sha256,
            pack: { id: pack.id, version: pack.version, manifestSHA256: pack.sha256 } }, shardSHA256: shard.sha256 });
        }
      }
    }
  }
  assert.ok(realStructures.length > 0 && new Set(realStructures.map(item => item.structure.id)).size === realStructures.length);
  const viewerGeometry = realStructures.sort((a, b) => a.structure.id.localeCompare(b.structure.id))[0];
  const viewerTail = readFileSync('tests/r1-deployed/viewer-tail.ts', 'utf8'); assert.equal(sha256(viewerTail), viewerTailSHA256);
  const viewerSource = buildViewerReferenceSource({ referenceSource: source, tailSource: viewerTail, structureId: viewerGeometry.structure.id });
  report.viewerGeometryBinding = { ...viewerGeometry.structureBinding, shardSHA256: viewerGeometry.shardSHA256,
    structureSHA256: sha256(canonical(viewerGeometry.structure)), selectedFromVerifiedStructures: realStructures.length,
    relationToSyntheticPellet: 'none; independent-source-computed-geometry-only', viewerTailSHA256, compositeSourceSHA256: sha256(viewerSource) }; save();
  assert.equal(release.moduleInventory.path, 'module-inventory.json');
  const moduleFile = await resource(release.moduleInventory.path); assert.equal(moduleFile.sha256, release.moduleInventory.sha256);
  const modules = verifyModuleInventory(JSON.parse(moduleFile.body), release);
  pass('published-help-sdk-schemas-packs-and-literal-example', { documents: Object.keys(manifest.documents).length,
    methods: api.methods.length, schemas: schemaNames.size, packs: packs.length, exampleSHA256: expectedReference });

  checkpoint('browser-provision');
  const provisionBegan = Date.now(), provisionDeadlineMs = 1200000;
  const provision = spawnSync(process.execPath, ['node_modules/playwright/cli.js', 'install', '--with-deps', browserEngine], { stdio: 'inherit', timeout: provisionDeadlineMs });
  report.browserProvision = { exitCode: provision.status, elapsedMs: Date.now() - provisionBegan, deadlineMs: provisionDeadlineMs,
    signal: typeof provision.signal === 'string' && /^SIG[A-Z0-9]{1,16}$/.test(provision.signal) ? provision.signal : null,
    errorCode: typeof provision.error?.code === 'string' && /^[A-Z0-9_]{1,64}$/.test(provision.error.code) ? provision.error.code : provision.error ? 'UNCLASSIFIED' : null,
    timedOut: provision.error?.code === 'ETIMEDOUT' }; save();
  requireCheck(provision.status === 0, 'R1_BROWSER_PROVISION_FAILED');
  const engines = await import('@playwright/test');
  browser = await engines[browserEngine].launch({ headless: true }); report.browserVersion = browser.version();
  const initialViewport = networkProfile === 'simple-5mbps' ? { width: 390, height: 844 } : { width: 1440, height: 1000 };
  report.initialViewport = initialViewport;
  context = await browser.newContext({ viewport: initialViewport, serviceWorkers: 'block' });
  await context.route('**/*', route => {
    const address = route.request().url();
    if (!address.startsWith(pagesURL)) {
      observation(report.externalRequests, { addressSHA256: sha256(address) }); return route.abort();
    }
    return route.continue();
  });
  const visual = await context.newPage(), headless = await context.newPage();
  const canvasBridgeKey = '__cd_canvas_presentation_' + randomBytes(16).toString('hex');
  await withR1Deadline(() => visual.addInitScript(installCanvasPresentationObserver, { bridgeKey: canvasBridgeKey }), { code: 'R1_CANVAS_OBSERVER_INSTALL_TIMEOUT' });
  report.canvasObserver = { kind: 'external-standard-canvas-presentation-observer', installedBeforeNavigation: true, visualOnly: true,
    overhead: 'transparent-original-call observer bookkeeping and driver inspection included in observed timings; no time subtraction; no production asset download' }; save();
  const visualRequests = trackPage(visual, 'visual'), headlessRequests = trackPage(headless, 'headless');
  const visualSend = client(visual, true), headlessSend = client(headless, false);
  checkpoint('network-profile-setup');
  const visualNetwork = await configureNetworkProfile(visual, 'visual'); networkControllers.push(visualNetwork);
  const headlessNetwork = await configureNetworkProfile(headless, 'headless'); networkControllers.push(headlessNetwork);
  try {
    checkpoint('public-entries');
    visualRequests.startNavigation();
    await visual.goto(pagesURL + '?mode=standalone');
    canvasObserver = await withR1Deadline(() => visual.evaluateHandle(key => {
      const descriptor = Object.getOwnPropertyDescriptor(globalThis, key), observer = descriptor?.value;
      if (!observer || observer.schema !== 1 || observer.kind !== 'external-canvas-presentation-observer' || typeof observer.capture !== 'function'
        || typeof observer.status !== 'function' || typeof observer.dispose !== 'function') throw Object.assign(new Error(), { code: 'R1_CANVAS_OBSERVER_MISSING' });
      if (!Reflect.deleteProperty(globalThis, key)) throw Object.assign(new Error(), { code: 'R1_CANVAS_OBSERVER_BRIDGE_RETAINED' });
      return observer;
    }, canvasBridgeKey), { code: 'R1_CANVAS_OBSERVER_CLAIM_TIMEOUT' });
    report.canvasObserver.temporaryBridgeRemoved = true;
    report.canvasObserver.initial = await withR1Deadline(() => canvasObserver.evaluate(observer => observer.status()), { code: 'R1_CANVAS_OBSERVER_INSPECTION_TIMEOUT' }); save();
    requireCheck(report.canvasObserver.initial.methodsIntact && !report.canvasObserver.initial.recordingError && report.canvasObserver.initial.attributeObserverAvailable, 'R1_CANVAS_OBSERVER_INTEGRITY_FAILED');
    await visual.getByRole('heading', { name: 'JSON command console', exact: true }).waitFor({ timeout: 90000 });
    visualRequests.milestone('console-visible');
    await visual.locator('#source-pane textarea:visible:not([readonly]):not([disabled])').first().waitFor({ timeout: 90000 });
    report.readiness = { visual: { shellEditableMs: visualRequests.elapsed(), observation: 'visible-editable-source-textarea-after-console-heading; host-observed-upper-bound' } }; save();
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
    report.readiness.visual.compilerReadyUpperBoundMs = report.r1FirstUse.visualPlain.milestonesMs['validation-complete'];
    report.readiness.visual.guestRuntimeReadyUpperBoundMs = report.r1FirstUse.visualPlain.milestonesMs['terminal-succeeded'];
    report.readiness.visual.firstDatasetReadyUpperBoundMs = report.r1FirstUse.visualPlain.milestonesMs['first-reference-inspected'];
    report.readiness.visual.limitations = 'Public validation, terminal success and inspected data bound readiness; exact compiler/VM/dataset initialization instants are not exposed by these facade observations.';
    if (networkProfile !== 'unthrottled') {
      checkpoint('actual-initial-network-rule-coverage');
      await Promise.all([visualRequests.workerIdentityReady(), headlessRequests.workerIdentityReady()]);
      await Promise.all([visual.waitForLoadState('networkidle'), headless.waitForLoadState('networkidle')]);
      await visualNetwork.verify(visualRequests.workers, visualRequests.resources); await headlessNetwork.verify(headlessRequests.workers, headlessRequests.resources);
    }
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

    checkpoint('independent-composite-viewer-study');
    assert.equal(a.descriptors.filter(view => view.kind === 'crystal').length, 0); assert.equal(b.descriptors.filter(view => view.kind === 'crystal').length, 0);
    const c = await execute(visualSend, viewerSource, exampleInputs, 'visual', 'deployed-r1:independent-viewer');
    checkpoint('composite-original-scientific-rows');
    sameData(normalizeScientificRows(c.rows), normalizeScientificRows(a.rows), 'composite-original-full-scientific-rows');
    checkpoint('composite-original-summary-and-input');
    sameData(c.summary, a.summary, 'composite-original-complete-summary'); assert.equal(c.input.hash, a.input.hash);
    checkpoint('composite-independent-crystal-descriptor');
    const realCrystals = c.descriptors.filter(view => view.kind === 'crystal'); requireCheck(realCrystals.length === 1, 'R1_COMPOSITE_CRYSTAL_DESCRIPTOR_COUNT');
    checkpoint('composite-exact-public-structure');
    sameData(realCrystals[0].structure, viewerGeometry.structure, 'composite-crystal-exact-public-real-record');
    const compositeExport = await exported(visualSend, c.run.runId, 'viewer-composite');
    const viewerSourceProof = { referenceSource: source, tailSource: viewerTail, structureBinding: viewerGeometry.structureBinding };
    const compositeViews = scientificViews({ ...c, descriptors: c.descriptors.filter(view => view.kind !== 'crystal') }, compositeExport.saved,
      { studies, label: 'viewer-composite', viewerSource: viewerSourceProof });
    checkpoint('composite-original-full-views-and-route-preimage');
    sameData(compositeViews, viewsA, 'composite-original-full-views-and-verified-route-preimage');
    checkpoint('composite-packs-source-and-input');
    sameData(compositeExport.saved.manifest.packs, packs, 'composite-actual-pack-bindings');
    assert.equal(compositeExport.saved.source.hash, sha256(viewerSource)); assert.equal(compositeExport.saved.input.hash, a.input.hash);
    report.compositeViewerBinding = { state: 'verified-source-data-and-route-preimage', sourceSHA256: c.source.hash, inputSHA256: c.input.hash,
      sourceRevision: c.source.revision, inputRevision: c.input.revision, runId: c.run.runId,
      originalLiteralSourceSHA256: a.source.hash, originalScientificRowsSHA256: sha256(canonical(normalizeScientificRows(a.rows))),
      compositeScientificRowsSHA256: sha256(canonical(normalizeScientificRows(c.rows))),
      commonViewsAndRoutePreimageSHA256: sha256(canonical(compositeViews)), realStructureSHA256: sha256(canonical(realCrystals[0].structure)),
      emittedSHA256: compositeExport.saved.manifest.emittedHash,
      relation: 'original synthetic science preserved; real geometry independently bound and unrelated to synthetic pellet',
      additionalStudy: true, originalFirstExampleTimingPreserved: true }; save();
    await observeGraphics(visual);
    const coldRendered = await renderReference(visual, visualRequests, report.r1FirstUse.visualPlain, modules, c);
    const coldComplete = coldRendered.allRenderers ?? coldRendered.availableRenderers;
    const immutableCold = { data: sha256(canonical(report.r1FirstUse)), oneCrystal: sha256(canonical(coldRendered.oneCrystal ?? null)), completeViewerWindow: sha256(canonical(coldComplete)) };
    checkpoint('cold-rendered-scientific-artifact-binding');
    const beforeWarm = await exactRenderData(visualSend, c);
    const warmRendered = await renderReference(visual, visualRequests, coldComplete, modules, c, { warm: true });
    checkpoint('warm-rendered-scientific-artifact-binding');
    const afterWarm = await exactRenderData(visualSend, c); sameData(afterWarm, beforeWarm, 'cold-warm-exact-underlying-artifacts');
    if (report.graphics.available) sameData(warmRendered.crystal, coldRendered.crystal, 'cold-warm-actual-crystal-geometry');
    else { assert.equal(coldRendered.crystal.state, 'unavailable'); assert.equal(warmRendered.crystal.state, 'unavailable'); }
    sameData(warmRendered.graph, coldRendered.graph, 'cold-warm-actual-route-graph'); assert.equal(warmRendered.scatter.points, coldRendered.scatter.points);
    assert.equal(sha256(canonical(report.r1FirstUse)), immutableCold.data);
    assert.equal(sha256(canonical(coldRendered.oneCrystal ?? null)), immutableCold.oneCrystal); assert.equal(sha256(canonical(coldComplete)), immutableCold.completeViewerWindow);
    report.rendererWarmBinding = { beforeWarm, afterWarm, hashIdenticalArtifacts: true, coldSnapshotsSHA256: immutableCold,
      actualWarmRenderers: [...(report.graphics.available ? ['independent-real-crystal'] : []), 'synthetic-cytoscape-route', 'synthetic-chartjs-cost', 'synthetic-chartjs-scatter'],
      crystalState: report.graphics.available ? 'rendered' : 'unavailable', ownedColdAndWarmDisposals: coldRendered.disposal.length + warmRendered.disposal.length,
      additionalNavigationsDuringReopen: 0, additionalStudiesDuringReopen: 0, separateCompositeStudy: true }; await visualRequests.finishViewerJournal(); save();
    pass(report.graphics.available ? 'actual-first-crystal-graph-cost-and-scatter-rendering-with-deferred-byte-receipts'
      : 'actual-graph-cost-and-scatter-rendering-with-observed-crystal-unavailable', { graphics: report.graphics, compositeSourceSHA256: c.source.hash });
    pass('actual-warm-viewer-reopening-preserves-all-artifacts-and-disposes-owned-renderers');

    checkpoint('stop-recovery');
    report.stop = { visual: await stopAndRecover(visualSend, visual, true, exampleInputs, source),
      headless: await stopAndRecover(headlessSend, headless, false, exampleInputs, source) };
    assert.equal(report.stop.visual.scientificDataSHA256, sha256(scientific));
    assert.equal(report.stop.headless.scientificDataSHA256, sha256(scientific));
    pass('public-stop-idempotent-cancel-and-full-scientific-recovery');

    await responsiveConsole(visual, visualSend, caps[0]);
    pass('actual-r1-visible-console-desktop-phone-tablet-resize-controls', { profiles: report.responsive.profiles.length,
      engine: browserEngine, browserVersion: report.browserVersion, physicalDeviceEvidence: false });
    if (networkProfile !== 'unthrottled') {
      checkpoint('actual-final-network-rule-coverage');
      await Promise.all([visualRequests.workerIdentityReady(), headlessRequests.workerIdentityReady()]);
      await Promise.all([visual.waitForLoadState('networkidle'), headless.waitForLoadState('networkidle')]);
      await visualNetwork.verify(visualRequests.workers, visualRequests.resources); await headlessNetwork.verify(headlessRequests.workers, headlessRequests.resources);
      pass('actual-main-and-all-direct-native-worker-network-rules-verified');
    }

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
    for (const controller of networkControllers) {
      try { await controller.close(); } catch (error) { report.cleanupFailures.push(safeFailure(error, 'network-profile-close')); }
    }
    if (canvasObserver) {
      try {
        report.canvasObserver.final = await withR1Deadline(() => canvasObserver.evaluate(observer => observer.status()), { code: 'R1_CANVAS_OBSERVER_INSPECTION_TIMEOUT' }); save();
        requireCheck(report.canvasObserver.final.methodsIntact && !report.canvasObserver.final.recordingError && report.canvasObserver.final.attributeObserverAvailable, 'R1_CANVAS_OBSERVER_INTEGRITY_FAILED');
      } catch (error) { report.cleanupFailures.push(safeFailure(error, 'canvas-observer-final-state')); }
      try {
        report.canvasObserver.cleanup = await withR1Deadline(() => canvasObserver.evaluate(observer => observer.dispose()), { code: 'R1_CANVAS_OBSERVER_CLOSE_TIMEOUT' }); save();
        requireCheck(report.canvasObserver.cleanup.conflicts === 0, 'R1_CANVAS_OBSERVER_RESTORE_CONFLICT');
        requireCheck(report.canvasObserver.cleanup.restored === report.canvasObserver.initial.patchedDescriptors, 'R1_CANVAS_OBSERVER_RESTORE_INCOMPLETE');
      } catch (error) { report.cleanupFailures.push(safeFailure(error, 'canvas-observer-close')); }
      try { await withR1Deadline(() => canvasObserver.dispose(), { code: 'R1_CANVAS_OBSERVER_HANDLE_CLOSE_TIMEOUT' }); }
      catch (error) { report.cleanupFailures.push(safeFailure(error, 'canvas-observer-handle-close')); }
      canvasObserver = undefined;
    }
    for (const page of [headless, visual]) {
      try { await withR1Deadline(() => page.close(), { code: 'PAGE_CLOSE_TIMEOUT' }); } catch (error) { report.cleanupFailures.push(safeFailure(error, 'page-close')); }
    }
  }
  checkpoint('final-observations');
  assert.deepEqual(report.pageErrors, []); assert.deepEqual(report.consoleErrors, []); assert.deepEqual(report.externalRequests, []);
  assert.deepEqual(report.requestFailures.filter(item => !item.expectedCancellation), []); assert.deepEqual(report.cleanupFailures, []);
  assert.notEqual(report.observationOverflow, true);
  if (networkProfile !== 'unthrottled') {
    const shellMs = report.readiness.visual.shellEditableMs, firstExampleMs = report.r1FirstUse.visualPlain.milestonesMs['terminal-succeeded'];
    report.timingGoals = { profile: networkProfile, actualMainAndWorkerCoverageVerified: true, shellEditableMs: shellMs, firstSuccessfulExampleMs: firstExampleMs,
      shellTargetMs: networkProfile === 'desktop-20mbps-100ms' ? 2500 : null, firstExampleTargetMs: networkProfile === 'desktop-20mbps-100ms' ? 8000 : 15000,
      hardware: 'actual-hosted-hardware-reported-separately; no-reference-hardware-equivalence', CPUThrottlingRate: 1,
      sharedAggregateBandwidthVerified: false, simulationScope: 'documented-per-target-CDP-rules-covering-actual-main-and-Worker-requests',
      includes: 'actual-host-observed-console/revision-alignment-and-other-entry-shell-overhead; no-time-subtraction',
      withinShellTarget: networkProfile !== 'desktop-20mbps-100ms' || shellMs <= 2500,
      withinFirstExampleTarget: firstExampleMs <= (networkProfile === 'desktop-20mbps-100ms' ? 8000 : 15000) }; save();
  }
  checkpoint('r1-first-use-budget');
  save(); assertR1FirstUseBudget(report.r1FirstUse.visualPlain); assertR1FirstUseBudget(report.r1FirstUse.headless);
  report.renderedCrystalBudget = report.graphics.available ? { state: 'measured', requiredGraphicsBaseline: report.graphics.required,
    targetBytes: report.renderedFirstUse.oneCrystal.budget.targetBytes, withinTarget: report.renderedFirstUse.oneCrystal.budget.withinTarget }
    : { state: 'not-applicable', requiredGraphicsBaseline: false, reason: 'observed-WebGL-unavailable; no-crystal-render-or-budget-pass-claimed' }; save();
  if (report.graphics.available) { assertR1RenderedUseBudget(report.renderedFirstUse.oneCrystal); report.renderedCrystalBudget.state = 'passed'; }
  pass('actual-r1-first-reference-bytes-and-milestones', { dataOnlyTargets: 'passed', crystalBudget: report.renderedCrystalBudget.state });
  if (networkProfile !== 'unthrottled') {
    checkpoint('original-declared-network-timing-goals');
    if (!report.timingGoals.withinShellTarget || !report.timingGoals.withinFirstExampleTarget) throw Object.assign(new Error(), { code: 'R1_DECLARED_PROFILE_TIMING_TARGET_EXCEEDED' });
    pass('original-numeric-timing-goals-under-explicit-per-target-cdp-scope');
  }
  report.caseCount = report.checks.length; report.state = 'succeeded';
} catch (error) {
  report.state = 'failed'; report.failure = safeFailure(error, phase); process.exitCode = 1;
} finally {
  for (const controller of networkControllers) {
    try { await controller.close(); } catch (error) { report.cleanupFailures.push(safeFailure(error, 'network-profile-close')); report.state = 'failed'; process.exitCode = 1; }
  }
  for (const [name, item] of [['context', context], ['browser', browser]]) {
    try { await withR1Deadline(() => item?.close(), { code: name === 'context' ? 'CONTEXT_CLOSE_TIMEOUT' : 'BROWSER_CLOSE_TIMEOUT' }); }
    catch (error) { report.cleanupFailures.push(safeFailure(error, name + '-close')); report.state = 'failed'; process.exitCode = 1; }
  }
  report.sourceHashes = Object.fromEntries(['scripts/check-r1-deployed.mjs', 'scripts/r1-deployed-proof.mjs',
    'scripts/r1-deployed-proof.test.mjs', 'tests/r1-deployed/quarantine-structure.json', 'docs/r1-deployed.md',
    'scripts/r1-first-use.mjs', 'scripts/r1-first-use.test.mjs', 'docs/r1-first-use.md',
    'scripts/canvas-presentation-observer.mjs', 'scripts/canvas-presentation-observer.test.mjs',
    'scripts/release-binding.mjs', 'scripts/publication-fetch.mjs', 'scripts/prepare-published-verification.mjs',
    'scripts/extract-publication-metadata.py', '.github/workflows/r1-browser-origin.yml', 'docs/device-verification-scope.md',
    'tests/contracts/r1-reference.ts', 'tests/contracts/r1-reference.json', 'tests/r1-deployed/viewer-tail.ts']
    .map(file => [file, sha256(readFileSync(file))]));
  save();
}
