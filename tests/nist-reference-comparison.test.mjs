import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { createContext, runInContext } from 'node:vm';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { generateNativeContracts } from '../scripts/generate-contracts-native.mjs';

// Use the genuine complete native generated validator, never a foreign package.
const root = path.resolve(fileURLToPath(new URL('../', import.meta.url)));
const sha = value => createHash('sha256').update(value).digest('hex');
const hash = async value => sha(value);
const files = generateNativeContracts();
const temporary = mkdtempSync(path.join(tmpdir(), 'crystal-nist-comparison-'));
const validatorPath = path.join(temporary, 'validators.mjs');
writeFileSync(validatorPath, files['packages/contracts/generated/validators.mjs'], { flag: 'wx' });
const generatedPath = path.join(root, 'packages/contracts/generated/validators.mjs');
const loaded = new Map();
const hook = registerHooks({
  resolve(specifier, context, next) {
    if (specifier.startsWith('node:')) return next(specifier, context);
    if (!specifier.startsWith('.') && !specifier.startsWith('file:')) throw Error('Foreign import held: ' + specifier);
    const target = path.resolve(fileURLToPath(new URL(specifier, context.parentURL)));
    if (target === generatedPath) return { url: pathToFileURL(validatorPath).href, shortCircuit: true };
    if (!target.startsWith(root + path.sep) || target.split(path.sep).includes('node_modules')) throw Error('Outside first-party graph: ' + target);
    return next(specifier, context);
  },
  load(url, context, next) {
    if (url === pathToFileURL(validatorPath).href) assert.equal(sha(readFileSync(validatorPath)), sha(files['packages/contracts/generated/validators.mjs']));
    else if (url.startsWith('file:')) {
      const target = fileURLToPath(url);
      loaded.set(path.relative(root, target).replaceAll('\\', '/'), sha(readFileSync(target)));
    }
    return next(url, context);
  }
});

