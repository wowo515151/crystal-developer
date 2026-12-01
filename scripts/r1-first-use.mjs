import assert from 'node:assert/strict';
import { gzipSync } from 'node:zlib';
import { sha256, safePath, publicPath, pagesURL, loadedModuleProof } from './r1-deployed-proof.mjs';

export const r1FirstUseTargetBytes = 3 * 1024 * 1024;
export function r1GraphicsPolicy({ browser, available }) {
  assert.ok(['chromium', 'firefox', 'webkit'].includes(browser)); assert.equal(typeof available, 'boolean');
  const required = browser === 'chromium';
  if (required && !available) throw Object.assign(new Error(), { code: 'R1_REQUIRED_WEBGL_UNAVAILABLE' });
  return { browser, required, available };
}
export function withR1Deadline(action, { code, timeoutMs = 30000 }) {
  assert.equal(typeof action, 'function'); assert.match(code, /^[A-Z][A-Z0-9_]{0,63}$/);
  assert.ok(Number.isSafeInteger(timeoutMs) && timeoutMs > 0 && timeoutMs <= 30000);
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(Object.assign(new Error(), { code })), timeoutMs);
    Promise.resolve().then(action).then(value => { clearTimeout(timer); resolve(value); }, error => { clearTimeout(timer); reject(error); });
  });
}
export function r1WorkerURLMetadata(value) {
  if (typeof value !== 'string') return { scheme: 'none', urlKind: 'non-string', sha256: null };
  assert.ok(Buffer.byteLength(value) <= 100 * 1024 * 1024);
  const sha = sha256(value); if (!value) return { scheme: 'none', urlKind: 'empty', sha256: sha };
  const parsedScheme = /^([a-z][a-z0-9+.-]*):/i.exec(value)?.[1].toLowerCase();
  const scheme = ['https', 'http', 'blob', 'data', 'about', 'file'].includes(parsedScheme) ? parsedScheme : parsedScheme ? 'other' : 'none';
  let urlKind = 'relative-or-invalid';
  if (scheme === 'data' || scheme === 'about' || scheme === 'file') urlKind = 'opaque-or-local';
  else if (value.length <= 8192) {
    try { const parsed = new URL(value); urlKind = parsed.origin === new URL(pagesURL).origin ? 'same-origin' : parsed.origin === 'null' ? 'opaque' : 'foreign-origin'; } catch { /* A diagnostic is not an identity proof. */ }
  }
  return { scheme, urlKind, sha256: sha };
}
export async function resolveR1WorkerIdentity(worker, inventory, observe = () => {}, { ownedPageURL } = {}) {
  let url = worker.url();
  observe({ stage: 'event-url', ...r1WorkerURLMetadata(url) });
  if (typeof url !== 'string') throw Object.assign(new Error(), { code: 'R1_WORKER_IDENTITY_INVALID' });
  const eventURL = url, rootRelative = /^\/(?!\/)/.test(eventURL);
  const source = !url ? 'owned-worker-location' : rootRelative ? 'worker-event-root-relative' : 'worker-event-url';
  let baseURLSHA256;
  if (rootRelative) {
    let base;
    try {
      assert.equal(typeof ownedPageURL, 'string'); assert.ok(ownedPageURL.length <= 8192 && !/[\u0000-\u0020\u007f]/.test(ownedPageURL));
      publicPath(ownedPageURL); base = new URL(ownedPageURL);
    } catch { throw Object.assign(new Error(), { code: 'R1_WORKER_PAGE_BASE_INVALID' }); }
    baseURLSHA256 = sha256(ownedPageURL); observe({ stage: 'root-relative-page-base', baseURLSHA256 });
    try {
      assert.ok(eventURL.length <= 8192 && !/[\u0000-\u0020\u007f]/.test(eventURL));
      // Check the actual event path before URL normalization can erase dot
      // segments. This is the platform event plus its captured owned origin.
      const observedPath = publicPath(base.origin + eventURL);
      url = new URL(eventURL, base).href; assert.equal(publicPath(url), observedPath);
    } catch { throw Object.assign(new Error(), { code: 'R1_WORKER_IDENTITY_INVALID' }); }
  }
  if (source === 'owned-worker-location') {
    try { url = await withR1Deadline(() => worker.evaluate(() => globalThis.location.href), { code: 'R1_WORKER_IDENTITY_TIMEOUT' }); }
    catch (error) { throw Object.assign(new Error(), { code: error?.code === 'R1_WORKER_IDENTITY_TIMEOUT' ? error.code : 'R1_WORKER_LOCATION_UNAVAILABLE' }); }
  }
  if (source === 'owned-worker-location') observe({ stage: 'owned-location', ...r1WorkerURLMetadata(url) });
  let path;
  try { path = publicPath(url); } catch { throw Object.assign(new Error(), { code: 'R1_WORKER_IDENTITY_INVALID' }); }
  const file = inventory.files.find(file => file.path === path);
  if (!/\.[cm]?js$/.test(path) || !file || !/^[a-f0-9]{64}$/.test(file.sha256)) throw Object.assign(new Error(), { code: 'R1_WORKER_MODULE_UNBOUND' });
  return { url, path, source, inventorySHA256: file.sha256,
    ...(rootRelative ? { eventBinding: 'platform-worker-event-resolved-against-owned-page-url', baseURLSHA256 } : {}) };
}
const digest = /^[a-f0-9]{64}$/;
const milestoneNames = new Set(['entry-navigation-start', 'console-visible', 'facade-ready',
  'validation-start', 'validation-complete', 'submission-start', 'submission-returned',
  'terminal-succeeded', 'first-reference-inspected']);
