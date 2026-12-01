import assert from 'node:assert/strict';
import test from 'node:test';
import { randomBytes } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { sha256, pagesURL } from './r1-deployed-proof.mjs';
import { R1FirstUse, assertR1FirstUseBudget, r1FirstUseTargetBytes, R1RenderedUse, assertR1RenderedUseBudget, r1GraphicsPolicy, withR1Deadline, resolveR1WorkerIdentity, r1WorkerURLMetadata } from './r1-first-use.mjs';

function fixture({ mode = 'headless', big = false, browser } = {}) {
  const bodies = new Map([
    ['headless/index.html', Buffer.from('<html>fixture</html>')],
    ['assets/main.js', big ? randomBytes(r1FirstUseTargetBytes + 65536) : Buffer.from('first-party fixture')],
    ['assets/compiler.worker.js', Buffer.from('compiler fixture')],
    ['assets/runtime.worker.js', Buffer.from('runtime fixture')],
    ['assets/runtime.wasm', Buffer.from([0, 97, 115, 109, 1, 0, 0, 0])],
    ['assets/main.css', Buffer.from('body{color:black}')],
    ['data-packs/pack/manifest.json', Buffer.from('{"data":true}')],
    ['sdk/v1/api.json', Buffer.from('{"protocolVersion":1}')],
  ]);
  const inventory = { files: [...bodies].map(([path, body]) => ({ path, bytes: body.length, sha256: sha256(body) })) };
  const binding = { releaseId: 'r1:fixture', releaseSHA256: 'a'.repeat(64), inventorySHA256: 'b'.repeat(64), moduleInventorySHA256: 'c'.repeat(64) };
  const tracker = new R1FirstUse({ mode, inventory, binding, browser });
  const modules = { chunks: [...bodies].filter(([path]) => path.endsWith('.js')).map(([path, body]) => ({
    codeSHA256: sha256(body), writtenFiles: [{ path, sha256: sha256(body) }],
    modules: [{ idSHA256: sha256(path), path: 'apps/web/headless/main.ts', renderedBytes: 1 }],
  })) };
  return { tracker, bodies, inventory, binding, modules };
}
function populate(value, mode = 'headless') {
  value.tracker.mark('entry-navigation-start', 0);
  if (mode === 'visual-plain') value.tracker.mark('console-visible', 5);
  value.tracker.mark('facade-ready', 10);
  for (const [path, body] of value.bodies) value.tracker.observe({ path, body, status: 200, contentEncoding: 'br' });
  value.tracker.worker('assets/compiler.worker.js'); value.tracker.worker('assets/runtime.worker.js');
  for (const [name, ms] of [['validation-start', 20], ['validation-complete', 30], ['submission-start', 35],
    ['submission-returned', 40], ['terminal-succeeded', 75], ['first-reference-inspected', 90]]) value.tracker.mark(name, ms);
}

test('actual decoded bytes bind to inventory and level9 sums without payload retention or double charge', () => {
  const value = fixture(); populate(value);
  value.tracker.observe({ path: 'assets/main.js', body: value.bodies.get('assets/main.js'), status: 200, contentEncoding: 'gzip' });
  const report = value.tracker.snapshot({ modules: value.modules });
  assertR1FirstUseBudget(report);
  assert.equal(report.code.files, 5); assert.equal(report.code.requests, 6);
  assert.equal(report.code.gzipLevel9Bytes, [...value.bodies].filter(([path]) => /\.(?:js|wasm|css)$/.test(path)).reduce((sum, [, body]) => sum + gzipSync(body, { level: 9 }).length, 0));
  assert.equal(report.packData.files, 1); assert.equal(report.otherJSON.files, 1); assert.equal(report.other.files, 1);
  assert.equal(report.files.find(file => file.path === 'assets/main.js').requests, 2);
  assert.deepEqual(report.files.find(file => file.path === 'assets/main.js').observedHTTPEncodings, ['br', 'gzip']);
  assert.deepEqual(report.durationsMs, { navigationToFacade: 10, validation: 10, submitAndRun: 40, navigationThroughFirstReference: 90 });
  assert.equal(JSON.stringify(report).includes('compiler fixture'), false);
  assert.equal(JSON.stringify(report).includes('"data":true'), false);
  assert.throws(() => value.tracker.observe({ path: 'assets/main.js', body: value.bodies.get('assets/main.js'), status: 200 }));
  assert.throws(() => value.tracker.mark('terminal-succeeded', 100));
});

