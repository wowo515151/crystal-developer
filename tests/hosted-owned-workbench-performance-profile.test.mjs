import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { verifyHostedSparseRetrievalClosure } from '../scripts/verify-indexed-source-profile.mjs';

const read = path => readFileSync(new URL('../' + path, import.meta.url));
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const profile = JSON.parse(read('solver-pipeline/hosted-owned-workbench-performance/profile.json'));
const manifest = JSON.parse(read('scripts/owned-workbench-manifest.json'));

test('performance sparse retrieval pins every emitted workbench module and exact audited pair payload', () => {
  assert.equal(profile.scope, 'owned-workbench-performance');
  assert.equal(profile.files.length, 441);
  assert.equal(profile.assets.length, 25);
  const entries = [...profile.files, ...profile.assets];
  assert.equal(new Set(entries.map(item => item.path)).size, entries.length);
  const pins = new Map(entries.map(item => [item.path, item.sha256]));
  for (const item of entries) {
    assert.match(item.sha256, /^[a-f0-9]{64}$/);
    assert.equal(sha(read(item.path)), item.sha256, item.path);
  }
  for (const item of manifest.modules) assert.ok(pins.has(item.path), 'Sparse profile omits emitted module: ' + item.path);
  const stage = JSON.parse(read('electronic-pipeline/fixtures/cafes-qm9/catalogue/stage-report.json'));
  for (const sampleId of ['qm9_000014:frame-000270', 'qm9_000015:frame-000254']) {
    const row = stage.payloads.find(item => item.sampleId === sampleId);
    const path = 'electronic-pipeline/fixtures/cafes-qm9/catalogue/' + row.artifact;
    assert.equal(pins.get(path), row.gzipSHA256, path);
  }
});

test('workflow profile SHA, sparse counts and exact CAFES paths match without broadening acquisition', () => {
  const path = 'solver-pipeline/hosted-owned-workbench-performance/profile.json';
  const workflow = read('.github/workflows/owned-workbench-performance.yml').toString('utf8');
  assert.ok(workflow.includes('sha256sum "$profile" | cut -d \' \' -f 1)'));
  assert.ok(workflow.includes(sha(read(path))));
  assert.match(workflow, /\(\.files \| length\) == 441 and \(\.assets \| length\) == 25/u);
  for (const id of ['qm9_000014__frame-000270', 'qm9_000015__frame-000254'])
    assert.ok(workflow.includes('electronic-pipeline/fixtures/cafes-qm9/catalogue/payloads/' + id + '.json.gz'));
  assert.match(workflow, /GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=\/dev\/null/u);
  assert.match(workflow, /git fetch --no-tags --depth=1 --filter=blob:none origin "\$EXPECTED_SHA"/u);
  assert.equal(verifyHostedSparseRetrievalClosure(Buffer.from(workflow), [...profile.files, ...profile.assets]).members, 466);
});

test('boot and serving workflow guards match their repaired source profiles', () => {
  for (const [scope, workflowPath, profilePath, count] of [
    ['owned-workbench-stock-chrome-boot-and-selection', '.github/workflows/owned-workbench-boot.yml', 'solver-pipeline/hosted-owned-boot/profile.json', 447],
    ['owned-workbench-static-serving', '.github/workflows/owned-workbench-serving.yml', 'solver-pipeline/hosted-owned-serving/profile.json', 443]
  ]) {
    const bytes = read(profilePath), current = JSON.parse(bytes), workflow = read(workflowPath).toString('utf8');
    const digest = sha(bytes);
    assert.equal(current.scope, scope);
    assert.equal(current.files.length, count);
    assert.equal(current.assets.length, 25);
    assert.ok(workflow.includes(digest));
    assert.ok(workflow.includes(`EXPECTED_PROFILE_SHA256: ${digest}`));
    assert.ok(workflow.includes(`.files | length == ${count})`));
    assert.equal(verifyHostedSparseRetrievalClosure(Buffer.from(workflow), [...current.files, ...current.assets]).members, count + 25);
    assert.ok(current.files.some(item => item.path === 'dataviewer/solvers/adapters/browser-worker-capacity.mjs'));
  }
});

test('optional worker inventory retains both absent and complete provisioned states', () => {
  const worker = 'dataviewer/solvers/adapters/openchemlib-worker.mjs';
  assert.equal(manifest.browserWorkers.filter(item => item.path === worker).length, 1);
  const builder = read('scripts/build-owned-workbench.mjs').toString('utf8');
  assert.match(builder, /if \(present\.length > 0\)/u);
  assert.match(builder, /present\.length === ocl\.length && browserWorkers\.some/u);
  assert.match(builder, /browserWorkers\.some\(item => item\.path === oclWorker\)/u);
  assert.match(builder, /Incomplete OCL provisioning/u);
});
