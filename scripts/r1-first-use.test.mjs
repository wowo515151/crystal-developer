import assert from 'node:assert/strict';
import test from 'node:test';
import { randomBytes } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { sha256 } from './r1-deployed-proof.mjs';
import { R1FirstUse, assertR1FirstUseBudget, r1FirstUseTargetBytes } from './r1-first-use.mjs';

function fixture({ mode = 'headless', big = false } = {}) {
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
  const tracker = new R1FirstUse({ mode, inventory, binding });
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
