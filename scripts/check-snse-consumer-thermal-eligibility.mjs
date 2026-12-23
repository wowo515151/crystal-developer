import assert from 'node:assert/strict';
import { dispatchSnSeSourceAgent } from '../packages/sdk/src/snse-source-agent.mjs';
import { snseSourceTemperatures } from '../packages/chains/src/snse-source-comparison.ts';

async function compare(source, temperature) {
  const request = { protocolVersion: 1, requestId: 'thermal-eligibility-check',
    method: 'materials.snseSource.compare', arguments: [source, temperature] };
  return JSON.parse(await dispatchSnSeSourceAgent(JSON.stringify(request)));
}

const temperature = snseSourceTemperatures('zhou')[0];
const supported = await compare('zhou', temperature);
assert.equal(supported.ok, true);
const row = supported.value;
assert.equal(row.status, 'compared');
assert.equal(row.inputs.length, 2);
assert.equal(row.calculation.powerFactor.status, 'known');
assert.equal(row.calculation.zt.status, 'unknown');
assert.equal(row.thermalEligibility.status, 'abstained');
assert.equal(row.thermalEligibility.conditions.sourceClass, 'same-declared-class');
assert.equal(row.thermalEligibility.conditions.physicalSpecimen, 'not-established');
assert.equal(row.thermalEligibility.conditions.thermalBoundary, 'unknown');
assert.equal(row.thermalEligibility.exactCommonTemperatureCount, 0);
assert.deepEqual(row.thermalEligibility.reasons, ['PHYSICAL_SPECIMEN_JOIN_NOT_ESTABLISHED',
  'THERMAL_BOUNDARY_NOT_ESTABLISHED', 'NO_COMMON_EXACT_TEMPERATURE']);
assert.equal(row.thermalEligibility.zt, null);
assert.equal(row.scientificAdmission, false);
assert.equal(row.candidateUse.status, 'withheld');
assert.equal(row.candidateUse.category, 'missing');
assert.equal(row.candidateUse.scoreStatus, 'unavailable');
assert.equal(row.candidateUse.score, null);
assert.equal(row.candidateUse.frontier, null);
assert.equal(row.candidateUse.candidateCount, 0);
assert.ok(row.candidateUse.reasons.includes('CANDIDATE_BOUND_MODEL_AND_SPECIMEN_MISSING'));
assert.ok(row.candidateUse.reasons.includes('PROCESS_COST_AND_INCUMBENT_EVIDENCE_MISSING'));
assert.ok(row.candidateUse.reasons.includes('NO_COMMON_EXACT_TEMPERATURE'));
const mismatch = await compare('zhou', 9999);
assert.equal(mismatch.ok, true);
assert.equal(mismatch.value.status, 'unknown');
assert.equal(mismatch.value.reason, 'EXACT_SOURCE_KNOT_REQUIRED');
assert.equal(mismatch.value.calculation, null);
assert.equal(mismatch.value.thermalEligibility.zt, null);
assert.ok(mismatch.value.candidateUse.reasons.includes('EXACT_SOURCE_KNOT_REQUIRED'));
const invalid = await compare('zhou', -1);
assert.equal(invalid.ok, false);
assert.equal(invalid.error.code, 'VALIDATION_FAILED');
const other = await compare('nguyen', snseSourceTemperatures('nguyen')[0]);
assert.equal(other.ok, true);
assert.equal(other.value.thermalEligibility, null);
assert.equal(other.value.candidateUse, null);
console.log('SNSE_CONSUMER_THERMAL_ELIGIBILITY_PASSED');
