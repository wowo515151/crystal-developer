import assert from 'node:assert/strict';

const copy = value => JSON.parse(JSON.stringify(value));
const known = value => ({ status: 'known', value });
export const syntheticTransportProvenance = (base, source) => ({ ...copy(base), ...(source ? { sources: [copy(source)] } : {}), extraction: 'direct_record', phaseMatch: 'exact',
  methodId: 'synthetic:hand-transport', methodVersion: '1', limitations: ['Entirely synthetic hand values; not measured or predicted alumina performance.'] });
export const syntheticStudyInputs = Object.freeze([
  { suffix: 'a', seebeck: 200, sigma: 100000, kappa: 2, zt: '1', recovery: '0.8', processCAD: '10', equipmentCADPerSecond: '1', expectedCAD: '35', chargedMol: '25/2' },
  { suffix: 'b', seebeck: 180, sigma: 100000, kappa: 2, zt: '0.81', recovery: '1', processCAD: '20', equipmentCADPerSecond: '2', expectedCAD: '40', chargedMol: '10' },
]);

export async function buildSyntheticStudy(api) {
  let checkpoint = 'species';
  try {
  const material = await import('../tests/material-flow/fixtures.ts');
  const planner = await import('../tests/planner/fixtures.ts');
  const economic = await import('../tests/economics/fixtures.ts');
  const { buildProducerIndex } = await import('../packages/planner/src/index.ts');
  const { planRoutes } = await import('../packages/planner/src/search.ts');
  const { speciesAmountBasis } = await import('../packages/core/src/material-flow.ts');
  const { EconomicsEngine } = await import('../packages/economics/src/evaluate.ts');
  const { default: Decimal } = await import('decimal.js');
  const { default: Fraction } = await import('fraction.js');
  const { deriveZT } = await import('../packages/core/src/derive.ts');
  const { readFileSync } = await import('node:fs');
  const species = copy(material.species('synthetic:alumina', { Al: '2', O: '3' }));
  species.phaseId = 'phase:synthetic:alumina';
  species.composition.formulaLabel = 'Al2O3 (synthetic nominal fixture)';
  const source = { id: 'firstparty:synthetic-pellet-values',
    url: `https://github.com/wowo515151/crystal-developer/blob/${process.env.GITHUB_SHA}/data-pipeline/synthetic-study.mjs`, doi: null,
    originalRecord: 'syntheticStudyInputs:hand-declared-500K-pellet-values', snapshotVersion: process.env.GITHUB_SHA,
    snapshotHash: api.digest(readFileSync(new URL('./synthetic-study.mjs', import.meta.url))), license: 'MIT', retrievedAt: new Date().toISOString() };
  const provenance = syntheticTransportProvenance(species.composition.provenance, source);
  const phase = { id: species.phaseId, kind: 'phase', compositionId: species.composition.id,
    formulaLabel: 'Al2O3', label: 'Synthetic alumina identity for a fictional pellet study', structureIds: [], provenance: copy(provenance) };
  const evidence = copy(material.evidence);
  const inputStock = copy(material.stock(species, '100')); inputStock.state.grade = known('synthetic-powder');
  checkpoint = 'process';
  const producers = syntheticStudyInputs.map(values => {
    const producer = copy(planner.producer('densify-' + values.suffix, [{ species, coefficient: '1' }], [{ species, coefficient: '1' }]));
    delete producer.reaction;
    const step = producer.recipe.steps[0]; delete step.reactionId; step.operation = 'densification';
    step.fractions.recovery = material.fraction(values.recovery, 'recovery');
    step.elapsedSeconds = known(10); step.activeLaborSeconds = known(2);
    const before = producer.recipe.states.find(state => state.id === producer.recipe.inputs[0]);
    const after = producer.recipe.states.find(state => state.id === producer.recipe.outputs[0]);
    before.grade = known('synthetic-powder');
    after.grade = known('synthetic-reference-grade'); after.form = known('dense-polycrystalline-pellet');
    after.propertyConditions = { temperature: { value: 500, unit: 'K' } };
    step.compatibility.limitations = ['Synthetic nominal supported-model densification, not experimental evidence or an operating procedure.'];
    return producer;
  });
  const catalogue = planner.catalogue([species], producers, [inputStock]);
  const equipment = producers.map(producer => ({ classId: producer.recipe.steps[0].equipment.classId,
    capacity: copy(producer.recipe.steps[0].equipment.capacity), atmospheres: known(['synthetic']), evidence }));
  const context = { equipment: known(equipment), reactionRecords: new Map(), molarMasses: [material.molarMass(species, '0.1')] };
  checkpoint = 'scenario';
  const baseline = economic.costScenario(); baseline.id = 'cost-scenario:synthetic:baseline'; baseline.version = '1';
  baseline.acceptedTargetIds = ['target:synthetic:pellet']; baseline.label = 'base';
  baseline.production.scaleBasis = 'Synthetic accepted dense pellet,1kg,declared massmodel0.1kg/mol';
  baseline.stockPrices = [{ stockId: inputStock.id, speciesId: species.speciesId, compositionId: species.composition.id,
    formulaBasis: species.composition.basis, grade: 'synthetic-powder', unit: 'mol', quantityBasis: speciesAmountBasis(species),
    replacement: economic.quote('2'), purchase: economic.quote('2'), historical: economic.quote('2'), packageSize: '1', minimumOrder: '1',
    unusedPolicy: 'carry-recoverable', unusedRationale: 'Explicit synthetic unused powder carried at replacement value; no real quote or credit.' }];
  baseline.categories = baseline.categories.map(category => category.category === 'equipment' ? { category: 'equipment', status: 'rates',
    rates: syntheticStudyInputs.map(values => ({ id: 'rate:synthetic:densify-' + values.suffix, operationId: 'synthetic-op:densify-' + values.suffix,
      scope: 'selected-operation', quote: economic.quote(values.equipmentCADPerSecond), driver: { kind: 'elapsed-seconds' }, includes: [] })) }
    : category.category === 'labor' ? { category: 'labor', status: 'rates', rates: syntheticStudyInputs.map(values => ({
      id: 'rate:synthetic:labor-' + values.suffix, operationId: 'synthetic-op:densify-' + values.suffix,
      scope: 'selected-operation', quote: economic.quote('0'), driver: { kind: 'active-labor-seconds' }, includes: [] })) }
    : { category: category.category, status: 'not-applicable', evidence: copy(economic.userEvidence) });
  baseline.operatingModels = syntheticStudyInputs.map(values => ({ operationId: 'synthetic-op:densify-' + values.suffix,
    elapsed: 'fixed-per-batch', labor: 'linear-with-extent', resources: [], evidence: copy(economic.userEvidence) }));
  const specimens = [], properties = [], recipes = [], observations = [], scenarioHashes = new Set();
  for (const values of syntheticStudyInputs) {
    const suffix = values.suffix, specimenId = 'specimen:synthetic:pellet-' + suffix;
    const specimen = { id: specimenId, kind: 'specimen', phaseId: phase.id, form: 'dense-polycrystalline-pellet',
      processingHistoryIds: ['recipe:densify-' + suffix], conditions: { grade: 'synthetic-reference-grade', temperatureK: 500,
        state: 'solid', transportModel: 'synthetic-fixture' }, provenance: copy(provenance) };
    api.validateSpecimen(specimen, api.validators); specimens.push(specimen);
    checkpoint = 'transport';
    const conditions = { temperature: { value: 500, unit: 'K' }, direction: 'synthetic-isotropic-average', tensorConvention: 'scalar-isotropic',
      doping: 'synthetic-undoped', carrierType: 'synthetic-electrons', carrierConcentration: { value: 1e25, unit: '1/m3' },
      form: 'dense-polycrystalline-pellet', measurementMethod: provenance.methodId };
    const makeProperty = (id, propertyId, value, unit, extra = {}) => ({ id: `property:synthetic:${suffix}:${id}`, subject: { kind: 'specimen', id: specimenId },
      propertyId, unit, conditions: { ...copy(conditions), ...extra }, method: { id: provenance.methodId, version: '1' },
      value: { kind: 'scalar', value: known(value) }, uncertainty: { kind: 'unknown', reasons: ['Declared synthetic values; no empirical uncertainty calibration.'] },
      provenance: copy(provenance), applicability: { requiredConditions: [], limitations: ['Applies only to the exact synthetic specimen and its declared grade/history.'] } });
    const seebeck = makeProperty('S', 'seebeck', values.seebeck, 'uV/K');
    const sigma = makeProperty('sigma', 'electrical_conductivity', values.sigma, 'S/m');
    const kappa = makeProperty('kappa', 'thermal_conductivity', values.kappa, 'W/(m*K)', { contribution: 'total', electricalBoundary: 'open-circuit' });
    [seebeck, sigma, kappa].forEach(record => api.validatePropertyRecord(record, api.validators));
    // Final deriveZT result signature is coordinated with the owning native properties module.
    const derived = deriveZT(seebeck, sigma, kappa, api.validators, { phase, specimen, outputId: 'property:synthetic:' + suffix + ':zt' });
    if (derived.status !== 'known') {
      const error = new Error('SYNTHETIC_DERIVATION_UNKNOWN'); error.code = 'DERIVATION_UNKNOWN';
      error.reasonCodes = [...new Set(derived.reasons.map(reason => reason.code))].filter(code => /^[A-Z][A-Z0-9_]{0,63}$/.test(code)).slice(0, 16);
      throw error;
    }
    assert.ok(derived.record); api.validatePropertyRecord(derived.record, api.validators);
    assert.ok(Math.abs(derived.record.value.value.value - Number(values.zt)) < 1e-12);
    properties.push(seebeck, sigma, kappa, derived.record);
    const request = copy(planner.request(species)); request.id = 'request:synthetic:pellet-' + suffix;
    const target = request.targets[0]; target.id = 'target:synthetic:pellet'; target.spec.id = 'spec:synthetic:pellet-' + suffix;
    target.spec.form = known('dense-polycrystalline-pellet'); target.spec.grade = known('synthetic-reference-grade');
    target.spec.acceptedQuantity = known({ value: 1, unit: 'kg', basis: speciesAmountBasis(species) });
    target.spec.propertyConditions = { temperature: { value: 500, unit: 'K' } };
    let tick = 0;
    checkpoint = 'index';
    const boundCatalogue = copy(catalogue); boundCatalogue.scope.id = 'scope:synthetic:pellet-' + suffix;
    boundCatalogue.scope.allowedProducerIds = ['densify-' + suffix];
    const producerIndex = buildProducerIndex(boundCatalogue, api.validators, api.arithmetic, context);
    checkpoint = 'search';
    const planned = await planRoutes(producerIndex, request, { context, createArithmetic: api.arithmetic,
      digest: async text => api.digest(text), now: () => tick++, yieldControl: async () => {} });
    assert.equal(planned.outcomes[0].state, 'found'); assert.equal(planned.outcomes[0].routes.length, 1);
    const route = planned.outcomes[0].routes[0]; assert.deepEqual(route.producerIds, ['densify-' + suffix]);
    checkpoint = 'flow';
    assert.equal(route.forward.targets[0].acceptedMass.value, '1');
    const costs = copy(baseline), costFlow = copy(route.scenario);
    assert.equal(costFlow.operations.length, 1); costFlow.operations[0].id = 'synthetic-op:densify-' + suffix;
    checkpoint = 'cost';
    const result = await new EconomicsEngine(Decimal, Fraction, api.validators).evaluate(costs, costFlow, context);
    scenarioHashes.add(result.scenarioHash);
    assert.equal(result.costPerKgAccepted.status, 'known'); assert.equal(result.costPerKgAccepted.value, values.expectedCAD);
    assert.equal(result.acceptedMassKg.value, '1');
    recipes.push({ id: 'synthetic:reference:pellet-' + suffix, kind: 'synthetic-reference-study', content: 'synthetic',
      specimenId, phaseId: phase.id, grade: 'synthetic-reference-grade', catalogue: boundCatalogue, request,
      context: { ...context, reactionRecords: [] }, recipeId: 'recipe:densify-' + suffix, costScenario: costs, costFlow,
      binding: { outputSpecimenId: specimenId, processingHistoryIds: specimen.processingHistoryIds, allowedProducerIds: ['densify-' + suffix],
        stableCostOperationId: 'synthetic-op:densify-' + suffix, rule: 'Exact first-party specimen/history/producer binding; no property transfer by grade/form equality.' },
      expected: { acceptedMassKg: '1', chargedMol: values.chargedMol, costPerKgAccepted: values.expectedCAD, currency: 'CAD', zt: values.zt },
      observed: { producerIds: route.producerIds, costPerKgAccepted: result.costPerKgAccepted.value, zt: derived.record.value.value.value },
      limitations: ['Fictional synthetic alumina pellet benchmark. No empirical performance, real cost, chemical discovery or manufacturing recipe.'] });
    observations.push({ specimenId, expectedCostCADPerKgAccepted: values.expectedCAD, expectedZT: values.zt, nativeCostAndDerivation: 'passed' });
  }
  assert.equal(scenarioHashes.size, 1, 'one immutable baseline scenario must bind both comparisons');
  api.validateIdentityRecords({ compositionIds: [species.composition.id], phases: [phase], structures: [], specimens }, api.validators);
  return { compositions: [species.composition], phases: [phase], specimens, properties, recipes,
    index: [{ id: 'index:synthetic:reference-study', schema: 1, kind: 'synthetic-reference-coverage', content: 'synthetic',
      publicCatalogueAlias: 'tutorial-solid-state@1', costScenarioAlias: 'baseline', observations,
      expectedParetoSpecimenIds: ['specimen:synthetic:pellet-a'], nativeSpecimenRanking: 'pending-CD043-profile',
      limitations: ['A35CAD/kg,ZT1 dominates B40CAD/kg,ZT0.81 under these declared synthetic contexts; native specimen ranking integration is a later gate.'] }] };
  } catch (error) {
    const safe = new Error('SYNTHETIC_REFERENCE_REJECTED');
    safe.code = ['DATA_CORRUPT', 'RESOURCE_LIMIT', 'VALIDATION_FAILED', 'UNSUPPORTED_CAPABILITY', 'UNSUPPORTED', 'ERR_ASSERTION'].includes(error?.code) ? error.code : 'SYNTHETIC_REFERENCE_REJECTED';
    safe.checkpoint = checkpoint;
    safe.nativeName = ['CompositionError', 'ProcessError', 'PropertyError', 'EconomicsError', 'PackError', 'AssertionError'].includes(error?.name) ? error.name : 'Error';
    if (Array.isArray(error?.reasonCodes)) safe.reasonCodes = error.reasonCodes.filter(code => typeof code === 'string' && /^[A-Z][A-Z0-9_]{0,63}$/.test(code)).slice(0, 16);
    const frame = String(error?.stack ?? '').match(/packages\/(?:core|economics|planner|ranking)\/src\/[A-Za-z0-9_.-]+\.ts:[0-9]+:[0-9]+/);
    if (frame) safe.nativeLocation = frame[0];
    throw safe;
  }
}
