import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { validateProcessRecipe } from '../packages/core/src/process.ts';
import { MemoryProjectBackend, ProjectStore } from '../packages/projects/src/store.ts';
import { WorkbenchProjectSession } from '../apps/headless/src/project-session.ts';
import { assessSavedMgoProcessFlowInput, saveMgoProcessFlowInput } from '../apps/headless/src/mgo-process-flow-save.ts';
import { mgoDolomiteRouteReferenceId, resolveMgoLiteratureRouteReferences, sealMgoLiteratureRouteReference } from '../packages/data/src/mgo-process-reference.ts';
import { resolveMgoProcessFlowInputs, validateMgoProcessFlowDraft } from '../packages/data/src/mgo-process-flow-reference.ts';

const hashText = async value => createHash('sha256').update(value, 'utf8').digest('hex');
const unknown = reason => ({ status: 'unknown', reasons: [reason] });
const knownText = value => ({ status: 'known', value });
const elements = values => Object.entries(values).map(([element, amount]) => ({ element, amount }));
const species = (speciesId, compositionId, formula) => ({
  speciesId,
  composition: { id: compositionId, basis: 'formula-unit', elements: elements(formula) },
  state: { status: 'unknown', reason: 'State is not asserted by this input fixture.' },
  charge: knownText('0'),
});
const state = (id, item) => ({ id, speciesId: item.speciesId,
  identity: { status: 'known', value: { compositionId: item.composition.id } }, form: unknown('Form is not supplied.'), grade: unknown('Grade is not supplied.'),
  dimensions: unknown('Dimensions are not supplied.'), purity: unknown('Purity is not supplied.'), propertyConditions: {}, evidence: unknown('No process evidence supplied.') });
const mh = species('feed:mgoh2', 'composition:mgoh2', { Mg: '1', O: '2', H: '2' });
const mgo = species('product:mgo', 'composition:mgo', { Mg: '1', O: '1' });
const water = species('byproduct:h2o', 'composition:h2o', { H: '2', O: '1' });
const makeDraft = (id = 'scenario:calcination') => {
  const inputState = state('state:feed', mh), oxideState = state('state:oxide', mgo), waterState = state('state:water', water);
  const recipe = { id: 'recipe:calcination', states: [inputState, oxideState, waterState], inputs: [inputState.id], outputs: [oxideState.id, waterState.id],
    evidence: unknown('No model evidence supplied.'), steps: [{ id: 'step:calcination', operation: 'thermal-treatment',
      inputs: [{ stateId: inputState.id, amount: unknown('The core will validate actual port quantities on explicit assessment.') }],
      outputs: [{ stateId: oxideState.id, amount: unknown('The core will validate actual port quantities on explicit assessment.') }, { stateId: waterState.id, amount: unknown('The core will validate actual port quantities on explicit assessment.') }],
      reactionId: 'reaction:mgoh2-calcination', reservoirSpeciesIds: [],
      equipment: { classId: 'equipment:user-declared-or-unknown', capacity: unknown('Equipment capacity is not supplied.') },
      batchLoad: unknown('Batch load is not supplied.'), conditions: { atmosphere: unknown('Atmosphere is not supplied.') },
      elapsedSeconds: unknown('Duration is not supplied.'), activeLaborSeconds: unknown('Labor is not supplied.'), resources: [],
      fractions: { conversion: unknown('Conversion is not supplied.'), recovery: unknown('Recovery is not supplied.'),
        acceptance: unknown('Acceptance is not supplied.'), purity: unknown('Purity is not supplied.') },
      compatibility: { status: 'unknown', evidence: unknown('Compatibility is not supplied.'), limitations: [] } }] };
  const reaction = { id: 'reaction:mgoh2-calcination', basis: 'user-input:calcination-reaction',
    reactants: [{ kind: 'material', species: mh, coefficient: '1' }],
    products: [{ kind: 'material', species: mgo, coefficient: '1' }, { kind: 'material', species: water, coefficient: '1' }],
    direction: 'forward', reverse: { status: 'not-authorized' }, conditions: { id: 'conditions:calcination', limitations: ['User-authored model, not an executable procedure.'] },
    evidence: { references: ['user-authored-input'], provenance: { origin: 'user_input', extraction: 'manually_transcribed', review: 'unknown', phaseMatch: 'unresolved', sources: [], limitations: ['Synthetic wiring fixture.'] } },
    phaseSpecificity: 'unresolved' };
  const operation = { id: 'operation:calcination', recipe, reaction, extent: { value: '1', unit: 'mol-reaction', basis: reaction.basis },
    feeds: [{ stateId: inputState.id, lotId: 'lot:feed', amount: { value: '1', unit: 'mol', basis: 'feed:mgoh2/composition:mgoh2/formula-unit' } }],
    outputs: [{ stateId: oxideState.id, lotId: 'lot:mgo', disposition: 'inventory' }, { stateId: waterState.id, lotId: 'lot:water', disposition: 'byproduct' }], unknownLosses: [] };
  const scenario = { id, stocks: [{ id: 'lot:feed', origin: 'purchase', species: mh, state: inputState,
    offered: { value: '1', unit: 'mol-active-equivalent', basis: 'feed:mgoh2/composition:mgoh2/formula-unit' } }], operations: [operation],
    targets: [{ id: 'target:mgo', spec: { id: 'spec:mgo', target: { compositionId: mgo.composition.id, phaseMatchPolicy: 'composition_only' },
      form: unknown('Form is not supplied.'), grade: unknown('Grade is not supplied.'), dimensions: [], minimumPurity: '0',
      acceptedQuantity: unknown('Accepted quantity is not supplied.'), propertyConditions: {} },
    withdrawals: [{ lotId: 'lot:mgo', amount: { value: '1', unit: 'mol', basis: 'product:mgo/composition:mgo/formula-unit' } }] }] };
  return { scenario, context: { equipment: unknown('Equipment context is unknown.') } };
};
const makeProject = async id => {
  const sourceText = 'export default async function main() {}', inputText = '{}';
  const initial = { source: { documentId: 'document:process-flow', revision: 1, source: sourceText, hash: await hashText(sourceText) },
    input: { schemaId: 'input', schemaVersion: 1, schemaHash: await hashText('schema'), inputs: {}, hash: await hashText(inputText) },
    packs: [], priceOverrides: {}, authoredRecords: [], preferences: {} };
  const store = new ProjectStore(new MemoryProjectBackend(), { hash: hashText, timestamp: () => '2026-12-14T16:00:00.000Z',
    contracts: { validateSourceSnapshot: () => true, validateInputSnapshot: () => true } });
  const session = await WorkbenchProjectSession.open(store, id, 'Process flow fixture', initial);
  return { store, session };
};
const currentRoutes = async records => (await resolveMgoLiteratureRouteReferences(records, hashText)).routes;
const savePort = (session, route, draft, revision = session.state.project.revision) => ({
  renderedProjectId: session.state.project.id, renderedProjectRevision: revision, routeId: route.id, routeBindingSHA256: route.bindingSHA256, draft,
  getState: () => session.state, getAuthoredRecords: () => session.document.authoredRecords,
  getRoutes: () => [route],
  appendAuthoredRecords: (expectedRevision, additions) => session.appendAuthoredRecords(expectedRevision, additions),
  refreshReadback: async () => (await resolveMgoProcessFlowInputs(session.document.authoredRecords, session.state.project.id,
    await currentRoutes(session.document.authoredRecords), hashText)).inputs,
  hashText, ensureActive() {},
});

