import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { bindP450FromActualC449, prepareA64P450Handoff, verifyA64P450Preflight } from '../scripts/performance-a64-p450-preflight.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const evidencePaths = [
  '.runtime/goal-20261227-1300-abt-admin-a64-install-v1/readback.json',
  'management/state.json',
  '.runtime/goal-20261227-1200-abt-admin-a63-install-v1/readback.json',
  '.runtime/goal-20261227-1200-abt-admin-a63-install-v1/closeout.json',
  '.runtime/root-hourly-approval-13-20261227-v1/accepted.json',
  '.runtime/a63-p447-authenticated-preflight-20261227-v1/state.json.gz',
  '.runtime/performance-13-20261227-v1/receipt.json',
  '.runtime/performance-13-20261227-v1/readback.json'
];
const hash = bytes => createHash('sha256').update(bytes).digest('hex');

function tempEvidence(t) {
  const temp = mkdtempSync(join(process.env.TEMP ?? process.env.TMP ?? '.', 'a64-p450-'));
  t.after(() => rmSync(temp, { recursive: true, force: true }));
  for (const path of evidencePaths) {
    const target = join(temp, path);
    mkdirSync(dirname(target), { recursive: true });
    copyFileSync(join(root, path), target);
  }
  return temp;
}

test('authenticates raw A64 readback, exact installed state, A63 continuity, and P447 predecessor', () => {
  const result = verifyA64P450Preflight(root);
  assert.equal(result.status, 'A64-P447-authenticated; inert-until-C449');
  assert.equal(result.cycle, '2026-12-27 14:00 ABT');
  assert.equal(result.cycleUTC, '2026-12-27T20:00:00Z');
  assert.equal(result.expectedRoleSequence, 450);
  assert.equal(result.requiredPriorConformanceSequence, 449);
  assert.equal(result.comparePerformanceSequence, 447);
  assert.equal(result.evidence.a64.sha256, '66eeaabc1058f6587f99878d0fa5ed8a91a5759b70dcc25d78c02c263d03342b');
  assert.equal(result.evidence.state.sha256, '43963d93be274b4e0fe9fab9cbde1ab159ba040b15bdf3e939317d3d675e7ed0');
  assert.equal(result.usageObservationPerformed, false);
  assert.equal(result.roleInstalled, false);
  assert.equal(result.futureEvidenceCreated, false);
});

test('rejects state drift after A64 instead of rebinding P447 to a new state', t => {
  const temp = tempEvidence(t);
  const statePath = join(temp, 'management/state.json');
  writeFileSync(statePath, readFileSync(statePath, 'utf8') + ' ');
  assert.throws(() => verifyA64P450Preflight(temp), /Pinned evidence mismatch: management\/state\.json/);
});

test('existing Performance context refuses P450 until an authentic current C449 is supplied', t => {
  const temp = tempEvidence(t);
  const cycleInputs = {};
  for (const path of ['management/state.json', '.runtime/performance-13-20261227-v1/receipt.json',
    '.runtime/performance-13-20261227-v1/readback.json']) cycleInputs[path] = hash(readFileSync(join(temp, path)));
  assert.throws(() => bindP450FromActualC449(temp, cycleInputs), /Supply one current Conformance receipt/);
});

test('reserves a fresh inert handoff and preserves exact state bytes without creating review evidence', t => {
  const temp = tempEvidence(t);
  mkdirSync(join(temp, '.runtime'), { recursive: true });
  const stateBytes = readFileSync(join(temp, 'management/state.json'));
  const prepared = prepareA64P450Handoff(temp, 'a64-p450-authenticated-preflight-test');
  assert.equal(prepared.draft.status, 'inert-awaiting-authentic-C449');
  assert.equal(prepared.draft.targetPerformanceSequence, 450);
  assert.equal(prepared.draft.comparePerformanceSequence, 447);
  const directory = join(temp, '.runtime/a64-p450-authenticated-preflight-test');
  const snapshot = readFileSync(join(directory, 'state.json.gz'));
  const draft = JSON.parse(readFileSync(join(directory, 'draft.json'), 'utf8'));
  assert.equal(hash(gunzipSync(snapshot)), hash(stateBytes));
  assert.equal(draft.stateSnapshot.compressedSHA256, hash(snapshot));
  assert.deepEqual(readdirSync(directory).sort(), ['draft.json', 'state.json.gz']);
  assert.equal(existsSync(join(directory, 'receipt.json')), false);
  assert.equal(existsSync(join(directory, 'performance-14-20261227-v1')), false);
});
