import assert from 'node:assert/strict';
import { gzipSync } from 'node:zlib';
import { sha256, safePath, loadedModuleProof } from './r1-deployed-proof.mjs';

export const r1FirstUseTargetBytes = 3 * 1024 * 1024;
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
  #sealed = false;
  #requests = 0;
  constructor({ mode, inventory, binding }) {
    assert.ok(mode === 'visual-plain' || mode === 'headless'); this.#mode = mode;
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
      environment: { runner: 'github-hosted', browser: 'chromium', throttling: 'none',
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