test('actual workbench native SDK and host read reopened project with binding and cancellation guards', async t => {
  const network = t.mock.method(globalThis, 'fetch', () => { throw Error('Network access forbidden in native fixture'); });
  const [{ WorkbenchProjectSession }, { createOwnedProjectStore, ownedProjectSchemaPins, ownedCatalogueContracts },
    { MemoryProjectBackend }, { sealNistTransportReferenceV2 }, { prepareNistMeasurement },
    { R1Workbench }, { r1Contracts }, { BridgeSession, capabilityToken, guestSdkFactorySource, BridgeFault },
    { WorkbenchAutomation }, { createAutomation }, { ArtifactStore, MemoryArtifactBackend }, { defaultRunBudget },
    { RationalArithmetic }, { FinancialArithmetic }, { EconomicsEngine }] = await Promise.all([
    local('apps/headless/src/project-session.ts'), local('packages/projects/src/owned-project-contracts.ts'),
    local('packages/projects/src/store.ts'), local('packages/thermoelectric/src/nist-seebeck-reference-v2.ts'),
    local('packages/imports/src/nist-seebeck-comparison.ts'), local('apps/headless/src/r1-workbench.ts'),
    local('apps/headless/src/r1-contracts.ts'), local('packages/runner/src/bridge.ts'),
    local('apps/headless/src/workbench-automation.ts'), local('apps/headless/src/automation.ts'),
    local('packages/artifacts/src/store.ts'), local('packages/runner/src/run-controller.ts'),
    local('packages/core/src/rational.ts'), local('packages/economics/src/decimal.ts'), local('packages/economics/src/evaluate.ts')]);
  const projectId = 'project:nist-sdk';
  const reference = await sealNistTransportReferenceV2(projectId, hash);
  const fixture = { schema: 1, kind: 'nist-seebeck-measurement', id: 'fixture:nist-sdk', version: '1',
    origin: 'synthetic-fixture', referenceBindingSHA256: reference.bindingSHA256,
    rows: reference.documentary.rows.map(r => ({ temperature: { value: Number(r[0]), unit: 'K' },
      value: { value: Number(r[1]) + 1, unit: 'uV/K' }, uncertainty: null })) };
  const measurement = await prepareNistMeasurement(JSON.stringify(fixture), projectId, hash);
  const source = { documentId: 'doc:nist-sdk', revision: 1, source: '', hash: await hash('') };
  const input = { revision: 1, schemaId: 'urn:crystal:v1:JsonRecord', schemaVersion: '1',
    schemaHash: ownedProjectSchemaPins.JsonRecord, inputs: {}, hash: await hash('{}') };
  const document = { source, input, packs: [], priceOverrides: {}, authoredRecords: [reference, measurement], preferences: {} };
  const store = backend => createOwnedProjectStore(backend, { hash, timestamp: () => '2026-12-19T00:00:00.000Z' });
  const original = store(new MemoryProjectBackend()), initial = await WorkbenchProjectSession.open(original, projectId, 'NIST SDK', document);
  const backend = new MemoryProjectBackend(), destination = store(backend);
  const portable = await initial.export(); await destination.import(portable, projectId);
  const project = await WorkbenchProjectSession.open(destination, projectId, 'Unused', document);
  const revision = project.state.project.revision;
  const request = { projectId, expectedRevision: revision, measurementBindingSHA256: measurement.bindingSHA256,
    referenceBindingSHA256: reference.bindingSHA256, offset: 0, limit: 20 };
  const contracts = ownedCatalogueContracts, createRational = () => new RationalArithmetic();
  let gate;
  const hashText = async value => { if (gate) { const waiting = gate; gate = undefined; waiting.enter(); await waiting.release; } return hash(value); };
  const services = { contracts, createRational, createMoney: () => new FinancialArithmetic(),
    createEconomics: () => new EconomicsEngine(contracts), hashText, now: () => performance.now(),
    yieldControl: () => new Promise(resolve => setTimeout(resolve, 0)) };
  const environment = { services, packs: [], input, close() {} };
  const workbench = new R1Workbench(project, environment, backend, { baseURL: 'unused',
    identity: { releaseId: 'test:nist', sourceCommit: 'test', sdkVersion: 'test', runtimeVersion: 'test' } }, true, []);
  const read = request => workbench.compareNistSeebeckReference(request);
  const artifacts = new ArtifactStore({ projectId, backend: new MemoryArtifactBackend(), validators: r1Contracts.validators, authorizeSelection: () => false });
  const runId = 'run:nist-sdk', token = capabilityToken();
  const controller = new AbortController();
  const native = workbench.native({ runId, source, input, budget: defaultRunBudget, store: artifacts,
    signal: controller.signal, emitLog: () => { throw Error('Unexpected log'); } });
  const broker = native.createBroker(token);
  const bridge = new BridgeSession(runId, { contracts: r1Contracts, capabilityToken: token,
    send(message, complete, signal) { if (signal.aborted) throw Error('Cancelled');
      void broker.dispatch(JSON.parse(JSON.stringify(message))).then(response => complete(JSON.parse(JSON.stringify(response)))); } });
  const realm = createContext(Object.create(null)), factory = runInContext(guestSdkFactorySource, realm, { timeout: 1000 });
  const guestJson = runInContext('(text => JSON.parse(text))', realm, { timeout: 1000 });
  const sdk = factory(() => 0, '{}', JSON.stringify(bridge.methodNames), async (index, payload, invalid) => {
    const name = bridge.methodNames[index];
    const attempt = invalid ? bridge.rejectAttempt(name, new BridgeFault(JSON.parse(payload).code, 'Invalid guest data.')) : bridge.start(name, JSON.parse(payload));
    return JSON.stringify(await attempt.promise);
  });
  const automation = new WorkbenchAutomation({ enabled: true, identity: { releaseId: 'test:nist', sourceCommit: 'test',
    sdkVersion: 'test', runtimeVersion: 'test', compilerVersion: 'not-run', bindings: [], registry: r1Contracts.registry }, hash,
    compareNistSeebeckReference: read }, input);
  const agent = createAutomation({ automation: (method, value) => automation.dispatch(method, value) });
  const readSdk = value => sdk.studies.compareNistSeebeck(guestJson(JSON.stringify(value))).then(result => JSON.parse(JSON.stringify(result)));
  const result = await readSdk(request);
  assert.deepEqual(await agent.compareNistSeebeckReference(request), result);
  assert.equal(result.counts.matched, 32); assert.equal(result.points.length, 20);
  assert.ok(Math.abs(result.maeVPerK - 1e-6) <= 1e-18 && Math.abs(result.rmseVPerK - 1e-6) <= 1e-18);
  assert.equal(result.physicalIdentity, 'unknown'); assert.equal(result.referenceMetadata.material.direction, null);
  const tail = await readSdk({ ...request, offset: 20 });
  assert.equal(tail.points.at(-1).reference.flags[0], 'OUTSIDE_NOMINAL_TITLE_RANGE');
  for (const [bad, code] of [[{ ...request, projectId: 'project:other' }, 'REVISION_CONFLICT'], [{ ...request, expectedRevision: revision + 1 }, 'REVISION_CONFLICT'],
    [{ ...request, referenceBindingSHA256: '0'.repeat(64) }, 'VALIDATION_FAILED'], [{ ...request, measurementBindingSHA256: '0'.repeat(64) }, 'VALIDATION_FAILED'],
    [{ ...request, limit: 21 }, 'VALIDATION_FAILED'], [{ ...request, extra: true }, 'VALIDATION_FAILED']]) {
    await assert.rejects(readSdk(bad), { code }); await assert.rejects(agent.compareNistSeebeckReference(bad), { code });
  }
  assert.equal(await project.export(), portable); assert.equal(await destination.export(projectId), portable);
  environment.packs = [{ id: 'pack:wrong', version: '1', manifestSHA256: '0'.repeat(64) }];
  await assert.rejects(read(request), { code: 'DEPENDENCY_UNAVAILABLE' });
  await assert.rejects(readSdk(request), { code: 'DEPENDENCY_UNAVAILABLE' });
  await assert.rejects(agent.compareNistSeebeckReference(request), { code: 'DEPENDENCY_UNAVAILABLE' }); environment.packs = [];
  environment.input = { ...input, schemaHash: '0'.repeat(64) };
  await assert.rejects(read(request), { code: 'DEPENDENCY_UNAVAILABLE' });
  await assert.rejects(readSdk(request), { code: 'DEPENDENCY_UNAVAILABLE' });
  await assert.rejects(agent.compareNistSeebeckReference(request), { code: 'DEPENDENCY_UNAVAILABLE' }); environment.input = input;
  await assert.rejects(store(new MemoryProjectBackend()).create('project:bad-source', 'Bad source',
    { ...document, source: { ...source, hash: '0'.repeat(64) } }), { code: 'DATA_CORRUPT' });
  await assert.rejects(store(new MemoryProjectBackend()).create('project:bad-input', 'Bad input',
    { ...document, input: { ...input, hash: '0'.repeat(64) } }), { code: 'DATA_CORRUPT' });
  if (process.env.CRYSTAL_NIST_SDK_EVIDENCE === '1') {
    console.log('NIST_SDK_EVIDENCE ' + JSON.stringify({ loaded: Object.fromEntries([...loaded].sort()),
      validatorSHA256: sha(files['packages/contracts/generated/validators.mjs']),
      manifestSHA256: sha(files['packages/contracts/generated/manifest.json']), portableSHA256: sha(portable),
      resultSHA256: sha(JSON.stringify({ result, tail })), request, maeVPerK: result.maeVPerK, rmseVPerK: result.rmseVPerK }));
  }
  let enter, release;
  const entered = new Promise(resolve => { enter = resolve; });
  const released = new Promise(resolve => { release = resolve; });
  gate = { enter, release: released };
  const pending = readSdk(request); await entered;
  await project.appendAuthoredRecords(revision, [{ kind: 'test:revision-change' }]); release();
  await assert.rejects(pending, { code: 'REVISION_CONFLICT' });
  const tampered = structuredClone(measurement); tampered.input.rows[0].value.value = 0;
  await project.appendAuthoredRecords(project.state.project.revision, [tampered]);
  const corrupt = { ...request, expectedRevision: project.state.project.revision };
  await assert.rejects(readSdk(corrupt), { code: 'VALIDATION_FAILED' });
  await assert.rejects(agent.compareNistSeebeckReference(corrupt), { code: 'VALIDATION_FAILED' });
  await project.save({ ...project.document, authoredRecords: project.document.authoredRecords.slice(0, -1) });
  let enterCancel, releaseCancel;
  const cancelEntered = new Promise(resolve => { enterCancel = resolve; });
  const cancelReleased = new Promise(resolve => { releaseCancel = resolve; });
  gate = { enter: enterCancel, release: cancelReleased };
  const beforeCancel = await project.export();
  const cancelling = readSdk({ ...request, expectedRevision: project.state.project.revision });
  await cancelEntered; controller.abort(); releaseCancel();
  await assert.rejects(cancelling, { code: 'CANCELLED' });
  assert.equal(await project.export(), beforeCancel);
  assert.equal(network.mock.callCount(), 0);
  bridge.close(); await native.finish('succeeded');
});
after(() => { hook.deregister(); unlinkSync(validatorPath); rmdirSync(temporary); });
const local = relative => import(pathToFileURL(path.join(root, relative)).href);

