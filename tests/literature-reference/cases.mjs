import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { readLiteratureReference } from '../../packages/data/src/literature-reference.ts';
import { assessPropertyApplicability } from '../../packages/core/src/properties.ts';
import { validateReaction } from '../../packages/core/src/reaction.ts';
import { validateProcessRecipe } from '../../packages/core/src/process.ts';
import { ArtifactStore, MemoryArtifactBackend } from '../../packages/artifacts/src/store.ts';
import { defaultRunBudget } from '../../packages/runner/src/run-controller.ts';
import { capabilityToken } from '../../packages/runner/src/bridge.ts';
import { createR1NativeRun } from '../../apps/headless/src/r1-native.ts';
import { EconomicsEngine } from '../../packages/economics/src/evaluate.ts';
const sha = text => createHash('sha256').update(text).digest('hex');
const copy = value => JSON.parse(JSON.stringify(value));

/** Unknown by construction; caller explicitly supplies currency/date assumptions. */
export function literatureScenario(reference, currency, priceDate) {
  return { id: 'scenario:' + reference.record.id, version: '1', label: 'base', currency, priceDate,
    location: { status: 'unknown', reasons: ['No manufacturing location quote supplied.'] }, acceptedTargetIds: [reference.targetId], inventoryValuation: 'replacement',
    stockPrices: [], categories: [], credits: [], fx: [], production: { scaleBasis: 'Explicit desired product only; no demonstrated production scale', annualOutput: null,
      annualUnit: 'kg_accepted/year', utilization: null, evidence: { kind: 'user-assumption', reference: 'scenario:literature-reference-request',
        rationale: 'Currency/date identify this deliberately unpriced scenario. They are not source-reported prices, quantities, yields or capacity.' } } };
}
export async function checkLiteratureReferenceCases(built, { validators, Fraction, Decimal }, observe) {
  const references = built.catalogue.referenceStudies(); assert.equal(references.length, 2);
  for (const [index, reference] of references.entries()) {
    const sourceLabel = ['HP1', 'HP2'][index]; assert.equal(reference.record.sourceLabel, sourceLabel);
    assert.equal(reference.record.sourceSnapshotSHA256, built.pin.source.sha256); assert.equal(reference.record.factsSHA256, built.pin.facts.sha256);
    assert.equal(reference.record.reported.sample.hotPressDwellSeconds, index === 0 ? 300 : 600);
    assert.equal(reference.record.reported.sample.reportedSpecimenMass.value, index === 0 ? '19.35' : '18.84');
    assert.equal(reference.record.reported.sample.reportedBulkDensity.value, index === 0 ? '3.52' : '3.46');
    assert.equal(reference.record.reported.sharedProcess.hotPress.appliedUniaxialPressure.value, 30);
    assert.equal(reference.record.reported.sharedProcess.hotPress.chamberPressure.value, 20);
    assert.equal(reference.recipe.steps[0].elapsedSeconds.status, 'unknown'); assert.equal(reference.recipe.steps[0].batchLoad.status, 'unknown');
    assert.equal(reference.desiredProduct.minimumPurity, '0'); assert.equal(reference.desiredProduct.acceptedQuantity.status, 'unknown');
    assert.ok(reference.summary.targetTemplate.declaration.includes('no lower-bound purity requirement'));
    for (const fraction of Object.values(reference.recipe.steps[0].fractions)) assert.equal(fraction.status, 'unknown');
    for (const state of reference.recipe.states) assert.equal(state.purity.status, 'unknown');
    assert.equal(reference.recipe.steps[0].equipment.capacity.status, 'unknown');
    assert.equal(reference.assessment.checks.phase.status, 'pass'); assert.equal(reference.assessment.checks.productQuality.status, 'unknown');
    assert.equal(reference.assessment.checks.capacity.status, 'unknown'); assert.equal(reference.assessment.checks.acceptedQuantity.status, 'unknown');
    const reaction = validateReaction(reference.reaction, built.contracts, built.createArithmetic()); assert.equal(reaction.status, 'nominal-exact');
    assert.ok(reaction.conservation.residuals.every(value => value === '0'));
    const wrongReaction = copy(reference.reaction); wrongReaction.products[0].coefficient = '2'; assert.equal(validateReaction(wrongReaction, built.contracts, built.createArithmetic()).status, 'not-conserved');
    const processContracts = { validateProvenance: built.contracts.validateProvenance,
      validateReaction: value => validateReaction(value, built.contracts, built.createArithmetic()) };
    assert.doesNotThrow(() => validateProcessRecipe(reference.recipe, processContracts));
    assert.deepEqual(reference.recipe.evidence.references, [built.dataset.source.id]);
    const unresolvedEvidence = copy(reference.recipe);
    unresolvedEvidence.evidence.references.push(reference.record.id);
    assert.throws(() => validateProcessRecipe(unresolvedEvidence, processContracts), error => error.code === 'VALIDATION_FAILED');
  }
  observe('reviewed-table-fields-two-pressures-and-nominal-reaction-independent-core', { references: 2, nominalBalancedReactions: 2, wrongCoefficientRefused: true,
    actualProcessRecipeValidated: 2, unresolvedEvidenceReferenceRefused: 2, quantityYieldPurityCapacityUnknown: true });
  for (const property of built.dataset.properties) {
    assert.equal(property.conditions.temperature, undefined); assert.equal(property.conditions.pressure, undefined); assert.equal(property.uncertainty.kind, 'unknown');
    const decision = assessPropertyApplicability(property, { subject: property.subject, propertyId: 'density', unit: property.unit, conditions: copy(property.conditions) }, built.contracts);
    assert.equal(decision.status, 'unknown'); assert.ok(decision.reasons.some(reason => reason.field === 'conditions.temperature')); assert.ok(decision.reasons.some(reason => reason.field === 'conditions.pressure'));
    assert.equal(property.provenance.origin, 'experimental'); assert.equal(property.provenance.phaseMatch, 'exact');
  }
  assert.ok(built.dataset.phases.every(phase => phase.structureIds.length === 0));
  assert.ok(built.dataset.specimens.every(specimen => specimen.id.startsWith('literature:') && specimen.phaseId.startsWith('literature:')));
  assert.notEqual(built.dataset.phases[0].id, built.dataset.phases[1].id);
  observe('source-owned-identities-density-conditions-and-discrepancy-not-promoted', { specimens: built.dataset.specimens.length, rawDensityRecords: built.dataset.properties.length, inventedAtomicStructures: 0, inheritedJarvisIdentities: 0 });
  for (const alter of [
    value => { value.phaseId = 'phase:jarvis-borrowed'; },
    value => { value.reported.sample.hotPressDwellSeconds = 3000; },
    value => { value.reported.sharedProcess.hotPress.chamberPressure.value = 30000000; },
    value => { value.sourceSnapshotSHA256 = '0'.repeat(64); },
    value => { value.plannerEligible = true; },
    value => { value.reported.unknowns = []; },
  ]) {
    const changed = copy(built.dataset.recipes[0]); alter(changed);
    assert.throws(() => readLiteratureReference(changed, built.pin, built.contracts, built.createArithmetic), error => error.code === 'DATA_CORRUPT');
  }
  observe('altered-facts-pressure-phase-source-and-authored-eligibility-refused', { refusedVariants: 6 });

  let ordinal = 0, event = 0;
  const runId = 'run:literature-native', sourceText = 'Explicit first-party native literature reference test; no guest execution in this native-only phase.';
  const scenarios = Object.fromEntries(references.map(reference => ['literature-' + reference.record.sourceLabel.toLowerCase(), literatureScenario(reference, 'CAD', '2026-12-01')]));
  const input = { revision: 1, schemaId: 'inputs:r1-cost-scenarios', schemaVersion: '1.0.0', schemaHash: sha('native-literature-fixture-schema'), inputs: { costScenarios: scenarios }, hash: sha(JSON.stringify({ costScenarios: scenarios })) };
  const store = new ArtifactStore({ projectId: 'project:literature-native', backend: new MemoryArtifactBackend(), validators, authorizeSelection: () => true });
  const native = createR1NativeRun({ runId, source: { documentId: 'document:literature-native', revision: 1, source: sourceText, hash: sha(sourceText) }, input,
    budget: defaultRunBudget, store, signal: new AbortController().signal,
    services: { ...built.services, contracts: built.contracts, createRational: built.createArithmetic, createMoney: built.createMoney,
      catalogues: built.registry,
      createEconomics: () => new EconomicsEngine(Decimal, Fraction, built.contracts) },
    emitLog: payload => ({ runId, sequence: ++event, type: 'log', timestamp: new Date().toISOString(), payload }) });
  // The actual CatalogueRegistry reloads the hash-bound proposal. No mock
  // scientific answer or DTO-authored capability is used.
  const token = capabilityToken(), broker = native.createBroker(token);
  async function invoke(method, arguments_) {
    const response = await broker.dispatch({ protocolVersion: 1, runId, requestId: 'request:literature:' + ++ordinal, method, arguments: arguments_, capabilityToken: token });
    assert.equal(response.ok, true); return response.value;
  }
  try {
    const catalog = await invoke('catalog.open', ['jarvis-curated@1']), description = await invoke('catalog.describe', [catalog]); assert.equal(description.literatureReferences.length, 2);
    for (const reference of references) {
      const found = await invoke('materials.search', [{ catalog, phaseIds: [reference.record.phaseId], subjectKinds: ['specimen'], evidencePolicy: 'reviewed-source', unknown: 'separate', limit: 10 }]);
      assert.equal(found.matches.count, 1); assert.equal(found.unknown.count, 0);
      const selected = await invoke('properties.select', [{ catalog, subjects: found.matches, properties: [{ id: 'density' }], evidencePolicy: 'reviewed-source', unknown: 'separate', limit: 10 }]);
      assert.equal(selected.selected.count, 0); assert.equal(selected.unknown.count, 1);
      const scenario = await invoke('inputs.costScenario', ['literature-' + reference.record.sourceLabel.toLowerCase()]);
      assert.equal(scenario.productSpecId, reference.desiredProduct.id);
      const request = { catalog, targets: found.matches, scenario, product: { form: 'ceramic-body', acceptedMassKg: 1 }, limits: { maxSteps: 4, maxStates: 8, maxRoutesPerTarget: 1 } };
      const planned = await invoke('synthesis.plan', [request]); assert.equal(planned.completion, 'partial'); assert.equal(planned.routes.count, 0);
      const outcome = await invoke('results.page', [planned.targets, { offset: 0, limit: 10 }]); assert.equal(outcome.rows.length, 1); assert.equal(outcome.rows[0].state, 'missing_data');
      assert.ok(outcome.rows[0].diagnostics.some(value => value.code === 'LITERATURE_REFERENCE_INCOMPLETE'));
      const evaluated = await invoke('cost.evaluate', [{ routes: planned.routes, scenario, missingInputs: 'separate' }]); assert.equal(evaluated.count, 0);
      const unsupported = await invoke('synthesis.plan', [{ ...request, product: { form: 'single-crystal', acceptedMassKg: 1 } }]);
      const unavailable = await invoke('results.page', [unsupported.targets, { offset: 0, limit: 10 }]); assert.equal(unavailable.rows[0].state, 'unsupported'); assert.equal(unsupported.routes.count, 0);
    }
    assert.equal(built.catalogue.studies().length, 0); assert.equal(built.catalogue.sourceRecipes().length, 6);
    const consulted = native.manifestData(); assert.equal(consulted.nativeComputations.routes, 0); assert.equal(consulted.nativeComputations.evaluations, 0);
    await native.finish('succeeded');
    observe('actual-generated-broker-reference-targets-partial-plans-empty-costs-and-unsupported-forms', { sourceSpecificTargets: references.length, realRoutes: 0, realEvaluations: 0, executableRealStudies: 0, retainedQuarantinedRecipes: 6 });
  } finally { broker.close(); }
  const pin = JSON.parse(readFileSync('literature-pipeline/adopted-pin.json', 'utf8')); assert.equal(pin.source.sha256, built.pin.source.sha256);
}
