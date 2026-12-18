import assert from 'node:assert/strict';
import test from 'node:test';
import { calculateTeBi2Te3OutOfPlaneReference } from '../packages/thermoelectric/src/source-reference.ts';

test('conditional 300 K nominal ZT is compatible with the published author calculation at assumed display precision', async () => {
  const result = await calculateTeBi2Te3OutOfPlaneReference();
  const reported = result.sourceSnapshot.point.reportedZT;
  assert.equal(reported.value, 0.104);
  assert.equal(reported.uncertainty, 0.026);
  assert.match(reported.status, /not a measurement of ZT/u);
  assert.equal(result.calculation.temperatureK, 300);
  assert.equal(result.calculation.zt.status, 'known');
  assert.equal(result.calculation.zt.conditional, true);
  // This is our nearest-0.001 display-compatibility assumption, not a source
  // confidence interval, measured ZT, or propagated uncertainty.
  assert.ok(result.calculation.zt.value >= 0.1035 && result.calculation.zt.value < 0.1045);
  assert.equal(result.calculation.uncertainty.kind, 'unknown');
  assert.equal(result.scientificAdmission, false);
});