test('unknown paths, altered response bytes, HTTP failures and missing worker/module receipts fail', () => {
  const value = fixture();
  for (const response of [
    { path: 'assets/unknown.js', body: Buffer.from('x'), status: 200 },
    { path: 'assets/main.js', body: Buffer.from('tampered'), status: 200 },
    { path: 'assets/main.js', body: value.bodies.get('assets/main.js'), status: 503 },
  ]) assert.throws(() => value.tracker.observe(response));
  const ready = fixture(); populate(ready);
  assert.throws(() => ready.tracker.snapshot({ modules: { chunks: [] } }));
  const unseen = fixture(); populate(unseen); unseen.tracker.worker('assets/unseen.worker.js');
  assert.throws(() => unseen.tracker.snapshot({ modules: unseen.modules }));
});

test('browser metadata defaults to chromium and accepts only the three trusted engine labels', () => {
  const defaultValue = fixture(); populate(defaultValue);
  assert.equal(defaultValue.tracker.snapshot({ modules: defaultValue.modules }).environment.browser, 'chromium');
  for (const browser of ['chromium', 'firefox', 'webkit']) {
    const value = fixture({ browser }); populate(value);
    const report = value.tracker.snapshot({ modules: value.modules });
    assert.equal(report.environment.browser, browser); assertR1FirstUseBudget(report);
  }
  for (const browser of ['', 'chrome', 'safari', 'Chromium', 'https://invalid.example/', null, {}, ['chromium']]) assert.throws(() => fixture({ browser }));
});

test('headless actual module proof excludes renderer packages and visual requires console milestone', () => {
  const value = fixture(); populate(value); value.modules.chunks[0].modules[0].packageName = 'react';
  assert.throws(() => value.tracker.snapshot({ modules: value.modules }));
  const visual = fixture({ mode: 'visual-plain' }); populate(visual, 'visual-plain');
  assert.equal(visual.tracker.snapshot({ modules: visual.modules }).mode, 'visual-plain');
  const missing = fixture({ mode: 'visual-plain' }); populate(missing);
  assert.throws(() => missing.tracker.snapshot({ modules: missing.modules }));
});

test('immutable original 3MiB target fails when the actual requested gzip code exceeds it', () => {
  const value = fixture({ big: true }); populate(value);
  const report = value.tracker.snapshot({ modules: value.modules });
  assert.equal(report.budget.targetBytes, 3145728); assert.equal(report.budget.withinTarget, false);
  assert.throws(() => assertR1FirstUseBudget(report), error => error.code === 'R1_FIRST_USE_BYTE_TARGET_EXCEEDED');
  const forged = structuredClone(report); forged.budget.targetBytes *= 2; assert.throws(() => assertR1FirstUseBudget(forged));
});

test('milestones reject reordered, duplicate or invented timing labels and unsafe header text is withheld', () => {
  const value = fixture(); value.tracker.mark('entry-navigation-start', 0);
  assert.throws(() => value.tracker.mark('invented-ready-guarantee', 1));
  value.tracker.mark('facade-ready', 10);
  assert.throws(() => value.tracker.mark('validation-start', 9));
  assert.throws(() => value.tracker.mark('facade-ready', 11));
  const ready = fixture(); populate(ready);
  ready.tracker.observe({ path: 'assets/main.js', body: ready.bodies.get('assets/main.js'), status: 304, contentEncoding: 'SECRET BODY' });
  const report = ready.tracker.snapshot({ modules: ready.modules });
  assert.ok(report.files.find(file => file.path === 'assets/main.js').observedHTTPEncodings.includes('other'));
  assert.equal(JSON.stringify(report).includes('SECRET'), false);
});

