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
const files = generateNativeContracts(), graph = new Map();
const temporary = mkdtempSync(path.join(tmpdir(), 'crystal-liu-sdk-'));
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

test('saved Liu documentary response crosses the native SDK and host without device admission', async t => {
  let networkCalls = 0;
  t.mock.method(globalThis, 'fetch', () => { networkCalls++; throw Error('Unexpected network'); });
  const [{ WorkbenchProjectSession }, { DetectorResponseReferenceSession }, { R1Workbench },
    { createOwnedProjectStore, ownedProjectSchemaPins, ownedCatalogueContracts }, { MemoryProjectBackend },
    { r1Contracts }, { BridgeSession, capabilityToken, guestSdkFactorySource, BridgeFault },
    { WorkbenchAutomation }, { createAutomation }, { ArtifactStore, MemoryArtifactBackend },
    { defaultRunBudget }, { RationalArithmetic }, { FinancialArithmetic }, { EconomicsEngine }, { canonicalPackJson }] = await Promise.all([
    local('apps/headless/src/project-session.ts'), local('apps/headless/src/detector-response-reference-session.ts'),
    local('apps/headless/src/r1-workbench.ts'), local('packages/projects/src/owned-project-contracts.ts'),
    local('packages/projects/src/store.ts'), local('apps/headless/src/r1-contracts.ts'), local('packages/runner/src/bridge.ts'),
    local('apps/headless/src/workbench-automation.ts'), local('apps/headless/src/automation.ts'),
    local('packages/artifacts/src/store.ts'), local('packages/runner/src/run-controller.ts'),
    local('packages/core/src/rational.ts'), local('packages/economics/src/decimal.ts'),
    local('packages/economics/src/evaluate.ts'), local('packages/data/src/pack.ts'),
  ]);
  const projectId = 'project:liu-sdk', inputs = {};
  const source = { documentId: 'doc:liu-sdk', revision: 1, source: '', hash: await hash('') };
  const input = { revision: 1, schemaId: 'urn:crystal:v1:JsonRecord', schemaVersion: '1',
    schemaHash: ownedProjectSchemaPins.JsonRecord, inputs, hash: await hash('{}') };
  const document = { source, input, packs: [], priceOverrides: {}, authoredRecords: [], preferences: {} };
  const makeStore = backend => createOwnedProjectStore(backend, { hash, timestamp: () => '2026-12-19T00:00:00.000Z' });
  const initial = await WorkbenchProjectSession.open(makeStore(new MemoryProjectBackend()), projectId, 'Liu reference', document);
  const saved = await new DetectorResponseReferenceSession(initial, hash).save(initial.state.project.revision);
  const portable = await initial.export(), backend = new MemoryProjectBackend(), store = makeStore(backend);
  await store.import(portable, projectId);
  const project = await WorkbenchProjectSession.open(store, projectId, 'Unused', document);
  const services = { contracts: ownedCatalogueContracts, createRational: () => new RationalArithmetic(),
    createMoney: () => new FinancialArithmetic(), createEconomics: () => new EconomicsEngine(ownedCatalogueContracts),
    hashText: hash, now: () => performance.now(), yieldControl: () => new Promise(resolve => setTimeout(resolve, 0)) };
  const environment = { services, packs: [], input, close() {} };
  const workbench = new R1Workbench(project, environment, backend, { baseURL: 'unused',
    identity: { releaseId: 'test:liu', sourceCommit: 'test', sdkVersion: 'test', runtimeVersion: 'test' } }, true, []);
  const artifacts = new ArtifactStore({ projectId, backend: new MemoryArtifactBackend(), validators: r1Contracts.validators,
    authorizeSelection: () => false });
  const token = capabilityToken(), runId = 'run:liu-sdk';
  const native = workbench.native({ runId, source, input, budget: defaultRunBudget, store: artifacts,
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
  const automation = new WorkbenchAutomation({ enabled: true, identity: { releaseId: 'test:liu', sourceCommit: 'test',
    sdkVersion: 'test', runtimeVersion: 'test', compilerVersion: 'not-run', bindings: [], registry: r1Contracts.registry },
    hash, readLiuDetectorResponse: request => workbench.readLiuDetectorResponse(request),
    compile: () => { throw Error('Unexpected compilation'); }, start: () => { throw Error('Unexpected run'); } }, input);
  const agent = createAutomation({ automation: (method, request) => automation.dispatch(method, request) });
  const request = { projectId, expectedRevision: saved.revision, bindingSHA256: saved.record.bindingSHA256, wavelengthNm: 620 };
  const sdkRead = async r => JSON.parse(JSON.stringify(await sdk.studies.readLiuDetectorResponse(guestJson(JSON.stringify(r)))));
  const before = await project.export(), results = [];
  for (const wavelengthNm of [620, 970, 800]) {
    const selector = { ...request, wavelengthNm };
    const result = await sdkRead(selector);
    assert.deepEqual(await agent.readLiuDetectorResponse(selector), result);
    const response = await agent.dispatch({ protocolVersion: 1, requestId: 'request:liu', method: 'readLiuDetectorResponse', arguments: selector });
    assert.equal(response.ok, true); assert.deepEqual(response.value, result);
    assert.equal(result.projectId, projectId); assert.equal(result.bindingSHA256, request.bindingSHA256);
    assert.equal(result.sourceRecordSHA256, saved.record.sourceRecordSHA256);
    assert.deepEqual(result.source, saved.record.source);
    assert.equal(result.source.rights.license, 'CC BY 4.0');
    assert.equal(result.source.facts.biasV, -2); assert.equal(result.source.facts.unmatchedNoiseBiasV, -1);
    assert.deepEqual(result.context, { temperatureK: null, orientation: null, activeAreaM2: null, experimentalUncertainty: null, enbwHz: null });
    assert.equal(result.spectralResult.status, 'unknown'); assert.equal(result.spectralResult.reason, 'ORIENTATION_UNKNOWN');
    assert.equal(result.noiseJoin, 'unavailable-bias-mismatch'); assert.equal(result.detectorQualification, 'unknown');
    assert.deepEqual(result.reported, saved.record.source.facts.pairs.find(p => p.wavelengthNm === wavelengthNm) ?? null);
    results.push(result);
  }
  for (const [bad, code] of [[{ ...request, projectId: 'project:other' }, 'REVISION_CONFLICT'],
    [{ ...request, expectedRevision: saved.revision - 1 }, 'REVISION_CONFLICT'],
    [{ ...request, bindingSHA256: '0'.repeat(64) }, 'VALIDATION_FAILED']]) {
    await assert.rejects(sdkRead(bad), error => error.code === code);
    await assert.rejects(agent.readLiuDetectorResponse(bad), { code });
  }
  for (const bad of [{ ...request, wavelengthNm: 0 }, { ...request, wavelengthNm: 1000001 }, { ...request, extra: true }]) {
    await assert.rejects(sdkRead(bad)); await assert.rejects(agent.readLiuDetectorResponse(bad));
  }
  const assertDependencyFailure = async () => {
    await assert.rejects(workbench.readLiuDetectorResponse(request), { code: 'DEPENDENCY_UNAVAILABLE' });
    await assert.rejects(sdkRead(request), error => error.code === 'DEPENDENCY_UNAVAILABLE');
    await assert.rejects(agent.readLiuDetectorResponse(request), { code: 'DEPENDENCY_UNAVAILABLE' });
    const response = await agent.dispatch({ protocolVersion: 1, requestId: 'request:dependency',
      method: 'readLiuDetectorResponse', arguments: request });
    assert.equal(response.ok, false); assert.equal(response.error.code, 'DEPENDENCY_UNAVAILABLE');
  };
  environment.packs.push({ id: 'pack:other', version: '1', manifestSHA256: '0'.repeat(64) });
  await assertDependencyFailure();
  environment.packs.pop();
  environment.input = { ...input, schemaHash: '0'.repeat(64) };
  await assertDependencyFailure();
  environment.input = input;
  assert.equal(await project.export(), before); assert.equal(await backend.get(projectId), before);
  const changed = structuredClone(saved.record); delete changed.bindingSHA256;
  changed.source.facts.pairs[0].eqePercent = 90; changed.bindingSHA256 = await hash(canonicalPackJson(changed));
  // A single rehashed alteration must fail independently of duplicate detection.
  const alteredBackend = new MemoryProjectBackend();
  const altered = await WorkbenchProjectSession.open(makeStore(alteredBackend), projectId, 'Altered fixture',
    { ...document, authoredRecords: [changed] });
  const alteredBytes = await altered.export();
  await assert.rejects(new DetectorResponseReferenceSession(altered, hash)
    .read(projectId, altered.state.project.revision, changed.bindingSHA256, 620), { code: 'VALIDATION_FAILED' });
  assert.equal(await altered.export(), alteredBytes); assert.equal(await alteredBackend.get(projectId), alteredBytes);
  // Duplicate valid records also invalidate the SDK and host read.
  await project.appendAuthoredRecords(saved.revision, [saved.record]);
  const corrupt = { ...request, expectedRevision: project.state.project.revision };
  const corruptBytes = await project.export();
  await assert.rejects(sdkRead(corrupt), error => error.code === 'VALIDATION_FAILED');
  await assert.rejects(agent.readLiuDetectorResponse(corrupt), { code: 'VALIDATION_FAILED' });
  assert.equal(await project.export(), corruptBytes); assert.equal(await backend.get(projectId), corruptBytes);
  await native.finish('succeeded'); bridge.close(); broker.close();
  assert.equal(networkCalls, 0);
  if (process.env.CRYSTAL_NATIVE_LIU_EVIDENCE === '1') console.log('NATIVE_LIU_EVIDENCE ' + JSON.stringify({
    graph: Object.fromEntries(graph), validatorSHA256: sha(files['packages/contracts/generated/validators.mjs']),
    portableSHA256: sha(portable), results, checks: 'controlled native SDK/host, saved project, unknown context, tamper and no network',
  }));
});