const codeFile = path => /\.(?:[cm]?js|wasm|css)$/.test(path);
const category = path => codeFile(path) ? 'code' : path.startsWith('data-packs/') ? 'pack-data'
  : path.endsWith('.json') ? 'other-json' : 'other';
const httpEncoding = value => value === undefined || value === null || value === '' ? 'absent'
  : /^(?:gzip|br|deflate|identity)(?:,\s*(?:gzip|br|deflate|identity)){0,3}$/.test(value) ? value : 'other';

/** First-party decoded-byte measurements only. Payloads are hashed/compressed
 * immediately and never retained by this tracker or returned in its report.
 */
export class R1FirstUse {
  #inventory = new Map();
  #files = new Map();
  #workers = new Set();
  #milestones = new Map();
  #binding;
  #mode;
  #browser;
  #sealed = false;
  #requests = 0;
  constructor({ mode, inventory, binding, browser = 'chromium' }) {
    assert.ok(mode === 'visual-plain' || mode === 'headless'); this.#mode = mode;
    assert.ok(['chromium', 'firefox', 'webkit'].includes(browser)); this.#browser = browser;
    for (const key of ['releaseSHA256', 'inventorySHA256', 'moduleInventorySHA256']) assert.match(binding[key], digest);
    assert.equal(typeof binding.releaseId, 'string'); assert.ok(binding.releaseId.length > 0 && binding.releaseId.length <= 200);
    this.#binding = { releaseId: binding.releaseId, releaseSHA256: binding.releaseSHA256,
      inventorySHA256: binding.inventorySHA256, moduleInventorySHA256: binding.moduleInventorySHA256 };
    assert.ok(Array.isArray(inventory.files) && inventory.files.length > 0 && inventory.files.length <= 5000);
    let total = 0;
    for (const file of inventory.files) {
      safePath(file.path); assert.ok(!this.#inventory.has(file.path)); assert.match(file.sha256, digest);
      assert.ok(Number.isSafeInteger(file.bytes) && file.bytes >= 0 && file.bytes <= 100 * 1024 * 1024);
      total += file.bytes; assert.ok(total <= 250 * 1024 * 1024);
      this.#inventory.set(file.path, { bytes: file.bytes, sha256: file.sha256 });
    }
  }
  mark(name, elapsedMs) {
    assert.equal(this.#sealed, false); assert.ok(milestoneNames.has(name)); assert.ok(!this.#milestones.has(name));
    assert.ok(Number.isFinite(elapsedMs) && elapsedMs >= 0 && elapsedMs <= 3600000);
    assert.ok(this.#milestones.size === 0 || elapsedMs >= [...this.#milestones.values()].at(-1));
    this.#milestones.set(name, elapsedMs);
  }
  observe({ path, body, status, contentEncoding }) {
    assert.equal(this.#sealed, false); safePath(path);
    assert.ok(++this.#requests <= 5000); assert.ok(status === 200 || status === 304);
    assert.ok(body instanceof Uint8Array && body.byteLength <= 100 * 1024 * 1024);
    const expected = this.#inventory.get(path); assert.ok(expected);
    const hash = sha256(body); assert.equal(body.byteLength, expected.bytes); assert.equal(hash, expected.sha256);
    const prior = this.#files.get(path), encoding = httpEncoding(contentEncoding);
    if (prior) {
      assert.equal(prior.sha256, hash); prior.requests++;
      if (!prior.observedHTTPEncodings.includes(encoding)) prior.observedHTTPEncodings.push(encoding);
      return;
    }
    assert.ok(this.#files.size < 5000);
    this.#files.set(path, { path, category: category(path), bytes: body.byteLength,
      gzipLevel9Bytes: gzipSync(body, { level: 9 }).length, sha256: hash,
      requests: 1, observedHTTPEncodings: [encoding] });
  }
  worker(path) {
    assert.equal(this.#sealed, false); safePath(path); assert.ok(/\.[cm]?js$/.test(path));
    assert.ok(this.#workers.size < 64 || this.#workers.has(path)); this.#workers.add(path);
  }
  snapshot({ modules }) {
    assert.equal(this.#sealed, false);
    const required = ['entry-navigation-start', 'facade-ready', 'validation-start', 'validation-complete',
      'submission-start', 'submission-returned', 'terminal-succeeded', 'first-reference-inspected'];
    if (this.#mode === 'visual-plain') required.push('console-visible');
    for (const name of required) assert.ok(this.#milestones.has(name));
    assert.equal(this.#milestones.get('entry-navigation-start'), 0);
    const before = (a, b) => assert.ok(this.#milestones.get(a) <= this.#milestones.get(b));
    for (const [a, b] of [['facade-ready', 'validation-start'], ['validation-start', 'validation-complete'],
      ['validation-complete', 'submission-start'], ['submission-start', 'submission-returned'],
      ['submission-returned', 'terminal-succeeded'], ['terminal-succeeded', 'first-reference-inspected']]) before(a, b);
    if (this.#mode === 'visual-plain') before('console-visible', 'validation-start');
    assert.ok(this.#workers.size >= 2);
    for (const path of this.#workers) assert.ok(this.#files.has(path));
    const files = [...this.#files.values()].sort((a, b) => a.path.localeCompare(b.path));
    const js = files.filter(file => /\.[cm]?js$/.test(file.path));
    const moduleProof = loadedModuleProof(modules, js, { minimal: this.#mode === 'headless' });
    const sum = selected => ({ files: selected.length, bytes: selected.reduce((n, file) => n + file.bytes, 0),
      gzipLevel9Bytes: selected.reduce((n, file) => n + file.gzipLevel9Bytes, 0),
      requests: selected.reduce((n, file) => n + file.requests, 0) });
    const code = sum(files.filter(file => file.category === 'code'));
    assert.ok(code.files > 0);
    const milestonesMs = Object.fromEntries(this.#milestones);
    const result = { schema: 1, profile: 'native-r1', mode: this.#mode, binding: { ...this.#binding },
      scope: 'actual-entry-navigation-through-first-reference-inspection-before-later-tests',
      environment: { runner: 'github-hosted', browser: this.#browser, throttling: 'none',
        scheduling: 'visual-and-headless-pages-share-one-context-and-host; studies-execute-sequentially',
        storage: 'fresh-browser-context; second-entry-may-use-IndexedDB-pack-cache-populated-by-first-entry; request-routing-disables-HTTP-cache',
        instrumentation: 'host-observed-await-milestones; includes-protocol-roundtrips-and-concurrent-host-hash-gzip-audit-overhead',
        networkOrPhysicalDeviceGuarantee: false },
      methodology: 'Deduplicated actual browser decoded response bodies, exact final-inventory SHA256/byte checks, per-file gzip level9 sums; not observed HTTP wire transfer bytes.',
      code, packData: sum(files.filter(file => file.category === 'pack-data')),
      otherJSON: sum(files.filter(file => file.category === 'other-json')),
      other: sum(files.filter(file => file.category === 'other')),
      workers: [...this.#workers].sort(), moduleProof, files, milestonesMs,
      durationsMs: { navigationToFacade: milestonesMs['facade-ready'],
        validation: milestonesMs['validation-complete'] - milestonesMs['validation-start'],
        submitAndRun: milestonesMs['terminal-succeeded'] - milestonesMs['submission-start'],
        navigationThroughFirstReference: milestonesMs['first-reference-inspected'] },
      budget: { targetBytes: r1FirstUseTargetBytes, scope: 'requested-JS-Worker-JS-WASM-CSS-gzip-level9-sum',
        withinTarget: code.gzipLevel9Bytes <= r1FirstUseTargetBytes, policy: 'original-simple-first-use-target; no-R0-budget-exception-inherited' } };
    this.#sealed = true;
    return JSON.parse(JSON.stringify(result));
  }
}

export function assertR1FirstUseBudget(measurement) {
  assert.equal(measurement.profile, 'native-r1');
  assert.equal(measurement.budget.targetBytes, r1FirstUseTargetBytes);
  const actual = measurement.files.filter(file => file.category === 'code').reduce((n, file) => n + file.gzipLevel9Bytes, 0);
  assert.equal(measurement.code.gzipLevel9Bytes, actual);
  assert.equal(measurement.budget.withinTarget, actual <= r1FirstUseTargetBytes);
  if (!measurement.budget.withinTarget) throw Object.assign(new Error(), { code: 'R1_FIRST_USE_BYTE_TARGET_EXCEEDED' });
}

/** Separate viewer window. Earlier sealed data-only measurements are never
 * relabelled. Only actual verified responses may extend their immutable files.
 */
export class R1RenderedUse {
  #baseline;
  #inventory;
  #files = new Map();
  #retainedCodeTails = new Map();
  #milestones = new Map();
  #reuse;
  #graphics;
  constructor({ baseline, inventory, graphics, reuse = 'initial-viewer-window' }) {
    assert.ok(reuse === 'initial-viewer-window' || reuse === 'same-page-viewer-reopen'); this.#reuse = reuse;
    assert.equal(baseline.profile, reuse === 'initial-viewer-window' ? 'native-r1' : 'native-r1-rendered');
    assert.deepEqual(graphics, r1GraphicsPolicy({ browser: baseline.environment.browser, available: graphics?.available })); this.#graphics = { ...graphics };
    if (reuse === 'same-page-viewer-reopen') {
      assert.equal(baseline.stage, graphics.available ? 'all-renderers' : 'available-renderers'); assert.equal(baseline.reuseScope, 'initial-viewer-window');
      assert.deepEqual(baseline.graphics, graphics);
    }
    assert.equal(baseline.mode, 'visual-plain');
    assert.ok(['chromium', 'firefox', 'webkit'].includes(baseline.environment.browser));
    this.#baseline = JSON.parse(JSON.stringify(baseline));
    this.#inventory = new Map(inventory.files.map(file => [safePath(file.path), file]));
    for (const file of baseline.files) {
      const expected = this.#inventory.get(file.path); assert.ok(expected);
      assert.equal(file.bytes, expected.bytes); assert.equal(file.sha256, expected.sha256);
      assert.ok(Number.isSafeInteger(file.gzipLevel9Bytes) && file.gzipLevel9Bytes >= 0);
    }
  }
  mark(name, elapsedMs) {
    const names = ['viewer-window-start', 'crystal-selected', 'first-crystal-rendered', 'routes-selected', 'first-graph-rendered',
      'costs-selected', 'first-cost-chart-rendered', 'scatter-selected', 'first-scatter-rendered', 'crystal-unavailable'];
    assert.ok(names.includes(name) && !this.#milestones.has(name));
    if (name === 'crystal-unavailable') assert.equal(this.#graphics.available, false);
    if (name === 'crystal-selected' || name === 'first-crystal-rendered') assert.equal(this.#graphics.available, true);
    assert.ok(Number.isFinite(elapsedMs) && elapsedMs >= 0 && elapsedMs <= 3600000);
    assert.ok(this.#milestones.size === 0 || elapsedMs >= [...this.#milestones.values()].at(-1));
    this.#milestones.set(name, elapsedMs);
  }
  observe({ path, body, status, contentEncoding }) {
    safePath(path); assert.ok(body instanceof Uint8Array && body.byteLength <= 100 * 1024 * 1024);
    assert.ok(status === 200 || status === 304); const expected = this.#inventory.get(path); assert.ok(expected);
    assert.equal(body.byteLength, expected.bytes); const hash = sha256(body); assert.equal(hash, expected.sha256);
    const prior = this.#files.get(path), encoding = httpEncoding(contentEncoding);
    if (prior) { assert.ok(prior.requests < 5000); prior.requests++; if (!prior.observedHTTPEncodings.includes(encoding)) prior.observedHTTPEncodings.push(encoding); return; }
    assert.ok(this.#files.size < 5000);
    this.#files.set(path, { path, category: category(path), bytes: body.byteLength, gzipLevel9Bytes: gzipSync(body, { level: 9 }).length,
      sha256: hash, requests: 1, observedHTTPEncodings: [encoding] });
  }
  includeCodeTails(responses) {
    for (const response of responses) {
      const { path } = response; safePath(path); assert.ok(codeFile(path));
      if (this.#baseline.files.some(file => file.path === path) || this.#files.has(path) || this.#retainedCodeTails.has(path)) continue;
      this.observe(response);
      this.#retainedCodeTails.set(path, this.#files.get(path)); this.#files.delete(path);
    }
  }
  snapshot({ stage, modules }) {
    assert.ok(stage === 'one-crystal' || stage === 'all-renderers' || stage === 'available-renderers');
    assert.equal(stage === 'available-renderers', !this.#graphics.available);
    const required = ['viewer-window-start', ...(this.#graphics.available ? ['crystal-selected', 'first-crystal-rendered'] : ['crystal-unavailable']), ...(stage !== 'one-crystal'
      ? ['routes-selected', 'first-graph-rendered', 'costs-selected', 'first-cost-chart-rendered', 'scatter-selected', 'first-scatter-rendered'] : [])];
    assert.equal(this.#milestones.size, required.length);
    assert.equal(this.#milestones.get('viewer-window-start'), 0);
    for (let i = 0; i < required.length; i++) { assert.ok(this.#milestones.has(required[i])); if (i) assert.ok(this.#milestones.get(required[i]) >= this.#milestones.get(required[i - 1])); }
    const files = new Map(this.#baseline.files.map(file => [file.path, structuredClone(file)]));
    for (const [path, added] of [...this.#retainedCodeTails, ...this.#files]) {
      const prior = files.get(path);
      if (prior) { assert.equal(prior.sha256, added.sha256); prior.requests += added.requests;
        prior.observedHTTPEncodings = [...new Set([...prior.observedHTTPEncodings, ...added.observedHTTPEncodings])]; }
      else files.set(path, structuredClone(added));
    }
    const sorted = [...files.values()].sort((a, b) => a.path.localeCompare(b.path));
    const moduleProof = loadedModuleProof(modules, sorted.filter(file => /\.[cm]?js$/.test(file.path)), { minimal: false });
    if (this.#graphics.available) assert.ok(moduleProof.packages.includes('3dmol'));
    if (stage !== 'one-crystal') for (const name of ['cytoscape', 'chart.js']) assert.ok(moduleProof.packages.includes(name));
    const sum = selected => ({ files: selected.length, bytes: selected.reduce((n, file) => n + file.bytes, 0),
      gzipLevel9Bytes: selected.reduce((n, file) => n + file.gzipLevel9Bytes, 0) });
    const code = sum(sorted.filter(file => file.category === 'code'));
    return JSON.parse(JSON.stringify({ schema: 1, profile: 'native-r1-rendered', stage, mode: 'visual-plain', reuseScope: this.#reuse, graphics: this.#graphics,
      crystal: this.#graphics.available ? { state: 'required-real-render' } : { state: 'unavailable', required: false, budgetState: 'not-applicable' }, binding: this.#baseline.binding,
      baselineSnapshotSHA256: sha256(JSON.stringify(this.#baseline)), baselineScope: this.#baseline.scope,
      scope: this.#reuse === 'same-page-viewer-reopen' ? 'same-page-reopening-with-retained-verified-modules-and-run-data; no-new-navigation-or-study'
        : stage === 'one-crystal' ? 'original-literal-data-files-plus-additional-composite-study-and-independent-real-crystal; cumulative-actual-code-union'
          : this.#graphics.available ? 'original-literal-data-files-plus-additional-composite-study-and-actual-independent-crystal-synthetic-graph-cost-and-scatter' : 'original-literal-data-files-plus-additional-composite-study-and-actual-graph-cost-and-scatter; observed-WebGL-unavailable',
      moduleProofScope: this.#reuse === 'same-page-viewer-reopen' ? 'verified-retained-cold-files-plus-any-actual-new-browser-responses' : 'actual-initial-and-deferred-browser-response-files',
      environment: this.#baseline.environment, milestonesMs: Object.fromEntries(this.#milestones),
      code, files: sorted, viewerWindowFiles: [...this.#files.values()].sort((a, b) => a.path.localeCompare(b.path)),
      retainedCodeTailFiles: [...this.#retainedCodeTails.values()].sort((a, b) => a.path.localeCompare(b.path)),
      retainedCodeTailScope: 'first-verified-response-per-path-absent-from-baseline; retained-outside-current-window-ownership; not-a-new-window-request-or-full-historical-request-count',
      deferredUniqueCode: sum(sorted.filter(file => file.category === 'code' && !this.#baseline.files.some(prior => prior.path === file.path))), moduleProof,
      budget: stage === 'one-crystal' && this.#reuse === 'initial-viewer-window' ? { targetBytes: r1FirstUseTargetBytes, desktopReferenceTargetBytes: 6 * 1024 * 1024,
        scope: 'plain-literal-tutorial-plus-one-actually-rendered-crystal; unique-JS-Worker-WASM-CSS-gzip-level9',
        withinTarget: code.gzipLevel9Bytes <= r1FirstUseTargetBytes, policy: 'original-three-mib-target; no-R0-exception' } : null }));
  }
}

export function assertR1RenderedUseBudget(measurement) {
  assert.equal(measurement.profile, 'native-r1-rendered'); assert.equal(measurement.stage, 'one-crystal');
  assert.equal(measurement.reuseScope, 'initial-viewer-window');
  assert.equal(measurement.graphics.available, true);
  assert.equal(measurement.budget.targetBytes, r1FirstUseTargetBytes);
  const actual = measurement.files.filter(file => file.category === 'code').reduce((n, file) => n + file.gzipLevel9Bytes, 0);
  assert.equal(actual, measurement.code.gzipLevel9Bytes); assert.equal(measurement.budget.withinTarget, actual <= r1FirstUseTargetBytes);
  if (!measurement.budget.withinTarget) throw Object.assign(new Error(), { code: 'R1_RENDERED_FIRST_USE_BYTE_TARGET_EXCEEDED' });
}
