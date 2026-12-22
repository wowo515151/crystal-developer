import assert from 'node:assert/strict';
import { ArtifactStore, MemoryArtifactBackend } from '../../packages/artifacts/src/store.ts';
import { capabilityToken } from '../../packages/runner/src/bridge.ts';
import { defaultRunBudget } from '../../packages/runner/src/run-controller.ts';
import { createR1NativeRun } from '../../apps/headless/src/r1-native.ts';
import { sourceFixture, sha } from './fixture.mjs';

// Explicitly declare a ceramic specimen in this fictional study. The source
// catalogue requires specimen and product forms to match exactly.
export async function checkProductPropertyPairing(environment) {
  const checkpoint = name => environment.checkpoint?.(name);
  const requestedConditions = {
    temperature: { value: 500, unit: 'K' }, direction: 'synthetic-isotropic-average', tensorConvention: 'scalar-isotropic',
    doping: 'synthetic-undoped', carrierType: 'synthetic-electrons', carrierConcentration: { value: 1e25, unit: '1/m3' },
    measurementMethod: 'synthetic:hand-transport', contribution: 'total', electricalBoundary: 'open-circuit',
  };
  checkpoint('FIXTURE');
  const fixture = await sourceFixture(environment, dataset => {
    const form = value => { if (value?.status === 'known' && value.value === 'dense-polycrystalline-pellet') value.value = 'ceramic-body'; };
    const recipe = item => {
      for (const state of item.states) if (item.outputs.includes(state.id)) {
        form(state.form);
        state.propertyConditions = structuredClone(requestedConditions);
      }
    };
    checkpoint('SPECIMENS');
    for (const specimen of dataset.specimens) {
      assert.equal(specimen.form, 'dense-polycrystalline-pellet');
      specimen.form = 'ceramic-body';
    }
    checkpoint('PROPERTIES');
    for (const property of dataset.properties) {
      assert.equal(property.conditions.form, 'dense-polycrystalline-pellet');
      property.conditions.form = 'ceramic-body';
    }
    checkpoint('RECIPES');
    for (const record of dataset.recipes) {
      assert.equal(record.kind, 'synthetic-reference-study');
      for (const target of record.request.targets) form(target.spec.form);
      for (const producer of record.catalogue.producers) recipe(producer.recipe);
      for (const operation of record.costFlow.operations) recipe(operation.recipe);
      for (const target of record.costFlow.targets) form(target.spec.form);
    }
  }, 'Actual first-party fictional ceramic-body property and cost source JSON');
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
    const found = await invoke('materials.search', [{ catalog, properties: [{ id: 'zt', at: { temperatureK: 500 } }],
      evidencePolicy: 'tutorial-records', unknown: 'separate', limit: 100 }]);
    for (const [conditions, expected] of [[requestedConditions, 'matched-declared-specimen'],
      [{ temperature: { value: 500, unit: 'K' } }, 'unavailable']]) {
      checkpoint('PLAN');
      const paths = await invoke('synthesis.plan', [{ catalog, targets: found.matches, scenario,
        product: { form: 'ceramic-body', acceptedMassKg: 1, conditions },
        limits: { maxSteps: 4, maxStates: 10000, maxRoutesPerTarget: 3 } }]);
      assert.equal(paths.routes.count, 2);
      checkpoint('COST');
      const evaluations = await invoke('cost.evaluate', [{ routes: paths.routes, scenario, missingInputs: 'separate' }]);
      const rows = (await invoke('results.page', [evaluations, { offset: 0, limit: 2 }])).rows;
      assert.equal(rows.length, 2);
      for (const row of rows) {
        checkpoint('VIEW');
        const view = await invoke('view.costs', [{ id: 'view:pairing', evaluationId: row.id }]);
        const descriptor = store.read(await store.select(view.backing.id), { offset: 0, limit: 1 }).rows[0].value;
        const context = descriptor.productCostContext;
        checkpoint('ASSERT');
        assert.equal(context.status, 'known');
        assert.equal(context.candidatePropertyPairing, expected);
        assert.equal(context.scientificAdmission, false);
        assert.ok(context.propertyEvidence.some(record => record.propertyId === 'zt' &&
          record.status === (expected === 'unavailable' ? 'unknown' : 'matched') && record.provenance.origin === 'synthetic_fixture'));
      }
    }
    return { matched: 2, missingContext: 2 };
  } finally { await native.finish('succeeded'); }
}