function rendererFixture({ big = false, browser = 'chromium' } = {}) {
  const value = fixture({ mode: 'visual-plain', browser }); populate(value, 'visual-plain');
  const baseline = value.tracker.snapshot({ modules: value.modules });
  for (const [path, packageName, body] of [['assets/crystal.js', '3dmol', big ? randomBytes(r1FirstUseTargetBytes + 65536) : Buffer.from('viewer fixture')],
    ['assets/routes.js', 'cytoscape', Buffer.from('graph fixture')], ['assets/chart.js', 'chart.js', Buffer.from('chart fixture')]]) {
    value.bodies.set(path, body); value.inventory.files.push({ path, bytes: body.length, sha256: sha256(body) });
    value.modules.chunks.push({ codeSHA256: sha256(body), writtenFiles: [{ path, sha256: sha256(body) }], modules: [{ idSHA256: sha256(path), packageName }] });
  }
  const tracker = new R1RenderedUse({ baseline, inventory: value.inventory, graphics: r1GraphicsPolicy({ browser, available: true }) }); tracker.mark('viewer-window-start', 0);
  tracker.mark('crystal-selected', 1); tracker.observe({ path: 'assets/crystal.js', body: value.bodies.get('assets/crystal.js'), status: 200 }); tracker.mark('first-crystal-rendered', 5);
  return { ...value, baseline, rendered: tracker };
}

test('viewer windows preserve sealed data-only receipts and count actual deferred crystal/graph/chart bytes', () => {
  const value = rendererFixture(), original = JSON.stringify(value.baseline);
  const crystal = value.rendered.snapshot({ stage: 'one-crystal', modules: value.modules }); assertR1RenderedUseBudget(crystal);
  assert.equal(crystal.deferredUniqueCode.files, 1); assert.ok(crystal.moduleProof.packages.includes('3dmol'));
  const frozen = JSON.stringify(crystal);
  for (const [selected, rendered, path, start] of [['routes-selected', 'first-graph-rendered', 'assets/routes.js', 6],
    ['costs-selected', 'first-cost-chart-rendered', 'assets/chart.js', 10], ['scatter-selected', 'first-scatter-rendered', 'assets/chart.js', 14]]) {
    value.rendered.mark(selected, start); value.rendered.observe({ path, body: value.bodies.get(path), status: 200 }); value.rendered.mark(rendered, start + 2);
  }
  const all = value.rendered.snapshot({ stage: 'all-renderers', modules: value.modules });
  assert.equal(all.deferredUniqueCode.files, 3); assert.equal(all.budget, null);
  assert.equal(all.viewerWindowFiles.find(file => file.path === 'assets/chart.js').requests, 2);
  assert.equal(JSON.stringify(value.baseline), original); assert.equal(JSON.stringify(crystal), frozen);
  assert.equal(JSON.stringify(all).includes('viewer fixture'), false);
  assert.throws(() => assertR1RenderedUseBudget(all));
  assert.throws(() => value.rendered.observe({ path: 'assets/crystal.js', body: Buffer.from('altered'), status: 200 }));
});

test('plain tutorial plus one rendered crystal still fails the original 3MiB target', () => {
  const value = rendererFixture({ big: true });
  const report = value.rendered.snapshot({ stage: 'one-crystal', modules: value.modules });
  assert.equal(report.budget.targetBytes, 3145728); assert.equal(report.budget.withinTarget, false);
  assert.throws(() => assertR1RenderedUseBudget(report), error => error.code === 'R1_RENDERED_FIRST_USE_BYTE_TARGET_EXCEEDED');
});