test('bounded profile accepts only one unresolved-phase Mg(OH)2-to-MgO-plus-water thermal step', () => {
  const checked = validateMgoProcessFlowDraft(makeDraft());
  assert.equal(checked.summary.scenarioId, 'scenario:calcination');
  assert.equal(checked.summary.input.value, '1');
  assert.equal(checked.summary.fractions.conversion, 'unknown');
  assert.ok(checked.summary.declarations.some(item => item.path.endsWith('.fractions.conversion.reasons[0]')
    && item.value === 'Conversion is not supplied.'));
  assert.ok(checked.summary.declarations.some(item => item.path === 'context.molarMasses.reason'
    && item.value.includes('product mass remains unknown')));
  const extraStep = makeDraft(); extraStep.scenario.operations[0].recipe.steps.push({ ...extraStep.scenario.operations[0].recipe.steps[0], id: 'step:extra' });
  assert.throws(() => validateMgoProcessFlowDraft(extraStep), /Exactly one thermal-treatment recipe step/u);
  const extraOperation = makeDraft(); extraOperation.scenario.operations.push({ ...extraOperation.scenario.operations[0], id: 'operation:extra' });
  assert.throws(() => validateMgoProcessFlowDraft(extraOperation), /collection is outside its bound/u);
  const wrongSpecies = makeDraft(); wrongSpecies.scenario.stocks[0].species = water;
  assert.throws(() => validateMgoProcessFlowDraft(wrongSpecies), /sole stock must be the Mg\(OH\)2 feed/u);
  const changedPhase = makeDraft(); changedPhase.scenario.operations[0].reaction.phaseSpecificity = 'explicit';
  assert.throws(() => validateMgoProcessFlowDraft(changedPhase), /unresolved-phase/u);
  for (let index = 0; index < 3; index++) {
    const phaseState = makeDraft();
    const recipeState = phaseState.scenario.operations[0].recipe.states[index];
    recipeState.identity.value.phaseId = `phase:asserted-${index}`;
    assert.throws(() => validateMgoProcessFlowDraft(phaseState), /cannot assert a phase on any recipe state/u);
  }
  const longId = makeDraft('a'.repeat(161));
  assert.throws(() => validateMgoProcessFlowDraft(longId), /bounded native process identifier grammar/u);
  const nativeIdFixture = makeDraft('scenario:core-compatible');
  const nativeRecipe = validateProcessRecipe(nativeIdFixture.scenario.operations[0].recipe, {
    validateProvenance: () => true, validateReaction: () => ({ status: 'valid', issues: [] }),
  });
  assert.equal(nativeRecipe.id, 'recipe:calcination', 'the existing core accepts the same colon-bearing identifier grammar');
  const reviewed = makeDraft('scenario:reviewed');
  const step = reviewed.scenario.operations[0].recipe.steps[0];
  step.fractions.conversion = { status: 'known', value: '0.25', basis: 'test:user-assumption',
    evidence: { status: 'assumption', references: ['fixture:review'], provenance: { origin: 'user_input' }, limitations: ['synthetic review fixture'] } };
  step.fractions.purity = { status: 'known', value: '0.98', basis: 'active-species/offered-material',
    evidence: { status: 'assumption', references: ['fixture:purity'], provenance: { origin: 'user_input' }, limitations: ['synthetic review fixture'] } };
  reviewed.scenario.operations[0].recipe.states[0].purity = { status: 'known', value: '0.98', basis: 'active-species/offered-material',
    evidence: { status: 'assumption', references: ['fixture:state-purity'], provenance: { origin: 'user_input' }, limitations: ['synthetic review fixture'] } };
  reviewed.context.equipment = { status: 'known', value: [{ classId: 'equipment:user-declared',
    capacity: { status: 'known', value: { lower: { value: 1, unit: 'mol', basis: 'test:load' }, upper: { value: 2, unit: 'mol', basis: 'test:load' } } },
    atmospheres: { status: 'unknown', reasons: ['Atmosphere is not declared.'] }, evidence: { status: 'unknown', reasons: ['Equipment support is not supplied.'] } }] };
  reviewed.context.molarMasses = [{ speciesId: 'product:mgo', compositionId: 'composition:mgo', formulaBasis: 'formula-unit',
    value: '0.040', unit: 'kg/mol', kind: 'user-assumption', provenance: { origin: 'user_input' }, references: ['fixture:molar-mass'],
    uncertainty: { status: 'not-quantified', reason: 'Synthetic review fixture.' } }];
  const spec = reviewed.scenario.targets[0].spec;
  spec.form = knownText('powder'); spec.grade = knownText('user-declared grade'); spec.minimumPurity = '0.90';
  spec.acceptedQuantity = { status: 'known', value: { value: 0.4, unit: 'mol', basis: 'user:target' } };
  const declarations = validateMgoProcessFlowDraft(reviewed).summary.declarations;
  const declared = new Map(declarations.map(item => [item.path, item.value]));
  assert.equal(declared.get('scenario.operations[0].recipe.steps[0].fractions.conversion.value'), '0.25');
  assert.equal(declared.get('scenario.operations[0].recipe.steps[0].fractions.conversion.basis'), 'test:user-assumption');
  assert.equal(declared.get('scenario.operations[0].recipe.states[0].purity.value'), '0.98');
  assert.ok([...declared].some(([key, value]) => key.endsWith('.molarMasses[0].value') && value === '0.040'));
  assert.ok([...declared].some(([key, value]) => key.endsWith('.spec.form.value') && value === 'powder'));
  assert.ok([...declared].some(([key, value]) => key.endsWith('.spec.acceptedQuantity.value.basis') && value === 'user:target'));
  assert.equal(declared.get('scenario.targets[0].spec.propertyConditions'), '(no declarations)');
  assert.equal(declared.get('scenario.targets[0].spec.dimensions'), '(none declared)');
  assert.ok([...declared].some(([key, value]) => key.endsWith('.atmospheres.reasons[0]') && value === 'Atmosphere is not declared.'));
});

