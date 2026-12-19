import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { registerHooks, stripTypeScriptTypes } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createContext, runInContext } from 'node:vm';
import { generateNativeContracts } from '../scripts/generate-contracts-native.mjs';

// Explicit isolated test profile. Only the genuine native validator output is
// substituted for the absent generated module. No hosted code is loaded.
const root = path.resolve(fileURLToPath(new URL('../', import.meta.url)));
const sha = value => createHash('sha256').update(value).digest('hex');
const hash = async text => sha(text);
const files = generateNativeContracts();
const temporary = mkdtempSync(path.join(tmpdir(), 'crystal-study-native-'));
const validatorPath = path.join(temporary, 'validators.mjs');
writeFileSync(validatorPath, files['packages/contracts/generated/validators.mjs'], { flag: 'wx' });
const generatedPath = path.join(root, 'packages/contracts/generated/validators.mjs');
const loaded = new Map();
const hook = registerHooks({
  resolve(specifier, context, next) {
    if (specifier.startsWith('node:')) return next(specifier, context);
    if (!specifier.startsWith('.') && !specifier.startsWith('file:')) throw Error('Foreign import held: ' + specifier);
    const url = new URL(specifier, context.parentURL);
    if (url.protocol !== 'file:') throw Error('Non-file import held');
    const target = path.resolve(fileURLToPath(url));
    if (target === generatedPath) return { url: pathToFileURL(validatorPath).href, shortCircuit: true };
    if (!target.startsWith(root + path.sep) || target.split(path.sep).includes('node_modules'))
      throw Error('Outside first-party source graph: ' + target);
    return next(specifier, context);
  },
  load(url, context, next) {
    if (url.startsWith('node:')) return next(url, context);
    const target = path.resolve(fileURLToPath(url));
    if (target === validatorPath) {
      assert.equal(sha(readFileSync(target)), sha(files['packages/contracts/generated/validators.mjs']));
    } else {
      if (!target.startsWith(root + path.sep)) throw Error('Outside first-party load: ' + target);
      loaded.set(path.relative(root, target).replaceAll('\\', '/'), sha(readFileSync(target)));
    }
    return next(url, context);
  },
});
after(() => { hook.deregister(); unlinkSync(validatorPath); rmdirSync(temporary); });
const local = relative => import(pathToFileURL(path.join(root, relative)).href);

