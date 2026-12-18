import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeExperiment } from '../packages/imports/src/experiment.ts';
import { ownedReactionContracts } from '../packages/projects/src/owned-project-contracts.ts';
import { RationalArithmetic } from '../packages/core/src/rational.ts';
import { processRecipe, processContext, productSpec, processEvidence } from './process/fixtures.ts';

function fixture() {
  const recipe = processRecipe(), ref = { id: 'hypothesis:synthetic', version: '1' };
  const unknown = { status: 'unknown', reasons: ['Not observed in synthetic fixture'] };
  const mass = { value: unknown, uncertainty: unknown };
  const experiment = {
    id: 'experiment:synthetic', outcome: 'failed', hypothesis: ref,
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
function measured(value, unit, basis) {
  return { value: { status: 'known', value: { value, unit, basis } },
    uncertainty: { status: 'reported', minus: { value: 0.1, unit, basis }, plus: { value: 0.2, unit, basis } } };
}
function observation(experiment, id, kind, extra) {
  return { id, kind, scope: { kind: 'experiment', id: experiment.id },
    provenance: structuredClone(experiment.provenance), ...extra };
}

test('legacy experiment retains its original shape without a fabricated resource field', () => {
  const { experiment, normalize } = fixture(), result = normalize(experiment);
  assert.equal(Object.hasOwn(result.record, 'resourceObservations'), false);
  assert.deepEqual(result.record, experiment);
});

test('actual resource declarations retain units, provenance and unknowns as detached evidence', () => {
  const { experiment, normalize, recipe } = fixture();
  const step = recipe.steps[0].id;
  experiment.resourceObservations = [
    observation(experiment, 'resource:energy', 'energy', {
      scope: { kind: 'step', id: step }, measurement: measured(2, 'J', 'step:' + step),
    }),
    observation(experiment, 'resource:elapsed', 'elapsed-time', {
      measurement: measured(30, 's', 'experiment:' + experiment.id),
    }),
    observation(experiment, 'resource:labor', 'active-labor-time', {
      scope: { kind: 'unknown', reasons: ['Step not documented'] },
      measurement: { value: { status: 'unknown', reasons: ['Not measured'] },
        uncertainty: { status: 'unknown', reasons: ['Not reported'] } },
    }),
    observation(experiment, 'resource:unlocated', 'energy', {
      scope: { kind: 'unknown', reasons: ['Meter scope not documented'] },
      measurement: measured(4, 'J', 'fixture:unlocated-meter'),
    }),
    observation(experiment, 'resource:equipment', 'equipment', {
      equipment: { status: 'known', value: 'equipment:fixture' },
    }),
    observation(experiment, 'resource:consumable', 'consumable', {
      resource: { status: 'known', value: 'material:fixture' },
      measurement: measured(3, 'g', 'experiment:' + experiment.id),
    }),
  ];
  const original = structuredClone(experiment.resourceObservations), result = normalize(experiment);
  assert.deepEqual(result.record.resourceObservations, original);
  assert.ok(result.reasons.some(reason => reason.code === 'ACTUAL_RESOURCE_SCOPE_UNRESOLVED'));
  assert.ok(result.reasons.some(reason => reason.code === 'ACTUAL_RESOURCE_AMOUNT_UNKNOWN'));
  assert.notEqual(result.record.resourceObservations[0].provenance.sources, experiment.resourceObservations[0].provenance.sources);
  experiment.resourceObservations[0].measurement.value.value.value = 99;
  experiment.resourceObservations[0].provenance.sources[0].license = 'changed';
  assert.deepEqual(result.record.resourceObservations, original);
});

test('unbound identities, duplicate IDs, invalid units and provenance reject', () => {
  const { experiment, normalize, recipe } = fixture();
  const base = observation(experiment, 'resource:energy', 'energy', {
    scope: { kind: 'step', id: recipe.steps[0].id }, measurement: measured(2, 'J', 'step:' + recipe.steps[0].id),
  });
  for (const change of [
    row => { row.scope.id = 'step:other'; },
    row => { row.scope = { kind: 'experiment', id: 'experiment:other' }; },
    row => { row.measurement.value.value.basis = 'step:other'; },
    row => { row.measurement.value.value.unit = 'kg'; },
    row => { row.measurement.uncertainty.minus.value = -1; },
    row => { row.provenance.methodVersion = ''; },
  ]) {
    const row = structuredClone(base); change(row);
    assert.throws(() => normalize({ ...experiment, resourceObservations: [row] }));
  }
  assert.throws(() => normalize({ ...experiment, resourceObservations: [base, base] }));
});

test('unknown performed process cannot establish a step binding', () => {
  const { experiment, normalize, recipe } = fixture();
  experiment.performedRecipe = { status: 'unknown', reasons: ['Not recorded'] };
  experiment.performedOutputId = null;
  experiment.resourceObservations = [observation(experiment, 'resource:energy', 'energy', {
    scope: { kind: 'step', id: recipe.steps[0].id },
    measurement: measured(2, 'J', 'step:' + recipe.steps[0].id),
  })];
  assert.throws(() => normalize(experiment));
});

test('time accepts explicit seconds only and unknown equipment remains unknown', () => {
  const { experiment, normalize } = fixture();
  const duration = observation(experiment, 'resource:time', 'active-labor-time', {
    measurement: measured(20, 's', 'experiment:' + experiment.id),
  });
  const equipment = observation(experiment, 'resource:equipment', 'equipment', {
    equipment: { status: 'unknown', reasons: ['Equipment identity not recorded'] },
  });
  const result = normalize({ ...experiment, resourceObservations: [duration, equipment] });
  assert.deepEqual(result.record.resourceObservations, [duration, equipment]);
  assert.ok(result.reasons.some(reason => reason.code === 'ACTUAL_EQUIPMENT_UNKNOWN'));
  const unsupported = structuredClone(duration);
  unsupported.measurement.value.value.unit = 'minutes';
  assert.throws(() => normalize({ ...experiment, resourceObservations: [unsupported] }));
});
