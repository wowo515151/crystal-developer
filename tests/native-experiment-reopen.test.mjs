import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createContext, runInContext } from 'node:vm';
import { generateNativeContracts } from '../scripts/generate-contracts-native.mjs';

const root = path.resolve(fileURLToPath(new URL('../', import.meta.url)));
const sha = value => createHash('sha256').update(value).digest('hex');
const hash = async value => sha(value);
const generated = generateNativeContracts()['packages/contracts/generated/validators.mjs'];
const temporary = mkdtempSync(path.join(tmpdir(), 'crystal-experiment-reopen-'));
const validator = path.join(temporary, 'validators.mjs');
writeFileSync(validator, generated, { flag: 'wx' });
const hook = registerHooks({
  resolve(specifier, context, next) {
    if (specifier.startsWith('node:')) return next(specifier, context);
    if (!specifier.startsWith('.') && !specifier.startsWith('file:')) throw Error('Foreign import held');
    const target = path.resolve(fileURLToPath(new URL(specifier, context.parentURL)));
    if (target === path.join(root, 'packages/contracts/generated/validators.mjs'))
      return { url: pathToFileURL(validator).href, shortCircuit: true };
    if (!target.startsWith(root + path.sep) || target.split(path.sep).includes('node_modules')) throw Error('Outside owned graph');
    return next(specifier, context);
  },
  load(url, context, next) {
    if (url === pathToFileURL(validator).href) assert.equal(sha(readFileSync(validator)), sha(generated));
    return next(url, context);
  },
});
after(() => { hook.deregister(); unlinkSync(validator); rmdirSync(temporary); });
const local = p => import(pathToFileURL(path.join(root, p)).href);
const read = p => readFileSync(path.join(root, p));

