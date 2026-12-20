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

// The existing isolated first-party contract/SDK-factory harness. No production
// compiler, VM or generated distribution is installed or substituted.
const root = path.resolve(fileURLToPath(new URL('../', import.meta.url)));
const sha = value => createHash('sha256').update(value).digest('hex');
const files = generateNativeContracts(), graph = new Map();
const temporary = mkdtempSync(path.join(tmpdir(), 'crystal-d-f-sdk-'));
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
const read = p => readFileSync(path.join(root, p));

test('acquired D model-domain failure crosses isolated SDK and serialized agent boundaries', async t => {
  let networkCalls = 0, phase = 'IMPORT';
  t.mock.method(globalThis, 'fetch', () => { networkCalls++; throw Error('Unexpected network'); });
  // Global test seam also affects other UUID callers. Production identity
  // variability/uniqueness is not qualified; tokens retain real random bytes.
  t.mock.method(globalThis.crypto, 'randomUUID', () => '00000000-0000-4000-8000-000000000001');
  try {
    const [{ createR1NativeRun }, { r1Contracts, r1Methods }, { BridgeSession, capabilityToken, guestSdkFactorySource, BridgeFault },
      { WorkbenchAutomation }, { createAutomation }, { ArtifactStore, MemoryArtifactBackend }, { defaultRunBudget },
      { ownedCatalogueContracts }, { RationalArithmetic }, { FinancialArithmetic }, { EconomicsEngine },
      service, { prepareChainDAcquisition, runChainDAcquired }, { inspectChainD }] = await Promise.all([
      local('apps/headless/src/r1-native.ts'), local('apps/headless/src/r1-contracts.ts'), local('packages/runner/src/bridge.ts'),
      local('apps/headless/src/workbench-automation.ts'), local('apps/headless/src/automation.ts'),
      local('packages/artifacts/src/store.ts'), local('packages/runner/src/run-controller.ts'),
      local('packages/projects/src/owned-project-contracts.ts'), local('packages/core/src/rational.ts'),
      local('packages/economics/src/decimal.ts'), local('packages/economics/src/evaluate.ts'),
      local('packages/chains/src/chain-comparison-sdk-service.ts'),
      local('packages/chains/src/chain-d-acquired.ts'), local('packages/chains/src/chain-d-controller.ts'),
    ]);
    const hash = async text => sha(text);
    const source = { documentId: 'doc:comparison-sdk', revision: 1, source: '', hash: await hash('') };
    const input = { revision: 1, schemaId: 'urn:crystal:v1:JsonRecord', schemaVersion: '1',
      schemaHash: '0'.repeat(64), inputs: {}, hash: await hash('{}') };
    const store = new ArtifactStore({ projectId: 'project:comparison-sdk', backend: new MemoryArtifactBackend(),
      validators: r1Contracts.validators, authorizeSelection: () => false });
    const token = capabilityToken(), runId = 'run:comparison-sdk';
    const services = { contracts: ownedCatalogueContracts, createRational: () => new RationalArithmetic(),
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
      const attempt = invalid ? bridge.rejectAttempt(name, new BridgeFault(JSON.parse(payload).code, 'Invalid guest data.'))
        : bridge.start(name, JSON.parse(payload));
      return JSON.stringify(await attempt.promise);
    });
    const automation = new WorkbenchAutomation({ enabled: true, identity: { releaseId: 'test:comparison',
      sourceCommit: 'test', sdkVersion: 'test', runtimeVersion: 'test', compilerVersion: 'not-run',
      bindings: [], registry: r1Contracts.registry }, hash,
      runAcquiredChainD: service.runDeclaredAcquiredChainD,
      inspectAcquiredChainDProject: service.inspectDeclaredAcquiredChainDProject,
      compile: () => { throw Error('Unexpected compilation'); }, start: () => { throw Error('Unexpected run'); } }, input);
    const agent = createAutomation({ automation: (method, request) => automation.dispatch(method, request) });
    const guest = async (method, request) => JSON.parse(JSON.stringify(await sdk.studies[method](guestJson(JSON.stringify(request)))));
    let commandId = 0;
    const command = async (method, arguments_) => {
      const response = await agent.dispatch({ protocolVersion: 1, requestId: 'request:comparison-' + ++commandId, method, arguments: arguments_ });
      assert.equal(response.ok, true, JSON.stringify(response.error)); return response.value;
    };
    phase = 'DISCOVERY';
    const names = ['runAcquiredChainD','inspectAcquiredChainDProject'];
    for (const name of names) {
      assert.ok(r1Methods.has('studies.' + name));
      assert.equal(r1Contracts.registry.methods.find(m => m.name === 'studies.' + name).availability, 'implemented');
      assert.match(files['packages/sdk/generated/crystal.d.ts'], new RegExp(name));
    }
    const capabilities = await agent.getCapabilities();
    assert.ok(names.every(name => capabilities.methods.includes(name)));
    const globalRegistry = JSON.parse(read('packages/contracts/registry.json'));
    for (const name of names) {
      const reference = await agent.getApiReference({ section: name });
      assert.equal(reference.methods.length, 1);
      assert.equal(reference.methods[0].availability, 'implemented');
      assert.equal(globalRegistry.methods.find(m => m.name === name).availability, 'unavailable');
      assert.equal(globalRegistry.methods.find(m => m.name === 'studies.' + name).availability, 'unavailable');
    }

    phase = 'FAILURE';
    const fixture = JSON.parse(readFileSync(process.env.CRYSTAL_D_FAILURE_INPUT, 'utf8'));
    const { capture, result: expected, project } = fixture;
    assert.equal(expected.inputs.record.capture.sha256, sha(capture.sdf));
    assert.deepEqual(expected.inputs.record.capture, capture);
    const request = { capture, siteIds: ['C3','C2','C1'], cutoffAngstrom: 2.01, modeCount: 1 };
    const handle = await prepareChainDAcquisition(capture);
    const direct = await runChainDAcquired(handle, request.siteIds, request.cutoffAngstrom, request.modeCount);
    assert.deepEqual(direct, expected);
    const values = [await service.runDeclaredAcquiredChainD(request), await guest('runAcquiredChainD', request),
      await agent.runAcquiredChainD(request), await command('runAcquiredChainD', request)];
    for (const value of values) {
      assert.equal(value.trust, 'native-produced');
      assert.equal(value.sourceCaptureTrust, 'caller-supplied-unverified');
      assert.equal(value.scientificQualification, false);
      assert.deepEqual(value.result, expected);
      const [contacts, model] = value.result.results;
      assert.equal(contacts.status, 'succeeded');
      assert.deepEqual(contacts.artifact.value.mapping.map(m => [m.sourceId,m.sourceIndex,m.modelIndex]),
        [['C3',2,0],['C2',1,1],['C1',0,2]]);
      assert.equal(contacts.artifact.value.edges.length, 3);
      assert.equal(model.status, 'failed'); assert.equal(model.code, 'GNM_DEGENERATE_MODE_BOUNDARY');
      assert.equal(model.artifact, undefined); assert.equal(model.receipt, undefined);
      assert.deepEqual(value.result.outputs, [model]);
      assert.equal(inspectChainD(value.result).model, null);
    }
    phase = 'INSPECT';
    for (const value of [await service.inspectDeclaredAcquiredChainDProject({ project }),
      await guest('inspectAcquiredChainDProject', { project }), await agent.inspectAcquiredChainDProject({ project }),
      await command('inspectAcquiredChainDProject', { project })]) {
      assert.equal(value.trust, 'integrity-checked-untrusted');
      assert.deepEqual(value.result, expected); assert.equal(value.project, project);
    }
    phase = 'SUBSEQUENT';
    const next = await guest('runAcquiredChainD', { ...request, modeCount: 2 });
    assert.equal(next.result.results[1].status, 'succeeded');
    assert.ok(next.result.results[1].artifact && next.result.results[1].receipt);
    assert.deepEqual(next.result.inputs.record, expected.inputs.record);
    assert.equal(networkCalls, 0);
    await native.finish('succeeded'); bridge.close(); broker.close();
    writeFileSync(process.env.CRYSTAL_D_FAILURE_EVIDENCE, JSON.stringify({
      graph: Object.fromEntries(graph), sourceSHA256: capture.sha256,
      definitionSHA256: expected.definitionSHA256, inputsSHA256: expected.inputsSHA256,
      projectionSHA256: expected.results[0].artifact.sha256, modelStatus: expected.results[1].status,
      modelCode: expected.results[1].code, modelArtifact: null, modelReceipt: null,
      inspectedUntrusted: true, subsequentSucceeded: true, networkCalls,
      generatedValidatorSHA256: sha(files['packages/contracts/generated/validators.mjs']),
      generatedSDKDeclarationSHA256: sha(files['packages/sdk/generated/crystal.d.ts'])
    }), { flag: 'wx' });
  } catch (error) {
    console.error('D_FAILURE_PHASE ' + phase); throw error;
  }
});
