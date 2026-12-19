import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { interpolateNistSrm3451, nistSrm3451CalibrationMethod } from '../packages/data/src/nist-srm3451-calibration.ts';
import { sealNistSeebeckReference } from '../packages/data/src/nist-srm3451-reference.ts';

const hash = async text => createHash('sha256').update(text, 'utf8').digest('hex');
const at = value => interpolateNistSrm3451({ value, unit: 'K' });

test('source expansion agrees with Horner over the declared range', context => {
  let maxDifference = 0;
  for (let i = 0; i <= 1000; i++) {
    const t = 10.09 + (390 - 10.09) * i / 1000;
    const z = 1 - 295 / t;
    const direct = -230.03 - 2.2040e-1 * t * z + 3.9706e-3 * t ** 2 * z ** 2
      + 7.2922e-6 * t ** 3 * z ** 3 - 1.0864e-9 * t ** 4 * z ** 4;
    const difference = Math.abs(at(t).seebeck - direct);
    maxDifference = Math.max(maxDifference, difference);
    assert.ok(difference <= 1e-9, 'Source equation differs at ' + t);
  }
  assert.equal(at(295).seebeck, -230.03);
  context.diagnostic('Maximum absolute source-expansion difference: ' + maxDifference + ' uV/K');
});

test('source table consistency at all 31 in-scope knots', async context => {
  const reference = await sealNistSeebeckReference('project:calibration-test', hash);
  const rows = reference.rows.filter(row => Number(row[0]) >= 10.09 && Number(row[0]) <= 390);
  assert.equal(rows.length, 31);
  let maxRatio = 0;
  for (const [temperature, seebeck, , , , expanded] of rows) {
    const result = at(Number(temperature));
    maxRatio = Math.max(maxRatio, Math.abs(result.seebeck - Number(seebeck)) / Number(expanded));
    assert.ok(Math.abs(result.seebeck - Number(seebeck)) <= Number(expanded), 'Table residual exceeds U at ' + temperature);
    assert.equal(result.uncertainty.sourceTemperatureK, temperature);
    assert.equal(result.uncertainty.value, expanded);
  }
  context.diagnostic('Maximum absolute residual / printed expanded uncertainty: ' + maxRatio);
});

test('range, units, nearest source uncertainty and caveats remain explicit', () => {
  assert.equal(at(10.09).temperatureK, 10.09);
  assert.equal(at(390).uncertainty.sourceTemperatureK, '391');
  assert.deepEqual(at(390).uncertainty.sourceKnot.rowFlags, ['OUTSIDE_NOMINAL_TITLE_RANGE']);
  assert.deepEqual(at(240.52).uncertainty.sourceKnot.rowFlags, ['PRINTED_UNCERTAINTY_INCONSISTENCY']);
  assert.equal(at(240.52).uncertainty.value, '6.59');
  assert.equal(at((10.09 + 12.58) / 2).uncertainty.sourceTemperatureK, '10.09');
  assert.equal(at(295).method.scope, 'certificate-calibration-interpolation-only');
  assert.equal(nistSrm3451CalibrationMethod.direction, null);
  const result = at(240.52);
  result.uncertainty.sourceKnot.reference.id = 'changed';
  result.caveats.length = 0;
  assert.equal(at(240.52).uncertainty.sourceKnot.reference.id, 'nist:srm3451:2021-03-17');
  assert.ok(at(240.52).caveats.length > 0);
  for (const value of [NaN, Infinity, -Infinity, 10.08, 390.01, 391, -1]) assert.throws(() => at(value));
  for (const input of [{ value: 295, unit: 'degC' }, { value: '295', unit: 'K' }, null, { value: 295, unit: 'K', extra: 1 },
    Object.assign(Object.create({ value: 295, unit: 'K' }), { a: 1, b: 2 }),
    Object.assign([], { value: 295, unit: 'K' })]) {
    assert.throws(() => interpolateNistSrm3451(input));
  }
});