test('same-page warm reopening retains proven cold modules without inventing new requests or altering cold receipts', () => {
  const value = rendererFixture();
  const later = [['routes-selected', 'first-graph-rendered', 'assets/routes.js', 6], ['costs-selected', 'first-cost-chart-rendered', 'assets/chart.js', 10], ['scatter-selected', 'first-scatter-rendered', 'assets/chart.js', 14]];
  for (const [selected, rendered, path, start] of later) {
    value.rendered.mark(selected, start); value.rendered.observe({ path, body: value.bodies.get(path), status: 200 }); value.rendered.mark(rendered, start + 2);
  }
  const cold = value.rendered.snapshot({ stage: 'all-renderers', modules: value.modules }), before = JSON.stringify(cold);
  const warm = new R1RenderedUse({ baseline: cold, inventory: value.inventory, graphics: cold.graphics, reuse: 'same-page-viewer-reopen' });
  warm.mark('viewer-window-start', 0); warm.mark('crystal-selected', 1); warm.mark('first-crystal-rendered', 5);
  const crystal = warm.snapshot({ stage: 'one-crystal', modules: value.modules }); assert.equal(crystal.budget, null);
  for (const [selected, rendered, , start] of later) { warm.mark(selected, start); warm.mark(rendered, start + 2); }
  const reopened = warm.snapshot({ stage: 'all-renderers', modules: value.modules });
  assert.equal(reopened.reuseScope, 'same-page-viewer-reopen'); assert.equal(reopened.baselineSnapshotSHA256, sha256(before));
  assert.equal(reopened.deferredUniqueCode.files, 0); assert.deepEqual(reopened.viewerWindowFiles, []);
  assert.deepEqual(reopened.moduleProof, cold.moduleProof); assert.equal(reopened.budget, null);
  assert.equal(JSON.stringify(cold), before); assert.throws(() => assertR1RenderedUseBudget(crystal));
  assert.throws(() => new R1RenderedUse({ baseline: value.baseline, inventory: value.inventory, graphics: cold.graphics, reuse: 'same-page-viewer-reopen' }));
  assert.throws(() => new R1RenderedUse({ baseline: cold, inventory: value.inventory, graphics: cold.graphics }));
});

