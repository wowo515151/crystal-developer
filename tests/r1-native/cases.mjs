import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ArtifactStore, MemoryArtifactBackend } from '../../packages/artifacts/src/store.ts';
import { capabilityToken } from '../../packages/runner/src/bridge.ts';
import { RunController, defaultRunBudget } from '../../packages/runner/src/run-controller.ts';
import { runGuest } from '../../packages/runner/src/runtime-core.ts';
import { compileResearch } from '../../packages/compiler/src/research-policy.ts';
import { createR1NativeRun } from '../../apps/headless/src/r1-native.ts';
import { r1Contracts, r1Methods } from '../../apps/headless/src/r1-contracts.ts';
import { fixtureReaction, processContext } from '../process/fixtures.ts';
import { snapshotFlowContext } from '../../apps/headless/src/r1-state.ts';
import { sourceFixture, sha, copy } from './fixture.mjs';
import { failureEvidence, observationEvidence, statusFailure } from './evidence.mjs';
import { runDurableViewCases } from './view-cases.mjs';
import { WorkbenchAutomation } from '../../apps/headless/src/workbench-automation.ts';
import { SharedMaterialStudySession } from '../../apps/headless/src/shared-material-study-session.ts';
import { WorkbenchProjectSession } from '../../apps/headless/src/project-session.ts';
import { createOwnedProjectStore, ownedProjectSchemaPins } from '../../packages/projects/src/owned-project-contracts.ts';
import { MemoryProjectBackend } from '../../packages/projects/src/store.ts';
import { ceramicPack, openCeramicCatalogue } from '../fixtures/real-study-catalogue.mjs';

const reference = readFileSync('tests/contracts/r1-reference.ts', 'utf8');
const metadata = JSON.parse(readFileSync('tests/contracts/r1-reference.json', 'utf8'));
const methodNames = [...r1Methods];

