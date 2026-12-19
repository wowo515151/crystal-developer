import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { WorkbenchProjectSession } from '../apps/headless/src/project-session.ts';
import { assessR1Product } from '../apps/headless/src/r1-process.ts';
import { assessSavedMgoProcessFlowInput, saveMgoProcessFlowInput } from '../apps/headless/src/mgo-process-flow-save.ts';
import { RationalArithmetic } from '../packages/core/src/rational.ts';
import { balanceReaction, validateReaction } from '../packages/core/src/reaction.ts';
import { evaluateMaterialFlow, speciesAmountBasis } from '../packages/core/src/material-flow.ts';
import { conditionalFractionBasis } from '../packages/core/src/process.ts';
import { createOwnedProjectStore, ownedProjectSchemaPins, ownedReactionContracts } from '../packages/projects/src/owned-project-contracts.ts';
import { MemoryProjectBackend } from '../packages/projects/src/store.ts';
import { canonicalPackJson } from '../packages/data/src/pack.ts';
import { resolveMgoProcessFlowInputs } from '../packages/data/src/mgo-process-flow-reference.ts';
import { mgoDolomiteRouteReferenceId, planMgoPhaseFormObservationAppend, resolveMgoLiteratureRouteReferences,
  resolveMgoPhaseFormObservations, sealMgoLiteratureRouteReference } from '../packages/data/src/mgo-process-reference.ts';

const hashText = async text => createHash('sha256').update(text, 'utf8').digest('hex');
const createRational = () => new RationalArithmetic();
const unknown = reason => ({ status: 'unknown', reasons: [reason] });
const provenance = () => ({
  origin: 'user_input', extraction: 'derived', review: 'unreviewed', phaseMatch: 'unresolved',
  sources: [], methodId: 'user:nominal-calcination', methodVersion: '1',
  inputIds: [], limitations: ['User-assumed formula-level bookkeeping only; no source performance or physical specimen is asserted.'],
});
const species = (speciesId, compositionId, formulaLabel, elements) => ({
  speciesId, composition: { id: compositionId, kind: 'composition', formulaLabel, basis: 'formula-unit',
    basisStatus: 'exact', elements: elements.map(([element, amount]) => ({ element, amount })), provenance: provenance() },
  state: { status: 'unknown', reason: 'Physical state is not asserted by this model.' }, charge: { status: 'known', value: '0' },
});
const feed = species('species:mgoh2', 'composition:mgoh2', 'Mg(OH)2', [['Mg', '1'], ['O', '2'], ['H', '2']]);
const oxide = species('species:mgo', 'composition:mgo', 'MgO', [['Mg', '1'], ['O', '1']]);
const water = species('species:h2o', 'composition:h2o', 'H2O', [['H', '2'], ['O', '1']]);
const state = (id, item) => ({
  id, speciesId: item.speciesId, identity: { status: 'known', value: { compositionId: item.composition.id } },
  form: unknown('No product form is asserted by the model.'), grade: unknown('No grade is supplied.'),
  dimensions: unknown('No dimensions are supplied.'), purity: unknown('No assay is supplied.'),
  propertyConditions: {}, evidence: unknown('No physical specimen is bound.'),
});