test('late cold-owned body completion survives the immutable cold boundary as a retained warm tail without a refetch', async () => {
  const value = rendererFixture(), journal = new Map();
  const path = 'assets/late-disposal.js', body = Buffer.from('first-party late completion fixture');
  value.inventory.files.push({ path, bytes: body.length, sha256: sha256(body) });
  value.modules.chunks.push({ codeSHA256: sha256(body), writtenFiles: [{ path, sha256: sha256(body) }], modules: [{ idSHA256: sha256(path), path: 'apps/web/src/late-fixture.ts', renderedBytes: 1 }] });
  value.rendered = new R1RenderedUse({ baseline: value.baseline, inventory: value.inventory, graphics: r1GraphicsPolicy({ browser: 'chromium', available: true }) });
  value.rendered.mark('viewer-window-start', 0); value.rendered.mark('crystal-selected', 1);
  value.rendered.observe({ path: 'assets/crystal.js', body: value.bodies.get('assets/crystal.js'), status: 200 }); value.rendered.mark('first-crystal-rendered', 5);
  for (const [selected, rendered, path, start] of [['routes-selected', 'first-graph-rendered', 'assets/routes.js', 6],
    ['costs-selected', 'first-cost-chart-rendered', 'assets/chart.js', 10], ['scatter-selected', 'first-scatter-rendered', 'assets/chart.js', 14]]) {
    value.rendered.mark(selected, start); value.rendered.observe({ path, body: value.bodies.get(path), status: 200 }); value.rendered.mark(rendered, start + 2);
  }
  const cold = value.rendered.snapshot({ stage: 'all-renderers', modules: value.modules }), sealed = JSON.stringify(cold);
  // The response event belongs to cold after its snapshot; body completion is
  // deliberately delayed until after warm construction and initial seeding.
  let releaseBody;
  const pending = new Promise(resolve => { releaseBody = resolve; }).then(() => {
    const response = { path, body, status: 200 }; journal.set(path, response); value.rendered.observe(response);
  });
  const warm = new R1RenderedUse({ baseline: cold, inventory: value.inventory, graphics: cold.graphics, reuse: 'same-page-viewer-reopen' });
  warm.includeCodeTails(journal.values());
  warm.mark('viewer-window-start', 0); warm.mark('crystal-selected', 1); warm.mark('first-crystal-rendered', 5);
  for (const [name, time] of [['routes-selected', 6], ['first-graph-rendered', 8], ['costs-selected', 10], ['first-cost-chart-rendered', 12], ['scatter-selected', 14], ['first-scatter-rendered', 16]]) warm.mark(name, time);
  releaseBody(); await pending; // Same stable-drain/absorb boundary as the checker.
  warm.includeCodeTails(journal.values()); warm.includeCodeTails(journal.values());
  const receipt = warm.snapshot({ stage: 'all-renderers', modules: value.modules });
  assert.equal(JSON.stringify(cold), sealed); assert.equal(receipt.files.filter(file => file.path === path).length, 1);
  assert.equal(receipt.files.find(file => file.path === path).sha256, sha256(body));
  assert.equal(receipt.code.gzipLevel9Bytes, cold.code.gzipLevel9Bytes + gzipSync(body, { level: 9 }).length);
  assert.deepEqual(receipt.viewerWindowFiles, []); assert.equal(receipt.retainedCodeTailFiles.length, 1);
  assert.equal(receipt.retainedCodeTailFiles[0].path, path); assert.equal(receipt.retainedCodeTailFiles[0].requests, 1);
  assert.equal(receipt.moduleProof.chunks, cold.moduleProof.chunks + 1); assert.equal(JSON.stringify(receipt).includes('late completion fixture'), false);
  warm.observe({ path, body, status: 200 }); // A later actual warm refetch is separate.
  const refetched = warm.snapshot({ stage: 'all-renderers', modules: value.modules });
  assert.equal(refetched.files.find(file => file.path === path).requests, 2); assert.equal(refetched.viewerWindowFiles.length, 1);
  assert.equal(refetched.code.gzipLevel9Bytes, receipt.code.gzipLevel9Bytes);
  assert.throws(() => warm.includeCodeTails([{ path: 'data.json', body, status: 200 }]));
});

