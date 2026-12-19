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
const temporary = mkdtempSync(path.join(tmpdir(), 'crystal-chain-f-sdk-'));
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

test('declared Chain F crosses native SDK, host and agent with bound conditional evidence', async t => {
  let networkCalls = 0;
  t.mock.method(globalThis, 'fetch', () => { networkCalls++; throw Error('Unexpected network'); });
  // Global UUID substitution makes independent artifact comparisons deterministic.
  // It also affects other randomUUID callers. Capability tokens still use getRandomValues.
  t.mock.method(globalThis.crypto, 'randomUUID', () => '00000000-0000-4000-8000-000000000001');
  const [{ createR1NativeRun }, { r1Contracts, r1Methods }, { BridgeSession, capabilityToken, guestSdkFactorySource, BridgeFault },
    { WorkbenchAutomation }, { createAutomation }, { ArtifactStore, MemoryArtifactBackend }, { defaultRunBudget },
    { ownedCatalogueContracts }, { RationalArithmetic }, { FinancialArithmetic }, { EconomicsEngine },
    { CatalogueRegistry }, { ChainFService, chainFDefinition }, { runDeclaredChainF, inspectDeclaredChainFProject },
    { ChainFController }] = await Promise.all([
    local('apps/headless/src/r1-native.ts'), local('apps/headless/src/r1-contracts.ts'), local('packages/runner/src/bridge.ts'),
    local('apps/headless/src/workbench-automation.ts'), local('apps/headless/src/automation.ts'),
    local('packages/artifacts/src/store.ts'), local('packages/runner/src/run-controller.ts'),
    local('packages/projects/src/owned-project-contracts.ts'), local('packages/core/src/rational.ts'),
    local('packages/economics/src/decimal.ts'), local('packages/economics/src/evaluate.ts'),
    local('packages/data/src/catalogue.ts'), local('packages/chains/src/chain-f.ts'), local('packages/chains/src/chain-f-service.ts'),
    local('packages/chains/src/chain-f-controller.ts')
  ]);
  const published = JSON.parse(read('packages/data/published-packs.json')).packs.find(p => p.id === 'crystal:synthetic:curated-v1');
  const prefix = 'apps/web/public/data-packs/' + published.basePath;
  const manifestBytes = read(prefix + published.manifestPath);
  assert.equal(sha(manifestBytes), published.manifestSHA256);
  const manifest = JSON.parse(manifestBytes);
  const allowed = new Set([published.manifestPath, ...manifest.shards.map(shard => shard.path)]);
  const origin = 'https://crystal.invalid', baseURL = origin + '/crystal-developer/data-packs/' + published.basePath;
  const catalogues = new CatalogueRegistry(origin, { 'tutorial-solid-state@1': {
    id: published.id, version: published.version, manifestSHA256: published.manifestSHA256,
    manifestPath: published.manifestPath, baseURL
  } }, {
    async fetch(url, maxBytes, signal) {
      assert.ok(!signal?.aborted && url.startsWith(baseURL));
      const relative = url.slice(baseURL.length); assert.ok(allowed.has(relative));
      const bytes = read(prefix + relative); assert.ok(bytes.length <= maxBytes);
      return { status: 200, url, bytes: new Uint8Array(bytes) };
    },
    sha256: async bytes => sha(bytes), hashText: async text => sha(text), now: () => performance.now(),
    yieldControl: async () => {}, createArithmetic: () => new RationalArithmetic(), createMoney: () => new FinancialArithmetic()
  }, ownedCatalogueContracts);
  const catalogue = await catalogues.open('tutorial-solid-state@1');
  const direct = new ChainFService(catalogue);
  const hash = async text => sha(text);
  const source = { documentId: 'doc:chain-f', revision: 1, source: '', hash: await hash('') };
  const input = { revision: 1, schemaId: 'urn:crystal:v1:JsonRecord', schemaVersion: '1',
    schemaHash: '0'.repeat(64), inputs: {}, hash: await hash('{}') };
  const services = { contracts: ownedCatalogueContracts, catalogues, createRational: () => new RationalArithmetic(),
    createMoney: () => new FinancialArithmetic(), createEconomics: () => new EconomicsEngine(ownedCatalogueContracts),
    hashText: hash, now: () => performance.now(), yieldControl: async () => {} };
  const store = new ArtifactStore({ projectId: 'project:chain-f', backend: new MemoryArtifactBackend(),
    validators: r1Contracts.validators, authorizeSelection: () => false });
  const token = capabilityToken(), runId = 'run:chain-f';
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
  const automation = new WorkbenchAutomation({ enabled: true, identity: { releaseId: 'test:chain-f',
    sourceCommit: 'test', sdkVersion: 'test', runtimeVersion: 'test', compilerVersion: 'not-run',
    bindings: [], registry: r1Contracts.registry }, hash,
    runChainF: request => runDeclaredChainF(request, catalogues), inspectChainFProject: inspectDeclaredChainFProject,
    compile: () => { throw Error('Unexpected compilation'); }, start: () => { throw Error('Unexpected run'); } }, input);
  const agent = createAutomation({ automation: (method, request) => automation.dispatch(method, request) });
  const guest = async (method, request) => JSON.parse(JSON.stringify(await sdk.studies[method](guestJson(JSON.stringify(request)))));
  const controller = new ChainFController({
    choices: async () => Promise.all(['synthetic:reference:pellet-a','synthetic:reference:pellet-b']
      .map(async id => ({ source: await direct.describe(id), unknowns: ['conversion','recovery','acceptance','energy','prices'] }))),
    run: (studyId, unknowns, signal) => runDeclaredChainF({ studyId, unknowns }, catalogues, signal),
    inspect: (project, signal) => inspectDeclaredChainFProject({ project }, signal)
  });
  assert.equal(await controller.load(), true);
  assert.deepEqual(controller.state.choices.map(choice => choice.source.studyId),
    ['synthetic:reference:pellet-a','synthetic:reference:pellet-b']);
  const cases = [];
  for (const request of [
    { studyId: 'synthetic:reference:pellet-a', unknowns: [] },
    { studyId: 'synthetic:reference:pellet-b', unknowns: [] },
    { studyId: 'synthetic:reference:pellet-a', unknowns: ['recovery','acceptance','energy','prices'] }
  ]) {
    const described = await direct.describe(request.studyId);
    const bound = await direct.bind(described, request.unknowns);
    const expected = await direct.run(chainFDefinition(), { case: bound });
    assert.deepEqual(expected.results.map(row => row.status), ['succeeded','succeeded','succeeded']);
    const guestResult = await guest('runChainF', request);
    assert.equal(await controller.run(request.studyId, request.unknowns), true);
    assert.deepEqual(controller.state.presentation.evidence.result, expected);
    const controllerProject = controller.export();
    assert.equal(await controller.reopen(controllerProject), true);
    assert.equal(controller.state.presentation.trust, 'integrity-checked-untrusted');
    assert.deepEqual(controller.state.presentation.evidence.result, expected);
    const host = await agent.runChainF(request);
    const command = await agent.dispatch({ protocolVersion: 1, requestId: 'request:chain-f', method: 'runChainF', arguments: request });
    assert.equal(command.ok, true);
    for (const value of [guestResult, host, command.value]) {
      assert.equal(value.trust, 'native-produced');
      assert.deepEqual(value.evidence.result, expected);
      assert.deepEqual(value.evidence.case, bound);
      assert.equal(value.evidence.case.source.sourceBindingSHA256, described.sourceBindingSHA256);
    }
    const cost = expected.outputs[0].artifact.value.cost;
    if (request.unknowns.length) {
      assert.equal(cost.costPerKgAccepted.status, 'unknown'); assert.equal(cost.financiallyRankable, false);
      assert.ok(cost.missing.some(reason => reason.startsWith('energy:')));
      assert.ok(cost.missing.some(reason => reason.includes('price')));
    } else assert.deepEqual(cost.costPerKgAccepted, { status: 'known', value: request.studyId.endsWith('-a') ? '35' : '40' });
    const imported = await guest('inspectChainFProject', { project: guestResult.project });
    const hostImported = await agent.inspectChainFProject({ project: guestResult.project });
    const inspectCommand = await agent.dispatch({ protocolVersion: 1, requestId: 'request:inspect-chain-f',
      method: 'inspectChainFProject', arguments: { project: guestResult.project } });
    assert.equal(inspectCommand.ok, true); assert.deepEqual(inspectCommand.value, imported);
    assert.deepEqual(hostImported, imported); assert.equal(imported.trust, 'integrity-checked-untrusted');
    assert.deepEqual(imported.evidence, guestResult.evidence);
    const mutable = { project: guestResult.project };
    const inspecting = inspectDeclaredChainFProject(mutable);
    mutable.project = '{}';
    assert.equal((await inspecting).project, guestResult.project);
    cases.push({ studyId: request.studyId, unknowns: request.unknowns, caseSHA256: bound.caseSHA256,
      resultSHA256: sha(JSON.stringify(expected)), projectSHA256: sha(guestResult.project),
      costPerKgAccepted: cost.costPerKgAccepted, financiallyRankable: cost.financiallyRankable });
    const damaged = JSON.parse(guestResult.project);
    damaged.revisions[0].document.authoredRecords[0].effective.flow.id = 'tampered';
    await assert.rejects(() => guest('inspectChainFProject', { project: JSON.stringify(damaged) }));
    await assert.rejects(() => agent.inspectChainFProject({ project: JSON.stringify(damaged) }));
  }
  const valid = { studyId: 'synthetic:reference:pellet-a', unknowns: [] };
  for (const bad of [{ ...valid, studyId: 'other' }, { ...valid, unknowns: ['energy','energy'] },
    { ...valid, unknowns: ['other'] }, { ...valid, source: {} }]) {
    await assert.rejects(() => guest('runChainF', bad));
    await assert.rejects(() => agent.runChainF(bad), { code: 'VALIDATION_FAILED' });
  }
  await assert.rejects(() => direct.describe('other'));
  const declared = await direct.describe(valid.studyId);
  await assert.rejects(() => direct.bind({ ...declared, phaseId: 'other' }));
  const aborted = new AbortController(); aborted.abort();
  await assert.rejects(() => runDeclaredChainF(valid, catalogues, aborted.signal), { code: 'CANCELLED' });
  await assert.rejects(() => inspectDeclaredChainFProject({ project: '{}' }, aborted.signal), { code: 'CANCELLED' });
  const envelope = { protocolVersion: 1, runId, requestId: 'request:fixed-chain-f', capabilityToken: token,
    method: 'studies.runChainF', arguments: [valid] };
  assert.equal((await broker.dispatch(envelope)).ok, true);
  const conflict = await broker.dispatch(envelope);
  assert.equal(conflict.ok, false); assert.equal(conflict.error.code, 'IDEMPOTENCY_CONFLICT');
  const unauthorized = await broker.dispatch({ ...envelope, requestId: 'request:wrong-token', capabilityToken: '0'.repeat(64) });
  assert.equal(unauthorized.ok, false); assert.equal(unauthorized.error.code, 'INVALID_REQUEST');
  assert.ok(r1Methods.has('studies.runChainF') && r1Methods.has('studies.inspectChainFProject'));
  assert.equal(r1Contracts.registry.methods.find(m => m.name === 'studies.runChainF').availability, 'implemented');
  assert.match(files['packages/sdk/generated/crystal.d.ts'], /runChainF/);
  await native.finish('succeeded'); bridge.close(); broker.close(); assert.equal(networkCalls, 0);
  if (process.env.CRYSTAL_NATIVE_CHAIN_F_SDK_EVIDENCE_PATH) writeFileSync(process.env.CRYSTAL_NATIVE_CHAIN_F_SDK_EVIDENCE_PATH,
    JSON.stringify({ graph: Object.fromEntries(graph), generatedValidatorSHA256: sha(files['packages/contracts/generated/validators.mjs']),
      generatedSDKDeclarationSHA256: sha(files['packages/sdk/generated/crystal.d.ts']),
      testSubstitution: 'Global randomUUID fixed for deterministic IDs; production UUID variability and uniqueness are not qualified.', cases }), { flag: 'wx' });
});