test('input-only save uses actual ProjectStore CAS/readback, preserves route bytes, and is idempotent', async () => {
  const { session, store } = await makeProject('project:flow-save');
  const route = await sealMgoLiteratureRouteReference(hashText, mgoDolomiteRouteReferenceId);
  await session.appendAuthoredRecords(1, [route]);
  const legacyRouteBytes = JSON.stringify(session.document.authoredRecords[0]);
  const draft = makeDraft();
  const first = await saveMgoProcessFlowInput(savePort(session, route, draft));
  assert.equal(first.created, true);
  assert.equal(session.state.project.revision, 3);
  assert.equal(session.document.authoredRecords.length, 2);
  assert.equal(JSON.stringify(session.document.authoredRecords[0]), legacyRouteBytes);
  assert.equal(Object.hasOwn(first.record, 'result'), false);
  const reopened = await store.open('project:flow-save');
  const readback = await resolveMgoProcessFlowInputs(reopened.project.revisions.at(-1).document.authoredRecords,
    reopened.project.id, [route], hashText);
  assert.equal(readback.inputs.length, 1);
  assert.equal(readback.inputs[0].bindingSHA256, first.record.bindingSHA256);
  const second = await saveMgoProcessFlowInput(savePort(session, route, draft));
  assert.equal(second.created, false);
  assert.equal(session.state.project.revision, 3, 'an unchanged save confirms the same revision without appending');
  const conflict = makeDraft(); conflict.scenario.id = draft.scenario.id; conflict.scenario.stocks[0].offered.value = '2';
  await assert.rejects(saveMgoProcessFlowInput(savePort(session, route, conflict)), /different or invalid process-flow input/u);
  assert.equal(session.state.project.revision, 3);
  assert.deepEqual(session.document.authoredRecords.map(JSON.stringify), [legacyRouteBytes, JSON.stringify(first.record)]);
});