test('required Chromium graphics cannot be waived, while observed nonrequired absence cannot invent crystal markers or budgets', () => {
  assert.throws(() => r1GraphicsPolicy({ browser: 'chromium', available: false }), error => error.code === 'R1_REQUIRED_WEBGL_UNAVAILABLE');
  for (const browser of ['firefox', 'webkit']) assert.deepEqual(r1GraphicsPolicy({ browser, available: false }), { browser, required: false, available: false });
  assert.throws(() => r1GraphicsPolicy({ browser: 'safari', available: false }));
  assert.throws(() => r1GraphicsPolicy({ browser: 'firefox', available: 'false' }));
  const value = rendererFixture({ browser: 'firefox' }), graphics = r1GraphicsPolicy({ browser: 'firefox', available: false });
  const tracker = new R1RenderedUse({ baseline: value.baseline, inventory: value.inventory, graphics });
  tracker.mark('viewer-window-start', 0); tracker.mark('crystal-unavailable', 1);
  assert.throws(() => tracker.mark('first-crystal-rendered', 2));
  assert.throws(() => tracker.snapshot({ stage: 'one-crystal', modules: value.modules }));
  for (const [selected, rendered, path, start] of [['routes-selected', 'first-graph-rendered', 'assets/routes.js', 2],
    ['costs-selected', 'first-cost-chart-rendered', 'assets/chart.js', 6], ['scatter-selected', 'first-scatter-rendered', 'assets/chart.js', 10]]) {
    tracker.mark(selected, start); tracker.observe({ path, body: value.bodies.get(path), status: 200 }); tracker.mark(rendered, start + 2);
  }
  const report = tracker.snapshot({ stage: 'available-renderers', modules: value.modules });
  assert.equal(report.crystal.state, 'unavailable'); assert.equal(report.crystal.budgetState, 'not-applicable'); assert.equal(report.budget, null);
  assert.equal(report.moduleProof.packages.includes('3dmol'), false); assert.ok(report.moduleProof.packages.includes('chart.js'));
  assert.throws(() => assertR1RenderedUseBudget(report));
  const warmAbsent = new R1RenderedUse({ baseline: report, inventory: value.inventory, graphics, reuse: 'same-page-viewer-reopen' });
  warmAbsent.mark('viewer-window-start', 0); warmAbsent.mark('crystal-unavailable', 1);
  for (const [name, time] of [['routes-selected', 2], ['first-graph-rendered', 4], ['costs-selected', 6], ['first-cost-chart-rendered', 8], ['scatter-selected', 10], ['first-scatter-rendered', 12]]) warmAbsent.mark(name, time);
  const warmReport = warmAbsent.snapshot({ stage: 'available-renderers', modules: value.modules });
  assert.equal(warmReport.crystal.state, 'unavailable'); assert.equal(warmReport.budget, null); assert.deepEqual(warmReport.viewerWindowFiles, []);
  assert.throws(() => value.rendered.mark('crystal-unavailable', 6));
  const available = new R1RenderedUse({ baseline: value.baseline, inventory: value.inventory, graphics: r1GraphicsPolicy({ browser: 'firefox', available: true }) });
  available.mark('viewer-window-start', 0); assert.throws(() => available.snapshot({ stage: 'available-renderers', modules: value.modules }));
  assert.throws(() => available.snapshot({ stage: 'all-renderers', modules: value.modules }));
  const chrome = rendererFixture(); assert.throws(() => new R1RenderedUse({ baseline: chrome.baseline, inventory: chrome.inventory, graphics: { browser: 'chromium', required: false, available: true } }));
});

test('CDP root deadlines bound stalled setup/detach work and permit subsequent cleanup', async () => {
  await assert.rejects(withR1Deadline(() => new Promise(() => {}), { code: 'CDP_ROOT_COMMAND_TIMEOUT', timeoutMs: 5 }), error => error.code === 'CDP_ROOT_COMMAND_TIMEOUT');
  await assert.rejects(withR1Deadline(() => new Promise(() => {}), { code: 'CDP_ROOT_DETACH_TIMEOUT', timeoutMs: 5 }), error => error.code === 'CDP_ROOT_DETACH_TIMEOUT');
  assert.equal(await withR1Deadline(() => 'continued-cleanup', { code: 'CDP_ROOT_DETACH_TIMEOUT', timeoutMs: 20 }), 'continued-cleanup');
  assert.throws(() => withR1Deadline(() => {}, { code: 'INVALID_TIMEOUT', timeoutMs: 30001 }));
  assert.throws(() => withR1Deadline(() => {}, { code: 'arbitrary message', timeoutMs: 5 }));
});

test('empty worker event URL resolves actual owned-worker location without inventing a module identity', async () => {
  const inventory = { files: [{ path: 'assets/compiler.worker.js', sha256: 'a'.repeat(64) }] };
  let evaluations = 0;
  const identity = await resolveR1WorkerIdentity({ url: () => '', evaluate: async callback => {
    assert.equal(typeof callback, 'function'); evaluations++; return pagesURL + 'assets/compiler.worker.js';
  } }, inventory);
  assert.equal(evaluations, 1); assert.equal(identity.url, pagesURL + 'assets/compiler.worker.js');
  assert.equal(identity.path, 'assets/compiler.worker.js'); assert.equal(identity.source, 'owned-worker-location'); assert.equal(identity.inventorySHA256, 'a'.repeat(64));
  const eventIdentity = await resolveR1WorkerIdentity({ url: () => identity.url, evaluate: () => { throw new Error('Must not replace observed event identity'); } }, inventory);
  assert.equal(eventIdentity.source, 'worker-event-url'); assert.equal(eventIdentity.url, identity.url);
});

