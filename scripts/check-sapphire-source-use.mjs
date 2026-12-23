// Hosted source-fit applicability check. No new fit or device model is run.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { assessSapphireSourceUse } from '../packages/chains/src/sapphire-dispersion-service.ts';

const text = readFileSync('packages/applications/data/sapphire-malitson-dodge.json', 'utf8');
const base = { wavelengthNm: 589.3, temperatureC: 20, polarization: 'ordinary',
  geometry: 'propagation-perpendicular-to-c', form: 'synthetic-sapphire', property: 'principal-index' };
const matched = await assessSapphireSourceUse(text, base);
assert.equal(matched.applicability.status, 'nominal-source-only');
assert.equal(matched.applicability.selectedIndex, matched.indices.ordinary);
assert.equal(matched.applicability.deviceQualification, false);
assert.equal(matched.indices.sourceSHA256, 'dbdc839efce897cd5af2c14863138fdfe9246a859d417496127f1afc141bcf1b');
const mismatch = await assessSapphireSourceUse(text, { ...base, polarization: 'unspecified', geometry: 'arbitrary-angle',
  form: 'film', property: 'extinction' });
assert.equal(mismatch.applicability.status, 'not-established');
assert.equal(mismatch.applicability.selectedIndex, null);
assert.deepEqual(mismatch.applicability.reasons, ['PRINCIPAL_POLARIZATION_REQUIRED', 'PROPAGATION_GEOMETRY_UNMATCHED',
  'SOURCE_FORM_UNMATCHED', 'REQUESTED_PROPERTY_NOT_IN_SOURCE']);
for (const request of [{ ...base, temperatureC: 21 }, { ...base, wavelengthNm: 199 },
  { ...base, property: 'damage-threshold' , form: 'polycrystal', extra: true }]) {
  await assert.rejects(() => assessSapphireSourceUse(text, request));
}
await assert.rejects(() => assessSapphireSourceUse(text + ' ', base));
const abort = new AbortController(); abort.abort();
await assert.rejects(() => assessSapphireSourceUse(text, base, abort.signal));
console.log('SAPPHIRE_SOURCE_USE_CHECK_PASSED');
