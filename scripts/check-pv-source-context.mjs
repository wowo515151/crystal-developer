// Hosted source inspection only. No SLME, device or cost calculation.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { inspectSchinkeKnot } from '../apps/web/owned-workbench/schinke-query.mjs';

const path = 'solar-reference/schinke-2015-silicon-alpha-table-i.json';
const bytes = readFileSync(path), source = JSON.parse(bytes.toString('utf8'));
const result = await inspectSchinkeKnot(bytes, source.samples[0].wavelengthNm, 'treat-source-nm-as-vacuum');
assert.equal(result.sample.status, 'known');
assert.equal(result.source.doi, '10.1063/1.4923379');
assert.equal(result.sourceContext.temperatureK, 295);
assert.equal(result.comparisonScope, 'source-input-only');
assert.equal(result.costEvaluation, 'not-provided');
assert.equal(result.modeledPower, 'not-provided');
assert.equal(result.comparisonBoundary.measuredModule.status, 'not-comparable');
assert.equal(result.comparisonBoundary.areaCost.status, 'conditional-active-layer-only');
assert.equal(result.comparisonBoundary.modeledWatt.reason, 'EXACT_SLME_POWER_DENOMINATOR_NOT_BOUND');
assert.equal(result.scientificAdmission, false);
assert.equal((await inspectSchinkeKnot(bytes, '1', 'treat-source-nm-as-vacuum')).sample.status, 'unknown');
await assert.rejects(() => inspectSchinkeKnot(bytes, source.samples[0].wavelengthNm, undefined));
const altered = Buffer.from(bytes); altered[0] ^= 1;
await assert.rejects(() => inspectSchinkeKnot(altered, source.samples[0].wavelengthNm, 'treat-source-nm-as-vacuum'));
assert.match(readFileSync('packages/applications/src/photovoltaic-comparison.ts', 'utf8'), /interpretation: photovoltaicComparisonBoundary/);
console.log('PV_SOURCE_CONTEXT_CHECK_PASSED');