// Explicit user assumptions for a nominal formula-unit transition. No quantities or
// fractions are copied from either paper. The one-mol extent is a bookkeeping basis.
function draft() {
  const input = state('state:feed', feed), product = state('state:oxide', oxide), byproduct = state('state:water', water);
  const reaction = { id: 'reaction:nominal-mgoh2', basis: 'user:one-formula-reaction',
    reactants: [{ kind: 'material', species: feed, coefficient: '1' }],
    products: [{ kind: 'material', species: oxide, coefficient: '1' }, { kind: 'material', species: water, coefficient: '1' }],
    direction: 'forward', reverse: { status: 'not-authorized' }, phaseSpecificity: 'unresolved',
    conditions: { id: 'conditions:nominal', limitations: ['No temperature, atmosphere, or physical feasibility is inferred.'] },
    evidence: { references: ['user:nominal-calcination'], provenance: provenance() } };
  const recipe = { id: 'recipe:nominal', states: [input, product, byproduct], inputs: [input.id], outputs: [product.id, byproduct.id],
    evidence: unknown('No process performance evidence is supplied.'),
    steps: [{ id: 'step:nominal', operation: 'thermal-treatment', reactionId: reaction.id, reservoirSpeciesIds: [],
      inputs: [{ stateId: input.id, amount: unknown('Forward ledger supplies amounts.') }],
      outputs: [{ stateId: product.id, amount: unknown('Forward ledger supplies amounts.') }, { stateId: byproduct.id, amount: unknown('Forward ledger supplies amounts.') }],
      equipment: { classId: 'equipment:unknown', capacity: unknown('No capacity is supplied.') },
      batchLoad: unknown('No batch load is supplied.'), conditions: { atmosphere: unknown('No atmosphere is supplied.') },
      elapsedSeconds: unknown('No duration is supplied.'), activeLaborSeconds: unknown('No labor is supplied.'), resources: [],
      fractions: { conversion: unknown('No conversion is supplied.'), recovery: unknown('No recovery is supplied.'),
        acceptance: unknown('No acceptance is supplied.'), purity: unknown('No purity is supplied.') },
      compatibility: { status: 'unknown', evidence: unknown('No compatibility evidence is supplied.'), limitations: [] } }] };
  const operation = { id: 'operation:nominal', recipe, reaction,
    extent: { value: '1', unit: 'mol-reaction', basis: reaction.basis },
    feeds: [{ stateId: input.id, lotId: 'lot:feed', amount: { value: '1', unit: 'mol', basis: speciesAmountBasis(feed) } }],
    outputs: [{ stateId: product.id, lotId: 'lot:oxide', disposition: 'inventory' }, { stateId: byproduct.id, lotId: 'lot:water', disposition: 'byproduct' }],
    unknownLosses: [] };
  return { scenario: { id: 'scenario:nominal-mgo', stocks: [{ id: 'lot:feed', origin: 'purchase', species: feed, state: input,
    offered: { value: '1', unit: 'mol-active-equivalent', basis: speciesAmountBasis(feed) } }], operations: [operation],
    targets: [{ id: 'target:oxide', spec: { id: 'spec:oxide', target: { compositionId: oxide.composition.id, phaseMatchPolicy: 'composition_only' },
      form: unknown('No form is asserted.'), grade: unknown('No grade is asserted.'), dimensions: [], minimumPurity: '0',
      acceptedQuantity: unknown('No accepted amount is established.'), propertyConditions: {} },
      withdrawals: [{ lotId: 'lot:oxide', amount: { value: '1', unit: 'mol', basis: speciesAmountBasis(oxide) } }] }] },
    context: { equipment: unknown('No equipment is supplied.') } };
}

test('nominal MgO reaction conserves declared atoms and charge, and rejects a changed coefficient', () => {
  const reaction = draft().scenario.operations[0].reaction;
  // Independent formula count: Mg1, O2, H2 on each side; all three species have charge 0.
  const result = validateReaction(reaction, ownedReactionContracts, createRational());
  assert.equal(result.status, 'nominal-exact');
  assert.ok(result.conservation.chargeKnown && result.conservation.basisExact);
  assert.ok(result.conservation.residuals.every(value => value === '0'));
  const changed = structuredClone(reaction);
  changed.products[0].coefficient = '2';
  assert.equal(validateReaction(changed, ownedReactionContracts, createRational()).status, 'not-conserved');
});

test('reaction operation exhaustion is distinct from a completed balance', () => {
  const reaction = draft().scenario.operations[0].reaction;
  const limited = new RationalArithmetic(undefined, { maxOperations: 1 });
  const result = balanceReaction(reaction, ownedReactionContracts, limited);
  assert.equal(limited.operations, 1);
  assert.equal(result.status, 'unsupported');
  assert.deepEqual(result.diagnostics, [{ code: 'RESOURCE_LIMIT', message: 'Arithmetic operation budget exceeded' }]);
  assert.equal(result.record, undefined);
  assert.equal(balanceReaction(reaction, ownedReactionContracts, createRational()).status, 'balanced');
});

