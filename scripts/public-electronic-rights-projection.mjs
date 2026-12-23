import assert from 'node:assert/strict';

// The reviewed baseline is historical evidence. Public output is a separate
// projection and must never inherit the baseline's blanket repository license.
export const PUBLIC_AL_ID = 'materials-cloud-al-neutral';
const HELD_IDS = Object.freeze([
  'water-b3lyp-631gstar', 'methane-b3lyp-631gstar',
  'ammonia-b3lyp-631gstar', 'carbon-dioxide-b3lyp-631gstar',
  'benzene-b3lyp-631gstar', 'hydrogen-b3lyp-631gstar',
  'diamond-lda-gth-szv', 'materialscloud-nio-down-projectors',
]);

export const PUBLIC_RIGHTS_PROFILE = 'al-only-v1';

export function assertPublicElectronicInventory(manifest) {
  assert.equal(manifest.publicAvailability?.profile, PUBLIC_RIGHTS_PROFILE);
  assert.deepEqual(manifest.publicAvailability.withheld.map(item => item.id).sort(), [...HELD_IDS].sort());
  assert.ok(manifest.publicAvailability.withheld.every(item => item.status === 'unavailable'));
  const baseline = manifest.datasets.filter(dataset => dataset.providerId !== 'cafes-qm9-spatial');
  assert.equal(baseline.length, 1);
  assert.equal(baseline[0].id, PUBLIC_AL_ID);
  assert.equal(baseline[0].providerId, 'materials-cloud-electron-density');
  assert.equal(baseline[0].source?.doi, '10.24435/materialscloud:1p-1m');
  assert.equal(baseline[0].source?.license, 'CC BY 4.0');
  assert.equal(baseline[0].fields.length, 1);
  assert.equal(baseline[0].fields[0].id, 'neutral-electron-density');
  assert.equal(baseline[0].fields[0].quantity, 'electron-density');
}

export function projectPublicElectronicBaseline(source) {
  assert.ok(Array.isArray(source.datasets));
  const ids = source.datasets.map(dataset => dataset.id);
  assert.equal(new Set(ids).size, ids.length);
  assert.deepEqual([...ids].sort(), [PUBLIC_AL_ID, ...HELD_IDS].sort(),
    'Unreviewed baseline identities require a new public rights review');
  const aluminum = source.datasets.find(dataset => dataset.id === PUBLIC_AL_ID);
  assert.equal(aluminum.providerId, 'materials-cloud-electron-density');
  assert.equal(aluminum.source?.doi, '10.24435/materialscloud:1p-1m');
  assert.equal(aluminum.source?.license, 'CC BY 4.0');
  assert.equal(aluminum.fields.length, 1);
  assert.equal(aluminum.fields[0].quantity, 'electron-density');
  return {
    datasets: [structuredClone(aluminum)],
    withheld: HELD_IDS.map(id => ({ id, status: 'unavailable',
      reason: id === 'materialscloud-nio-down-projectors'
        ? 'Held for source eligibility review'
        : 'Raw-data republication rights have not been established' })),
  };
}
