import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { sha256Text } from '../packages/chains/src/sha256.ts';
import { exportChainAStudy, inspectChainASelection, projectPubChemCapture, reopenChainAStudy, runCapturedCohort, selectChainAResult } from '../packages/chains/src/chain-a-study.ts';
import { sealResearchPackage } from '../packages/projects/src/research-package.ts';
import { ChainAController, readChainAFile } from '../packages/chains/src/chain-a-controller.ts';
import { ownedProjectSchemaPins } from '../packages/projects/src/owned-project-contracts.ts';

async function fixture() {
  if (process.env.CRYSTAL_CHAIN_A_CAPTURE) return JSON.parse(readFileSync(process.env.CRYSTAL_CHAIN_A_CAPTURE, 'utf8'));
  // Hand-authored coordinate rows exercise the parser without distributing provider data.
  const records = [];
  for (const [cid, count] of [['962', 3], ['241', 12]]) {
    const atoms = Array.from({ length: count }, (_, i) =>
      [i * 0.5, i % 2, 0].map(x => x.toFixed(4).padStart(10)).join('') + ' C');
    const sdf = [cid, 'Synthetic fixture 3D', '', String(count).padStart(3) + '  0 V2000',
      ...atoms, 'M  END', '> <PUBCHEM_COMPOUND_CID>', cid, '', '$$$$', ''].join('\n');
    records.push({ cid, sourceUrl: 'https://pubchem.ncbi.nlm.nih.gov/compound/' + cid,
      retrievalUrl: 'https://pubchem.ncbi.nlm.nih.gov/rest/pug/compound/cid/' + cid + '/SDF?record_type=3d',
      retrievedAt: '2026-12-19T00:00:00Z', rights: 'Synthetic test fixture only',
      representation: 'PubChem SDF text returned by maintained client', dimension: 3,
      identityCheck: 'Embedded CID matches the requested CID.', sdf, sha256: await sha256Text(sdf) });
  }
  return { schemaVersion: 1, records };
}
test('platform SHA-256 agrees with the native implementation on UTF-8 and block boundaries', async () => {
  for (const value of ['', 'abc', 'Åβ🌍', 'a'.repeat(55), 'a'.repeat(56), 'a'.repeat(64), 'a'.repeat(1000)])
    assert.equal(await sha256Text(value), createHash('sha256').update(value).digest('hex'));
});
test('retained PubChem cohort reaches histogram, portable project and inert reopen', async () => {
  const capture = await fixture(), study = await runCapturedCohort(capture);
  assert.deepEqual(study.counts, { requested: 2, captured: 2, unavailable: 0, eligible: 2, completed: 2,
    rejected: 0, cancelled: 0, failed: 0, scientificallyQualified: 0 });
  assert.deepEqual(study.rows.map(r => r.geometry.coordinatesAngstrom.length), [3, 12]);
  for (const row of study.rows) {
    const points = row.geometry.coordinatesAngstrom, n = points.length;
    let largest = 0;
    for (let i = 0; i < n; i++) for (let j = i+1; j < n; j++)
      largest = Math.max(largest, Math.sqrt(points[i].reduce((sum, x, k) => sum + (x-points[j][k])**2, 0)));
    const result = row.result.outputs[0].artifact.value;
    assert.ok(Math.abs(result.pairMeasurement.distanceAngstrom - largest) < 1e-12);
    assert.equal(result.metrics.find(m => m.label === 'Total unordered pair count').value, n*(n-1)/2);
    assert.equal(row.result.executionKind, 'native');
  }
  const selected = selectChainAResult(study, '241');
  assert.equal(selected.selection.artifactSHA256, study.rows[1].result.outputs[0].artifact.sha256);
  const packageResult = await exportChainAStudy(selected);
  const projectEntry = JSON.parse(packageResult.text).entries.find(entry => entry.id === 'project');
  const input = JSON.parse(projectEntry.data).revisions[0].document.input;
  assert.equal(input.schemaId, 'urn:crystal:v1:JsonRecord');
  assert.equal(input.schemaVersion, '1.0.0');
  assert.equal(input.schemaHash, ownedProjectSchemaPins.JsonRecord);
  const schema = readFileSync(new URL('../packages/contracts/schemas/v1/JsonRecord.schema.json', import.meta.url), 'utf8').replaceAll('\r\n', '\n');
  assert.equal(createHash('sha256').update(schema).digest('hex'), input.schemaHash);
  const reopened = await reopenChainAStudy(packageResult.text);
  assert.deepEqual(reopened.study, selected);
  assert.equal(reopened.study.selection.cid, '241');
  assert.equal(reopened.trust, 'integrity-checked-untrusted');
  assert.ok(Object.isFrozen(reopened.study.rows[0].result.outputs[0].artifact.value));
  const damaged = JSON.parse(packageResult.text); damaged.entries[0].data += ' ';
  await assert.rejects(() => reopenChainAStudy(JSON.stringify(damaged)));
  const foreign = JSON.parse(packageResult.text);
  const entries = foreign.entries.map(({ id, kind, path, required, data }) => ({ id, kind, path, required, availability: 'included', data }));
  const project = entries.find(entry => entry.id === 'project');
  const payload = JSON.parse(project.data); payload.id = 'foreign-project'; project.data = JSON.stringify(payload);
  const resealed = await sealResearchPackage({ packageId: 'foreign-package', createdAt: foreign.createdAt,
    producer: foreign.producer, completeness: { requestedState: 'incomplete', dependencyInventory: 'incomplete', reasons: ['TEST_FOREIGN_PROJECT'] },
    replayCompatibility: { state: 'requires-dependencies' }, dependencies: [], entries }, async text => sha256Text(text));
  await assert.rejects(() => reopenChainAStudy(resealed.text), /Foreign project identity/);
});
test('2D, malformed, outside-domain and missing records retain explicit outcomes', async () => {
  for (const change of [
    r => { r.dimension = 2; r.retrievalUrl = r.retrievalUrl.replace('3d', '2d'); },
    async r => { r.sdf = r.sdf.replace('M  END', 'M  BAD'); r.sha256 = await sha256Text(r.sdf); },
    async r => { r.sdf = r.sdf.replace('    0.0000', '  300.0000'); r.sha256 = await sha256Text(r.sdf); },
    r => { r.sha256 = '0'.repeat(64); }
  ]) {
    const capture = await fixture(); await change(capture.records[0]);
    await assert.rejects(() => projectPubChemCapture(capture.records[0]));
    const study = await runCapturedCohort(capture);
    assert.equal(study.rows[0].status, 'rejected'); assert.equal(study.rows[1].status, 'succeeded');
  }
  const capture = await fixture(); capture.records[0] = { cid: '962', unavailable: { code: 'rate-limit', message: 'Provider unavailable' } };
  const study = await runCapturedCohort(capture);
  assert.equal(study.counts.unavailable, 1); assert.equal(study.counts.completed, 1);
  assert.deepEqual((await reopenChainAStudy((await exportChainAStudy(study)).text)).study, study);
});
test('superseded run and reopen cannot replace the current selected result', async () => {
  const capture = await fixture();
  const study = selectChainAResult(await runCapturedCohort(capture), '241');
  const pkg = await exportChainAStudy(study);
  let releaseRun, runStarted, releaseReopen, reopenStarted;
  const runGate = new Promise(resolve => { releaseRun = resolve; });
  const runReady = new Promise(resolve => { runStarted = resolve; });
  const reopenGate = new Promise(resolve => { releaseReopen = resolve; });
  const reopenReady = new Promise(resolve => { reopenStarted = resolve; });
  const controller = new ChainAController({
    run: async (...args) => { const result = await runCapturedCohort(...args); runStarted(); await runGate; return result; },
    reopen: async text => { const result = await reopenChainAStudy(text); reopenStarted(); await reopenGate; return result; },
    export: exportChainAStudy
  });
  const oldRun = controller.run(capture); await runReady;
  const pendingReopen = controller.reopen(pkg.text); await reopenReady;
  releaseReopen(); assert.equal(await pendingReopen, true);
  assert.equal(controller.state.study.selection.cid, '241');
  releaseRun(); assert.equal(await oldRun, false);
  assert.equal(controller.state.imported, true);
  assert.equal(controller.state.study.selection.artifactSHA256, study.selection.artifactSHA256);
  assert.equal(controller.state.busy, false);
});
test('cancelling a pending reopen preserves the previous selection', async () => {
  const capture = await fixture();
  const study = selectChainAResult(await runCapturedCohort(capture), '241');
  const pkg = await exportChainAStudy(study);
  let release, started;
  const gate = new Promise(resolve => { release = resolve; });
  const ready = new Promise(resolve => { started = resolve; });
  const controller = new ChainAController({
    run: runCapturedCohort,
    reopen: async text => { const result = await reopenChainAStudy(text); started(); await gate; return result; },
    export: exportChainAStudy
  });
  await controller.run(capture); controller.select('241');
  const pending = controller.reopen(pkg.text); await ready;
  controller.cancel(); release();
  assert.equal(await pending, false);
  assert.equal(controller.state.study.selection.cid, '241');
  assert.equal(controller.state.imported, false);
});
test('portable file reopens the selected retained steps without executing the chain', async () => {
  const study = selectChainAResult(await runCapturedCohort(await fixture()), '241');
  const expected = inspectChainASelection(study);
  assert.equal(expected.cid, '241');
  assert.deepEqual(expected.steps.map(s => [s.id, s.operator, s.status]), [
    ['project', 'project-finite-points@1', 'succeeded'], ['histogram', 'pair-distance-histogram@1', 'succeeded']
  ]);
  assert.equal(expected.siteMapping.length, 12);
  for (const [index, site] of expected.siteMapping.entries()) {
    assert.equal(site.sourceIndex, index);
    assert.equal(site.label, study.rows[1].geometry.siteLabels[index]);
    assert.deepEqual(site.coordinatesAngstrom, study.rows[1].geometry.coordinatesAngstrom[index]);
  }
  assert.equal(expected.source.sha256, study.capture.records[1].sha256);
  assert.equal(expected.steps[1].artifact.sha256, study.selection.artifactSHA256);
  const pkg = await exportChainAStudy(study);
  const reopened = new ChainAController({ run: async () => { throw Error('Unexpected execution'); },
    reopen: reopenChainAStudy, export: exportChainAStudy });
  assert.equal(await reopened.reopenFile(new Blob([pkg.text])), true);
  assert.equal(reopened.state.imported, true);
  assert.deepEqual(inspectChainASelection(reopened.state.study), expected);
  assert.ok(Object.isFrozen(expected.steps[0].artifact));
  reopened.select('962');
  assert.equal(inspectChainASelection(reopened.state.study).siteMapping.length, 3);
  assert.equal(inspectChainASelection(reopened.state.study).steps[1].artifact.sha256, study.rows[0].result.outputs[0].artifact.sha256);
});
test('file bounds, UTF-8 and superseded reads fail without replacing retained evidence', async () => {
  let read = false;
  await assert.rejects(() => readChainAFile({ size: 2_097_153, arrayBuffer: async () => { read = true; return new ArrayBuffer(0); } }), /2 MiB/);
  assert.equal(read, false);
  await assert.rejects(() => readChainAFile(new Blob([new Uint8Array([0xc3, 0x28])])));
  await assert.rejects(() => readChainAFile({ size: 2, arrayBuffer: async () => new Uint8Array([65]).buffer }), /length/);
  const controller = new ChainAController();
  await controller.run(await fixture()); controller.select('241');
  const previous = controller.state.study;
  await assert.rejects(() => controller.reopenFile(new Blob(['{"bad":true}'])));
  assert.equal(controller.state.study, previous);
  let release;
  const pending = controller.reopenFile({ size: 1, arrayBuffer: () => new Promise(resolve => { release = resolve; }) });
  controller.cancel(); release(new Uint8Array([0xff]).buffer);
  assert.equal(await pending, false);
  assert.equal(controller.state.study, previous);
  assert.equal(controller.state.imported, false);
});
