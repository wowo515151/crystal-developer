import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash } from 'node:crypto';
import { mkdtempSync, writeFileSync, unlinkSync, rmdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { after } from 'node:test';
import { generateNativeContracts } from '../../scripts/generate-contracts-native.mjs';
import { ArtifactStore, MemoryArtifactBackend } from '../../packages/artifacts/src/store.ts';
import { prepareResultExport, ResultExportError, resultCsvColumns } from '../../apps/headless/src/result-export.ts';
const hash = async text => createHash('sha256').update(text).digest('hex');
// Use genuine isolated first-party validators without changing generated defaults.
const temporary = mkdtempSync(path.join(tmpdir(), 'crystal-export-native-'));
const validator = path.join(temporary, 'validators.mjs');
writeFileSync(validator, generateNativeContracts()['packages/contracts/generated/validators.mjs'], { flag: 'wx' });
const contracts = await import(pathToFileURL(validator).href);
after(() => { unlinkSync(validator); rmdirSync(temporary); });
const provenance = { origin: 'synthetic_fixture', extraction: 'direct_record', review: 'unreviewed', phaseMatch: 'unresolved',
  sources: [], methodId: 'method:export-fixture', methodVersion: '1', inputIds: [], limitations: ['Synthetic export fixture.'] };
async function fixture(descriptor = 'ä'.repeat(30000)) {
  let sequence = 0;
  const source = { documentId: 'document:export', revision: 3, source: 'Synthetic first-party export fixture.', hash: await hash('Synthetic first-party export fixture.') };
  const input = { revision: 2, schemaId: 'inputs:fixture', schemaVersion: '1.0.0', schemaHash: 'a'.repeat(64), inputs: { z: 1, a: { temperature: { value: 700, unit: 'K' } } }, hash: '' };
  input.hash = await hash(JSON.stringify(input.inputs));
  const allowed = new Set(), store = new ArtifactStore({ projectId: 'project:export', backend: new MemoryArtifactBackend(), validators: contracts,
    authorizeSelection: metadata => allowed.has(metadata.summary.id), id: () => 'artifact:export:' + sequence++ });
  const native = store.openRun({ runId: 'run:export', source, provenance });
  const rows = Array.from({ length: 151 }, (_, index) => ({ id: 'row:' + index, note: index === 150 ? '=SUM(1)' : 'plain',
    money: '-35.0000000000000000000000001', properties: { temperature: { value: 700, unit: 'K' }, zt: { status: 'unknown', reasons: ['Missing bound specimen.'] } } }));
  await native.outputTable({ name: 'exact-table', data: native.createCollection(rows) });
  await native.outputJson({ name: 'large-descriptor', value: { text: descriptor, conditions: { value: 700, unit: 'K' } } });
  const artifacts = await native.finish('succeeded'); for (const row of artifacts) allowed.add(row.id);
  const run = { runId: 'run:export', projectRevision: 4, source, input, packs: [{ id: 'pack:fixture', version: '1.0.0', manifestSHA256: 'b'.repeat(64) }], state: 'succeeded',
    emittedJavaScript: 'Never exported executable content.', manifest: { runId: 'run:export', sourceHash: source.hash, inputHash: input.hash, emittedHash: 'c'.repeat(64) }, artifacts };
  run.hash = await hash(JSON.stringify(run));
  return { store, run, hash, identity: { releaseId: 'fixture:export', sourceCommit: 'e'.repeat(40), sdkVersion: 'fixture-sdk', runtimeVersion: 'fixture-runtime' }, rows, allowed };
}
test('complete run export reads all 151 rows and JSON chunks while preserving exact snapshots', async () => {
  const hooks = await fixture(), before = JSON.stringify(hooks.run);
  const prepared = await prepareResultExport({ kind: 'run', runId: hooks.run.runId, format: 'json' }, hooks), parsed = JSON.parse(prepared.value.text);
  assert.equal(parsed.artifacts[0].value.length, 151); assert.deepEqual(parsed.artifacts[0].value, hooks.rows);
  assert.equal(parsed.artifacts[1].value.text.length, 30000);
  assert.equal(JSON.stringify(parsed.run.input), JSON.stringify(hooks.run.input));
  assert.equal(parsed.run.source.hash, hooks.run.source.hash); assert.equal(parsed.run.manifest.emittedHash, 'c'.repeat(64));
  assert.equal(parsed.run.emittedJavaScript, undefined); assert.equal(prepared.value.text.includes(hooks.run.emittedJavaScript), false);
  assert.equal(parsed.run.events.state, 'unavailable');
  assert.equal(parsed.replay.selfContained, false); assert.equal(parsed.replay.packs[0].manifestSHA256, 'b'.repeat(64));
  assert.equal(prepared.value.sha256, await hash(prepared.value.text)); assert.equal(JSON.stringify(hooks.run), before);
});
test('CSV records actual escaping, exact decimal lexemes and unmodified original scientific conditions', async () => {
  const hooks = await fixture(), prepared = await prepareResultExport({ kind: 'artifact', runId: hooks.run.runId, artifactId: hooks.run.artifacts[0].id, format: 'csv',
    columns: [{ field: 'id', label: 'ID', kind: 'text' }, { field: 'note', label: 'Note', kind: 'text' }, { field: 'money', label: 'Exact money', kind: 'decimal' }, { field: 'properties', label: 'Conditions and unknowns', kind: 'json' }] }, hooks);
  assert.equal(prepared.value.presentation.rows, 151); assert.equal(prepared.value.presentation.neutralizedTextCells, 1);
  assert.ok(prepared.value.text.includes('"\t=SUM(1)"')); assert.ok(prepared.value.text.includes('"-35.0000000000000000000000001"'));
  assert.ok(prepared.value.text.includes('unknown')); assert.ok(prepared.value.text.includes('700'));
  const original = JSON.parse((await prepareResultExport({ kind: 'artifact', runId: hooks.run.runId, artifactId: hooks.run.artifacts[0].id, format: 'json' }, hooks)).value.text);
  assert.equal(original.artifacts[0].value[150].note, '=SUM(1)'); assert.equal(original.artifacts[0].value[150].money, '-35.0000000000000000000000001');
});
test('foreign, tampered, malformed, cancelled and oversized exports fail without truncating results', async () => {
  const hooks = await fixture(), request = { kind: 'artifact', runId: hooks.run.runId, artifactId: hooks.run.artifacts[0].id, format: 'json' };
  const reject = async (work, code) => assert.rejects(work, error => error instanceof ResultExportError && error.code === code);
  await reject(() => prepareResultExport({ ...request, artifactId: 'artifact:foreign' }, hooks), 'ARTIFACT_NOT_FOUND');
  await reject(() => prepareResultExport({ ...request, extra: true }, hooks), 'VALIDATION_FAILED');
  await reject(() => prepareResultExport({ ...request, format: 'csv', kind: 'run' }, hooks), 'VALIDATION_FAILED');
  const controller = new AbortController(); controller.abort(); await reject(() => prepareResultExport(request, { ...hooks, signal: controller.signal }), 'CANCELLED');
  const changed = structuredClone(hooks.run); changed.artifacts[0].hash = 'f'.repeat(64); await reject(() => prepareResultExport(request, { ...hooks, run: changed }), 'VALIDATION_FAILED');
  const big = await fixture('\\'.repeat(600000));
  await assert.rejects(() => prepareResultExport({ kind: 'artifact', runId: big.run.runId, artifactId: big.run.artifacts[1].id, format: 'json' }, big), error => error.code === 'RESOURCE_LIMIT');
  hooks.allowed.clear(); await assert.rejects(() => prepareResultExport(request, hooks), error => error.code === 'HANDLE_INVALID');
});

test('export rejects changed immutable source, inputs and pack metadata under the original run digest', async () => {
  const hooks = await fixture(), before = JSON.stringify(hooks.run);
  const request = { kind: 'run', runId: hooks.run.runId, format: 'json' };
  for (const mutate of [
    run => { run.source.source = 'Changed source'; },
    run => { run.input.inputs.z = 2; },
    run => { run.packs[0].manifestSHA256 = 'f'.repeat(64); },
    run => { run.manifest.releaseId = 'other:release'; },
    run => { run.projectRevision++; },
  ]) {
    const changed = structuredClone(hooks.run); mutate(changed);
    await assert.rejects(() => prepareResultExport(request, { ...hooks, run: changed }),
      error => error instanceof ResultExportError && error.code === 'VALIDATION_FAILED');
  }
  assert.equal(JSON.stringify(hooks.run), before);
  const exported = JSON.parse((await prepareResultExport(request, hooks)).value.text);
  assert.equal(exported.run.originalRunHash, hooks.run.hash);
});
test('default CSV kinds never infer decimals from numeric-looking identifiers', () => {
  assert.deepEqual(resultCsvColumns([{ id: '-123', value: 3, context: { unknown: true } }]).map(row => row.kind), ['text', 'number', 'json']);
});

test('CSV result transfer carries native per-column presence diagnostics', async () => {
  const hooks = await fixture();
  const prepared = await prepareResultExport({ kind: 'artifact', runId: hooks.run.runId, artifactId: hooks.run.artifacts[0].id, format: 'csv',
    columns: [{ field: 'properties.zt', label: 'ZT status', kind: 'json' }, { field: 'properties.missing', label: 'Missing', kind: 'number' }] }, hooks);
  const transfer = JSON.parse(JSON.stringify(prepared.value));
  assert.equal(await hooks.hash(transfer.text), transfer.sha256);
  assert.deepEqual(transfer.presentation.columnPresence, [
    { field: 'properties.zt', absentPathCount: 0, explicitNullCount: 0 },
    { field: 'properties.missing', absentPathCount: 151, explicitNullCount: 0 },
  ]);
});
test('native event log retains explicit gap and cursor metadata without a full-history claim', async () => {
  const hooks = await fixture(), events = { state: 'retained-session-events', runId: hooks.run.runId, after: 0, nextAfter: 19, latestSequence: 19,
    gap: true, truncated: false, retained: 2, events: [{ sequence: 17, type: 'gap', payload: { droppedThrough: 17 } }, { sequence: 19, type: 'state', payload: { state: 'succeeded' } }] };
  const value = JSON.parse((await prepareResultExport({ kind: 'run', runId: hooks.run.runId, format: 'json' }, { ...hooks, events })).value.text);
  assert.deepEqual(value.run.events, events); assert.equal(value.run.events.gap, true);
});