// Independent synthetic controls. These unity assumptions are NOT values from the
// source-bound MgO record below. They isolate each missing partition fraction.
function syntheticPartition(recovery, acceptance) {
  const model = draft(), operation = model.scenario.operations[0], step = operation.recipe.steps[0];
  const unity = role => ({ status: 'known', value: '1', basis: conditionalFractionBasis[role], evidence: {
    status: 'assumption', references: ['user:synthetic-partition-control'], provenance: provenance(),
    limitations: ['Synthetic control only; not source performance.'],
  } });
  step.fractions.conversion = unity('conversion');
  step.fractions.recovery = recovery === 'unknown' ? unknown('Synthetic recovery unknown.') : { ...unity('recovery'), value: recovery };
  step.fractions.acceptance = acceptance === 'unknown' ? unknown('Synthetic acceptance unknown.') : { ...unity('acceptance'), value: acceptance };
  model.scenario.stocks[0].state.purity = unity('purity');
  operation.recipe.states[0].purity = unity('purity');
  return evaluateMaterialFlow(model.scenario, ownedReactionContracts, createRational(), model.context);
}

test('synthetic coproduct partitions preserve unknowns without allocating nonunity fractions', () => {
  const value = (flow, id) => {
    const stream = flow.streams.find(stream => stream.id === id);
    assert.ok(stream, 'Expected stream ' + id);
    return stream.amount?.value ?? null;
  };
  const recoveryUnknown = syntheticPartition('unknown', '1');
  const acceptanceUnknown = syntheticPartition('1', 'unknown');
  for (const flow of [recoveryUnknown, acceptanceUnknown]) {
    assert.equal(value(flow, 'lot:oxide:formed'), '1');
    assert.equal(value(flow, 'lot:water:formed'), '1');
    for (const id of ['lot:oxide:inventory', 'lot:water:byproduct', 'lot:oxide:rejected', 'lot:water:rejected'])
      assert.equal(value(flow, id), null);
    assert.equal(flow.checks.productQuality.status, 'unknown');
    assert.ok(flow.checks.balance.reasons.some(reason => reason.code === 'FLOW_AMOUNT_UNKNOWN'));
  }
  for (const lot of ['lot:oxide', 'lot:water']) {
    assert.equal(value(recoveryUnknown, lot + ':lost'), null);
    assert.equal(value(acceptanceUnknown, lot + ':lost'), '0');
  }
  const unity = syntheticPartition('1', '1');
  assert.equal(value(unity, 'lot:oxide:inventory'), '1');
  assert.equal(value(unity, 'lot:water:byproduct'), '1');
  assert.equal(value(unity, 'lot:oxide:rejected'), '0');
  for (const nonunity of ['0', '0.5']) {
    for (const pair of [[nonunity, 'unknown'], ['unknown', nonunity]])
      assert.throws(() => syntheticPartition(...pair), error => error.code === 'UNSUPPORTED_CAPABILITY');
  }
});

