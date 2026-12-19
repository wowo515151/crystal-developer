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
const files = generateNativeContracts(), graph = new Map();
const temporary = mkdtempSync(path.join(tmpdir(), 'crystal-chain-e-sdk-'));
const validator = path.join(temporary, 'validators.mjs');
writeFileSync(validator, files['packages/contracts/generated/validators.mjs'], { flag: 'wx' });
const hook = registerHooks({
  resolve(specifier, context, next) {
    if (specifier.startsWith('node:')) return next(specifier, context);
    if (!specifier.startsWith('.') && !specifier.startsWith('file:')) throw Error('Foreign import held: ' + specifier);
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
  },
});
after(() => { hook.deregister(); unlinkSync(validator); rmdirSync(temporary); });
const local = p => import(pathToFileURL(path.join(root, p)).href);

test('declared Chain E crosses native SDK and host command paths with identical evidence', async t => {
  let networkCalls = 0;
  t.mock.method(globalThis, 'fetch', () => { networkCalls++; throw Error('Unexpected network'); });
  const [{ createR1NativeRun }, { r1Contracts, r1Methods }, { BridgeSession, capabilityToken, guestSdkFactorySource, BridgeFault },
    { WorkbenchAutomation }, { createAutomation }, { ArtifactStore, MemoryArtifactBackend }, { defaultRunBudget },
    { ownedCatalogueContracts }, { RationalArithmetic }, { FinancialArithmetic }, { EconomicsEngine },
    { ChainEController }, { runDeclaredChainE, inspectDeclaredChainEProject }] = await Promise.all([
    local('apps/headless/src/r1-native.ts'), local('apps/headless/src/r1-contracts.ts'), local('packages/runner/src/bridge.ts'),
    local('apps/headless/src/workbench-automation.ts'), local('apps/headless/src/automation.ts'),
    local('packages/artifacts/src/store.ts'), local('packages/runner/src/run-controller.ts'),
    local('packages/projects/src/owned-project-contracts.ts'), local('packages/core/src/rational.ts'),
    local('packages/economics/src/decimal.ts'), local('packages/economics/src/evaluate.ts'),
    local('packages/chains/src/chain-e-controller.ts'), local('packages/chains/src/chain-e-service.ts'),
  ]);
  const hash = async text => sha(text);
  const source = { documentId: 'doc:chain-e', revision: 1, source: '', hash: await hash('') };
  const input = { revision: 1, schemaId: 'urn:crystal:v1:JsonRecord', schemaVersion: '1',
    schemaHash: '0'.repeat(64), inputs: {}, hash: await hash('{}') };
  const services = { contracts: ownedCatalogueContracts, createRational: () => new RationalArithmetic(),
    createMoney: () => new FinancialArithmetic(), createEconomics: () => new EconomicsEngine(ownedCatalogueContracts),
    hashText: hash, now: () => performance.now(), yieldControl: () => new Promise(resolve => setTimeout(resolve, 0)) };
  const store = new ArtifactStore({ projectId: 'project:chain-e', backend: new MemoryArtifactBackend(),
    validators: r1Contracts.validators, authorizeSelection: () => false });
  const token = capabilityToken(), runId = 'run:chain-e';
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
  const automation = new WorkbenchAutomation({ enabled: true, identity: { releaseId: 'test:chain-e',
    sourceCommit: 'test', sdkVersion: 'test', runtimeVersion: 'test', compilerVersion: 'not-run',
    bindings: [], registry: r1Contracts.registry }, hash,
    runChainE: runDeclaredChainE, inspectChainEProject: inspectDeclaredChainEProject,
    compile: () => { throw Error('Unexpected compilation'); }, start: () => { throw Error('Unexpected run'); } }, input);
  const agent = createAutomation({ automation: (method, request) => automation.dispatch(method, request) });
  const guest = async (method, request) => JSON.parse(JSON.stringify(await sdk.studies[method](guestJson(JSON.stringify(request)))));
  const direct = new ChainEController();
  const results = [];
  for (const request of [{ fixture: 'cubic', millerIndices: [1,0,0] },
    { fixture: 'orthorhombic', millerIndices: [1,1,0] }]) {
    await direct.run(request.fixture, request.millerIndices);
    const expected = direct.state.result;
    const sdkResult = await guest('runChainE', request);
    if (process.env.CRYSTAL_CHAIN_E_SDK_DIR) writeFileSync(path.join(process.env.CRYSTAL_CHAIN_E_SDK_DIR,
      request.fixture + '-project.json'), sdkResult.project, { flag: 'wx' });
    const hostResult = await agent.runChainE(request);
    const command = await agent.dispatch({ protocolVersion: 1, requestId: 'request:chain-e', method: 'runChainE', arguments: request });
    assert.equal(command.ok, true);
    for (const result of [sdkResult.result, hostResult.result, command.value.result]) {
      assert.deepEqual(result, expected);
      assert.equal(result.executionKind, 'native');
      assert.ok(result.results.every(node => node.status === 'succeeded'));
    }
    const imported = await guest('inspectChainEProject', { project: sdkResult.project });
    const hostImported = await agent.inspectChainEProject({ project: sdkResult.project });
    const inspectCommand = await agent.dispatch({ protocolVersion: 1, requestId: 'request:inspect-chain-e',
      method: 'inspectChainEProject', arguments: { project: sdkResult.project } });
    assert.equal(inspectCommand.ok, true); assert.deepEqual(inspectCommand.value, imported);
    assert.deepEqual(imported, hostImported);
    assert.equal(imported.trust, 'integrity-checked-untrusted'); assert.deepEqual(imported.result, expected);
    results.push({ fixture: request.fixture, source: expected.inputs.record.source,
      definitionSHA256: expected.definitionSHA256, inputsSHA256: expected.inputsSHA256,
      artifacts: expected.results.map(node => node.artifact.sha256), projectSHA256: sha(sdkResult.project),
      dSpacingAngstrom: expected.outputs[0].artifact.value.plane.dSpacingAngstrom });
  }
  const failed = await guest('runChainE', { fixture: 'cubic', millerIndices: [0,0,0] });
  assert.equal(failed.result.outputs[0].status, 'failed'); assert.equal(failed.result.outputs[0].artifact, undefined);
  const envelope = { protocolVersion: 1, runId, requestId: 'request:fixed-chain-e', capabilityToken: token,
    method: 'studies.runChainE', arguments: [{ fixture: 'cubic', millerIndices: [1,0,0] }] };
  assert.equal((await broker.dispatch(envelope)).ok, true);
  const conflict = await broker.dispatch({ ...envelope, arguments: [{ fixture: 'orthorhombic', millerIndices: [1,0,0] }] });
  assert.equal(conflict.ok, false); assert.equal(conflict.error.code, 'IDEMPOTENCY_CONFLICT');
  const unauthorized = await broker.dispatch({ ...envelope, requestId: 'request:wrong-token', capabilityToken: '0'.repeat(64) });
  assert.equal(unauthorized.ok, false); assert.equal(unauthorized.error.code, 'INVALID_REQUEST');
  for (const bad of [{ fixture: 'other', millerIndices: [1,0,0] },
    { fixture: 'cubic', millerIndices: [1,0] }, { fixture: 'cubic', millerIndices: [1,0,0], source: {} }]) {
    await assert.rejects(() => guest('runChainE', bad), error => error.code === 'VALIDATION_FAILED');
    await assert.rejects(() => agent.runChainE(bad), { code: 'VALIDATION_FAILED' });
  }
  const portable = await direct.export(), changed = JSON.parse(portable);
  const revision = changed.revisions[0], evidence = revision.document.authoredRecords[0];
  evidence.result.results[1].receipt.method = 'forged-method';
  const { sha256: _old, ...body } = evidence;
  const { canonical } = await local('packages/imports/src/json.ts');
  evidence.sha256 = sha(canonical(body)); revision.hash = sha(JSON.stringify(revision.document));
  await assert.rejects(() => guest('inspectChainEProject', { project: JSON.stringify(changed) }));
  await assert.rejects(() => agent.inspectChainEProject({ project: JSON.stringify(changed) }));
  await assert.rejects(() => agent.inspectChainEProject({ project: 'x'.repeat(131073) }), { code: 'VALIDATION_FAILED' });
  const cancelled = new AbortController(); cancelled.abort();
  await assert.rejects(() => runDeclaredChainE({ fixture: { toString: 1 }, millerIndices: [1,0,0] }), { code: 'VALIDATION_FAILED' });
  await assert.rejects(() => runDeclaredChainE({ fixture: 'cubic', millerIndices: [1,0,0] }, cancelled.signal), { code: 'CANCELLED' });
  await assert.rejects(() => inspectDeclaredChainEProject({ project: portable }, cancelled.signal), { code: 'CANCELLED' });
  const unknown = await agent.dispatch({ protocolVersion: 1, requestId: 'request:unknown', method: 'unknownChainE', arguments: {} });
  assert.equal(unknown.ok, false);
  const defaultRegistry = JSON.parse(readFileSync(path.join(root, 'packages/contracts/registry.json'), 'utf8'));
  for (const name of ['studies.runChainE', 'studies.inspectChainEProject', 'runChainE', 'inspectChainEProject'])
    assert.equal(defaultRegistry.methods.find(method => method.name === name).availability, 'unavailable');
  assert.ok(r1Methods.has('studies.runChainE') && r1Methods.has('studies.inspectChainEProject'));
  assert.equal(r1Contracts.registry.methods.find(m => m.name === 'studies.runChainE').availability, 'implemented');
  assert.match(files['packages/sdk/generated/crystal.d.ts'], /runChainE/);
  await native.finish('succeeded'); bridge.close(); broker.close();
  assert.equal(networkCalls, 0);
  if (process.env.CRYSTAL_CHAIN_E_SDK_DIR) writeFileSync(path.join(process.env.CRYSTAL_CHAIN_E_SDK_DIR,
    'native-profile-manifest.json'), files['packages/contracts/generated/manifest.json'], { flag: 'wx' });
  if (process.env.CRYSTAL_NATIVE_CHAIN_E_SDK_EVIDENCE_PATH) writeFileSync(process.env.CRYSTAL_NATIVE_CHAIN_E_SDK_EVIDENCE_PATH, JSON.stringify({
    graph: Object.fromEntries(graph), generatedValidatorSHA256: sha(files['packages/contracts/generated/validators.mjs']),
    generatedSDKDeclarationSHA256: sha(files['packages/sdk/generated/crystal.d.ts']), results,
    checks: 'Native SDK/bridge and host dispatcher match direct controller artifacts; inert reopen, failed plane, bad requests, tamper and cancellation checked.',
  }), { flag: 'wx' });
});