test('native scientific import and SDK/agent compare exact source knots and portable replay', async () => {
  const [{ R1Imports }, { WorkbenchAutomation }, { createAutomation }, { WorkbenchProjectSession },
    { createOwnedProjectStore, ownedProjectSchemaPins }, { MemoryProjectBackend }, { RationalArithmetic },
    { EconomicsEngine }, { sealNistTransportReferenceV2 }] = await Promise.all([
    local('apps/headless/src/r1-imports.ts'), local('apps/headless/src/workbench-automation.ts'),
    local('apps/headless/src/automation.ts'), local('apps/headless/src/project-session.ts'),
    local('packages/projects/src/owned-project-contracts.ts'), local('packages/projects/src/store.ts'),
    local('packages/core/src/rational.ts'), local('packages/economics/src/evaluate.ts'),
    local('packages/thermoelectric/src/nist-seebeck-reference-v2.ts')]);
  const id = 'project:nist-comparison';
  const reference = await sealNistTransportReferenceV2(id, hash);
  const document = { source: { documentId: 'doc:nist', revision: 1, source: '', hash: await hash('') },
    input: { revision: 1, schemaId: 'urn:crystal:v1:JsonRecord', schemaVersion: '1', schemaHash: ownedProjectSchemaPins.JsonRecord,
      inputs: {}, hash: await hash('{}') }, packs: [], priceOverrides: {}, authoredRecords: [reference], preferences: {} };
  const store = () => createOwnedProjectStore(new MemoryProjectBackend(), { hash, timestamp: () => '2026-12-19T00:00:00.000Z' });
  const original = store(); let project = await WorkbenchProjectSession.open(original, id, 'Comparison', document);
  const contracts = { elements: [] };
  const services = { hashText: hash, contracts, createRational: () => new RationalArithmetic(), createEconomics: () => new EconomicsEngine(contracts) };
  const open = () => R1Imports.open({ services, packs: [] }, { state: () => project.state,
    appendAuthoredRecords: (revision, additions) => project.appendAuthoredRecords(revision, additions),
    readArtifact: () => { throw Error('Unexpected artifact'); } }, new AbortController().signal);
  let native = await open();
  const automation = new WorkbenchAutomation({ enabled: true, identity: { releaseId: 'test:nist', sourceCommit: 'test',
    sdkVersion: 'test', runtimeVersion: 'test', compilerVersion: 'not-run', bindings: [], registry: {} }, hash,
    importScientificRecord: request => native.importScientificRecord(request.text, request.expectedProjectRevision),
    compareExperiment: request => native.compareExperiment(request) }, document.input);
  const agent = createAutomation({ automation: (method, request) => automation.dispatch(method, request) });
  const rows = reference.documentary.rows.map(r => ({ temperature: { value: Number(r[0]), unit: 'K' },
    value: { value: Number(r[1]) + 1, unit: 'uV/K' }, uncertainty: null }));
  const fixture = { schema: 1, kind: 'nist-seebeck-measurement', id: 'fixture:nist-offset', version: '1',
    origin: 'synthetic-fixture', referenceBindingSHA256: reference.bindingSHA256, rows };
  const imported = await agent.importScientificRecord({ text: JSON.stringify(fixture), expectedProjectRevision: project.state.project.revision });
  assert.equal(imported.receipt.eligibility, 'quarantined');
  const request = { id: fixture.id, version: '1', limit: 20 };
  const first = await agent.compareExperiment(request), second = await agent.compareExperiment({ ...request, offset: 20 });
  assert.equal(first.counts.matched, 32); assert.equal(first.points.length + second.points.length, 32);
  for (const value of [first.maeVPerK, first.rmseVPerK, ...[...first.points, ...second.points].map(p => p.residualVPerK)]) {
    assert.ok(Math.abs(value - 1e-6) <= 1e-18);
  }
  assert.equal(first.points[0].experimentalUncertainty, null);
  assert.equal(first.statisticalSignificance, 'not-assessed');
  assert.deepEqual(second.points.at(-1).reference.flags, ['OUTSIDE_NOMINAL_TITLE_RANGE']);
  assert.equal(first.referenceMetadata.material.direction, null);
  assert.ok(first.referenceMetadata.caveats.some(c => c.includes('footnote')));
  assert.deepEqual(first.points.find(p => p.temperatureK === 240.52).reference.flags, ['PRINTED_UNCERTAINTY_INCONSISTENCY']);
  const portable = await original.export(id), destination = store(); await destination.import(portable, id);
  if (process.env.CRYSTAL_NIST_COMPARISON_EVIDENCE === '1') {
    const result = JSON.stringify({ first, second });
    console.log('NIST_COMPARISON_ARTIFACT ' + JSON.stringify({ portableSHA256: sha(portable),
      portableBase64: Buffer.from(portable).toString('base64'), resultSHA256: sha(result), resultBase64: Buffer.from(result).toString('base64'),
      fixtureSHA256: sha(JSON.stringify(fixture)), maeVPerK: first.maeVPerK, rmseVPerK: first.rmseVPerK }));
  }
  project = await WorkbenchProjectSession.open(destination, id, 'Unused', document); native = await open();
  assert.deepEqual(await agent.compareExperiment(request), first);
  const mixed = { ...fixture, id: 'fixture:nist-mixed', rows: [rows[0], rows[0], { ...rows[1], value: null },
    { ...rows[2], temperature: { value: 999, unit: 'K' } }, { ...rows[3], temperature: null }] };
  await agent.importScientificRecord({ text: JSON.stringify(mixed), expectedProjectRevision: project.state.project.revision });
  const unknown = await agent.compareExperiment({ id: mixed.id, version: '1' });
  assert.deepEqual(unknown.counts, { matched: 0, unmatched: 1, unknown: 2, ambiguous: 2 });
  assert.equal(unknown.points[4].status, 'unknown-temperature');
  assert.equal(unknown.maeVPerK, null); assert.equal(unknown.rmseVPerK, null);
  const negative = { ...fixture, id: 'fixture:nist-negative', rows: [{ ...rows[0], value: { value: Number(reference.documentary.rows[0][1]) - 1, unit: 'uV/K' } }] };
  await agent.importScientificRecord({ text: JSON.stringify(negative), expectedProjectRevision: project.state.project.revision });
  const signed = await agent.compareExperiment({ id: negative.id, version: '1' });
  assert.ok(Math.abs(signed.points[0].residualVPerK + 1e-6) <= 1e-18);
  assert.ok(Math.abs(signed.maeVPerK - 1e-6) <= 1e-18);
  const missingRef = { ...fixture, id: 'fixture:nist-missing-ref', referenceBindingSHA256: '0'.repeat(64) };
  await agent.importScientificRecord({ text: JSON.stringify(missingRef), expectedProjectRevision: project.state.project.revision });
  await assert.rejects(agent.compareExperiment({ id: missingRef.id, version: '1' }), { code: 'VALIDATION_FAILED' });
  const bad = structuredClone(fixture); bad.id = 'fixture:bad'; bad.rows[0].value.unit = 'K';
  await assert.rejects(agent.importScientificRecord({ text: JSON.stringify(bad), expectedProjectRevision: project.state.project.revision }), { code: 'VALIDATION_FAILED' });
  await assert.rejects(agent.importScientificRecord({ text: JSON.stringify(fixture), expectedProjectRevision: 1 }), { code: 'REVISION_CONFLICT' });
  const changed = structuredClone(fixture); changed.rows[0].value.value += 1;
  await assert.rejects(agent.importScientificRecord({ text: JSON.stringify(changed), expectedProjectRevision: project.state.project.revision }), { code: 'REVISION_CONFLICT' });
  const before = project.document.authoredRecords, tampered = structuredClone(before[1]); tampered.input.rows[0].value.value = 0;
  await project.appendAuthoredRecords(project.state.project.revision, [tampered]);
  await assert.rejects(agent.compareExperiment(request), { code: 'VALIDATION_FAILED' });
});
