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

// Same isolated first-party native contract/SDK harness as the accepted cohorts.
const root = path.resolve(fileURLToPath(new URL('../', import.meta.url)));
const sha = value => createHash('sha256').update(value).digest('hex');
const files = generateNativeContracts(), graph = new Map();
const temporary = mkdtempSync(path.join(tmpdir(), 'crystal-public-e-sdk-'));
const validator = path.join(temporary, 'validators.mjs');
writeFileSync(validator, files['packages/contracts/generated/validators.mjs'], { flag: 'wx' });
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
    if (url === pathToFileURL(validator).href) assert.equal(sha(readFileSync(validator)), sha(files['packages/contracts/generated/validators.mjs']));
    else if (url.startsWith('file:')) {
      const target = fileURLToPath(url);
      graph.set(path.relative(root, target).replaceAll('\\', '/'), sha(readFileSync(target)));
    }
    return next(url, context);
  }
});
after(() => { hook.deregister(); unlinkSync(validator); rmdirSync(temporary); });
const local = p => import(pathToFileURL(path.join(root, p)).href);

test('authored public-shaped Chain E crosses isolated SDK and serialized agent', async t => {
  let networkCalls = 0, phase = 'IMPORT';
  t.mock.method(globalThis, 'fetch', () => { networkCalls++; throw Error('Unexpected network'); });
  try {
    const [{ createR1NativeRun }, { r1Contracts, r1Methods }, { BridgeSession, capabilityToken, guestSdkFactorySource },
      { WorkbenchAutomation }, { createAutomation }, { ArtifactStore, MemoryArtifactBackend }, { defaultRunBudget },
      { ownedCatalogueContracts }, { RationalArithmetic }, { FinancialArithmetic }, { EconomicsEngine },
      { CatalogueRegistry }, service, { createExternalStructureReference }, { chainEFixtures },
      { reopenChainEProject }] = await Promise.all([
      local('apps/headless/src/r1-native.ts'), local('apps/headless/src/r1-contracts.ts'), local('packages/runner/src/bridge.ts'),
      local('apps/headless/src/workbench-automation.ts'), local('apps/headless/src/automation.ts'),
      local('packages/artifacts/src/store.ts'), local('packages/runner/src/run-controller.ts'),
      local('packages/projects/src/owned-project-contracts.ts'), local('packages/core/src/rational.ts'),
      local('packages/economics/src/decimal.ts'), local('packages/economics/src/evaluate.ts'),
      local('packages/data/src/catalogue.ts'), local('packages/chains/src/chain-e-public-sdk-service.ts'),
      local('packages/data/src/external-periodic-structure.ts'), local('packages/chains/src/chain-e-controller.ts'),
      local('packages/chains/src/chain-e.ts')
    ]);
    const hash = async text => sha(text), noFetch = async () => { networkCalls++; throw Error('Unexpected catalogue access'); };
    const catalogues = new CatalogueRegistry('https://crystal.invalid', {}, {
      fetch: noFetch, sha256: async bytes => sha(bytes), hashText: hash, now: () => performance.now(),
      yieldControl: async () => {}, createArithmetic: () => new RationalArithmetic(), createMoney: () => new FinancialArithmetic()
    }, ownedCatalogueContracts);
    const source = { documentId: 'doc:public-shaped', revision: 1, source: '', hash: await hash('') };
    const input = { revision: 1, schemaId: 'urn:crystal:v1:JsonRecord', schemaVersion: '1',
      schemaHash: '0'.repeat(64), inputs: {}, hash: await hash('{}') };
    const store = new ArtifactStore({ projectId: 'project:public-shaped', backend: new MemoryArtifactBackend(),
      validators: r1Contracts.validators, authorizeSelection: () => false });
    const token = capabilityToken(), runId = 'run:public-shaped';
    const services = { contracts: ownedCatalogueContracts, catalogues, createRational: () => new RationalArithmetic(),
      createMoney: () => new FinancialArithmetic(), createEconomics: () => new EconomicsEngine(ownedCatalogueContracts),
      hashText: hash, now: () => performance.now(), yieldControl: async () => {} };
    const native = createR1NativeRun({ runId, source, input, budget: defaultRunBudget, store, services,
      signal: new AbortController().signal, emitLog: () => { throw Error('Unexpected log'); } });
    const broker = native.createBroker(token);
    const bridge = new BridgeSession(runId, { contracts: r1Contracts, capabilityToken: token,
      send(request, complete, signal) {
        if (signal.aborted) throw Error('Cancelled');
        void broker.dispatch(JSON.parse(JSON.stringify(request))).then(response => complete(JSON.parse(JSON.stringify(response))));
      } });
    const realm = createContext(Object.create(null));
    const factory = runInContext(guestSdkFactorySource, realm, { timeout: 1000 });
    const guestJson = runInContext('(text => JSON.parse(text))', realm, { timeout: 1000 });
    const sdk = factory(() => 0, '{}', JSON.stringify(bridge.methodNames), async (index, payload, invalid) => {
      const name = bridge.methodNames[index];
      const attempt = invalid ? bridge.rejectAttempt(name, new Error('Invalid guest data')) : bridge.start(name, JSON.parse(payload));
      return JSON.stringify(await attempt.promise);
    });
    const automation = new WorkbenchAutomation({ enabled: true, identity: { releaseId: 'test:public-shaped',
      sourceCommit: 'test', sdkVersion: 'test', runtimeVersion: 'test', compilerVersion: 'not-run',
      bindings: [], registry: r1Contracts.registry }, hash,
      runPublicChainE: service.runDeclaredPublicChainE, inspectPublicChainEProject: service.inspectDeclaredPublicChainEProject,
      compile: () => { throw Error('Unexpected compilation'); }, start: () => { throw Error('Unexpected run'); } }, input);
    const agent = createAutomation({ automation: (method, request) => automation.dispatch(method, request) });
    const guest = async (method, request) => JSON.parse(JSON.stringify(await sdk.studies[method](guestJson(JSON.stringify(request)))));
    let commandId = 0;
    const command = async (method, args) => {
      const response = await agent.dispatch({ protocolVersion: 1, requestId: 'request:public-e-' + ++commandId, method, arguments: args });
      assert.equal(response.ok, true, JSON.stringify(response.error)); return response.value;
    };
    phase = 'DISCOVERY';
    const global = JSON.parse(readFileSync(path.join(root, 'packages/contracts/registry.json'), 'utf8'));
    for (const name of ['runPublicChainE','inspectPublicChainEProject']) {
      assert.ok(r1Methods.has('studies.' + name));
      assert.equal(global.methods.find(m => m.name === 'studies.' + name).availability, 'unavailable');
      assert.equal(global.methods.find(m => m.name === name).availability, 'unavailable');
      assert.equal((await agent.getApiReference({ section: name })).methods[0].availability, 'implemented');
    }
    // This is an authored synthetic cell in a public-record-shaped envelope.
    // The identifier and declared license are test claims, not an actual NOMAD capture.
    const entry = 'AuthoredFixtureEntry000001', projectId = 'project:authored-public-shape';
    const clientRecord = { source: 'optimade-nomad', id: entry, title: 'Authored synthetic cell',
      sourceUrl: 'https://nomad-lab.eu/prod/v1/gui/search/entries/entry/id/' + entry, format: 'xyz',
      data: chainEFixtures.cubic.record.data, license: 'CC BY 4.0',
      metadata: { nativeFallback: true, nativeEntryId: entry, nativeUploadId: 'AuthoredFixtureUpload000001',
        sourceFormat: 'NOMAD Graph metadata.optimade', retrievalMode: 'NOMAD public Entries API + exact-entry Graph metadata.optimade',
        sourceLicense: 'CC BY 4.0', retrievedAt: '2026-12-20T00:00:00Z', siteCount: 2,
        coordinateUnits: 'angstrom', dimensionTypes: [1,1,1], latticeVectors: [[4,0,0],[0,4,0],[0,0,4]] } };
    const reference = await createExternalStructureReference({ projectId, expectedRevision: 1,
      capturedAt: '2026-12-20T00:00:00Z', clientRecord, hashText: hash });
    const request = { version: 1, projectId, reference, millerIndices: [1,0,0] };
    phase = 'RUN';
    const mutable = structuredClone(request), pending = service.runDeclaredPublicChainE(mutable);
    mutable.reference.projectId = 'project:changed'; mutable.millerIndices[0] = 2;
    const values = [await pending, await guest('runPublicChainE', request), await agent.runPublicChainE(request),
      await command('runPublicChainE', request)];
    for (const value of values) {
      assert.equal(value.kind, 'chain-e-public-wire'); assert.equal(value.trust, 'native-produced');
      assert.equal(value.sourceCaptureTrust, 'caller-supplied-unverified'); assert.equal(value.scientificQualification, false);
      assert.deepEqual(value.summary, values[0].summary);
      assert.deepEqual(value.summary.steps.map(s => s.status), ['succeeded','succeeded']);
      assert.ok(Math.abs(value.summary.dSpacingAngstrom - 4) <= 1e-12);
      assert.equal(value.summary.referenceSHA256, reference.recordSHA256);
    }
    phase = 'INSPECT';
    const project = values[1].project, full = await reopenChainEProject(project);
    assert.equal(full.trust, 'integrity-checked-untrusted');
    assert.equal(full.result.inputs.record.externalReference.recordSHA256, reference.recordSHA256);
    for (const value of [await service.inspectDeclaredPublicChainEProject({ project }),
      await guest('inspectPublicChainEProject', { project }), await agent.inspectPublicChainEProject({ project }),
      await command('inspectPublicChainEProject', { project })]) {
      assert.equal(value.trust, 'integrity-checked-untrusted'); assert.equal(value.project, project);
      assert.deepEqual(value.summary, values[1].summary); assert.equal(value.scientificQualification, false);
    }
    phase = 'NEGATIVE';
    for (const bad of [{ ...request, version: 2 }, { ...request, projectId: 'project:other' },
      { ...request, millerIndices: [0,0,0] }, { ...request, millerIndices: [21,0,0] },
      { ...request, reference: { ...reference, recordSHA256: '0'.repeat(64) } }, { ...request, handle: {} }]) {
      await assert.rejects(() => guest('runPublicChainE', bad));
      await assert.rejects(() => agent.runPublicChainE(bad));
    }
    const damaged = JSON.parse(project); damaged.revisions.at(-1).document.authoredRecords[0].result.inputs.record.source.sha256 = '0'.repeat(64);
    await assert.rejects(() => guest('inspectPublicChainEProject', { project: JSON.stringify(damaged) }));
    await assert.rejects(() => agent.inspectPublicChainEProject({ project: JSON.stringify(damaged) }));
    const abort = new AbortController(); abort.abort();
    await assert.rejects(() => service.runDeclaredPublicChainE(request, abort.signal), { code: 'CANCELLED' });
    await assert.rejects(() => service.inspectDeclaredPublicChainEProject({ project }, abort.signal), { code: 'CANCELLED' });
    await assert.rejects(() => agent.inspectPublicChainEProject({ project: 'x'.repeat(131073) }));
    phase = 'BOUNDARIES';
    let release, reached;
    const ready = new Promise(resolve => { reached = resolve; }), delayedToken = capabilityToken(), delayedBroker = native.createBroker(delayedToken);
    const delayed = new BridgeSession(runId, { contracts: r1Contracts, capabilityToken: delayedToken,
      send(request, complete) {
        void delayedBroker.dispatch(JSON.parse(JSON.stringify(request))).then(response => {
          release = () => complete(JSON.parse(JSON.stringify(response))); reached(response);
        });
      } });
    const attempt = delayed.start('studies.inspectPublicChainEProject', [{ project }]);
    assert.equal((await ready).ok, true); delayed.close();
    const stopped = await attempt.promise;
    assert.equal(stopped.ok, false); assert.equal(stopped.error.code, 'CANCELLED');
    assert.equal(release(), false); assert.equal(delayed.safeSnapshot().ignoredResponses, 1); delayedBroker.close();
    const envelope = { protocolVersion: 1, runId, requestId: 'request:public-e-token', capabilityToken: token,
      method: 'studies.runPublicChainE', arguments: [request] };
    assert.equal((await broker.dispatch(envelope)).ok, true);
    assert.equal((await broker.dispatch({ ...envelope, arguments: [{ ...request, millerIndices: [0,1,0] }] })).error.code, 'IDEMPOTENCY_CONFLICT');
    assert.equal((await broker.dispatch({ ...envelope, requestId: 'request:wrong-token', capabilityToken: '0'.repeat(64) })).error.code, 'INVALID_REQUEST');
    assert.equal(networkCalls, 0);
    await native.finish('succeeded'); bridge.close(); broker.close();
    writeFileSync(process.env.CRYSTAL_PUBLIC_E_SDK_EVIDENCE_PATH, JSON.stringify({ graph: Object.fromEntries(graph),
      generatedValidatorSHA256: sha(files['packages/contracts/generated/validators.mjs']),
      generatedSDKDeclarationSHA256: sha(files['packages/sdk/generated/crystal.d.ts']),
      sourceSHA256: values[0].summary.sourceSHA256, referenceSHA256: reference.recordSHA256,
      definitionSHA256: values[0].summary.definitionSHA256, inputsSHA256: values[0].summary.inputsSHA256,
      steps: values[0].summary.steps, dSpacingAngstrom: values[0].summary.dSpacingAngstrom,
      projectSHA256: sha(project), networkCalls, scope: 'authored-public-shaped-native-opt-in',
      scientificAdmission: false, sourceCaptureTrust: 'caller-supplied-unverified' }), { flag: 'wx' });
  } catch (error) { console.error('PUBLIC_E_SDK_PHASE ' + phase); throw error; }
});
