import assert from 'node:assert/strict';
import test from 'node:test';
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
  assert.doesNotMatch(valid.stdout, /sourceText|rawValue|energyEV|selection|site-1|2\.2/u);

  const values = run([...projection, ...energy, '--include-values']);
  assert.equal(values.status, 0, values.stderr);
  assert.equal(JSON.parse(values.stdout).phases.projection.rawProjection, 2.2);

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
});