test('failed and partial experiments retain native hypothesis and all source receipts after reopen', async () => {
  const [{ CatalogueRegistry, catalogueSnapshot }, { ownedCatalogueContracts, createOwnedProjectStore, ownedProjectSchemaPins },
    { RationalArithmetic }, { FinancialArithmetic }, { EconomicsEngine }, { createR1NativeRun }, { r1Contracts },
    { BridgeSession, capabilityToken, guestSdkFactorySource }, { ArtifactStore, MemoryArtifactBackend }, { defaultRunBudget },
    { WorkbenchProjectSession }, { MemoryProjectBackend }, { R1Imports }, { WorkbenchAutomation }, { createAutomation }] = await Promise.all([
    local('packages/data/src/catalogue.ts'), local('packages/projects/src/owned-project-contracts.ts'),
    local('packages/core/src/rational.ts'), local('packages/economics/src/decimal.ts'), local('packages/economics/src/evaluate.ts'),
    local('apps/headless/src/r1-native.ts'), local('apps/headless/src/r1-contracts.ts'), local('packages/runner/src/bridge.ts'),
    local('packages/artifacts/src/store.ts'), local('packages/runner/src/run-controller.ts'),
    local('apps/headless/src/project-session.ts'), local('packages/projects/src/store.ts'), local('apps/headless/src/r1-imports.ts'),
    local('apps/headless/src/workbench-automation.ts'), local('apps/headless/src/automation.ts'),
  ]);
  const published = JSON.parse(read('packages/data/published-packs.json')).packs.find(p => p.content === 'synthetic');
  const prefix = 'apps/web/public/data-packs/' + published.basePath;
  const manifestBytes = read(prefix + published.manifestPath);
  assert.equal(sha(manifestBytes), published.manifestSHA256);
  const manifest = JSON.parse(manifestBytes), allowed = new Set([published.manifestPath, ...manifest.shards.map(s => s.path)]);
  const origin = 'https://crystal.invalid', baseURL = origin + '/crystal-developer/data-packs/' + published.basePath;
  const createRational = () => new RationalArithmetic(), createMoney = () => new FinancialArithmetic();
  const createEconomics = () => new EconomicsEngine(ownedCatalogueContracts);
  const now = () => performance.now(), yieldControl = () => new Promise(resolve => setTimeout(resolve, 0));
  const catalogues = new CatalogueRegistry(origin, { 'tutorial-solid-state@1': { id: published.id, version: published.version,
    manifestSHA256: published.manifestSHA256, manifestPath: published.manifestPath, baseURL } }, {
    async fetch(url, maxBytes, signal) {
      assert.ok(!signal?.aborted && url.startsWith(baseURL));
      const relative = url.slice(baseURL.length); assert.ok(allowed.has(relative));
      const bytes = read(prefix + relative); assert.ok(bytes.length <= maxBytes);
      return { status: 200, url, bytes: new Uint8Array(bytes) };
    }, sha256: async bytes => sha(bytes), hashText: hash, now, yieldControl, createArithmetic: createRational,
    createMoney, referenceAudit: { createEconomics },
  }, ownedCatalogueContracts);
  const catalogue = await catalogues.open('tutorial-solid-state@1');
  const services = { catalogues, contracts: ownedCatalogueContracts, Decimal: undefined, createRational, createMoney, createEconomics,
    hashText: hash, now, yieldControl };
  const inputs = { costScenarios: { baseline: catalogue.studies()[0].costScenario } };
  const input = { revision: 1, schemaId: 'urn:crystal:v1:JsonRecord', schemaVersion: '1',
    schemaHash: ownedProjectSchemaPins.JsonRecord, inputs, hash: await hash(JSON.stringify(inputs)) };
  const source = { documentId: 'doc:experiment', revision: 1, source: '', hash: await hash('') };
  const pin = { id: published.id, version: published.version, manifestSHA256: published.manifestSHA256 };
  const document = { source, input, packs: [pin], priceOverrides: {}, authoredRecords: [], preferences: {} };
  const projectId = 'project:experiment', projectStore = createOwnedProjectStore(new MemoryProjectBackend(),
    { hash, timestamp: () => '2026-12-19T00:00:00.000Z' });
  let project = await WorkbenchProjectSession.open(projectStore, projectId, 'Synthetic experiment', document);
  const authorized = new Set();
  const store = new ArtifactStore({ projectId, backend: new MemoryArtifactBackend(), validators: r1Contracts.validators,
    authorizeSelection: metadata => authorized.has(metadata.summary.id) });
  const runId = 'run:experiment', token = capabilityToken();
  const native = createR1NativeRun({ runId, source, input, budget: defaultRunBudget, store, services,
    signal: new AbortController().signal, emitLog: () => { throw Error('Unexpected log'); } });
  const broker = native.createBroker(token);
  const bridge = new BridgeSession(runId, { contracts: r1Contracts, capabilityToken: token,
    send(request, complete, signal) {
      if (signal.aborted) throw Error('Cancelled');
      void broker.dispatch(JSON.parse(JSON.stringify(request))).then(r => complete(JSON.parse(JSON.stringify(r))));
    } });
  const realm = createContext(Object.create(null));
  const factory = runInContext(guestSdkFactorySource, realm, { timeout: 1000 });
  const guest = runInContext('JSON.parse', realm, { timeout: 1000 });
  const sdk = factory(() => 0, JSON.stringify(inputs), JSON.stringify(bridge.methodNames), async (index, payload) =>
    JSON.stringify(await bridge.start(bridge.methodNames[index], JSON.parse(payload)).promise));
  const catalog = await sdk.catalog.open('tutorial-solid-state@1'), scenario = await sdk.inputs.costScenario('baseline');
  const found = await sdk.materials.search(guest(JSON.stringify({ catalog, properties: [{ id: 'zt', at: { temperatureK: 500 }, minimum: 0.5 }],
    evidencePolicy: 'tutorial-records', unknown: 'separate', limit: 100 })));
  const planned = await sdk.synthesis.plan(guest(JSON.stringify({ catalog, targets: found.matches, scenario,
    product: { form: 'dense-polycrystalline-pellet', acceptedMassKg: 1 }, limits: { maxSteps: 4, maxStates: 10000, maxRoutesPerTarget: 1 } })));
  const page = async ref => JSON.parse(JSON.stringify(await sdk.results.page(guest(JSON.stringify(ref)), guest('{"offset":0,"limit":10}'))));
  const route = (await page(planned.routes)).rows[0];
  const evaluations = await sdk.cost.evaluate(guest(JSON.stringify({ routes: planned.routes, scenario, missingInputs: 'separate' })));
  const evaluation = (await page(evaluations)).rows.find(row => row.routeId === route.id);
  await sdk.view.routes(guest(JSON.stringify({ id: 'view:experiment-route', routeId: route.id })));
  await sdk.view.costs(guest(JSON.stringify({ id: 'view:experiment-cost', evaluationId: evaluation.id })));
  const views = native.views(), routeId = views.find(v => v.id === 'view:experiment-route').artifactId;
  const costId = views.find(v => v.id === 'view:experiment-cost').artifactId;
  const nativeData = native.manifestData(), artifacts = await native.finish('failed');
  for (const artifact of artifacts) authorized.add(artifact.id);
  bridge.close(); broker.close();
  const scenarioRef = nativeData.scenarios.find(s => s.name === 'baseline');
  const run = { runId, projectRevision: 1, source, input, packs: [pin], state: 'failed', emittedJavaScript: null, artifacts,
    manifest: { schema: 1, runId, state: 'failed', sourceHash: source.hash, inputHash: input.hash, emittedHash: null,
      releaseId: 'synthetic:native-fixture', versions: { sdk: 'synthetic', compiler: null, runtime: null, algorithms: [] },
      seed: 1, budget: defaultRunBudget, packs: [pin], models: [], coverage: nativeData, diagnostics: [],
      scenarios: [{ id: scenarioRef.ref.id, inputPath: scenarioRef.inputPath,
        inputHash: await hash(JSON.stringify(inputs.costScenarios.baseline)), normalizedHash: scenarioRef.normalizedHash }],
      artifacts: artifacts.map(({ id, hash, bytes, status }) => ({ id, hash, bytes, status })) } };
  await projectStore.finalize(projectId, 1, run);
  project = await WorkbenchProjectSession.open(projectStore, projectId, 'Unused', document);
  const open = () => R1Imports.open({ services, packs: [pin] }, { state: () => project.state,
    appendAuthoredRecords: (rev, rows) => project.appendAuthoredRecords(rev, rows),
    async readArtifact(id) {
      const selected = await store.select(id), meta = store.inspect(selected);
      return { summary: meta.summary, source: meta.source, value: store.read(selected, { offset: 0, limit: 1 }).rows[0].value };
    } }, new AbortController().signal);
  let imports = await open();
  const automation = () => new WorkbenchAutomation({ enabled: true, identity: { releaseId: 'test', sourceCommit: 'test',
    sdkVersion: 'test', runtimeVersion: 'test', compilerVersion: 'not-run', bindings: [], registry: r1Contracts.registry },
    hash, registerHypothesis: req => imports.registerHypothesis(req.registration, req.expectedProjectRevision),
    importScientificRecord: req => imports.importScientificRecord(req.text, req.expectedProjectRevision),
    compareExperiment: req => imports.compareExperiment(req) }, input);
  let agent = createAutomation({ automation: (method, request) => automation().dispatch(method, request) });
  const registration = { id: 'hypothesis:synthetic', version: '1', runId, routeArtifactId: routeId,
    evaluationArtifactId: costId, scenarioRefId: scenarioRef.ref.id };
  const registered = await agent.registerHypothesis({ registration, expectedProjectRevision: project.state.project.revision });
  const ref = registered.hypothesis;
  const { reconstructHypothesis } = await local('packages/imports/src/hypothesis.ts');
  await assert.rejects(reconstructHypothesis(registration, {
    readRun: async () => project.state.project.runs[0],
    async readArtifact(id) {
      const selected = await store.select(id), meta = store.inspect(selected);
      const value = structuredClone(store.read(selected, { offset: 0, limit: 1 }).rows[0].value);
      if (id === routeId) value.graph = { forged: true };
      return { summary: meta.summary, source: meta.source, value };
    },
    resolveContext: async () => { throw Error('Forged artifact must fail before context resolution'); },
  }, { contracts: r1Contracts.validators, createRational, economics: createEconomics(), hash,
    timestamp: () => '2026-12-19T00:00:00.000Z' }), error => error.field === 'saved-run.artifactHash');
  const unknown = { status: 'unknown', reasons: ['Synthetic attempt lacks this measurement'] };
  const mass = id => ({ value: { status: 'known', value: { value: 0, unit: 'kg', basis: 'experiment:' + id } }, uncertainty: unknown });
  const provenance = { origin: 'user_input', extraction: 'direct_record', review: 'unreviewed', phaseMatch: 'unresolved',
    sources: [], methodId: 'method:synthetic', methodVersion: '1', inputIds: [], limitations: ['Synthetic fixture'] };
  const failed = { id: 'experiment:failed', hypothesis: ref, outcome: 'failed', specimen: unknown, performedRecipe: unknown,
    performedOutputId: null, phaseIdentification: unknown, inputAmounts: [], recoveredMass: mass('experiment:failed'),
    acceptedMass: mass('experiment:failed'), observedProperties: [], provenance, attachments: [], notes: 'No observation' };
  const partial = { ...structuredClone(failed), id: 'experiment:partial', outcome: 'partial',
    recoveredMass: mass('experiment:partial'), acceptedMass: mass('experiment:partial'), specimen: unknown };
  // A reported property remains independently identified and retains its original conditions.
  const predicted = catalogueSnapshot(catalogue).tables.properties.get(evaluation.properties.observationIds[0]);
  assert.ok(predicted);
  partial.observedProperties = [{ ...structuredClone(predicted), id: 'observation:partial',
    provenance: { ...structuredClone(predicted.provenance), origin: 'user_input', review: 'unreviewed' } }];
  const receiptSources = [];
  for (const experiment of [failed, partial]) {
    const envelope = JSON.stringify({ schema: 1, kind: 'experiment', id: experiment.id, version: '1', record: experiment });
    const first = await agent.importScientificRecord({ text: envelope, expectedProjectRevision: project.state.project.revision });
    const second = await agent.importScientificRecord({ text: ' ' + envelope, expectedProjectRevision: project.state.project.revision });
    receiptSources.push([first.receipt, second.receipt].map(r => ({ receiptId: r.id, sourceHash: r.sourceHash })));
  }
  const before = await project.export();
  const original = await Promise.all([failed, partial].map(e => agent.compareExperiment({ id: e.id, version: '1' })));
  project = await WorkbenchProjectSession.open(projectStore, projectId, 'Unused', document);
  imports = await open(); agent = createAutomation({ automation: (method, request) => automation().dispatch(method, request) });
  for (const [i, experiment] of [failed, partial].entries()) {
    const compared = await agent.compareExperiment({ id: experiment.id, version: '1' });
    assert.deepEqual(compared, original[i]); assert.deepEqual(compared.hypothesis, ref);
    assert.equal(compared.experiment.outcome, experiment.outcome);
    assert.deepEqual(compared.experiment.sources, receiptSources[i]);
    assert.equal(compared.authority, 'user_input'); assert.equal(compared.eligibility, 'quarantined');
    if (experiment.outcome === 'partial') {
      assert.deepEqual(compared.rows[0].observedConditions, predicted.conditions);
      assert.deepEqual(compared.rows[0].observedEvidence.provenance, partial.observedProperties[0].provenance);
      assert.equal(compared.rows[0].compatibility, 'unknown');
    }
  }
  assert.equal(await project.export(), before);
});