test('missing, foreign and unbound worker locations fail with fixed safe codes', async () => {
  const inventory = { files: [{ path: 'assets/compiler.worker.js', sha256: 'a'.repeat(64) }] };
  for (const url of ['', 'https://outside.invalid/worker.js', pagesURL + 'assets/missing.worker.js', pagesURL + 'data.json']) {
    await assert.rejects(resolveR1WorkerIdentity({ url: () => '', evaluate: async () => url }, inventory), error =>
      ['R1_WORKER_IDENTITY_INVALID', 'R1_WORKER_MODULE_UNBOUND'].includes(error.code));
  }
  await assert.rejects(resolveR1WorkerIdentity({ url: () => '', evaluate: async () => { throw new Error('PRIVATE SOURCE BODY'); } }, inventory), error =>
    error.code === 'R1_WORKER_LOCATION_UNAVAILABLE' && !String(error).includes('PRIVATE'));
});

test('root-relative Worker event binds captured owned page URL without evaluating a short-lived Worker', async () => {
  const path = 'assets/compiler.worker.js', url = pagesURL + path;
  const inventory = { files: [{ path, sha256: 'a'.repeat(64) }] };
  const observed = [], eventURL = new URL(url).pathname, ownedPageURL = pagesURL + 'headless/?case=actual-owned-page';
  let evaluations = 0;
  const worker = { url: () => eventURL, evaluate: async () => { evaluations++; throw new Error('Terminated Worker location cannot be read'); } };
  const result = await resolveR1WorkerIdentity(worker, inventory, metadata => observed.push(metadata), { ownedPageURL });
  assert.equal(evaluations, 0); assert.equal(result.url, url); assert.equal(result.path, path);
  assert.equal(result.source, 'worker-event-root-relative'); assert.equal(result.eventBinding, 'platform-worker-event-resolved-against-owned-page-url');
  assert.equal(result.baseURLSHA256, sha256(ownedPageURL)); assert.equal(result.inventorySHA256, 'a'.repeat(64));
  assert.deepEqual(observed.map(item => item.stage), ['event-url', 'root-relative-page-base']);
  assert.equal(observed[0].scheme, 'none'); assert.deepEqual(observed[1], { stage: 'root-relative-page-base', baseURLSHA256: sha256(ownedPageURL) });
  assert.equal(JSON.stringify(observed).includes(ownedPageURL), false);
  const absolute = await resolveR1WorkerIdentity({ ...worker, url: () => url }, inventory);
  assert.equal(absolute.url, result.url); assert.equal(absolute.path, result.path); assert.equal(absolute.inventorySHA256, result.inventorySHA256); assert.equal(evaluations, 0);
});

test('root-relative Worker format cannot borrow a guessed, foreign, malformed or traversing page base', async () => {
  const inventory = { files: [{ path: 'assets/compiler.worker.js', sha256: 'a'.repeat(64) }] };
  const eventURL = '/crystal-developer/assets/compiler.worker.js';
  const worker = { url: () => eventURL, evaluate: async () => { throw new Error('Must not guess Worker location'); } };
  for (const ownedPageURL of [undefined, null, '', 'about:blank', '/crystal-developer/', 'http://wowo515151.github.io/crystal-developer/',
    'https://outside.invalid/crystal-developer/', 'https://wowo515151.github.io/outside/',
    'https://user@wowo515151.github.io/crystal-developer/', pagesURL + 'headless/../', pagesURL + '%2e%2e/', pagesURL + '%2fprivate/', pagesURL + '\n']) {
    await assert.rejects(resolveR1WorkerIdentity(worker, inventory, () => {}, { ownedPageURL }), error => error.code === 'R1_WORKER_PAGE_BASE_INVALID');
  }
  const ownedPageURL = pagesURL + '?editor=plain';
  for (const eventURL of ['//outside.invalid/worker.js', 'blob:' + pagesURL + 'opaque', 'data:text/javascript,PRIVATE_SOURCE',
    'assets/compiler.worker.js', './assets/compiler.worker.js', 'https://outside.invalid/worker.js', '/outside/worker.js',
    '/crystal-developer/assets/../assets/compiler.worker.js', '/crystal-developer/%2e%2e/assets/compiler.worker.js',
    '/crystal-developer/assets%2fcompiler.worker.js', '/crystal-developer/\\assets/compiler.worker.js', '/crystal-developer/\nassets/compiler.worker.js']) {
    await assert.rejects(resolveR1WorkerIdentity({ ...worker, url: () => eventURL }, inventory, () => {}, { ownedPageURL }), error => error.code === 'R1_WORKER_IDENTITY_INVALID');
  }
  await assert.rejects(resolveR1WorkerIdentity({ ...worker, url: () => '/crystal-developer/assets/unbound.worker.js' }, inventory, () => {}, { ownedPageURL }), error => error.code === 'R1_WORKER_MODULE_UNBOUND');
  await assert.rejects(resolveR1WorkerIdentity(worker, { files: [{ path: 'assets/compiler.worker.js', sha256: 'invalid' }] }, () => {}, { ownedPageURL }), error => error.code === 'R1_WORKER_MODULE_UNBOUND');
});

