import test from 'node:test';
import assert from 'node:assert/strict';
import { absorberFilmLotBlocker } from '../packages/applications/src/absorber-film-lot.ts';

const subject = Object.freeze({ id: 'structure:water', compositionId: 'composition:water',
  phaseId: 'phase:water', structureId: 'structure:water', inputSHA256: 'a'.repeat(64) });
const lot = Object.freeze({ lotId: 'lot:accepted-film', targetId: 'target:water', compositionId: 'composition:water',
  phaseId: 'phase:water', structureId: 'structure:water', routeOperationIds: ['op:growth', 'op:inspect'],
  evaluationId: 'evaluation:film', priceDate: '2026-12-28', inspectionRef: 'fixture:inspection',
  inspectedAreaM2: '6', acceptedAreaM2: '5', rejectedAreaM2: '1', openReworkAreaM2: '0' });
const target = { id: lot.targetId, withdrawals: [{ lotId: lot.lotId }], spec: {
  target: { compositionId: lot.compositionId, phaseId: lot.phaseId, phaseMatchPolicy: 'exact' },
  form: { status: 'known', value: 'film' } } };
const evaluation = { id: lot.evaluationId, priceDate: lot.priceDate, completeness: 'scenario_total', financiallyRankable: true,
  projectedFlow: { targets: [target], operations: [
    { id: 'op:growth', outputs: [{ lotId: 'lot:pre-inspection' }], feeds: [], recipe: { steps: [{ operation: 'growth' }] } },
    { id: 'op:inspect', outputs: [{ lotId: lot.lotId }], feeds: [{ lotId: 'lot:pre-inspection' }],
      recipe: { steps: [{ operation: 'quality-assessment' }] } }
  ] },
  flow: { targets: [{ id: lot.targetId, acceptedMass: { value: '5' } }] },
  acceptedMassKg: { status: 'known', value: '5' } };
const measure = (value, unit) => ({ value, unit, evidence: { references: ['fixture:inspection'] } });
const route = ['op:growth', 'op:inspect'];
const density = measure('1000', 'kg/m3'), thickness = measure('0.001', 'm');
const check = (candidate = lot, candidateEval = evaluation, candidateRoute = route,
  candidateSubject = subject, d = density, t = thickness) => absorberFilmLotBlocker(candidate,
    candidateEval, lot.targetId, candidateRoute, candidateSubject, d, t);

test('accepts only an exactly matched inspected film-area basis', () => {
  assert.equal(check(), undefined);
});

test('withholds on subject, route, date, form, inspection, or area changes', () => {
  assert.equal(check({ ...lot, compositionId: 'composition:other' }), 'FILM_CANDIDATE_SUBJECT_MISMATCH');
  assert.equal(check({ ...lot, phaseId: 'phase:other' }), 'FILM_CANDIDATE_SUBJECT_MISMATCH');
  assert.equal(check({ ...lot, structureId: 'structure:other' }), 'FILM_CANDIDATE_SUBJECT_MISMATCH');
  assert.equal(check(lot, evaluation, ['op:growth']), 'FILM_ROUTE_IDENTITY_MISMATCH');
  assert.equal(check({ ...lot, priceDate: '2026-12-27' }), 'FILM_COMPLETE_DATED_SCENARIO_REQUIRED');
  assert.equal(check({ ...lot, priceDate: '2026-02-31' }, { ...evaluation, priceDate: '2026-02-31' }), 'FILM_LOT_DECLARATION_INVALID');
  assert.equal(check({ ...lot, inspectionRef: 'fixture:other' }, evaluation, route, subject,
    measure('1000', 'kg/m3'), measure('0.001', 'm')), 'FILM_MEASURE_INSPECTION_MISMATCH');
  assert.equal(check({ ...lot, acceptedAreaM2: '4', rejectedAreaM2: '2' }), 'FILM_ACCEPTED_AREA_DENOMINATOR_MISMATCH');
  assert.equal(check({ ...lot, openReworkAreaM2: '0.1' }), 'FILM_ACCEPTANCE_OR_REWORK_UNRESOLVED');
  assert.equal(check({ ...lot, acceptedAreaM2: '0.000', rejectedAreaM2: '6' }), 'FILM_ACCEPTANCE_OR_REWORK_UNRESOLVED');
  assert.equal(check({ ...lot, inspectedAreaM2: '7' }), 'FILM_AREA_RECONCILIATION_FAILED');
});

test('requires an exact dated complete evaluation and terminal inspection', () => {
  assert.equal(check(lot, { ...evaluation, financiallyRankable: false }), 'FILM_COMPLETE_DATED_SCENARIO_REQUIRED');
  const changed = structuredClone(evaluation);
  changed.projectedFlow.operations[1].recipe.steps[0].operation = 'growth';
  assert.equal(check(lot, changed), 'FILM_TERMINAL_INSPECTION_REQUIRED');
  const form = structuredClone(evaluation);
  form.projectedFlow.targets[0].spec.form.value = 'module';
  assert.equal(check(lot, form), 'FILM_FORM_COMPOSITION_OR_PHASE_MISMATCH');
});
