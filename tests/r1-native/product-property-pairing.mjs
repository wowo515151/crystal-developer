import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { deriveZT } from '../../packages/core/src/derive.ts';
import { ArtifactStore, MemoryArtifactBackend } from '../../packages/artifacts/src/store.ts';
import { capabilityToken } from '../../packages/runner/src/bridge.ts';
import { defaultRunBudget } from '../../packages/runner/src/run-controller.ts';
import { createR1NativeRun } from '../../apps/headless/src/r1-native.ts';
import { sourceFixture, sha } from './fixture.mjs';

// Explicitly declare a ceramic specimen in this fictional study. The source
// catalogue requires specimen and product forms to match exactly.
export async function checkProductPropertyPairing(environment, product = 'ceramic') {
  assert.ok(product === 'ceramic' || product === 'film' || product === 'film-conflict');
  const conflict = product === 'film-conflict', film = product !== 'ceramic', formName = film ? 'thin-film' : 'ceramic-body';
  const dimension = { axis: 'thickness', range: { lower: { value: 2, unit: 'um', basis: 'film-thickness' },
    upper: { value: 2, unit: 'um', basis: 'film-thickness' } } };
  const checkpoint = name => environment.checkpoint?.(name);
  const requestedConditions = {
    temperature: { value: 500, unit: 'K' }, pressure: { value: 100000, unit: 'Pa' },
    ...(conflict ? { form: 'ceramic-body' } : {}),
  };
  checkpoint('FIXTURE');
  const fixture = await sourceFixture(environment, dataset => {
    const form = value => { if (value?.status === 'known' && value.value === 'dense-polycrystalline-pellet') value.value = formName; };
    const recipe = item => {
      for (const state of item.states) if (item.outputs.includes(state.id)) {
        form(state.form);
        state.propertyConditions = { ...structuredClone(requestedConditions), ...(film && !conflict ? { form: formName } : {}) };
        if (film) state.dimensions = { status: 'known', value: [structuredClone(dimension)] };
      }
      if (film) for (const step of item.steps) step.operation = 'growth';
    };
    checkpoint('SPECIMENS');
    for (const specimen of dataset.specimens) {
      assert.equal(specimen.form, 'dense-polycrystalline-pellet');
      specimen.form = formName;
    }
    checkpoint('PROPERTIES');
    const source = { id: 'firstparty:synthetic-' + formName + '-pairing',
      url: `https://github.com/wowo515151/crystal-developer/blob/${process.env.GITHUB_SHA}/tests/r1-native/product-property-pairing.mjs`,
      doi: null, originalRecord: 'fictional ' + formName + ' scenario transformation', snapshotVersion: process.env.GITHUB_SHA,
      snapshotHash: sha(readFileSync(new URL(import.meta.url))), license: 'MIT',
      retrievedAt: dataset.phases[0].provenance.sources[0].retrievedAt };
    const attach = record => record.provenance.sources.push(structuredClone(source));
    for (const phase of dataset.phases) attach(phase);
    for (const specimen of dataset.specimens) {
      attach(specimen);
      const records = dataset.properties.filter(property => property.subject.kind === 'specimen' && property.subject.id === specimen.id);
      const inputs = ['seebeck', 'electrical_conductivity', 'thermal_conductivity'].map(id => records.find(record => record.propertyId === id));
      const previous = records.find(record => record.propertyId === 'zt');
      assert.ok(inputs.every(Boolean) && previous);
      for (const input of inputs) {
        assert.equal(input.conditions.form, 'dense-polycrystalline-pellet');
        input.conditions.form = formName;
        attach(input);
      }
      const phase = dataset.phases.find(item => item.id === specimen.phaseId);
      const derived = deriveZT(...inputs, environment.validators, { phase, specimen, outputId: previous.id });
      assert.equal(derived.status, 'known');
      dataset.properties[dataset.properties.indexOf(previous)] = structuredClone(derived.record);
      // Independent declared fixture value, never a measured or derived density.
      const method = { id: 'synthetic:declared-density', version: '1' };
      dataset.properties.push({ id: previous.id.replace(/:zt$/, ':density'), subject: structuredClone(previous.subject),
        propertyId: 'density', unit: 'kg/m3', conditions: { ...structuredClone(requestedConditions), form: formName },
        method, value: { kind: 'scalar', value: { status: 'known', value: 3500 } },
        uncertainty: { kind: 'unknown', reasons: ['Synthetic fixture; no measured uncertainty.'] },
        provenance: { ...structuredClone(inputs[0].provenance), ...(film ? { review: 'reviewed_source' } : {}), sources: [structuredClone(source)],
          methodId: method.id, methodVersion: method.version, inputIds: [],
          limitations: ['Authored synthetic density for software pairing only; no measured specimen or physical prediction.'] },
        applicability: { requiredConditions: [], limitations: ['Exact synthetic specimen and declared conditions only.'] } });
    }
    checkpoint('RECIPES');
    for (const record of dataset.recipes) {
      assert.equal(record.kind, 'synthetic-reference-study');
      for (const target of record.request.targets) { form(target.spec.form); if (film) target.spec.dimensions = [structuredClone(dimension)]; }
      for (const producer of record.catalogue.producers) recipe(producer.recipe);
      for (const operation of record.costFlow.operations) recipe(operation.recipe);
      for (const target of record.costFlow.targets) { form(target.spec.form); if (film) target.spec.dimensions = [structuredClone(dimension)]; }
    }
  }, film ? 'Actual first-party fictional thin-film property and cost source JSON' : 'Actual first-party fictional ceramic-body property and cost source JSON');
  const source = '', abort = new AbortController();
  const store = new ArtifactStore({ projectId: 'project:product-pairing', backend: new MemoryArtifactBackend(),
    validators: environment.validators, authorizeSelection: () => true });
  const native = createR1NativeRun({ runId: 'run:product-pairing', source: { documentId: 'doc:pairing', revision: 1, source, hash: sha(source) },
    input: fixture.input, budget: defaultRunBudget, store, signal: abort.signal, services: fixture.services,
    emitLog: () => { throw Error('Unexpected log'); } });
  const token = capabilityToken(), broker = native.createBroker(token);
  let sequence = 0;
  const invoke = async (method, args) => {
    const result = await broker.dispatch({ protocolVersion: 1, runId: 'run:product-pairing', requestId: 'request:' + ++sequence,
      method, arguments: args, capabilityToken: token });
    assert.equal(result.ok, true, method);
    return result.value;
  };
  try {
    checkpoint('OPEN');
    const catalog = await invoke('catalog.open', ['tutorial-solid-state@1']);
    const scenario = await invoke('inputs.costScenario', ['baseline']);
    checkpoint('SEARCH');
    const found = await invoke('materials.search', [{ catalog, properties: [{ id: 'zt', at: { temperatureK: 500 } },
      { id: 'density', at: { temperatureK: 500 } }],
      evidencePolicy: 'tutorial-records', unknown: 'separate', limit: 100 }]);
    // The contradictory request is deliberately backed by a contradictory
    // synthetic process declaration, so the native view must reject the pairing.
    const cases = conflict ? [[requestedConditions, 'unavailable', true]] : [[requestedConditions, 'matched-declared-specimen', true],
      [{ temperature: { value: 500, unit: 'K' } }, 'unavailable', true],
      ...(film ? [[requestedConditions, 'unavailable', false]] : [])];
    for (const [conditions, expected, includeThickness] of cases) {
      checkpoint('PLAN');
      const paths = await invoke('synthesis.plan', [{ catalog, targets: found.matches, scenario,
        product: { form: formName, acceptedMassKg: 1, conditions, ...(film ? { dimensions: includeThickness ? [dimension] : [] } : {}) },
        limits: { maxSteps: 4, maxStates: 10000, maxRoutesPerTarget: 3 } }]);
      assert.equal(paths.routes.count, 2);
      checkpoint('COST');
      const evaluations = await invoke('cost.evaluate', [{ routes: paths.routes, scenario, missingInputs: 'separate' }]);
      const rows = (await invoke('results.page', [evaluations, { offset: 0, limit: 2 }])).rows;
      assert.equal(rows.length, 2);
      for (const row of rows) {
        checkpoint('VIEW');
        const view = await invoke('view.costs', [{ id: 'view:pairing', evaluationId: row.id }]);
        const descriptor = store.read(await store.select(view.descriptorArtifactId), { offset: 0, limit: 1 }).rows[0].value;
        const context = descriptor.productCostContext;
        checkpoint('STATUS');
        assert.equal(context.status, film && expected === 'unavailable' ? 'unknown' : 'known');
        if (film && expected !== 'unavailable') {
          assert.equal(context.basis.unit, 'CAD/m2');
          assert.equal(context.basis.basisEvidence.density.value, '3500');
          assert.equal(context.basis.basisEvidence.thickness.value, '0.000002');
          assert.ok(['0.245', '0.28'].includes(context.basis.value));
        }
        if (film && !includeThickness) assert.ok(context.reasons.includes('Independently supported thickness is missing'));
        if (conflict) assert.ok(context.reasons.includes('Independently supported density is missing'));
        checkpoint('PAIR');
        assert.equal(context.candidatePropertyPairing, expected);
        checkpoint('ADMISSION');
        assert.equal(context.scientificAdmission, false);
        checkpoint('EVIDENCE');
        if (film && expected === 'unavailable') assert.equal(context.basis.status, 'unknown');
        else assert.ok(context.propertyEvidence.some(record => record.propertyId === 'density' &&
          record.status === (expected === 'unavailable' ? 'unknown' : 'matched') && record.provenance.origin === 'synthetic_fixture'));
      }
    }
    // The process contract cannot represent the full transport context. It
    // must not turn the separately retained ZT record into a route match.
    checkpoint('UNSUPPORTED');
    const unsupported = await broker.dispatch({ protocolVersion: 1, runId: 'run:product-pairing', requestId: 'request:' + ++sequence,
      method: 'synthesis.plan', arguments: [{ catalog, targets: found.matches, scenario,
        product: { form: formName, acceptedMassKg: 1, conditions: { temperature: { value: 500, unit: 'K' },
          direction: 'synthetic-isotropic-average', tensorConvention: 'scalar-isotropic', doping: 'synthetic-undoped',
          carrierType: 'synthetic-electrons', carrierConcentration: { value: 1e25, unit: '1/m3' },
          measurementMethod: 'synthetic:hand-transport', contribution: 'total', electricalBoundary: 'open-circuit' } },
        limits: { maxSteps: 4, maxStates: 10000, maxRoutesPerTarget: 3 } }], capabilityToken: token });
    assert.ok(!unsupported.ok || unsupported.value.routes.count === 0);
    return { matched: conflict ? 0 : 2, missingContext: 2, unsupportedTransport: true };
  } finally { await native.finish('succeeded'); }
}