export async function runR1NativeCases(environment, observe) {
  const { validators, ts, libraries, sdkDeclarations, createVM } = environment;
  const check = async (name, work) => {
    environment.onCaseStart?.(name);
    const details = await work();
    observe({ name, state: 'passed', ...(details === undefined ? {} : { details }) });
  };
  const checkpoint = name => environment.onCheckpoint?.(name);
  const fixture = await sourceFixture(environment);
  await check('evidence-failures-and-observations-never-copy-program-bodies', async () => {
    const marker = 'WITHHELD_PROGRAM_BODY_SENTINEL';
    const result = {
      state: 'failed', failure: { phase: 'running', code: 'VALIDATION_FAILED', message: marker },
      diagnostics: [{ message: marker }], artifacts: [],
      get compilation() { throw new Error('Compilation must not be read for evidence'); },
    };
    const projected = failureEvidence(statusFailure('Reference run did not succeed.', result));
    assert.equal(projected.code, 'VALIDATION_FAILED');
    assert.equal(projected.diagnosticCount, 1);
    const raw = new Error(marker);
    raw.stack = marker;
    assert.equal(JSON.stringify(failureEvidence(raw)).includes(marker), false);
    assert.equal(JSON.stringify(projected).includes(marker), false);
    const observation = observationEvidence({ name: 'safe-observation', state: 'passed',
      details: { artifactCount: 2, compilation: { emitted: { javascript: marker, sourceMap: marker } }, portable: marker } });
    assert.deepEqual(observation.details, { artifactCount: 2 });
    assert.equal(JSON.stringify(observation).includes(marker), false);
  });
  await check('readonly-native-context-snapshot-preserves-reaction-records-and-independence', async () => {
    const original = processContext(), records = original.reactionRecords;
    const facade = Object.freeze({
      size: records.size, get: records.get.bind(records), has: records.has.bind(records),
      entries: records.entries.bind(records), keys: records.keys.bind(records),
      values: records.values.bind(records), forEach: records.forEach.bind(records),
      [Symbol.iterator]: records[Symbol.iterator].bind(records),
    });
    const captured = snapshotFlowContext({ ...original, reactionRecords: facade });
    const id = 'reaction:process-fixture';
    assert.ok(captured.reactionRecords instanceof Map);
    assert.deepEqual(captured.reactionRecords.get(id), records.get(id));
    assert.notEqual(captured.reactionRecords.get(id), records.get(id));
    records.get(id).id = 'reaction:changed-after-snapshot';
    original.equipment.value[0].classId = 'equipment:changed-after-snapshot';
    assert.equal(captured.reactionRecords.get(id).id, id);
    assert.equal(captured.equipment.value[0].classId, 'fixture:equipment');
    let getterReads = 0;
    const unsafe = { get id() { getterReads++; return 'reaction:unsafe'; } };
    assert.throws(() => snapshotFlowContext({ ...original, reactionRecords: new Map([['unsafe', unsafe]]) }));
    assert.equal(getterReads, 0);
  });
  let ordinal = 0;
  const makeRun = (data = fixture, overrides = {}) => {
    const runId = 'run:r1-native:' + ++ordinal;
    const source = { documentId: 'document:reference', revision: 1, source: reference, hash: sha(reference) };
    const input = copy(data.input);
    const abort = new AbortController();
    let authorize = true, event = 0, call = 0;
    const store = overrides.store ?? new ArtifactStore({
      projectId: 'project:r1-native', backend: new MemoryArtifactBackend(), validators,
      authorizeSelection: () => authorize,
    });
    const native = createR1NativeRun({
      runId, source, input, budget: defaultRunBudget, store, signal: abort.signal,
      services: data.services,
      emitLog: payload => ({ runId, sequence: ++event, type: 'log', timestamp: new Date().toISOString(), payload }),
      ...overrides,
    });
    const token = capabilityToken(), broker = native.createBroker(token);
    const response = (name, args) => broker.dispatch({
      protocolVersion: 1, runId, requestId: 'request:' + ++call,
      method: name, arguments: args, capabilityToken: token,
    });
    const invoke = async (name, args) => {
      const result = await response(name, args);
      if (!result.ok) throw statusFailure('Native method did not succeed.', result, name);
      return result.value;
    };
    return { runId, source, input, abort, store, native, broker, token, response, invoke,
      deny: () => { authorize = false; } };
  };
  const start = async run => {
    const catalog = await run.invoke('catalog.open', ['tutorial-solid-state@1']);
    const scenario = await run.invoke('inputs.costScenario', ['baseline']);
    const found = await run.invoke('materials.search', [{
      catalog, properties: [{ id: 'zt', at: { temperatureK: 500 }, minimum: 0.5 }],
      evidencePolicy: 'tutorial-records', unknown: 'separate', limit: 100,
    }]);
    const paths = await run.invoke('synthesis.plan', [{
      catalog, targets: found.matches, scenario,
      product: { form: 'dense-polycrystalline-pellet', acceptedMassKg: 1 },
      limits: { maxSteps: 4, maxStates: 10000, maxRoutesPerTarget: 3 },
    }]);
    return { catalog, scenario, found, paths };
  };

  await check('native-and-agent-read-the-same-saved-source-study', async () => {
    const catalogue = await openCeramicCatalogue(), hash = async value => sha(value);
    const backend = new MemoryProjectBackend();
    const store = createOwnedProjectStore(backend, { hash, timestamp: () => '2026-12-19T00:00:00.000Z' });
    const inputs = {}, source = '';
    const document = { source: { documentId: 'doc:ceramic', revision: 1, source, hash: await hash(source) },
      input: { revision: 1, schemaId: 'urn:crystal:v1:JsonRecord', schemaVersion: '1', schemaHash: ownedProjectSchemaPins.JsonRecord,
        inputs, hash: await hash(JSON.stringify(inputs)) }, packs: [ceramicPack], priceOverrides: {}, authoredRecords: [], preferences: {} };
    const project = await WorkbenchProjectSession.open(store, 'project:ceramic', 'Ceramic study', document);
    const session = new SharedMaterialStudySession(project, async () => catalogue, hash, () => {});
    const saved = await session.saveSharedMaterialStudy({ phaseId: 'literature:ma14247674:phase:hp1-spinel',
      specimenId: 'literature:ma14247674:specimen:hp1', requestedConditions: { temperature: { value: 300, unit: 'K' } } }, project.state.project.revision);
    const request = { projectId: 'project:ceramic', expectedRevision: project.state.project.revision, bindingSHA256: saved.record.bindingSHA256 };
    const read = ({ projectId, expectedRevision, bindingSHA256 }) => session.readSharedMaterialStudy(projectId, expectedRevision, bindingSHA256);
    const native = makeRun(fixture, { readSharedMaterialStudy: (projectId, expectedRevision, bindingSHA256) => read({ projectId, expectedRevision, bindingSHA256 }) });
    const agent = new WorkbenchAutomation({ enabled: true, identity: { releaseId: 'test', sourceCommit: 'test', sdkVersion: 'test', runtimeVersion: 'test',
      compilerVersion: 'test', bindings: [], registry: r1Contracts.registry }, hash, readSharedMaterialStudy: read }, document.input);
    const before = await project.export();
    assert.deepEqual(await native.invoke('studies.read', [request]), saved.record);
    assert.deepEqual(await agent.dispatch('readSharedMaterialStudy', request), saved.record);
    for (const invalid of [{ ...request, projectId: 'project:other' }, { ...request, expectedRevision: request.expectedRevision - 1 },
      { ...request, bindingSHA256: '0'.repeat(64) }]) {
      assert.equal((await native.response('studies.read', [invalid])).ok, false);
      await assert.rejects(agent.dispatch('readSharedMaterialStudy', invalid));
    }
    const malformed = { ...request, unexpected: true };
    assert.equal((await native.response('studies.read', [malformed])).ok, false);
    await assert.rejects(agent.dispatch('readSharedMaterialStudy', malformed), { code: 'VALIDATION_FAILED' });
    assert.equal(await project.export(), before); assert.equal(await backend.get('project:ceramic'), before);
    await native.native.finish('succeeded');
  });

  await check('exact-original-reference-real-typescript-controller-quickjs-native-broker', async () => {
    assert.equal(sha(reference), metadata.scriptSha256);
    let native, store, cancelled = false;
    const controller = new RunController({
      validate: context => {
        store = new ArtifactStore({ projectId: 'project:r1-reference-controller', backend: new MemoryArtifactBackend(), validators, authorizeSelection: () => true });
        native = createR1NativeRun({ runId: context.run.runId, source: context.run.source,
          input: context.run.input, budget: context.run.budget, store, signal: context.signal,
          services: fixture.services, emitLog: payload => context.emit('log', payload) });
      },
      createCompiler: () => {
        let disposed = false, text = reference;
        return {
          mode: 'standalone', compilerVersion: ts.version,
          get disposed() { return disposed; }, getCompilerVersion: () => ts.version,
          setEditorSource: source => { text = source; }, getSource: () => text,
          compile: async snapshot => compileResearch(ts, { snapshot, libraries, sdkDeclarations }),
          dispose: () => { disposed = true; },
        };
      },
      createRuntime: context => ({
        async execute(request, options) {
          const token = capabilityToken(), broker = native.createBroker(token);
          const result = await runGuest(await createVM(), request, {
            now: () => performance.now(), yieldControl: () => new Promise(resolve => setTimeout(resolve, 0)),
            isCancelled: () => cancelled || context.signal.aborted,
            onPhase: options?.onPhase,
            bridge: { contracts: native.contracts, capabilityToken: token,
              send: (request, complete, signal) => {
                signal.addEventListener('abort', () => broker.cancel(request.requestId), { once: true });
                void broker.dispatch(request).then(complete);
              } },
          });
          broker.close();
          return result;
        },
        cancel() { cancelled = true; },
      }),
      finalize: async context => ({ artifacts: await native.finish(context.terminalState) }),
    });
    const source = { documentId: 'document:reference', revision: 1, source: reference, hash: sha(reference) };
    const handle = controller.submit({ runId: 'run:r1-reference', mode: 'headless', source,
      input: copy(fixture.input), budget: { ...defaultRunBudget, wallTimeMs: 60000 }, seed: 1 });
    const result = await handle.completion;
    checkpoint('reference-terminal-and-cleanup');
    if (result.state !== 'succeeded') throw statusFailure('Reference run did not succeed.', result);
    assert.equal(result.runtime.stats.disposed, true);
    assert.equal(result.cleanup.compilerDisposed, true);
    assert.equal(result.cleanup.nativeDrained, true);
    const table = result.artifacts.find(artifact => artifact.name === 'evaluations');
    assert.ok(table);
    const rows = store.read(await store.select(table.id), { offset: 0, limit: 100 }).rows;
    checkpoint('reference-exact-money');
    assert.equal(rows.length, 2);
    assert.deepEqual(rows.map(row => row.cost.perKgAccepted.value).sort(), ['35', '40']);
    checkpoint('reference-physical-zt-tolerance');
    assert.ok(rows.every(row => row.properties.zt.status === 'known'));
    const ztValues = rows.map(row => row.properties.zt.value).sort((a, b) => a - b);
    assert.ok(ztValues.every((value, index) => Math.abs(value - [0.81, 1][index]) <= 1e-12));
    assert.ok(rows.every(row => row.cost.proof.actualFlowEvaluations >= 2));
    const summary = result.artifacts.find(artifact => artifact.name === 'study-summary');
    const value = store.read(await store.select(summary.id), { offset: 0, limit: 1 }).rows[0].value;
    checkpoint('reference-frontier-and-unknown-counts');
    assert.equal(value.frontierCount, 1);
    assert.equal(value.unknownCount, 0);
    assert.ok(native.views().some(view => view.kind === 'scatter'));
    assert.ok(native.views().some(view => view.kind === 'routes'));
    const consulted = native.manifestData();
    checkpoint('reference-consulted-manifest');
    assert.equal(consulted.catalogues.length, 1);
    assert.deepEqual(consulted.scenarios[0].inputPath, ['costScenarios', 'baseline']);
    assert.equal(consulted.partial, false);
    await controller.dispose();
    return { sourceHash: source.hash, emittedHash: sha(result.compilation.emitted.javascript),
      nativeCosts: rows.map(row => row.cost.perKgAccepted.value), ZT: rows.map(row => row.properties.zt.value),
      frontierCount: value.frontierCount, bridgeCalls: result.runtime.bridge.issued,
      artifactCount: result.artifacts.length, consultedCatalogueHash: consulted.catalogues[0].ref.hash };
  });

  const run = makeRun(), setup = await start(run);
  const { catalog, scenario, found, paths } = setup;
  const evaluated = await run.invoke('cost.evaluate', [{ routes: paths.routes, scenario, missingInputs: 'separate' }]);
  const page = await run.invoke('results.page', [evaluated, { offset: 0, limit: 100 }]);
  const rows = page.rows;

  await check('all-R1-methods-have-real-native-handlers-and-concrete-row-pages', async () => {
    assert.equal(found.matches.count, 2);
    assert.equal(paths.routes.count, 2);
    assert.ok(rows.every(row => validators.validateEvaluationRow(row)));
    assert.ok(rows.every(row => row.flowChecks.balance.status === 'pass'));
    assert.ok(rows.every(row => row.checks.acceptedQuantity.status === 'pass'));
    assert.ok((await run.invoke('catalog.describe', [catalog])).manifest);
    for (const material of (await run.invoke('results.page', [found.matches, { offset: 0, limit: 2 }])).rows) {
      assert.equal((await run.invoke('materials.get', [{ catalog, id: material.specimenId }])).id, material.specimenId);
    }
    const selected = await run.invoke('properties.select', [{ catalog, subjects: found.matches,
      properties: [{ id: 'zt', at: { temperatureK: 500 } }], evidencePolicy: 'tutorial-records', unknown: 'separate', limit: 100 }]);
    assert.equal(selected.selected.count, 2);
    const recipe = await run.invoke('recipes.find', [{ catalog, targets: found.matches, evidencePolicy: 'tutorial-records', limit: 100 }]);
    assert.equal(recipe.matches.count, 2);
    const validation = await run.invoke('synthesis.validate', [{ routes: paths.routes, scenario }]);
    assert.equal(validation.valid.count, 2);
    const reaction = fixtureReaction();
    assert.equal((await run.invoke('chemistry.validateReaction', [{ reaction }])).status, 'nominal-exact');
    assert.equal((await run.invoke('chemistry.balance', [{ reaction }])).status, 'balanced');
    const ids = fixture.dataset.properties.filter(record => record.subject.id === 'specimen:synthetic:pellet-a' && record.propertyId !== 'zt').map(record => record.id);
    const derived = await run.invoke('properties.derive', [{ catalog, quantity: 'zt', inputIds: ids }]);
    assert.equal(derived.status, 'known');
    assert.equal(derived.record.provenance.origin, 'synthetic_fixture');
    assert.ok(Math.abs(derived.record.value.value.value - 1) < 1e-12);
    const scatter = await run.invoke('view.line', [{ id: 'line:r1', data: evaluated, x: 'cost.perKgAccepted', y: 'properties.zt' }]);
    assert.equal(scatter.renderStatus, 'pending');
    return { supportedMethodCount: methodNames.length, concreteRows: rows.length };
  });

  await check('property-selection-preserves-context-reasons-and-explicit-bounds', async () => {
    const hot = await run.invoke('properties.select', [{ catalog, subjects: found.matches,
      properties: [{ id: 'zt', at: { temperatureK: 600 } }], evidencePolicy: 'tutorial-records', unknown: 'separate', limit: 100 }]);
    assert.equal(hot.selected.count, 0);
    assert.equal(hot.unknown.count, 2);
    assert.ok(hot.diagnostics.some(item => item.code === 'PROPERTY_SELECTION_UNKNOWN'));
    const limited = await run.invoke('properties.select', [{ catalog, subjects: found.matches,
      properties: [{ id: 'zt', at: { temperatureK: 500 }, minimum: 0.9 }], evidencePolicy: 'tutorial-records', unknown: 'separate', limit: 100 }]);
    assert.equal(limited.selected.count, 1);
    assert.ok(limited.diagnostics.some(item => item.code === 'PROPERTY_OUTSIDE_BOUND'));
  });

  await check('actual-native-Pareto-and-weighted-score-without-first-row-preference', async () => {
    const ranking = await run.invoke('rank.pareto', [{ rows: evaluated, objectives: [
      { field: 'cost.perKgAccepted', direction: 'minimize' }, { field: 'properties.zt', direction: 'maximize' },
    ], unknown: 'separate' }]);
    const frontier = await run.invoke('results.page', [ranking.frontier, { offset: 0, limit: 10 }]);
    assert.equal(frontier.rows[0].cost.perKgAccepted.value, '35');
    assert.equal(ranking.dominated.count, 1);
    const score = await run.invoke('rank.score', [{ rows: evaluated, objectives: [
      { field: 'cost.perKgAccepted', direction: 'minimize', weight: '0.5', lower: '0', upper: '100', clipping: 'reject' },
      { field: 'properties.zt', direction: 'maximize', weight: '0.5', lower: '0', upper: '2', clipping: 'reject' },
    ], unknown: 'separate' }]);
    const scored = await run.invoke('results.page', [score.ranked, { offset: 0, limit: 10 }]);
    assert.equal(scored.rows.length, 2);
    assert.ok(scored.rows.every(row => row.score.status === 'known'));
    assert.ok(scored.rows.every(row => !rows.some(original => original.id === row.id)));
    const again = await run.invoke('rank.pareto', [{ rows: evaluated, objectives: [{ field: 'properties.zt', direction: 'maximize' }], unknown: 'separate' }]);
    assert.equal(again.frontier.count, 1);
  });

  await check('native-price-and-physical-sensitivity-recompute-source-and-proof', async () => {
    const stockId = fixture.dataset.recipes[0].costScenario.stockPrices[0].stockId;
    const price = await run.invoke('cost.sensitivity', [{ routes: paths.routes, scenario, mode: 'one-factor',
      variants: [{ id: 'scenario:r1-price', kind: 'price', stockId, field: 'replacement', value: '3' }], missingInputs: 'separate' }]);
    const actual = await run.invoke('results.page', [price.rows, { offset: 0, limit: 10 }]);
    assert.deepEqual(actual.rows.map(row => row.cost.perKgAccepted.value).sort(), ['47.5', '50']);
    assert.ok(actual.rows.every(row => row.cost.proof.actualFlowEvaluations >= 2));
    const named = await run.invoke('cost.sensitivity', [{ routes: paths.routes, scenario, mode: 'low-base-high', missingInputs: 'separate' }]);
    assert.equal(named.rows.count, 6);
    const firstRoute = fixture.dataset.recipes[0].binding.stableCostOperationId;
    const onlyA = await run.invoke('results.select', [{ data: paths.routes, fields: ['id'], filters: [{ field: 'id', operator: 'eq', value: rows[0].routeId }], unknown: 'separate', limit: 2 }]);
    assert.equal(onlyA.matches.rowType, 'generic');
    // A generic projection does not gain route-source authority.
    const rejected = await run.response('cost.evaluate', [{ routes: onlyA.matches, scenario, missingInputs: 'separate' }]);
    assert.equal(rejected.ok, false);
    assert.ok(firstRoute);
  });

  await check('physical-recovery-sensitivity-reruns-flow-and-does-not-transfer-ZT', async () => {
    const selected = await run.invoke('materials.search', [{ catalog,
      properties: [{ id: 'zt', at: { temperatureK: 500 }, minimum: 0.9 }],
      evidencePolicy: 'tutorial-records', unknown: 'separate', limit: 100 }]);
    const plan = await run.invoke('synthesis.plan', [{ catalog, targets: selected.matches, scenario,
      product: { form: 'dense-polycrystalline-pellet', acceptedMassKg: 1 },
      limits: { maxSteps: 4, maxStates: 20, maxRoutesPerTarget: 3 } }]);
    const variant = await run.invoke('cost.sensitivity', [{ routes: plan.routes, scenario,
      mode: 'one-factor', variants: [{ id: 'scenario:r1-recovery', kind: 'recovery',
        operationId: fixture.dataset.recipes[0].binding.stableCostOperationId, value: '0.5' }], missingInputs: 'separate' }]);
    const actual = await run.invoke('results.page', [variant.rows, { offset: 0, limit: 10 }]);
    assert.equal(actual.rows.length, 1);
    assert.equal(actual.rows[0].cost.batchCost.value, '50');
    assert.ok(actual.rows[0].cost.proof.actualFlowEvaluations >= 4);
    assert.equal(actual.rows[0].properties.zt.status, 'unknown');
    assert.equal(actual.rows[0].flowChecks.productQuality.status, 'unknown');
    const ranked = await run.invoke('rank.pareto', [{ rows: variant.rows,
      objectives: [{ field: 'cost.perKgAccepted', direction: 'minimize' }, { field: 'properties.zt', direction: 'maximize' }], unknown: 'separate' }]);
    assert.equal(ranked.frontier.count, 0);
    assert.equal(ranked.unknown.count, 1);
  });

  await check('bounded-projection-decimal-comparison-and-unknown-partition', async () => {
    const projected = await run.invoke('results.select', [{ data: evaluated, fields: ['id', 'cost.perKgAccepted'],
      filters: [{ field: 'cost.perKgAccepted', operator: 'lt', value: '36' }], unknown: 'separate', limit: 10 }]);
    const result = await run.invoke('results.page', [projected.matches, { offset: 0, limit: 10 }]);
    assert.equal(result.rows.length, 1);
    assert.equal(result.rows[0]['cost.perKgAccepted'].value, '35');
    const unknown = await run.invoke('results.select', [{ data: evaluated, fields: ['id'],
      filters: [{ field: 'structureId', operator: 'gt', value: 'not-known' }], unknown: 'separate', limit: 10 }]);
    assert.equal(unknown.unknown.count, 2);
    const bad = await run.response('results.select', [{ data: evaluated, fields: ['id'],
      filters: [{ field: 'cost.perKgAccepted', operator: 'eval', value: 'hostFunction()' }], unknown: 'separate', limit: 1 }]);
    assert.equal(bad.ok, false);
  });

  await check('ordinary-long-numeric-ID-strings-are-not-financial-values', async () => {
    const longId = '9'.repeat(160), nearbyId = '9'.repeat(159) + '8';
    const artifact = await run.invoke('output.table', [{ name: 'ordinary-long-ID', data: { rows: [{ id: longId }] } }]);
    const rebound = await run.invoke('results.openArtifact', [{ artifactId: artifact.id, expectedHash: artifact.hash, rowType: 'generic' }]);
    const equal = await run.invoke('results.select', [{ data: rebound, fields: ['id'], filters: [{ field: 'id', operator: 'eq', value: longId }], unknown: 'separate', limit: 1 }]);
    assert.equal(equal.matches.count, 1);
    const ordered = await run.invoke('results.select', [{ data: rebound, fields: ['id'], filters: [{ field: 'id', operator: 'gt', value: nearbyId }], unknown: 'separate', limit: 1 }]);
    assert.equal(ordered.matches.count, 1);
  });

  await check('derived-output-cannot-alias-any-existing-catalogue-record', async () => {
    const ids = fixture.dataset.properties.filter(record => record.subject.id === 'specimen:synthetic:pellet-a' && record.propertyId !== 'zt').map(record => record.id);
    for (const outputId of [fixture.dataset.phases[0].id, fixture.dataset.compositions[0].id, fixture.dataset.recipes[0].id, ids[0]]) {
      const result = await run.invoke('properties.derive', [{ catalog, quantity: 'zt', inputIds: ids, outputId }]);
      assert.equal(result.status, 'unknown');
      assert.ok(result.diagnostics.some(diagnostic => diagnostic.code === 'OUTPUT_ID_EXISTS'));
    }
  });

  await check('ordinary-id-runId-JSON-is-data-not-handle-authority', async () => {
    const value = { id: 'ordinary', runId: 'not-this-run', nested: { id: 'ordinary-2', runId: 'foreign' } };
    const event = await run.invoke('log', [{ level: 'info', message: 'ordinary ids', data: value }]);
    assert.deepEqual(event.payload.data, value);
    const artifact = await run.invoke('output.json', [{ name: 'ordinary-json', value }]);
    assert.deepEqual(run.store.read(await run.store.select(artifact.id), { offset: 0, limit: 1 }).rows[0].value, value);
  });

  const baseRequests = [
    ['materials.search', [{ catalog, evidencePolicy: 'tutorial-records', unknown: 'separate', limit: 100 }], ['catalog']],
    ['properties.select', [{ catalog, subjects: found.matches, properties: [{ id: 'zt' }], evidencePolicy: 'tutorial-records', unknown: 'separate', limit: 20 }], ['catalog', 'subjects']],
    ['properties.derive', [{ catalog, quantity: 'zt', inputIds: ['id:a', 'id:b', 'id:c'] }], ['catalog']],
    ['recipes.find', [{ catalog, targets: found.matches, evidencePolicy: 'tutorial-records', limit: 100 }], ['catalog', 'targets']],
    ['synthesis.plan', [{ catalog, targets: found.matches, scenario, product: { form: 'dense-polycrystalline-pellet', acceptedMassKg: 1 }, limits: { maxSteps: 4, maxStates: 20, maxRoutesPerTarget: 3 } }], ['catalog', 'targets', 'scenario']],
    ['synthesis.validate', [{ routes: paths.routes, scenario }], ['routes', 'scenario']],
    ['cost.evaluate', [{ routes: paths.routes, scenario, missingInputs: 'separate' }], ['routes', 'scenario']],
    ['cost.sensitivity', [{ routes: paths.routes, scenario, mode: 'low-base-high', missingInputs: 'separate' }], ['routes', 'scenario']],
    ['rank.pareto', [{ rows: evaluated, objectives: [{ field: 'properties.zt', direction: 'maximize' }], unknown: 'separate' }], ['rows']],
    ['rank.score', [{ rows: evaluated, objectives: [{ field: 'properties.zt', direction: 'maximize', weight: '1', lower: '0', upper: '2', clipping: 'reject' }], unknown: 'separate' }], ['rows']],
    ['results.select', [{ data: evaluated, fields: ['id'], filters: [], unknown: 'separate', limit: 2 }], ['data']],
    ['view.table', [{ id: 'view:bad-table', data: evaluated }], ['data']],
    ['view.scatter', [{ id: 'view:bad-scatter', data: evaluated, highlight: evaluated, x: 'cost.perKgAccepted', y: 'properties.zt' }], ['data', 'highlight']],
    ['view.line', [{ id: 'view:bad-line', data: evaluated, highlight: evaluated, x: 'cost.perKgAccepted', y: 'properties.zt' }], ['data', 'highlight']],
    ['output.table', [{ name: 'bad-owner', data: evaluated }], ['data']],
  ];
  for (const [name, argumentsValue, keys] of baseRequests) {
    await check('foreign-and-altered-reference-rejected-' + name, async () => {
      for (const key of keys) {
        const foreign = copy(argumentsValue); foreign[0][key].runId = 'run:foreign';
        const result = await run.response(name, foreign);
        assert.equal(result.ok, false); assert.equal(result.error.code, 'HANDLE_INVALID', name + '.' + key);
        const forged = copy(argumentsValue);
        if ('count' in forged[0][key]) forged[0][key].count++;
        else forged[0][key].hash = 'f'.repeat(64);
        const wrong = await run.response(name, forged);
        assert.equal(wrong.ok, false); assert.equal(wrong.error.code, 'HANDLE_INVALID', name + '.' + key);
      }
    });
  }

  await check('page-and-selected-record-IDs-cannot-cross-runs', async () => {
    const foreign = makeRun();
    for (const [name, args] of [
      ['results.page', [evaluated, { offset: 0, limit: 1 }]],
      ['view.routes', [{ id: 'foreign-route', routeId: rows[0].routeId }]],
      ['view.costs', [{ id: 'foreign-cost', evaluationId: rows[0].id }]],
    ]) {
      const result = await foreign.response(name, args);
      assert.equal(result.ok, false); assert.equal(result.error.code, 'HANDLE_INVALID');
    }
    await foreign.native.finish('succeeded');
  });

  await check('later-query-does-not-rebind-earlier-material-source', async () => {
    await run.invoke('materials.search', [{ catalog, properties: [{ id: 'zt', at: { temperatureK: 600 }, minimum: 0.5 }],
      evidencePolicy: 'tutorial-records', unknown: 'separate', limit: 100 }]);
    const valid = await run.invoke('synthesis.plan', [{ catalog, targets: found.matches, scenario,
      product: { form: 'dense-polycrystalline-pellet', acceptedMassKg: 1 }, limits: { maxSteps: 4, maxStates: 20, maxRoutesPerTarget: 3 } }]);
    assert.equal(valid.routes.count, 2);
  });

  await check('pellet-to-single-crystal-transfer-is-not-inferred', async () => {
    const result = await run.invoke('synthesis.plan', [{ catalog, targets: found.matches, scenario,
      product: { form: 'single-crystal', acceptedMassKg: 1 }, limits: { maxSteps: 4, maxStates: 20, maxRoutesPerTarget: 3 } }]);
    assert.equal(result.routes.count, 0);
    const outcomes = await run.invoke('results.page', [result.targets, { offset: 0, limit: 10 }]);
    assert.equal(outcomes.rows.length, 2);
    assert.ok(outcomes.rows.every(row => row.state === 'missing_data'));
  });

  await check('artifact-rebinding-pins-hash-rights-provenance-and-current-run', async () => {
    const artifact = await run.invoke('output.table', [{ name: 'immutable-evaluations', data: evaluated }]);
    const target = makeRun(fixture, { store: run.store });
    const rebound = await target.invoke('results.openArtifact', [{ artifactId: artifact.id, expectedHash: artifact.hash, rowType: 'evaluation' }]);
    assert.equal(rebound.runId, target.runId); assert.notEqual(rebound.id, evaluated.id);
    const actual = await target.invoke('results.page', [rebound, { offset: 0, limit: 10 }]);
    assert.deepEqual(actual.rows, rows);
    const wrong = await target.response('results.openArtifact', [{ artifactId: artifact.id, expectedHash: 'f'.repeat(64), rowType: 'evaluation' }]);
    assert.equal(wrong.ok, false);
    // A persisted DTO is readable data, not reissued private source eligibility.
    const cannotRank = await target.response('rank.pareto', [{ rows: rebound, objectives: [{ field: 'properties.zt', direction: 'maximize' }], unknown: 'separate' }]);
    assert.equal(cannotRank.ok, false); assert.equal(cannotRank.error.code, 'HANDLE_INVALID');
    run.deny();
    const denied = await target.response('results.openArtifact', [{ artifactId: artifact.id, expectedHash: artifact.hash, rowType: 'evaluation' }]);
    assert.equal(denied.ok, false); assert.equal(denied.error.code, 'HANDLE_INVALID');
    await target.native.finish('succeeded');
  });

  await check('captured-input-mutation-cannot-change-native-price', async () => {
    const raw = copy(fixture.input), isolated = makeRun(fixture, { input: raw });
    raw.inputs.costScenarios.baseline.stockPrices[0].replacement.value = '999';
    const graph = await start(isolated);
    const result = await isolated.invoke('cost.evaluate', [{ routes: graph.paths.routes, scenario: graph.scenario, missingInputs: 'separate' }]);
    const actual = await isolated.invoke('results.page', [result, { offset: 0, limit: 10 }]);
    assert.deepEqual(actual.rows.map(row => row.cost.perKgAccepted.value).sort(), ['35', '40']);
    await isolated.native.finish('succeeded');
  });

  await check('nearby-decimal-costs-still-use-exact-financial-comparison', async () => {
    const input = copy(fixture.input);
    input.inputs.costScenarios.baseline.stockPrices[0].replacement.value = '2.00000000000000000000000000000000000001';
    const precise = makeRun(fixture, { input }), graph = await start(precise);
    const values = await precise.invoke('cost.evaluate', [{ routes: graph.paths.routes, scenario: graph.scenario, missingInputs: 'separate' }]);
    const projected = await precise.invoke('results.select', [{ data: values, fields: ['id'], filters: [{ field: 'cost.perKgAccepted', operator: 'gt', value: '35' }], unknown: 'separate', limit: 10 }]);
    assert.equal(projected.matches.count, 2);
    await precise.native.finish('succeeded');
  });

  await check('missing-price-remains-partial-and-cannot-enter-financial-frontier', async () => {
    const input = copy(fixture.input);
    input.inputs.costScenarios.baseline.stockPrices[0].replacement = {
      status: 'unknown', reasons: ['No replacement quote supplied in this captured scenario'],
    };
    const partial = makeRun(fixture, { input }), graph = await start(partial);
    const values = await partial.invoke('cost.evaluate', [{ routes: graph.paths.routes, scenario: graph.scenario, missingInputs: 'separate' }]);
    const actual = await partial.invoke('results.page', [values, { offset: 0, limit: 10 }]);
    assert.ok(actual.rows.every(row => row.cost.completeness === 'partial_process'));
    assert.ok(actual.rows.every(row => row.cost.perKgAccepted.status === 'unknown'));
    assert.ok(actual.rows.every(row => row.cost.missing.length > 0));
    const ranked = await partial.invoke('rank.pareto', [{ rows: values, objectives: [{ field: 'cost.perKgAccepted', direction: 'minimize' }], unknown: 'separate' }]);
    assert.equal(ranked.frontier.count, 0);
    assert.equal(ranked.unknown.count, 2);
    await partial.native.finish('succeeded');
  });

  await check('oracle-index-and-expected-cost-data-never-drives-runtime-ranking', async () => {
    const poisoned = await sourceFixture(environment, dataset => {
      for (const recipe of dataset.recipes) {
        recipe.expected.costPerKgAccepted = '0'; recipe.expected.zt = '999';
        recipe.observed.costPerKgAccepted = '0'; recipe.observed.zt = 999;
      }
      for (const index of dataset.index) index.expectedParetoSpecimenIds = ['specimen:synthetic:pellet-b'];
    });
    const independent = makeRun(poisoned), graph = await start(independent);
    const costs = await independent.invoke('cost.evaluate', [{ routes: graph.paths.routes, scenario: graph.scenario, missingInputs: 'separate' }]);
    const ranked = await independent.invoke('rank.pareto', [{ rows: costs,
      objectives: [{ field: 'cost.perKgAccepted', direction: 'minimize' }, { field: 'properties.zt', direction: 'maximize' }], unknown: 'separate' }]);
    const frontier = await independent.invoke('results.page', [ranked.frontier, { offset: 0, limit: 10 }]);
    assert.equal(frontier.rows[0].cost.perKgAccepted.value, '35');
    assert.equal(frontier.rows[0].properties.zt.status, 'known');
    assert.ok(Math.abs(frontier.rows[0].properties.zt.value - 1) <= 1e-12);
    await independent.native.finish('succeeded');
  });

  await check('R2-stays-unavailable-and-closed-native-run-cannot-reopen', async () => {
    const future = await run.response('properties.predict', [{}]);
    assert.equal(future.ok, false); assert.equal(future.error.code, 'UNAVAILABLE');
    await run.native.finish('failed');
    assert.equal(run.native.manifestData().partial, true);
    assert.throws(() => run.native.createBroker(capabilityToken()), /closed/);
    assert.equal(r1Contracts.registry.methods.filter(method => method.availability === 'implemented').length, r1Methods.size);
  });
  await runDurableViewCases({ validators, fixture, makeRun, check, copy });
}