test('empty Worker event still reads actual owned location and cannot use the page URL as its identity', async () => {
  const path = 'assets/compiler.worker.js', url = pagesURL + path, inventory = { files: [{ path, sha256: 'a'.repeat(64) }] };
  let evaluations = 0;
  const result = await resolveR1WorkerIdentity({ url: () => '', evaluate: async () => { evaluations++; return url; } }, inventory, () => {}, { ownedPageURL: 'https://outside.invalid/' });
  assert.equal(evaluations, 1); assert.equal(result.url, url); assert.equal(result.source, 'owned-worker-location');
  assert.equal(result.eventBinding, undefined); assert.equal(result.baseURLSHA256, undefined);
  await assert.rejects(resolveR1WorkerIdentity({ url: () => '', evaluate: async () => '' }, inventory, () => {}, { ownedPageURL: pagesURL }), error => error.code === 'R1_WORKER_IDENTITY_INVALID');
});

test('worker URL diagnostics expose only fixed scheme/kind and a digest, never opaque bodies or addresses', async () => {
  for (const [value, scheme, urlKind] of [
    ['', 'none', 'empty'], [undefined, 'none', 'non-string'],
    [pagesURL + 'assets/compiler.worker.js', 'https', 'same-origin'],
    ['blob:' + pagesURL + 'private-worker-identity', 'blob', 'same-origin'],
    ['data:text/javascript,PRIVATE_SOURCE', 'data', 'opaque-or-local'],
    ['about:blank', 'about', 'opaque-or-local'], ['file:///PRIVATE_PATH', 'file', 'opaque-or-local'],
    ['https://private.invalid/worker.js', 'https', 'foreign-origin'], ['PRIVATE_INVALID', 'none', 'relative-or-invalid'],
  ]) {
    const metadata = r1WorkerURLMetadata(value);
    assert.deepEqual(Object.keys(metadata).sort(), ['scheme', 'sha256', 'urlKind']);
    assert.equal(metadata.scheme, scheme); assert.equal(metadata.urlKind, urlKind);
    assert.equal(metadata.sha256, typeof value === 'string' ? sha256(value) : null);
    assert.equal(JSON.stringify(metadata).includes('PRIVATE'), false); assert.equal(JSON.stringify(metadata).includes('private.invalid'), false);
  }
  const observations = [];
  await assert.rejects(resolveR1WorkerIdentity({ url: () => '', evaluate: async () => 'blob:' + pagesURL + 'PRIVATE_UUID' }, { files: [] }, metadata => observations.push(metadata)), error => error.code === 'R1_WORKER_IDENTITY_INVALID');
  assert.deepEqual(observations.map(item => item.stage), ['event-url', 'owned-location']);
  assert.equal(observations[1].scheme, 'blob'); assert.equal(JSON.stringify(observations).includes('PRIVATE_UUID'), false);
});
