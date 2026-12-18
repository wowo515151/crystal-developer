import test from 'node:test';
import assert from 'node:assert/strict';
import { scalarDensityDifference } from '../packages/imports/src/experiment.ts';
import { validateOwnedProvenance } from '../packages/projects/src/owned-project-contracts.ts';
import { densityFixture } from './properties/cases.ts';

const validators = { validateProvenance: validateOwnedProvenance };
function pair(value) {
  const prediction = densityFixture();
  const observation = { ...structuredClone(prediction), id: 'observation:fixture', unit: 'g/cm3',
    value: { kind: 'scalar', value: { status: 'known', value } } };
  return { prediction, observation };
}

test('signed density differences use prediction units without changing the original records', () => {
  for (const [observed, expected] of [[5, 0], [5.1, 100], [4.9, -100]]) {
    const { prediction, observation } = pair(observed), original = structuredClone({ prediction, observation });
    assert.deepEqual(scalarDensityDifference(prediction, observation, validators), { value: expected, unit: 'kg/m3' });
    assert.deepEqual({ prediction, observation }, original);
  }
});

test('unmatched identity, conditions, basis or phase do not yield a difference', () => {
  for (const change of [
    record => { record.subject.id = 'specimen:other'; },
    record => { record.conditions.temperature.value = 301; },
    record => { record.basis = 'different-basis'; },
    record => { record.provenance.phaseMatch = 'unresolved'; },
  ]) {
    const { prediction, observation } = pair(5.1);
    change(observation);
    assert.equal(scalarDensityDifference(prediction, observation, validators), null);
  }
  const { prediction, observation } = pair(5.1);
  prediction.provenance.phaseMatch = 'unresolved';
  assert.equal(scalarDensityDifference(prediction, observation, validators), null);
});

test('unknown and curve values abstain; invalid values and provenance reject', () => {
  const { prediction, observation } = pair(5.1);
  observation.value = { kind: 'scalar', value: { status: 'unknown', reasons: ['No value reported'] } };
  assert.equal(scalarDensityDifference(prediction, observation, validators), null);
  observation.value = { kind: 'curve', axis: { id: 'temperature', unit: 'K' }, interpolation: 'none',
    samples: [{ x: 300, y: { status: 'known', value: 5 } }, { x: 301, y: { status: 'known', value: 6 } }] };
  assert.equal(scalarDensityDifference(prediction, observation, validators), null);
  observation.value = { kind: 'scalar', value: { status: 'known', value: 1e308 } };
  assert.throws(() => scalarDensityDifference(prediction, observation, validators));
  const valid = pair(5.1);
  valid.observation.provenance.methodVersion = 'wrong-version';
  assert.throws(() => scalarDensityDifference(valid.prediction, valid.observation, validators));
});