test('synthetic declared MgO calcination masses close independently and reject a mismatched water mass', () => {
  // Fictional nominal kg/mol declarations for this test only, not paper values or
  // physical constants. One mol Mg(OH)2 gives one mol each MgO and H2O.
  // Independent reference: 0.060 = 0.040 + 0.020 kg; 0.040 + 0.019 - 0.060 = -0.001 kg.
  const model = draft(), operation = model.scenario.operations[0], step = operation.recipe.steps[0];
  const unity = role => ({ status: 'known', value: '1', basis: conditionalFractionBasis[role], evidence: {
    status: 'assumption', references: ['user:synthetic-mass-control'], provenance: provenance(),
    limitations: ['Synthetic nominal reference only; no measured performance is asserted.'],
  } });
  for (const role of ['conversion', 'recovery', 'acceptance']) step.fractions[role] = unity(role);
  model.scenario.stocks[0].state.purity = unity('purity');
  operation.recipe.states[0].purity = unity('purity');
  model.scenario.targets[0].spec.acceptedQuantity = { status: 'known', value: { value: 1, unit: 'mol', basis: speciesAmountBasis(oxide) } };
  model.context.molarMasses = [[feed, '0.06'], [oxide, '0.04'], [water, '0.02']].map(([item, value]) => ({
    speciesId: item.speciesId, compositionId: item.composition.id, formulaBasis: item.composition.basis,
    value, unit: 'kg/mol', kind: 'synthetic-nominal', provenance: provenance(), references: ['user:synthetic-mass-control'],
    uncertainty: { status: 'not-quantified', reason: 'Fictional nominal conformance values only.' },
  }));
  const run = () => evaluateMaterialFlow(model.scenario, ownedReactionContracts, createRational(), model.context);
  const result = run();
  const streamMass = id => {
    const stream = result.streams.find(item => item.id === id);
    assert.ok(stream, id);
    return stream.mass?.value;
  };
  assert.equal(result.checks.nominalMass.status, 'pass');
  assert.equal(result.massBalances[0].chargedKg, '3/50');
  assert.equal(result.massBalances[0].accountedKg, '3/50');
  assert.equal(result.massBalances[0].residualKg, '0');
  assert.equal(streamMass('lot:oxide:inventory'), '1/25');
  assert.equal(streamMass('lot:water:byproduct'), '1/50');
  model.context.molarMasses[2].value = '0.019';
  const changed = run();
  assert.equal(changed.checks.nominalMass.status, 'fail');
  assert.equal(changed.massBalances[0].chargedKg, '3/50');
  assert.equal(changed.massBalances[0].accountedKg, '59/1000');
  assert.equal(changed.massBalances[0].residualKg, '-1/1000');
});

test('reference-based nominal MgO calcination mass closes on matching formula units', async () => {
  // CIAAW abridged standard atomic weights, 2024 table (H/O/Mg).
  // Conventional nominal g/mol values use the abridged weights, not specimen masses.
  // Hand reference: Mg(OH)2 = 24.305 + 2(15.999 + 1.0080) = 58.319;
  // MgO = 40.304 and H2O = 18.015 g/mol. Isotopic variation is not propagated.
  const subset = '{"source":"CIAAW abridged standard atomic weights 2024","url":"https://ciaaw.org/abridged-atomic-weights.htm","H":"1.0080","O":"15.999","Mg":"24.305"}';
  const snapshotHash = 'adec67d98f3b1a1b165212d5d8d08008026f9e1f009cb38f17583efb43204112';
  assert.equal(await hashText(subset), snapshotHash); // local factual transcription, not a webpage hash
  const source = { id: 'ciaaw:abridged-atomic-weights:2024', url: 'https://ciaaw.org/abridged-atomic-weights.htm',
    originalRecord: 'H, O and Mg; abridged standard atomic weights 2024', snapshotVersion: '2024 table; local three-value transcription',
    snapshotHash, license: 'Published scientific facts; CIAAW site copyright, no open license asserted', retrievedAt: '2026-12-18T14:25:15Z' };
  const referenceProvenance = { origin: 'heuristic', extraction: 'derived', review: 'validated_schema', phaseMatch: 'composition_only',
    sources: [source], methodId: 'ciaaw:abridged-formula-mass', methodVersion: '1', inputIds: [],
    limitations: ['Nominal natural-composition formula masses from abridged atomic weights; not measured specimen masses.',
      'CIAAW lists H ±0.0002, O ±0.001 and Mg ±0.002; no propagated confidence or isotopic assay is claimed.'] };
  const model = draft(), operation = model.scenario.operations[0], step = operation.recipe.steps[0];
  const unity = role => ({ status: 'known', value: '1', basis: conditionalFractionBasis[role], evidence: {
    status: 'assumption', references: ['user:nominal-reference-control'], provenance: provenance(),
    limitations: ['Unity fractions are explicit test assumptions, not reported process performance.'],
  } });
  for (const role of ['conversion', 'recovery', 'acceptance']) step.fractions[role] = unity(role);
  model.scenario.stocks[0].state.purity = unity('purity');
  operation.recipe.states[0].purity = unity('purity');
  model.scenario.targets[0].spec.acceptedQuantity = { status: 'known', value: { value: 1, unit: 'mol', basis: speciesAmountBasis(oxide) } };
  model.context.molarMasses = [[feed, '0.058319'], [oxide, '0.040304'], [water, '0.018015']].map(([item, value]) => ({
    speciesId: item.speciesId, compositionId: item.composition.id, formulaBasis: item.composition.basis,
    value, unit: 'kg/mol', kind: 'source-nominal', provenance: referenceProvenance, references: [source.id],
    uncertainty: { status: 'not-quantified', reason: 'Abridged elemental uncertainties retained in provenance; no specimen-specific uncertainty.' },
  }));
  const result = evaluateMaterialFlow(model.scenario, ownedReactionContracts, createRational(), model.context);
  assert.equal(result.checks.nominalMass.status, 'pass');
  assert.equal(result.massBalances[0].chargedKg, '58319/1000000');
  assert.equal(result.massBalances[0].accountedKg, '58319/1000000');
  assert.equal(result.massBalances[0].residualKg, '0');
  for (const [id, expected] of [['lot:oxide:inventory', '2519/62500'], ['lot:water:byproduct', '3603/200000']]) {
    const stream = result.streams.find(item => item.id === id);
    assert.ok(stream, id);
    assert.equal(stream.mass?.value, expected);
  }
  assert.equal(result.checks.productQuality.status, 'unknown');
});

