import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { inspectCafesBuildPair } from '../scripts/audit-cafes-build-pair.mjs';

const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const source = { commit: 'e'.repeat(40) };
const encode = value => Buffer.from(JSON.stringify(value, null, 2) + '\n');
const scripts = [
  'solvers/adapters/cafes-qh9-orbital-gpujs-adapter.mjs', 'solvers/adapters/gpujs-qh9-orbital-worker.js',
  'solvers/app.mjs', 'solvers/index.html', 'orbitals/library.json', 'solvers/adapter-contract.mjs',
  'solvers/adapters/cafes-qh9-benchmark-evidence.mjs',
  'solvers/adapters/browser-worker-capacity.mjs',
  'solvers/adapters/gpujs-qh9-orbital-host.mjs', 'solvers/adapters/native-scheduler.mjs',
  'solvers/adapters/gpujs-runtime/gpu-browser.min.js', 'orbitals/library.mjs',
  'orbitals/stored-qh9.mjs', 'orbitals/volume.mjs'
];
const rows = [
  ...scripts.map(name => ({ path: 'dataviewer/' + name, bytes: 33, sha256: hash(name) })),
  { path: 'dataviewer/orbitals/data/cafes-qm9/qm9_000001__frame-000217.json.gz',
    bytes: 22392, sha256: '0b3e3d495ff6ae464e18ed7cf1825661ff2aac1fbcf02346c9bc23a8cf43083c' },
  { path: 'dataviewer/orbitals/data/cafes-qm9/qm9_000002__frame-000226.json.gz',
    bytes: 16836, sha256: 'c2ecc3c016d3ad78cd651375a9b45e92fb3cd5450bb3c0c36935eb30472c77f0' }
];

// Regenerate the independent hashes and release binding after each mutation
// so that failing comparisons exercise the intended inner validation.
function pair(editRelease = () => {}, editInventory = () => {}) {
  const release = { schema: 1, source: { ...source }, payloadBeforeSiteMetadata: structuredClone(rows) };
  editRelease(release);
  const bytes = encode(release);
  const inventory = { schema: 1, source: { ...source }, release: 'site-release.json',
    files: [{ path: 'site-release.json', sha256: hash(bytes), bytes: bytes.length }, ...structuredClone(rows).reverse()] };
  editInventory(inventory);
  const other = encode(inventory);
  return [bytes, other, source.commit, hash(bytes), hash(other)];
}

test('reviewed pair reports the emitted artifact list without claiming delivery or execution', () => {
  const report = inspectCafesBuildPair(...pair());
  assert.deepEqual(report.artifacts, rows);
  assert.equal(report.deployedBytesVerified, false);
  assert.equal(report.executionVerified, false);
});

test('a same-commit rebuild, either changed byte stream and incomplete review fail', () => {
  const args = pair();
  for (const i of [0, 1]) {
    const stale = [...args];
    stale[i] = Buffer.concat([args[i], Buffer.from(' ')]);
    assert.throws(() => inspectCafesBuildPair(...stale), /digest mismatch/);
  }
  assert.throws(() => inspectCafesBuildPair(...args.slice(0, 4)), /inventory digest/);
  assert.throws(() => inspectCafesBuildPair(args[0], args[1], args[2], args[4], args[3]), /release digest/);
  for (const edit of [r => { r.schema = 2; }, r => { r.source.commit = 'f'.repeat(40); }]) {
    assert.throws(() => inspectCafesBuildPair(...pair(edit)), /schema|commit/);
    assert.throws(() => inspectCafesBuildPair(...pair(undefined, edit)), /schema|commit/);
  }
});

test('inventory must bind exactly one raw release with its exact path and length', () => {
  for (const edit of [
    i => { i.release = 'other.json'; }, i => { i.files.shift(); }, i => { i.files.push(i.files[0]); },
    i => { i.files[0].bytes++; }, i => { i.files[0].sha256 = hash('other'); }
  ]) assert.throws(() => inspectCafesBuildPair(...pair(undefined, edit)), /schema|binding|duplicate/);
});

test('all sixteen paths must be present and unique in both lists with identical digest and size', () => {
  for (const row of rows) {
    for (const edit of [
      list => list.splice(list.findIndex(f => f.path === row.path), 1),
      list => list.push({ ...row }),
      list => { list.find(f => f.path === row.path).bytes++; },
      list => { list.find(f => f.path === row.path).sha256 = hash('changed'); }
    ]) {
      assert.throws(() => inspectCafesBuildPair(...pair(r => edit(r.payloadBeforeSiteMetadata))), /duplicate|inconsistent/);
      assert.throws(() => inspectCafesBuildPair(...pair(undefined, i => edit(i.files))), /duplicate|inconsistent/);
    }
  }
});

test('matching but malformed, oversized or substituted fixtures fail even after both documents are repinned', () => {
  for (const edit of [
    list => { list[0].bytes = 1.5; }, list => { list[0].bytes = 0; },
    list => { list[0].bytes = 1_048_577; }, list => { list[4].bytes = 1_000_001; },
    list => { list[0].sha256 = 'z'.repeat(64); }, list => { list[0].path = '../alias'; },
    list => { list.at(-1).bytes++; }, list => { list.at(-2).sha256 = hash('wrong sample'); }
  ]) {
    assert.throws(() => inspectCafesBuildPair(...pair(r => edit(r.payloadBeforeSiteMetadata),
      i => edit(i.files.slice(1).reverse()))), /malformed|inconsistent|fixture/);
  }
});

test('invalid UTF-8, invalid JSON and oversize input fail before producing a report', () => {
  const args = pair();
  for (const bytes of [Buffer.from([0xff]), Buffer.from('{'), Buffer.alloc(8 * 1024 * 1024 + 1)]) {
    assert.throws(() => inspectCafesBuildPair(bytes, args[1], source.commit, hash(bytes), args[4]), /size|JSON/);
    assert.throws(() => inspectCafesBuildPair(args[0], bytes, source.commit, args[3], hash(bytes)), /size|JSON/);
  }
});

test('CLI reads local files only and emits no partial evidence on failure', t => {
  const root = mkdtempSync(join(tmpdir(), 'cafes-metadata-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const [release, inventory, ...pins] = pair();
  const a = join(root, 'site-release.json'), b = join(root, 'site-inventory.json');
  writeFileSync(a, release);
  writeFileSync(b, inventory);
  const checker = fileURLToPath(new URL('../scripts/audit-cafes-build-pair.mjs', import.meta.url));
  const run = (...args) => spawnSync(process.execPath, [checker, ...args], { encoding: 'utf8', timeout: 5000 });
  const success = run(a, b, ...pins);
  assert.equal(success.status, 0, success.stderr);
  assert.deepEqual(JSON.parse(success.stdout).artifacts, rows);
  writeFileSync(a, Buffer.alloc(8 * 1024 * 1024 + 1));
  for (const result of [run(a, b, ...pins), run(root, b, ...pins), run(a, b, ...pins.slice(0, 2))]) {
    assert.equal(result.status, 1);
    assert.equal(result.stdout, '');
    assert.match(result.stderr, /CAFES metadata rejected/);
  }
});
