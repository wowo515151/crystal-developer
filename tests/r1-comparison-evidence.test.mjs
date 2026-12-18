import test from 'node:test';
import assert from 'node:assert/strict';
import { comparisonEvidence } from '../packages/imports/src/experiment.ts';
import { validateOwnedProvenance } from '../packages/projects/src/owned-project-contracts.ts';
import { densityFixture } from './properties/cases.ts';

const validators = { validateProvenance: validateOwnedProvenance };

test('original method, source provenance and unknown uncertainty remain detached', () => {
  const record = densityFixture(), original = structuredClone(record);
  const evidence = comparisonEvidence(record, validators);
  assert.deepEqual(evidence, {
    method: original.method, provenance: original.provenance, uncertainty: original.uncertainty,
  });
  assert.deepEqual(record, original);
  record.method.version = 'changed';
  record.provenance.sources[0].license = 'changed';
  record.uncertainty.reasons[0] = 'changed';
  assert.deepEqual(evidence, {
    method: original.method, provenance: original.provenance, uncertainty: original.uncertainty,
  });
  assert.ok(Object.isFrozen(evidence));
  assert.ok(Object.isFrozen(evidence.provenance.sources[0]));
  assert.ok(Object.isFrozen(evidence.uncertainty.reasons));
});

test('reported uncertainty retains original units and source without conversion', () => {
  const record = densityFixture();
  record.unit = 'g/cm3';
  record.value.value.value = 5.1;
  record.uncertainty = { kind: 'reported', minus: 0.2, plus: 0.3, unit: 'g/cm3',
    description: 'Synthetic reported interval', sourceIds: ['fixture:source'] };
  const evidence = comparisonEvidence(record, validators);
  assert.deepEqual(evidence.uncertainty, record.uncertainty);
  assert.notEqual(evidence.uncertainty, record.uncertainty);
  assert.notEqual(evidence.uncertainty.sourceIds, record.uncertainty.sourceIds);
  record.uncertainty.plus = 9;
  assert.equal(evidence.uncertainty.plus, 0.3);
});

test('absent sides remain null and invalid evidence is rejected', () => {
  assert.equal(comparisonEvidence(undefined, validators), null);
  const invalid = densityFixture();
  invalid.provenance.methodVersion = 'wrong-version';
  assert.throws(() => comparisonEvidence(invalid, validators));
});
