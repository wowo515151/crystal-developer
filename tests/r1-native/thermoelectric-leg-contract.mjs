import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { deriveZT } from '../../packages/core/src/derive.ts';
import { ArtifactStore, MemoryArtifactBackend } from '../../packages/artifacts/src/store.ts';
import { capabilityToken } from '../../packages/runner/src/bridge.ts';
import { defaultRunBudget } from '../../packages/runner/src/run-controller.ts';
import { createR1NativeRun } from '../../apps/headless/src/r1-native.ts';
import { sourceFixture, sha } from './fixture.mjs';

// A fictional ceramic body with explicit leg intent. The two native producers
// retain separate recipes and a real intermediate lot. No count is scaled.
export async function createThermoelectricLegFixture(environment) {
  const conditions = { temperature: { value: 500, unit: 'K' }, pressure: { value: 100000, unit: 'Pa' } };
  const checkpoint = name => environment.checkpoint?.(name);
  checkpoint('FIXTURE');
  return sourceFixture(environment, dataset => {
    const source = { id: 'firstparty:synthetic-ceramic-leg-lineage',
      url: `https://github.com/wowo515151/crystal-developer/blob/${process.env.GITHUB_SHA}/tests/r1-native/thermoelectric-leg-contract.mjs`,
      doi: null, originalRecord: 'Authored fictional ceramic-leg lineage and accepted batch',
      snapshotVersion: process.env.GITHUB_SHA, snapshotHash: sha(readFileSync(new URL(import.meta.url))),
      license: 'MIT', retrievedAt: dataset.phases[0].provenance.sources[0].retrievedAt };
    const attach = record => record.provenance.sources.push(structuredClone(source));
    for (const phase of dataset.phases) attach(phase);
    for (const specimen of dataset.specimens) {
      assert.equal(specimen.form, 'dense-polycrystalline-pellet');
      specimen.form = 'ceramic-body';
      const study = dataset.recipes.find(item => item.specimenId === specimen.id);
      assert.ok(study);
      const originalId = study.binding.allowedProducerIds[0];
      const producer = study.catalogue.producers.find(item => item.id === originalId);
      assert.ok(producer);
      const cutId = 'cut-' + originalId, cutRecipeId = 'recipe:' + cutId;
      specimen.processingHistoryIds.push(cutRecipeId);
      specimen.provenance.review = 'reviewed_source';
      specimen.conditions.productIntent = 'thermoelectric-leg';
      specimen.conditions.acceptedProductBatch = { schemaVersion: 1, kind: 'processed-thermoelectric-leg',
        targetId: 'target:synthetic:pellet', specimenId: specimen.id, phaseId: specimen.phaseId,
        processingHistoryIds: structuredClone(specimen.processingHistoryIds), conditions: structuredClone(conditions),
        acceptedMassKg: '1', pieceCount: '4', sourceId: source.id };
      attach(specimen);
      const records = dataset.properties.filter(p => p.subject.kind === 'specimen' && p.subject.id === specimen.id);
      const inputs = ['seebeck', 'electrical_conductivity', 'thermal_conductivity'].map(id => records.find(p => p.propertyId === id));
      const previous = records.find(p => p.propertyId === 'zt');
      assert.ok(inputs.every(Boolean) && previous);
      for (const input of inputs) { input.conditions.form = 'ceramic-body'; attach(input); }
      const phase = dataset.phases.find(p => p.id === specimen.phaseId);
      const derived = deriveZT(...inputs, environment.validators, { phase, specimen, outputId: previous.id });
      assert.equal(derived.status, 'known');
      dataset.properties[dataset.properties.indexOf(previous)] = structuredClone(derived.record);

      const recipe = producer.recipe, output = recipe.states.find(s => s.id === recipe.outputs[0]);
      assert.ok(output);
      output.form = { status: 'known', value: 'ceramic-body' };
      output.propertyConditions = structuredClone(conditions);
      output.dimensions = { status: 'known', value: [{ axis: 'length', range: {
        lower: { value: 0.01, unit: 'm', basis: 'length' }, upper: { value: 0.01, unit: 'm', basis: 'length' } } }] };
      const final = structuredClone(output);
      final.id += ':cut';
      final.dimensions.value[0].range.lower.value = 0.001;
      final.dimensions.value[0].range.upper.value = 0.001;
      const step = structuredClone(recipe.steps[0]);
      step.id += ':cut'; step.operation = 'cutting';
      step.inputs[0].stateId = output.id; step.outputs[0].stateId = final.id;
      // Native flow recomputes the charged basis using the recipe identity.
      // Give the separate cutting equipment its own matching capacity basis.
      const originalClass = step.equipment.classId, cutClass = 'equipment:' + cutId;
      const machine = study.context.equipment.value.find(item => item.classId === originalClass);
      assert.ok(machine && step.equipment.capacity.status === 'known' && step.batchLoad.status === 'known');
      step.equipment.classId = cutClass;
      step.equipment.capacity.value.lower.basis = 'charged:' + cutRecipeId;
      step.equipment.capacity.value.upper.basis = 'charged:' + cutRecipeId;
      step.batchLoad.value.basis = 'charged:' + cutRecipeId;
      study.context.equipment.value.push({ ...structuredClone(machine), classId: cutClass,
        capacity: structuredClone(step.equipment.capacity) });
      for (const fraction of Object.values(step.fractions)) if (fraction.status === 'known') fraction.value = '1';
      step.elapsedSeconds = { status: 'known', value: 0 };
      step.activeLaborSeconds = { status: 'known', value: 0 };
      const cutRecipe = { ...structuredClone(recipe), id: cutRecipeId, states: [structuredClone(output), final],
        inputs: [output.id], outputs: [final.id], steps: [step] };
      study.catalogue.producers.push({ id: cutId, recipe: cutRecipe, unknownLosses: [] });
      study.catalogue.scope.allowedProducerIds.push(cutId);
      study.recipeId = cutRecipeId;
      study.binding.processingHistoryIds = structuredClone(specimen.processingHistoryIds);
      study.binding.allowedProducerIds.push(cutId);
      const flow = study.costFlow, first = flow.operations[0], withdrawal = flow.targets[0].withdrawals[0];
      // The catalogue checks the declared study target against the specimen,
      // independently of the caller's later product request.
      for (const target of [study.request.targets[0], flow.targets[0]]) {
        target.spec.form = { status: 'known', value: 'ceramic-body' };
        target.spec.propertyConditions = structuredClone(conditions);
      }
      first.recipe = structuredClone(recipe);
      const cutOpId = 'synthetic-op:' + cutId, lotId = 'synthetic-lot:' + cutId;
      const cut = { id: cutOpId, recipe: structuredClone(cutRecipe),
        extent: { value: withdrawal.amount.value, unit: 'mol-reaction', basis: 'processing:' + cutRecipeId },
        feeds: [{ stateId: output.id, lotId: withdrawal.lotId, amount: structuredClone(withdrawal.amount) }],
        outputs: [{ stateId: final.id, lotId, disposition: 'inventory' }], unknownLosses: [] };
      flow.operations.push(cut); withdrawal.lotId = lotId; study.binding.stableCostOperationId = cutOpId;
    }
    // The two studies share one baseline scenario. Add explicit zero-cost
    // cutting rates and operating models to that scenario for both routes.
    for (const study of dataset.recipes) {
      const scenario = study.costScenario;
      for (const other of dataset.recipes) {
        const id = 'synthetic-op:cut-' + other.binding.allowedProducerIds[0];
        for (const category of scenario.categories) if (category.status === 'rates' && ['equipment', 'labor'].includes(category.category)) {
          const rate = structuredClone(category.rates[0]);
          const zero = scenario.categories.find(c => c.category === 'labor').rates[0].quote;
          rate.id = 'rate:' + category.category + ':' + id; rate.operationId = id;
          rate.quote = structuredClone(zero); category.rates.push(rate);
        }
        const model = structuredClone(scenario.operatingModels[0]); model.operationId = id;
        scenario.operatingModels.push(model);
      }
    }
  }, 'Actual first-party fictional ceramic thermoelectric-leg lineage source JSON');
}