test('source-bound MgO input is assessed transiently with real native contracts and unknown performance', async () => {
  const source = '// native MgO assessment test';
  const initial = { source: { documentId: 'document:mgo-native', revision: 1, source, hash: await hashText(source) },
    input: { revision: 1, schemaId: 'urn:crystal:v1:JsonRecord', schemaVersion: '1', schemaHash: ownedProjectSchemaPins.JsonRecord,
      inputs: {}, hash: await hashText('{}') }, packs: [], priceOverrides: {}, authoredRecords: [], preferences: {} };
  const store = createOwnedProjectStore(new MemoryProjectBackend(), { hash: hashText, timestamp: () => '2026-12-18T14:00:00Z' });
  const session = await WorkbenchProjectSession.open(store, 'project:mgo-native', 'Native flow fixture', initial);
  const route = await sealMgoLiteratureRouteReference(hashText);
  await session.appendAuthoredRecords(1, [route]);
  const phasePlan = await planMgoPhaseFormObservationAppend(session.document.authoredRecords, session.state.project.id, route, hashText);
  await session.appendAuthoredRecords(2, [phasePlan.record]);
  const getRoutes = async () => (await resolveMgoLiteratureRouteReferences(session.document.authoredRecords, hashText)).routes;
  const routes = await getRoutes();
  const phaseReadback = await resolveMgoPhaseFormObservations(session.document.authoredRecords, session.state.project.id, routes, hashText);
  assert.equal(phaseReadback.observations[0].observation.phase.label, 'periclase');
  assert.equal(phaseReadback.observations[0].observation.admission.physicalSpecimenJoin, 'not-admitted');
  assert.equal(route.route.intermediateOutput.reportedYield, '63.3% based on MgO');
  assert.equal(route.route.oxideOutput.reportedCharge, '5 g Mg(OH)2');
  assert.equal(route.route.oxideOutput.recoveredMass, null);
  assert.equal(route.route.oxideOutput.acceptedMass, null);
  const ensureActive = () => assert.equal(session.state.project.id, 'project:mgo-native');
  const savePort = () => ({ renderedProjectId: session.state.project.id, renderedProjectRevision: session.state.project.revision,
    routeId: route.id, routeBindingSHA256: route.bindingSHA256, draft: draft(), getState: () => session.state,
    getAuthoredRecords: () => session.document.authoredRecords, getRoutes: () => routes,
    appendAuthoredRecords: (revision, additions) => session.appendAuthoredRecords(revision, additions),
    refreshReadback: async () => (await resolveMgoProcessFlowInputs(session.document.authoredRecords, session.state.project.id, await getRoutes(), hashText)).inputs,
    hashText, ensureActive });
  const saved = await saveMgoProcessFlowInput(savePort());
  assert.equal(saved.created, true);
  const duplicate = await saveMgoProcessFlowInput(savePort());
  assert.equal(duplicate.created, false);
  assert.equal(duplicate.record.bindingSHA256, saved.record.bindingSHA256);
  const revision = session.state.project.revision;
  const before = canonicalPackJson(session.document.authoredRecords);
  let calls = 0;
  const assessPort = overrides => ({ renderedProjectId: session.state.project.id, renderedProjectRevision: revision,
    inputId: saved.record.id, routeId: route.id, routeBindingSHA256: route.bindingSHA256,
    getState: () => session.state, getAuthoredRecords: () => session.document.authoredRecords, getRoutes: () => routes,
    hashText, ensureActive, assess(scenario, context) {
      calls++;
      const reactionRecords = new Map(scenario.operations.flatMap(operation => operation.reaction ? [[operation.reaction.id, operation.reaction]] : []));
      return assessR1Product(scenario, { ...context, reactionRecords }, { contracts: ownedReactionContracts, createRational });
    }, ...overrides });
  await assert.rejects(assessSavedMgoProcessFlowInput(assessPort({ renderedProjectRevision: 1 })));
  await assert.rejects(assessSavedMgoProcessFlowInput(assessPort({ routeBindingSHA256: '0'.repeat(64) })));
  await assert.rejects(assessSavedMgoProcessFlowInput(assessPort({ getRoutes: () => [] })));
  const tampered = structuredClone(saved.record);
  tampered.scenario.stocks[0].offered.value = '9';
  const invalid = await resolveMgoProcessFlowInputs([tampered], session.state.project.id, routes, hashText);
  assert.equal(invalid.inputs.length, 0);
  assert.equal(invalid.issues.length, 1);
  const copied = await resolveMgoProcessFlowInputs([saved.record], 'project:other', routes, hashText);
  assert.equal(copied.inputs.length, 0);
  assert.match(copied.issues[0].reason, /another project/);
  assert.equal(calls, 0);
  const assessed = await assessSavedMgoProcessFlowInput(assessPort());
  assert.equal(calls, 1);
  assert.equal(assessed.result.checks.acceptedQuantity.status, 'unknown');
  assert.equal(assessed.result.checks.productQuality.status, 'unknown');
  assert.equal(assessed.result.flow.targets[0].acceptedMass, null);
  assert.equal(assessed.result.flow.massBalances[0].residualKg, null);
  assert.equal(assessed.result.flow.checks.nominalMass.status, 'unknown');
  assert.equal(assessed.result.flow.checks.financialCompleteness.status, 'unknown');
  assert.equal(canonicalPackJson(session.document.authoredRecords), before);
  assert.equal(session.state.project.revision, revision);
  assert.equal(Object.hasOwn(saved.record, 'result'), false);
  const reopened = await WorkbenchProjectSession.open(store, 'project:mgo-native', 'Unused', initial);
  assert.equal(canonicalPackJson(reopened.document.authoredRecords), before);
  assert.equal((await resolveMgoProcessFlowInputs(reopened.document.authoredRecords, reopened.state.project.id, routes, hashText)).inputs.length, 1);
  const dolomite = await sealMgoLiteratureRouteReference(hashText, mgoDolomiteRouteReferenceId);
  assert.equal(dolomite.route.oxideOutput.recoveryRate.value, '97.2');
  assert.equal(dolomite.route.oxideOutput.recoveryRate.numerator, 'm2: MgO mass in synthesized powder');
  assert.equal(dolomite.route.oxideOutput.recoveryRate.denominator, 'm1: MgO mass in dolomite ore');
  assert.equal(dolomite.route.oxideOutput.absoluteRecoveredMass, null);
});