test('stale revision, wrong route digest, tampering, and project copies abstain without repairing saved bytes', async () => {
  const { session } = await makeProject('project:flow-source');
  const route = await sealMgoLiteratureRouteReference(hashText, mgoDolomiteRouteReferenceId);
  await session.appendAuthoredRecords(1, [route]);
  const first = await saveMgoProcessFlowInput(savePort(session, route, makeDraft()));
  const savedBytes = session.document.authoredRecords.map(JSON.stringify);
  await session.appendAuthoredRecords(3, [{ kind: 'advance-revision' }]);
  await assert.rejects(saveMgoProcessFlowInput(savePort(session, route, makeDraft('scenario.stale'), 3)), { code: 'VALIDATION_FAILED' });
  const wrongRoute = savePort(session, route, makeDraft('scenario.wrong-route'));
  wrongRoute.routeBindingSHA256 = 'f'.repeat(64);
  await assert.rejects(saveMgoProcessFlowInput(wrongRoute), /currently validated MgO documentary route/u);
  const tampered = JSON.parse(JSON.stringify(first.record)); tampered.scenario.stocks[0].offered.value = '9';
  const tamperedReadback = await resolveMgoProcessFlowInputs([tampered], session.state.project.id, [route], hashText);
  assert.equal(tamperedReadback.inputs.length, 0);
  assert.equal(tamperedReadback.issues.length, 1);

  const { session: copy } = await makeProject('project:flow-copy');
  await copy.appendAuthoredRecords(1, [route, first.record]);
  const copied = await resolveMgoProcessFlowInputs(copy.document.authoredRecords, copy.state.project.id, [route], hashText);
  assert.equal(copied.inputs.length, 0, 'project-bound copied input remains inert');
  assert.match(String(copied.issues[0].reason), /another project/u);
  assert.deepEqual(savedBytes, session.document.authoredRecords.slice(0, 2).map(JSON.stringify));
});

test('explicit assessment returns transient injected output only and withholds it after revision change', async () => {
  const { session } = await makeProject('project:flow-assess');
  const route = await sealMgoLiteratureRouteReference(hashText, mgoDolomiteRouteReferenceId);
  await session.appendAuthoredRecords(1, [route]);
  const saved = await saveMgoProcessFlowInput(savePort(session, route, makeDraft()));
  const before = session.document.authoredRecords.map(JSON.stringify);
  let assessorCalls = 0;
  const assessPort = (assess, revision = session.state.project.revision) => ({
    renderedProjectId: session.state.project.id, renderedProjectRevision: revision, inputId: saved.record.id,
    routeId: route.id, routeBindingSHA256: route.bindingSHA256, getState: () => session.state,
    getAuthoredRecords: () => session.document.authoredRecords, getRoutes: () => [route],
    hashText, ensureActive() {}, assess,
  });
  const result = await assessSavedMgoProcessFlowInput(assessPort(async (scenario, context) => {
    assessorCalls++; assert.equal(scenario.id, 'scenario:calcination'); assert.equal(context.equipment.status, 'unknown');
    return { checks: { output: { status: 'unknown', reasons: ['Test-only assessor port; no numerical calculation.'] } } };
  }));
  assert.equal(assessorCalls, 1, 'assessment occurs only when the helper is explicitly called');
  assert.equal(result.result.checks.output.status, 'unknown');
  assert.deepEqual(before, session.document.authoredRecords.map(JSON.stringify), 'transient result is not persisted');
  await assert.rejects(assessSavedMgoProcessFlowInput(assessPort(async () => {
    await session.appendAuthoredRecords(session.state.project.revision, [{ kind: 'concurrent-revision' }]);
    return { checks: { output: { status: 'pass', reasons: [] } } };
  })), /project changed while the process-flow assessment was running/u);
});
