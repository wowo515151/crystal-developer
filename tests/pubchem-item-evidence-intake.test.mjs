import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const command = new URL('../scripts/report-pubchem-item-evidence-intake.mjs', import.meta.url);
const retained = new URL('../docs/verification/pubchem-item-evidence-intake-20261228.json', import.meta.url);

test('private pinned PubChem receipt reduces to an aggregate, versioned item-review report', () => {
  const root = fileURLToPath(new URL('..', import.meta.url));
  const result = spawnSync(process.execPath, [fileURLToPath(command)], { cwd: root, encoding: 'utf8', timeout: 10000,
    windowsHide: true, env: { ...process.env, NODE_OPTIONS: '', NODE_PATH: '' } });
  assert.equal(result.status, 0, result.stderr);
  const generated = JSON.parse(result.stdout);
  const saved = JSON.parse(readFileSync(retained, 'utf8'));
  assert.deepEqual(generated, saved);
  assert.equal(generated.aggregate.distinctRecords, 8);
  assert.deepEqual(generated.aggregate.dimensions, { '3d': 7, '2d': 1, unknown: 0 });
  assert.equal(generated.aggregate.uniqueRecordMethodPairs, 16);
  assert.equal(generated.aggregate.directions.parity, true);
  assert.equal(generated.aggregate.productionPermittedPairs, 0);
  assert.deepEqual(generated.aggregate.firstFailureCounts, { SOURCE_RIGHTS_UNASSESSED: 16 });
  assert.deepEqual(generated.controls, { productionRegistryPermittedEntries: 0, metadataOnlySyntheticControl: 'tested-separately',
    scientificAdmission: false, execution: 'not-run', providerAction: 'none' });
  assert.equal(Object.hasOwn(generated, 'rows'), false);
  assert.equal(Object.hasOwn(generated, 'cids'), false);
  assert.equal(Object.hasOwn(generated, 'sourceValues'), false);
});
