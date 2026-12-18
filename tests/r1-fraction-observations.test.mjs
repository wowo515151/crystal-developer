import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeExperiment } from '../packages/imports/src/experiment.ts';
import { ownedReactionContracts } from '../packages/projects/src/owned-project-contracts.ts';
import { RationalArithmetic } from '../packages/core/src/rational.ts';
import { processRecipe, processContext, productSpec, processEvidence } from './process/fixtures.ts';

function fixture() {
  const recipe = processRecipe(), ref = { id: 'hypothesis:synthetic', version: '1' };
  const unknown = { status: 'unknown', reasons: ['Not recorded in synthetic fixture'] };
  const mass = { value: unknown, uncertainty: unknown };
  const experiment = {
    id: 'experiment:synthetic', outcome: 'partial', hypothesis: ref,
    specimen: unknown, performedRecipe: { status: 'known', value: recipe }, performedOutputId: recipe.outputs[0],
    phaseIdentification: unknown, inputAmounts: [], recoveredMass: mass, acceptedMass: mass,
    observedProperties: [], provenance: structuredClone(processEvidence.provenance), attachments: [], notes: '',
  };
  const hypothesis = { ref, route: { phaseId: 'phase:product', product: productSpec() },
    flow: { operations: [{ recipe }], stocks: [] }, predictions: [] };
  const services = { contracts: ownedReactionContracts, createRational: () => new RationalArithmetic() };
  const normalize = input => normalizeExperiment(input, hypothesis, processContext(), services);
  return { experiment, normalize, recipe };
}
function fraction(experiment, id, role, basis, value, scope = { kind: 'experiment', id: experiment.id }) {
  return { id, role, basis, scope, value, provenance: structuredClone(experiment.provenance) };
}

test('legacy records keep their shape and no fractions are inferred from the recipe', () => {
  const { experiment, normalize } = fixture(), result = normalize(experiment);
  assert.equal(Object.hasOwn(result.record, 'observedFractions'), false);
  assert.deepEqual(result.record, experiment);
});

test('distinct observed denominators and original decimals survive unknown process context', () => {
  const { experiment, normalize } = fixture();
  experiment.performedRecipe = { status: 'unknown', reasons: ['Process not documented'] };
  experiment.performedOutputId = null;
  const scope = { kind: 'unknown', reasons: ['Step not documented'] };
  experiment.observedFractions = [
    fraction(experiment, 'fraction:conversion', 'conversion', 'converted-active-reactant/active-reactant-input',
      { status: 'known', value: '0.5000' }, scope),
    fraction(experiment, 'fraction:recovery', 'recovery', 'isolated-target/converted-target',
      { status: 'unknown', reasons: ['Isolation not measured'] }, scope),
    fraction(experiment, 'fraction:acceptance', 'acceptance', 'accepted-product/recovered-product',
      { status: 'known', value: '0' }, scope),
  ];
  const original = structuredClone(experiment.observedFractions), result = normalize(experiment);
  assert.deepEqual(result.record.observedFractions, original);
  assert.ok(result.reasons.some(reason => reason.code === 'ACTUAL_FRACTION_SCOPE_UNRESOLVED'));
  assert.ok(result.reasons.some(reason => reason.code === 'ACTUAL_FRACTION_UNKNOWN'));
  assert.notEqual(result.record.observedFractions[0].provenance.sources, experiment.observedFractions[0].provenance.sources);
  experiment.observedFractions[0].value.value = '1';
  experiment.observedFractions[0].provenance.sources[0].license = 'changed';
  assert.deepEqual(result.record.observedFractions, original);
  assert.deepEqual(result.record.recoveredMass, experiment.recoveredMass);
  assert.deepEqual(result.record.acceptedMass, experiment.acceptedMass);
});

test('documented step scope binds only to the reported performed recipe', () => {
  const { experiment, normalize, recipe } = fixture();
  const row = fraction(experiment, 'fraction:conversion', 'conversion', 'converted-active-reactant/active-reactant-input',
    { status: 'known', value: '1.000' }, { kind: 'step', id: recipe.steps[0].id });
  assert.deepEqual(normalize({ ...experiment, observedFractions: [row] }).record.observedFractions, [row]);
  assert.throws(() => normalize({ ...experiment, observedFractions: [{ ...row, scope: { kind: 'step', id: 'step:other' } }] }));
  assert.throws(() => normalize({ ...experiment, performedRecipe: { status: 'unknown', reasons: ['Not recorded'] },
    performedOutputId: null, observedFractions: [row] }));
});

test('unsupported roles, denominators, decimals and provenance reject instead of clipping', () => {
  const { experiment, normalize } = fixture();
  const row = fraction(experiment, 'fraction:conversion', 'conversion', 'converted-active-reactant/active-reactant-input',
    { status: 'known', value: '0.25' });
  for (const change of [
    item => { item.role = 'purity'; },
    item => { item.basis = 'accepted-product/recovered-product'; },
    item => { item.value.value = '1.01'; },
    item => { item.value.value = '-0.1'; },
    item => { item.value.value = 0.25; },
    item => { item.provenance.methodVersion = ''; },
    item => { item.scope.id = 'experiment:other'; },
  ]) {
    const changed = structuredClone(row); change(changed);
    assert.throws(() => normalize({ ...experiment, observedFractions: [changed] }));
  }
  assert.throws(() => normalize({ ...experiment, observedFractions: [row, row] }));
});
