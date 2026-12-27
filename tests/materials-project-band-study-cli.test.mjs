import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { loadInspectedBandStudy } from '../examples/inspected-band-study.mjs';

const command = fileURLToPath(new URL('../apps/headless/commands/inspect-materials-project-band-study.mjs', import.meta.url));
const run = args => spawnSync(process.execPath, [command, ...args], { encoding: 'utf8', timeout: 10000 });

test('read-only band study command summarizes safe inspection, stale replay and independent sibling failure', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'band-study-cli-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const example = await loadInspectedBandStudy();
  const writeGroup = (name, request) => {
    const selection = join(directory, `${name}-selection.json`);
    const slice = join(directory, `${name}-slice.json`);
    writeFileSync(selection, JSON.stringify({ expected: request.expected, selection: request.selection }));
    writeFileSync(slice, request.sourceText);
    return [selection, slice];
  };
  const projection = writeGroup('projection', example.requests.projection);
  const energy = writeGroup('energy', example.requests.energy);
  const valid = run([...projection, ...energy]);
  assert.equal(valid.status, 0, valid.stderr);
  const summary = JSON.parse(valid.stdout);
  assert.equal(summary.authority, 'inspection-only');
  assert.equal(summary.execution, 'not-run');
  assert.equal(summary.phases.projection.status, 'inspected');
  assert.equal(summary.phases.energy.status, 'inspected');
  assert.equal(summary.phases.projection.projectionAvailable, true);
  assert.equal(summary.phases.energy.projectionAvailable, false);
  assert.equal(summary.phases.projection.provenance, 'unverified');
  assert.equal(summary.phases.energy.rights, 'unverified');
  assert.equal(Object.hasOwn(summary.phases.projection, 'exportSHA256'), false);
  assert.equal(Object.hasOwn(summary.phases.projection, 'inspectionSHA256'), false);
  assert.doesNotMatch(valid.stdout, /sourceText|rawValue|energyEV|selection|site-1|2\.2/u);

  const values = run([...projection, ...energy, '--include-values']);
  assert.equal(values.status, 0, values.stderr);
  assert.equal(JSON.parse(values.stdout).phases.projection.rawProjection, 2.2);
  assert.equal(Object.hasOwn(JSON.parse(values.stdout).phases.projection, 'inspectionSHA256'), false);

  for (const flags of [['--include-values', '--include-private'], ['--include-private', '--include-values']]) {
    const optedIn = run([...projection, ...energy, ...flags]);
    assert.equal(optedIn.status, 0, optedIn.stderr);
    const opted = JSON.parse(optedIn.stdout);
    assert.match(opted.phases.projection.exportSHA256, /^[a-f0-9]{64}$/u);
    assert.match(opted.phases.projection.inspectionSHA256, /^[a-f0-9]{64}$/u);
    assert.equal(opted.phases.projection.rawProjection, 2.2);
  }
  for (const flags of [['--include-unknown'], ['--include-values', '--include-values']]) {
    const invalidOption = run([...projection, ...energy, ...flags]);
    assert.equal(invalidOption.status, 1);
    assert.deepEqual(JSON.parse(invalidOption.stderr).error,
      { code: 'VALIDATION_FAILED', message: 'Offline band study inspection failed.' });
  }

  for (const flag of ['--include-values', '--include-private']) {
    for (let position = 0; position < 4; position++) {
      const args = [...projection, ...energy];
      args.splice(position, 0, flag);
      const misplaced = run(args);
      assert.equal(misplaced.status, 1);
      assert.equal(misplaced.stdout, '');
      assert.equal(JSON.parse(misplaced.stderr).error.code, 'VALIDATION_FAILED');
    }
  }

  const inspected = await example.projectInput(example.requests.projection);
  const savedProjection = join(directory, 'projection-saved-selection.json');
  writeFileSync(savedProjection, JSON.stringify({ expected: { ...example.requests.projection.expected,
    inspectionSHA256: inspected.inspectionSHA256 }, selection: example.requests.projection.selection }));
  const changedSlice = join(directory, 'projection-saved-slice.json');
  writeFileSync(changedSlice, example.requests.projection.sourceText);
  const staleReceipt = JSON.parse(readFileSync(savedProjection, 'utf8'));
  staleReceipt.selection = { ...staleReceipt.selection, siteId: 'site-2', orbital: 's' };
  writeFileSync(savedProjection, JSON.stringify(staleReceipt));
  const stale = run([savedProjection, changedSlice, ...energy]);
  assert.equal(stale.status, 1);
  const staleSummary = JSON.parse(stale.stdout);
  assert.deepEqual(staleSummary.phases.projection, { status: 'unavailable', code: 'STALE_SELECTION' });
  assert.equal(staleSummary.phases.energy.status, 'inspected');

  const brokenSelection = join(directory, 'broken-selection.json');
  writeFileSync(brokenSelection, '{');
  const sibling = run([brokenSelection, changedSlice, ...energy]);
  assert.equal(sibling.status, 1);
  const siblingSummary = JSON.parse(sibling.stdout);
  assert.deepEqual(siblingSummary.phases.projection, { status: 'unavailable', code: 'VALIDATION_FAILED' });
  assert.equal(siblingSummary.phases.energy.status, 'inspected');

  const oversizedStructure = join(directory, 'oversized-structure-selection.json');
  const structuralReceipt = { expected: { padding: Array(1025).fill(0) },
    selection: example.requests.projection.selection };
  const structuralText = JSON.stringify(structuralReceipt);
  assert.ok(Buffer.byteLength(structuralText) < 65536, 'the receipt stays below its raw-file limit');
  writeFileSync(oversizedStructure, structuralText);
  const structural = run([oversizedStructure, changedSlice, ...energy]);
  assert.equal(structural.status, 1);
  assert.deepEqual(JSON.parse(structural.stdout).phases.projection,
    { status: 'unavailable', code: 'RESOURCE_LIMIT' });
  assert.equal(JSON.parse(structural.stdout).phases.energy.status, 'inspected');

  const escapingSlice = join(directory, 'escaping-slice.json');
  const escaped = `{"padding":"${'\\\\'.repeat(262120)}"}`;
  assert.ok(Buffer.byteLength(escaped) < 1048576);
  writeFileSync(escapingSlice, escaped);
  const escapingSelection = join(directory, 'escaping-selection.json');
  const baseReceipt = JSON.parse(readFileSync(projection[0], 'utf8'));
  baseReceipt.expected.exportSHA256 = createHash('sha256').update(escaped).digest('hex');
  writeFileSync(escapingSelection, JSON.stringify(baseReceipt));
  const escapedPlan = run([escapingSelection, escapingSlice, ...energy]);
  assert.equal(escapedPlan.status, 1);
  assert.deepEqual(JSON.parse(escapedPlan.stdout).phases.projection,
    { status: 'unavailable', code: 'RESOURCE_LIMIT' });
  assert.equal(JSON.parse(escapedPlan.stdout).phases.energy.status, 'inspected');

  const wrongArity = run([...projection, energy[0], '--include-values']);
  assert.equal(wrongArity.status, 1);
  assert.deepEqual(JSON.parse(wrongArity.stderr).error,
    { code: 'VALIDATION_FAILED', message: 'Offline band study inspection failed.' });
});
