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
  const hostEnvelope = JSON.parse(readFileSync(path.join(root, 'packages/contracts/schemas/v1/HostCommand.schema.json')));
  assert.deepEqual([...hostEnvelope.properties.method.enum].sort(), registry.methods.filter(m => m.surface === 'host').map(m => m.name).sort());
  console.log('NATIVE_STUDY_CUSTODY ' + JSON.stringify({ validatorSHA256: sha(files['packages/contracts/generated/validators.mjs']),
    manifestSHA256: sha(files['packages/contracts/generated/manifest.json']), loaded: Object.fromEntries([...loaded].sort()),
    sdkDeclarationSyntaxOnly: true, browserOrCompilerQualified: false }));
});

test('native SDK and agent inspect a pinned documentary MgO case without claiming a physical cost', async () => {
  const [
    { createR1NativeRun }, { r1Contracts }, { BridgeSession, BridgeFault, capabilityToken, guestSdkFactorySource },
    { WorkbenchAutomation }, { createAutomation }, { WorkbenchProjectSession }, { SharedMaterialStudySession },
    { createOwnedProjectStore, ownedProjectSchemaPins, ownedCatalogueContracts }, { MemoryProjectBackend },
    { ArtifactStore, MemoryArtifactBackend }, { defaultRunBudget }, { createCeramicRegistry, ceramicPack },
    { RationalArithmetic }, { FinancialArithmetic }, { EconomicsEngine }, mgo, { buildStudyProcessReferenceLink },
    { replayPortableSourceStudy },
  ] = await Promise.all([
    local('apps/headless/src/r1-native.ts'), local('apps/headless/src/r1-contracts.ts'), local('packages/runner/src/bridge.ts'),
    local('apps/headless/src/workbench-automation.ts'), local('apps/headless/src/automation.ts'),
    local('apps/headless/src/project-session.ts'), local('apps/headless/src/shared-material-study-session.ts'),
    local('packages/projects/src/owned-project-contracts.ts'), local('packages/projects/src/store.ts'),
    local('packages/artifacts/src/store.ts'), local('packages/runner/src/run-controller.ts'),
    local('tests/fixtures/real-study-catalogue.mjs'), local('packages/core/src/rational.ts'),
    local('packages/economics/src/decimal.ts'), local('packages/economics/src/evaluate.ts'),
    local('packages/data/src/mgo-process-reference.ts'), local('packages/data/src/study-process-reference-link.ts'),
    local('apps/headless/src/portable-source-study-replay.ts'),
  ]);
  const catalogues = await createCeramicRegistry();
  const catalogue = await catalogues.open('jarvis-curated@1', { budget: { maxRecords: 5000, maxShards: 64, maxBytes: 16777216, maxMilliseconds: 30000 } });
  const source = { documentId: 'doc:mgo-cost', revision: 1, source: '', hash: await hash('') };
  const input = { revision: 1, schemaId: 'urn:crystal:v1:JsonRecord', schemaVersion: '1',
    schemaHash: ownedProjectSchemaPins.JsonRecord, inputs: {}, hash: await hash('{}') };
  const document = { source, input, packs: [ceramicPack], priceOverrides: {}, authoredRecords: [], preferences: {} };
  const backend = new MemoryProjectBackend(), store = createOwnedProjectStore(backend, { hash, timestamp: () => '2026-12-19T00:00:00.000Z' });
  const projectId = 'project:mgo-cost';
  let project = await WorkbenchProjectSession.open(store, projectId, 'Conditional MgO evidence', document);
  let study = new SharedMaterialStudySession(project, async () => catalogue, hash, () => {});
  const prefix = 'jarvis:v11:f9e0a3309f0000d5de1ec9e49c93963109ea45e63f451103f8f6595d2eabf7f5:JVASP-116';
  const saved = await study.saveSharedMaterialStudy({ phaseId: prefix + ':phase', structureId: prefix + ':structure',
    requestedConditions: { temperature: { value: 300, unit: 'K' } } }, project.state.project.revision);
  const routes = await Promise.all([mgo.mgoRouteReferenceId, mgo.mgoDolomiteRouteReferenceId].map(id => mgo.sealMgoLiteratureRouteReference(hash, id)));
  const prices = await Promise.all([mgo.mgoEiaIndustrialPriceReferenceId, mgo.mgoEiaMassachusettsPriceReferenceId]
    .map(id => mgo.sealMgoEiaIndustrialPriceReference(projectId, ownedCatalogueContracts, hash, id)));
  const money = new FinancialArithmetic();
  const worksheet = mgo.buildMgoCostWorksheet({ currency: null, priceDate: null, location: null,
    batchCostAssumptions: Object.fromEntries(mgo.mgoCostCategories.map(category => [category, null])) }, 1, '', money);
  const link = await buildStudyProcessReferenceLink(projectId, saved.record, routes[0], worksheet, hash);
  await project.appendAuthoredRecords(project.state.project.revision, [...routes, ...prices, worksheet, link]);
  const assume = value => ({ status: 'user-assumption', value, rationale: 'Hypothetical accounting fixture only.' });
  const unknown = () => ({ status: 'unknown', rationale: 'No measurement or qualified evidence supplied.' });
  const cases = mgo.createBlankMgoCostScenarioCases().map((scenario, i) => {
    for (const key of Object.keys(scenario.basis)) if (key !== 'annualOutput') scenario.basis[key] = assume({
      batchInputQuantity: '180', batchInputUnit: 'g', productForm: 'powder',
    }[key] ?? 'Declared hypothetical ' + key);
    scenario.basis.annualOutput = { status: 'one-off', rationale: 'Hypothetical one-off batch.' };
    scenario.assumedAcceptedOutputKg = assume(i ? '20' : '10');
    let n = 0;
    for (const category of mgo.mgoCostCategories) if (category !== 'energy') {
      const amount = String((++n + i) * 10);
      for (const variant of ['low', 'base', 'high']) scenario.costs[category][variant] = assume(amount);
    }
    return { id: scenario.id, scenario, routeReference: { id: routes[i].id, bindingSHA256: routes[i].bindingSHA256 },
      equipmentCapitalAllocationBasis: assume('Hypothetical per batch'),
      energyBenchmarkUse: { sourceReference: { id: prices[i].id, bindingSHA256: prices[i].bindingSHA256 },
        currencyMapping: { status: 'user-assumption', targetCurrency: 'USD', sourceCentsPerCurrencyUnit: '100', rationale: 'Explicit cents mapping.' },
        periodApplicability: assume('Hypothetical period'), locationApplicability: assume('Hypothetical location'),
        assumedEnergyKwh: Object.fromEntries(['low', 'base', 'high'].map(variant => [variant,
          { status: 'user-assumption', quantity: '1000', unit: 'kWh', rationale: 'Hypothetical energy only.' }])) } };
  });
  const comparisonInput = { projectId, currency: 'USD', priceDate: '2025-12-31', location: 'Hypothetical location',
    rationale: 'Conditional accounting fixture, not a manufacturing estimate.', cases };
  const comparisons = [];
  for (const mutate of [
    () => {},
    value => { value.cases[0].scenario.basis.productForm = assume('pellet'); },
    value => { value.cases[0].energyBenchmarkUse.assumedEnergyKwh.base.unit = 'MWh'; },
    value => { value.cases[0].energyBenchmarkUse.currencyMapping.sourceCentsPerCurrencyUnit = '1'; },
    value => { value.cases[0].scenario.basis.yieldBasis = unknown(); value.cases[0].scenario.basis.qualityBasis = unknown(); },
  ]) {
    const candidate = structuredClone(comparisonInput); mutate(candidate);
    const plan = await mgo.planVerifiedMgoRouteCostScenarioComparisonAppend(project.document.authoredRecords, projectId, candidate, money, hash, ownedCatalogueContracts);
    const comparison = await mgo.sealMgoRouteCostScenarioComparison(candidate, plan.record.version, money, hash);
    await project.appendAuthoredRecords(project.state.project.revision, [comparison]); comparisons.push(comparison);
  }
  project = await WorkbenchProjectSession.open(store, projectId, 'Conditional MgO evidence', document);
  study = new SharedMaterialStudySession(project, async () => catalogue, hash, () => {});
  const services = { catalogues, contracts: ownedCatalogueContracts, Decimal: undefined, createRational: () => new RationalArithmetic(),
    createMoney: () => new FinancialArithmetic(), createEconomics: () => new EconomicsEngine(ownedCatalogueContracts),
    now: () => performance.now(), yieldControl: () => new Promise(resolve => setTimeout(resolve, 0)), hashText: hash };
  const artifacts = new ArtifactStore({ projectId, backend: new MemoryArtifactBackend(), validators: r1Contracts.validators, authorizeSelection: () => false });
  const runId = 'run:mgo-cost', token = capabilityToken();
  const native = createR1NativeRun({ runId, source, input, budget: defaultRunBudget, store: artifacts, signal: new AbortController().signal,
    services, emitLog: () => { throw Error('Unexpected run activity'); },
    readSharedStudyConditionalCost: request => study.readSharedStudyConditionalCost(request) });
  const broker = native.createBroker(token);
  const bridge = new BridgeSession(runId, { contracts: r1Contracts, capabilityToken: token,
    send(request, complete, signal) {
      if (signal.aborted) throw Error('Cancelled transport');
      void broker.dispatch(JSON.parse(JSON.stringify(request))).then(response => complete(JSON.parse(JSON.stringify(response))));
    } });
  const realm = createContext(Object.create(null));
  const factory = runInContext(guestSdkFactorySource, realm, { timeout: 1000 });
  const guestJson = runInContext('(text => JSON.parse(text))', realm, { timeout: 1000 });
  const sdk = factory(() => 0, '{}', JSON.stringify(bridge.methodNames), async (index, payload, invalid) => {
    const name = bridge.methodNames[index];
    const attempt = invalid ? bridge.rejectAttempt(name, new BridgeFault(JSON.parse(payload).code, 'Invalid guest data'))
      : bridge.start(name, JSON.parse(payload));
    return JSON.stringify(await attempt.promise);
  });
  const automation = new WorkbenchAutomation({ enabled: true, identity: { releaseId: 'test:native', sourceCommit: 'test',
    sdkVersion: 'test', runtimeVersion: 'test', compilerVersion: 'not-run', bindings: [], registry: r1Contracts.registry }, hash,
    readSharedStudyConditionalCost: request => study.readSharedStudyConditionalCost(request),
    compile: () => { throw Error('Unexpected compilation'); }, start: () => { throw Error('Unexpected run'); } }, input);
  const agent = createAutomation({ automation: (method, request) => automation.dispatch(method, request) });
  const before = await project.export(), revision = project.state.project.revision;
  const request = { projectId, expectedRevision: revision, studyBindingSHA256: saved.record.bindingSHA256,
    linkBindingSHA256: link.bindingSHA256, comparisonBindingSHA256: comparisons[0].bindingSHA256, caseId: 'case-a' };
  const readSdk = async value => JSON.parse(JSON.stringify(await sdk.studies.readConditionalCost(guestJson(JSON.stringify(value)))));
  const result = await readSdk(request);
  assert.deepEqual(await agent.readSharedStudyConditionalCost(request), result);
  assert.equal(result.study.bindingSHA256, saved.record.bindingSHA256);
  assert.equal(result.study.material.measuredSpecimen.status, 'unknown');
  assert.equal(result.documentaryLink.bindingSHA256, link.bindingSHA256);
  assert.equal(result.route.bindingSHA256, routes[0].bindingSHA256);
  assert.equal(result.worksheet.id, worksheet.id);
  assert.equal(result.worksheetSummary.fullCost, false);
  assert.equal(result.physicalJoin, 'not-admitted');
  assert.equal(result.comparison.result.costPerAcceptedKg, null);
  assert.equal(result.comparisonSummary.financiallyRankable, false);
  assert.equal(result.priceReference.id, prices[0].id);
  assert.equal(result.priceReference.unit, 'cents per kilowatthour');
  const projection = result.comparisonSummary.conditionalEnergyCostProjections.find(value => value.variant === 'base');
  assert.equal(projection.status, 'per-user-assumed-output-kg');
  // Independent arithmetic from the declared non-energy amounts and pinned
  // cents/kWh values. Tolerance is below one cent for floating-point comparison.
  const expected = [210 + 8.51 * 1000 / 100, 270 + 19.04 * 1000 / 100];
  for (let i = 0; i < 2; i++) {
    assert.ok(Math.abs(Number(projection.cases[i].conditionalBatchAmount) - expected[i]) < 1e-9);
    assert.ok(Math.abs(Number(projection.cases[i].comparisonAmount) - expected[i] / [10, 20][i]) < 1e-9);
  }
  assert.ok(Math.abs(Number(projection.differenceBMinusA) - (expected[1] / 20 - expected[0] / 10)) < 1e-9);
  for (const [bad, code] of [
    [{ ...request, projectId: 'project:other' }, 'REVISION_CONFLICT'],
    [{ ...request, expectedRevision: revision - 1 }, 'REVISION_CONFLICT'],
    [{ ...request, studyBindingSHA256: '0'.repeat(64) }, 'VALIDATION_FAILED'],
    [{ ...request, linkBindingSHA256: '0'.repeat(64) }, 'VALIDATION_FAILED'],
    [{ ...request, caseId: 'case-b' }, 'VALIDATION_FAILED'],
    ...comparisons.slice(1, 4).map(value => [{ ...request, comparisonBindingSHA256: value.bindingSHA256 }, 'VALIDATION_FAILED']),
  ]) {
    await assert.rejects(readSdk(bad), error => error.code === code);
    await assert.rejects(agent.readSharedStudyConditionalCost(bad), { code });
  }
  const unknownRequest = { ...request, comparisonBindingSHA256: comparisons[4].bindingSHA256 };
  const unknownResult = await readSdk(unknownRequest);
  assert.deepEqual(await agent.readSharedStudyConditionalCost(unknownRequest), unknownResult);
  assert.equal(unknownResult.comparison.cases[0].scenario.basis.yieldBasis.status, 'unknown');
  assert.equal(unknownResult.comparisonSummary.conditionalEnergyCostProjections.find(value => value.variant === 'base').status, 'abstained');
  const replay = await replayPortableSourceStudy(before, catalogue, hash);
  assert.equal(replay.documentaryLinks[0].bindingSHA256, link.bindingSHA256);
  assert.equal(await project.export(), before); assert.equal(await backend.get(projectId), before);
  const tampered = structuredClone(link); tampered.physicalJoin = 'admitted'; delete tampered.bindingSHA256;
  tampered.bindingSHA256 = await hash(JSON.stringify(tampered));
  await project.appendAuthoredRecords(revision, [tampered]);
  const corrupted = await project.export();
  const corruptRequest = { ...request, expectedRevision: project.state.project.revision };
  await assert.rejects(readSdk(corruptRequest));
  await assert.rejects(agent.readSharedStudyConditionalCost(corruptRequest));
  await assert.rejects(replayPortableSourceStudy(corrupted, catalogue, hash));
  assert.equal(await project.export(), corrupted); assert.equal(await backend.get(projectId), corrupted);
  bridge.close(); await native.finish('succeeded');
  if (process.env.CRYSTAL_NATIVE_MGO_EVIDENCE === '1') {
    const resultText = JSON.stringify(result);
    console.log('NATIVE_MGO_ARTIFACT ' + JSON.stringify({
      portableSHA256: sha(before), portableBase64: Buffer.from(before).toString('base64'),
      resultSHA256: sha(resultText), resultBase64: Buffer.from(resultText).toString('base64'),
      validatorSHA256: sha(files['packages/contracts/generated/validators.mjs']),
      manifestSHA256: sha(files['packages/contracts/generated/manifest.json']),
      loaded: Object.fromEntries([...loaded].sort()),
    }));
  }
});