test('native SDK bridge and agent dispatch revalidate the same saved source studies without writes', async () => {
  const [
    { createR1NativeRun }, { r1Contracts }, { BridgeSession, BridgeFault, capabilityToken, guestSdkFactorySource },
    { WorkbenchAutomation }, { createAutomation }, { WorkbenchProjectSession }, { SharedMaterialStudySession },
    { createOwnedProjectStore, ownedProjectSchemaPins, ownedCatalogueContracts },
    { MemoryProjectBackend }, { ArtifactStore, MemoryArtifactBackend }, { defaultRunBudget },
    { createCeramicRegistry, ceramicPack }, { RationalArithmetic }, { FinancialArithmetic },
    { EconomicsEngine }, { replayPortableSourceStudy }, { canonicalPackJson }, { catalogueSnapshot },
  ] = await Promise.all([
    local('apps/headless/src/r1-native.ts'), local('apps/headless/src/r1-contracts.ts'),
    local('packages/runner/src/bridge.ts'), local('apps/headless/src/workbench-automation.ts'),
    local('apps/headless/src/automation.ts'), local('apps/headless/src/project-session.ts'),
    local('apps/headless/src/shared-material-study-session.ts'), local('packages/projects/src/owned-project-contracts.ts'),
    local('packages/projects/src/store.ts'), local('packages/artifacts/src/store.ts'),
    local('packages/runner/src/run-controller.ts'), local('tests/fixtures/real-study-catalogue.mjs'),
    local('packages/core/src/rational.ts'), local('packages/economics/src/decimal.ts'),
    local('packages/economics/src/evaluate.ts'), local('apps/headless/src/portable-source-study-replay.ts'),
    local('packages/data/src/pack.ts'), local('packages/data/src/catalogue.ts'),
  ]);
  const catalogues = await createCeramicRegistry();
  const catalogue = await catalogues.open('jarvis-curated@1', { budget: { maxRecords: 5000, maxShards: 64, maxBytes: 16777216, maxMilliseconds: 30000 } });
  const snapshot = catalogueSnapshot(catalogue);
  const backend = new MemoryProjectBackend();
  const store = createOwnedProjectStore(backend, { hash, timestamp: () => '2026-12-19T00:00:00.000Z' });
  const source = { documentId: 'doc:study-native', revision: 1, source: '', hash: await hash('') };
  const input = { revision: 1, schemaId: 'urn:crystal:v1:JsonRecord', schemaVersion: '1',
    schemaHash: ownedProjectSchemaPins.JsonRecord, inputs: {}, hash: await hash('{}') };
  const document = { source, input, packs: [ceramicPack], priceOverrides: {}, authoredRecords: [], preferences: {} };
  let project = await WorkbenchProjectSession.open(store, 'project:study-native', 'Native study', document);
  let study = new SharedMaterialStudySession(project, async () => catalogue, hash, () => {});
  const records = [];
  for (const n of [1, 2]) {
    const saved = await study.saveSharedMaterialStudy({ phaseId: 'literature:ma14247674:phase:hp' + n + '-spinel',
      specimenId: 'literature:ma14247674:specimen:hp' + n,
      requestedConditions: { temperature: { value: n === 1 ? 300 : 400, unit: 'K' } } }, project.state.project.revision);
    records.push(saved.record);
  }
  project = await WorkbenchProjectSession.open(store, 'project:study-native', 'Native study', document);
  study = new SharedMaterialStudySession(project, async () => catalogue, hash, () => {});
  const revision = project.state.project.revision;
  const read = (projectId, expectedRevision, bindingSHA256) => study.readSharedMaterialStudy(projectId, expectedRevision, bindingSHA256);
  const createRational = () => new RationalArithmetic();
  const services = { catalogues, contracts: ownedCatalogueContracts, Decimal: undefined, createRational,
    createMoney: () => new FinancialArithmetic(), createEconomics: () => new EconomicsEngine(ownedCatalogueContracts),
    now: () => performance.now(), yieldControl: () => new Promise(resolve => setTimeout(resolve, 0)), hashText: hash };
  const artifacts = new ArtifactStore({ projectId: 'project:study-native', backend: new MemoryArtifactBackend(),
    validators: r1Contracts.validators, authorizeSelection: () => false });
  const runId = 'run:study-native', token = capabilityToken();
  const native = createR1NativeRun({ runId, source, input, budget: defaultRunBudget, store: artifacts,
    signal: new AbortController().signal, services, emitLog: () => { throw Error('Unexpected model/log activity'); },
    readSharedMaterialStudy: read });
  const broker = native.createBroker(token);
  const bridge = new BridgeSession(runId, { contracts: r1Contracts, capabilityToken: token,
    send(request, complete, signal) {
      if (signal.aborted) throw Error('Cancelled transport');
      void broker.dispatch(JSON.parse(JSON.stringify(request))).then(response => complete(JSON.parse(JSON.stringify(response))));
    } });
  // This is the maintained guest SDK factory. Its JSON text boundary matches
  // the runtime adapter. The VM is a test realm, not a sandbox qualification.
  const realm = createContext(Object.create(null));
  const factory = runInContext(guestSdkFactorySource, realm, { timeout: 1000 });
  const guestJson = runInContext('(text => JSON.parse(text))', realm, { timeout: 1000 });
  const sdk = factory(() => 0, '{}', JSON.stringify(bridge.methodNames), async (index, payload, invalid) => {
    const name = bridge.methodNames[index];
    const attempt = invalid
      ? bridge.rejectAttempt(name, new BridgeFault(JSON.parse(payload).code, 'Guest arguments are not bounded JSON data.'))
      : bridge.start(name, JSON.parse(payload));
    return JSON.stringify(await attempt.promise);
  });
  const automation = new WorkbenchAutomation({ enabled: true, identity: { releaseId: 'test:native', sourceCommit: 'test',
    sdkVersion: 'test', runtimeVersion: 'test', compilerVersion: 'not-run', bindings: [], registry: r1Contracts.registry },
    hash, readSharedMaterialStudy: request => read(request.projectId, request.expectedRevision, request.bindingSHA256),
    compile: () => { throw Error('Unexpected compilation'); }, start: () => { throw Error('Unexpected run'); } }, input);
  const agent = createAutomation({ automation: (method, request) => automation.dispatch(method, request) });
  const before = await project.export();
  for (const record of records) {
    const request = { projectId: 'project:study-native', expectedRevision: revision, bindingSHA256: record.bindingSHA256 };
    assert.deepEqual(JSON.parse(JSON.stringify(await sdk.studies.read(guestJson(JSON.stringify(request))))), record);
    assert.deepEqual(await agent.readSharedMaterialStudy(request), record);
    const response = await agent.dispatch({ protocolVersion: 1, requestId: 'request:study', method: 'readSharedMaterialStudy', arguments: request });
    assert.equal(response.ok, true); assert.deepEqual(response.value, record);
    assert.equal(record.material.atomicStructure.status, 'unknown');
    assert.equal(record.material.measuredSpecimen.conditions.chemicalPurity.status, 'unknown');
    assert.ok(record.properties.every(p => p.subject.id === record.material.specimenId && p.eligibility.status === 'unknown'));
    for (const [bad, code] of [
      [{ ...request, projectId: 'project:other' }, 'REVISION_CONFLICT'],
      [{ ...request, expectedRevision: revision - 1 }, 'REVISION_CONFLICT'],
      [{ ...request, bindingSHA256: '0'.repeat(64) }, 'VALIDATION_FAILED'],
      [{ ...request, phaseId: 'literature:ma14247674:phase:hp2-spinel' }, 'VALIDATION_FAILED'],
      [{ ...request, requestedConditions: { temperature: { value: 300, unit: 'Pa' } } }, 'VALIDATION_FAILED'],
    ]) {
      await assert.rejects(sdk.studies.read(guestJson(JSON.stringify(bad))), error => error.code === code);
      await assert.rejects(agent.readSharedMaterialStudy(bad), { code });
    }
  }
  const replay = await replayPortableSourceStudy(before, catalogue, hash);
  assert.deepEqual(replay.studies.map(s => s.bindingSHA256), records.map(s => s.bindingSHA256));
  assert.equal(await project.export(), before); assert.equal(await backend.get('project:study-native'), before);
  const { bindSharedMaterialStudy } = await local('packages/data/src/shared-material-study.ts');
  const phaseId = 'literature:ma14247674:phase:hp1-spinel', specimenId = 'literature:ma14247674:specimen:hp1';
  assert.throws(() => bindSharedMaterialStudy(snapshot, { phaseId, specimenId: 'literature:ma14247674:specimen:hp2' }));
  assert.throws(() => bindSharedMaterialStudy(snapshot, { phaseId, specimenId, requestedConditions: { temperature: { value: 300, unit: 'Pa' } } }));
  const tampered = structuredClone(records[0]); delete tampered.bindingSHA256;
  tampered.material.physicalProductForm.value = 'powder';
  tampered.bindingSHA256 = await hash(canonicalPackJson(tampered));
  // The appended corrupt record is deliberate fixture setup. Readback must
  // reject it through both public paths without altering any retained bytes.
  await project.appendAuthoredRecords(revision, [tampered]);
  const tamperRevision = project.state.project.revision, beforeTamperRead = await project.export();
  const tamperRequest = { projectId: 'project:study-native', expectedRevision: tamperRevision, bindingSHA256: tampered.bindingSHA256 };
  await assert.rejects(replayPortableSourceStudy(beforeTamperRead, catalogue, hash));
  await assert.rejects(sdk.studies.read(guestJson(JSON.stringify(tamperRequest))), error => error.code === 'VALIDATION_FAILED');
  await assert.rejects(agent.readSharedMaterialStudy(tamperRequest), { code: 'VALIDATION_FAILED' });
  const validRequest = { ...tamperRequest, bindingSHA256: records[0].bindingSHA256 };
  assert.deepEqual(JSON.parse(JSON.stringify(await sdk.studies.read(guestJson(JSON.stringify(validRequest))))), records[0]);
  assert.deepEqual(await agent.readSharedMaterialStudy(validRequest), records[0]);
  assert.equal(await project.export(), beforeTamperRead); assert.equal(await backend.get('project:study-native'), beforeTamperRead);
  const oversized = { ...validRequest, extra: 'x'.repeat(1048577) };
  await assert.rejects(sdk.studies.read(guestJson(JSON.stringify(oversized))), error => error.code === 'RESOURCE_LIMIT');
  await assert.rejects(agent.readSharedMaterialStudy(oversized), { code: 'RESOURCE_LIMIT' });
  const validators = await local('packages/contracts/generated/validators.mjs');
  const { isContractResourceLimit } = await local('packages/contracts/src/validation-fault.ts');
  assert.equal(validators.validateJsonValue('x'.repeat(8388609)), false);
  assert.equal(isContractResourceLimit(validators.validateJsonValue), true);
  assert.equal(validators.validateJsonValue(NaN), false);
  assert.equal(isContractResourceLimit(validators.validateJsonValue), false);
  const wrongToken = await broker.dispatch({ protocolVersion: 1, runId, requestId: 'request:forged', method: 'studies.read',
    arguments: [{ projectId: 'project:study-native', expectedRevision: revision, bindingSHA256: records[0].bindingSHA256 }],
    capabilityToken: '0'.repeat(64) });
  assert.equal(wrongToken.ok, false);
  bridge.close(); await native.finish('succeeded');
  const declarationSyntax = ['packages/contracts/generated/dtos.d.ts', 'packages/sdk/generated/crystal.d.ts'];
  for (const name of declarationSyntax) assert.doesNotThrow(() => stripTypeScriptTypes(files[name], { mode: 'strip' }));
  const registry = JSON.parse(readFileSync(path.join(root, 'packages/contracts/registry.json')));
  const envelope = JSON.parse(readFileSync(path.join(root, 'packages/contracts/schemas/v1/BridgeRequest.schema.json')));
  const asyncSdk = registry.methods.filter(m => m.surface === 'sdk' && m.execution === 'async').map(m => m.name).sort();
  assert.deepEqual([...envelope.properties.method.enum].sort(), asyncSdk);
  assert.ok(!envelope.properties.method.enum.includes('random'));
  console.log('NATIVE_STUDY_CUSTODY ' + JSON.stringify({ validatorSHA256: sha(files['packages/contracts/generated/validators.mjs']),
    manifestSHA256: sha(files['packages/contracts/generated/manifest.json']), loaded: Object.fromEntries([...loaded].sort()),
    sdkDeclarationSyntaxOnly: true, browserOrCompilerQualified: false }));
});