export async function checkThermoelectricLegContract(environment) {
  const conditions = { temperature: { value: 500, unit: 'K' }, pressure: { value: 100000, unit: 'Pa' } };
  const checkpoint = name => environment.checkpoint?.(name);
  const fixture = await createThermoelectricLegFixture(environment);
  const source = '', signal = new AbortController().signal;
  const store = new ArtifactStore({ projectId: 'project:leg-contract', backend: new MemoryArtifactBackend(),
    validators: environment.validators, authorizeSelection: () => true });
  const native = createR1NativeRun({ runId: 'run:leg-contract', source: { documentId: 'doc:leg', revision: 1, source, hash: sha(source) },
    input: fixture.input, budget: defaultRunBudget, store, signal, services: fixture.services,
    emitLog: () => { throw Error('Unexpected log'); } });
  const token = capabilityToken(), broker = native.createBroker(token);
  let sequence = 0;
  const dispatch = (method, args) => broker.dispatch({ protocolVersion: 1, runId: 'run:leg-contract',
    requestId: 'request:' + ++sequence, method, arguments: args, capabilityToken: token });
  const invoke = async (method, args) => {
    const result = await dispatch(method, args);
    if (!result.ok) {
      const allowed = ['VALIDATION_FAILED', 'HANDLE_INVALID', 'UNSUPPORTED', 'INTERNAL_ERROR', 'SCIENTIFIC_INVALID', 'DATA_INCOMPLETE', 'RESOURCE_LIMIT', 'UNAVAILABLE'];
      const methods = { 'catalog.open': 'OPEN', 'inputs.costScenario': 'SCENARIO', 'materials.search': 'SEARCH',
        'synthesis.plan': 'PLAN', 'synthesis.planThermoelectricLeg': 'LEG', 'cost.evaluate': 'COST',
        'results.page': 'PAGE', 'view.costs': 'VIEW' };
      const schemas = ['BridgeRequest', 'BridgeResponse', 'SynthesisPlanThermoelectricLegArguments', 'RouteSearchResult'];
      const schema = schemas.find(name => result.error?.message === 'Capability payload does not match ' + name + '.');
      checkpoint(schema ? 'D_WIRE_' + schema : 'BROKER_' + (methods[method] ?? 'OTHER') + '_' + (allowed.includes(result.error?.code) ? result.error.code : 'OTHER'));
    }
    assert.equal(result.ok, true, method); return result.value;
  };
  try {
    checkpoint('OPEN');
    const catalog = await invoke('catalog.open', ['tutorial-solid-state@1']);
    const scenario = await invoke('inputs.costScenario', ['baseline']);
    const found = await invoke('materials.search', [{ catalog, properties: [{ id: 'zt', at: { temperatureK: 500 } }],
      evidencePolicy: 'tutorial-records', unknown: 'separate', limit: 100 }]);
    const request = { catalog, targets: found.matches, scenario,
      product: { form: 'ceramic-body', intent: 'thermoelectric-leg', acceptedMassKg: 1, conditions },
      limits: { maxSteps: 4, maxStates: 10000, maxRoutesPerTarget: 3 } };
    checkpoint('WIRE');
    assert.equal(environment.validators.validateSynthesisPlanThermoelectricLegArguments([request]), true);
    assert.equal(environment.validators.validateSynthesisPlanArguments([request]), false);
    checkpoint('REJECT');
    for (const product of [
      { ...request.product, intent: undefined },
      { ...request.product, intent: 'generic-leg' },
      { ...request.product, form: 'thin-film' },
    ]) {
      const bad = structuredClone(request); bad.product = product; if (product.intent === undefined) delete bad.product.intent;
      assert.equal(environment.validators.validateSynthesisPlanThermoelectricLegArguments([bad]), false);
      assert.equal((await dispatch('synthesis.planThermoelectricLeg', [bad])).ok, false);
    }
    const inspect = async (method, product, allowUnmatched = false) => {
      checkpoint('PLAN');
      const routes = await invoke(method, [{ ...request, product }]);
      checkpoint('ROUTES_' + (routes.routes.count <= 2 ? routes.routes.count : 'OTHER'));
      if (routes.routes.count === 0) {
        const outcomes = (await invoke('results.page', [routes.targets, { offset: 0, limit: 2 }])).rows;
        const diagnostics = outcomes.flatMap(row => row.diagnostics);
        const codes = new Set(diagnostics.map(d => d.code));
        if (allowUnmatched) {
          assert.equal(outcomes.length, 2);
          assert.ok(codes.has('FORWARD_UNKNOWN') || codes.has('FORWARD_REJECTED') || codes.has('NO_MATCHING_STATE_IN_SCOPE'));
          return [];
        }
        const forward = diagnostics.find(d => d.code === 'FORWARD_REJECTED');
        if (forward) {
          const fields = ['balance', 'charge', 'nominalMass', 'dependency', 'inventory', 'phase', 'process', 'productQuality'];
          const field = fields.find(field => forward.message.endsWith(': ' + field));
          checkpoint('D_FORWARD_' + (field?.toUpperCase() ?? 'OTHER'));
        } else if (codes.has('FORWARD_UNKNOWN')) checkpoint('D_FORWARD_UNKNOWN');
        else {
        const known = ['THERMOELECTRIC_INTENT_UNBOUND', 'SPECIMEN_PRODUCT_MISMATCH', 'HISTORY_BINDING_REJECTED',
          'RECIPE_BINDING_MISSING', 'NO_MATCHING_STATE_IN_SCOPE', 'REQUIRED_AND_INPUT_UNSUPPLIED', 'YIELD_OR_LOSS_UNKNOWN',
          'FORWARD_REJECTED', 'FORWARD_UNKNOWN', 'TARGET_BASIS_OR_MASS_MISSING', 'PROFILE_UNSUPPORTED',
          'PUBLIC_NATIVE_LIMIT', 'DEPTH_LIMIT', 'RESOURCE_LIMIT'];
        checkpoint('D_' + (known.find(code => codes.has(code)) ?? 'OTHER'));
        }
      }
      assert.equal(routes.routes.count, 2);
      checkpoint('COST');
      const evaluations = await invoke('cost.evaluate', [{ routes: routes.routes, scenario, missingInputs: 'separate' }]);
      const rows = (await invoke('results.page', [evaluations, { offset: 0, limit: 2 }])).rows;
      assert.equal(rows.length, 2);
      return Promise.all(rows.map(async row => {
        checkpoint('VIEW');
        const view = await invoke('view.costs', [{ id: 'view:leg', evaluationId: row.id }]);
        return store.read(await store.select(view.descriptorArtifactId), { offset: 0, limit: 1 }).rows[0].value.productCostContext;
      }));
    };
    const positive = await inspect('synthesis.planThermoelectricLeg', request.product);
    checkpoint('LEG_ASSERT');
    for (const result of positive) {
      assert.equal(result.profile, 'processed-thermoelectric-leg'); assert.equal(result.status, 'known');
      assert.equal(result.basis.unit, 'CAD/piece'); assert.equal(result.basis.basisEvidence.count.value, '4');
      assert.equal(result.routeOperationIds.length, 2); assert.equal(result.scientificAdmission, false);
      assert.ok(['8.75', '10'].includes(result.basis.value));
    }
    checkpoint('SCALED');
    const scaled = await inspect('synthesis.planThermoelectricLeg', { ...request.product, acceptedMassKg: 2 });
    checkpoint('LEG_ASSERT');
    for (const result of scaled) { assert.equal(result.status, 'unknown'); assert.ok(result.reasons.includes('Explicit accepted-piece quantity is missing')); }
    const { intent, ...generic } = request.product;
    checkpoint('LEGACY');
    const legacy = await inspect('synthesis.plan', generic);
    checkpoint('LEG_ASSERT');
    for (const result of legacy) { assert.equal(result.profile, 'densified-ceramic-mass'); assert.equal(result.basis.unit, 'CAD/kg'); }
    const incompatible = { ...request.product, conditions: { ...conditions, carrierType: 'unmatched-carrier',
      direction: 'unmatched-direction', tensorConvention: 'fictional-declared-frame', electricalBoundary: 'open-circuit' } };
    checkpoint('INCOMPATIBLE');
    const uncertain = await inspect('synthesis.planThermoelectricLeg', incompatible, true);
    checkpoint('LEG_ASSERT');
    for (const result of uncertain) assert.equal(result.status, 'unknown');
    return { positive: 2, noScaledCount: 2, legacy: 2, incompatible: 2, unsupported: 3 };
  } finally { await native.finish('succeeded'); }
}
