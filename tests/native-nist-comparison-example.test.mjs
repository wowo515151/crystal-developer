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

const root = path.resolve(fileURLToPath(new URL('../', import.meta.url)));
const sha = value => createHash('sha256').update(value).digest('hex');
const hash = async value => sha(value);
const files = generateNativeContracts(), graph = new Map();
const temporary = mkdtempSync(path.join(tmpdir(), 'crystal-nist-example-'));
const validator = path.join(temporary, 'validators.mjs');
writeFileSync(validator, files['packages/contracts/generated/validators.mjs'], { flag: 'wx' });
const hook = registerHooks({
  resolve(specifier, context, next) {
    if (specifier.startsWith('node:')) return next(specifier, context);
    if (!specifier.startsWith('.') && !specifier.startsWith('file:')) throw Error('Foreign import held: ' + specifier);
    const target = path.resolve(fileURLToPath(new URL(specifier, context.parentURL)));
    if (target === path.join(root, 'packages/contracts/generated/validators.mjs')) return { url: pathToFileURL(validator).href, shortCircuit: true };
    if (!target.startsWith(root + path.sep) || target.split(path.sep).includes('node_modules')) throw Error('Outside first-party graph');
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

test('exact saved NIST example pages 32 synthetic rows and preserves immutable artifacts', async () => {
  const [{ WorkbenchProjectSession }, { createOwnedProjectStore, ownedProjectSchemaPins, ownedCatalogueContracts },
    { MemoryProjectBackend }, { sealNistTransportReferenceV2 }, { prepareNistMeasurement }, { R1Workbench },
    { r1Contracts }, { BridgeSession, capabilityToken, guestSdkFactorySource, BridgeFault },
    { ArtifactStore, MemoryArtifactBackend }, { defaultRunBudget }, { RationalArithmetic },
    { FinancialArithmetic }, { EconomicsEngine }] = await Promise.all([
    local('apps/headless/src/project-session.ts'), local('packages/projects/src/owned-project-contracts.ts'),
    local('packages/projects/src/store.ts'), local('packages/thermoelectric/src/nist-seebeck-reference-v2.ts'),
    local('packages/imports/src/nist-seebeck-comparison.ts'), local('apps/headless/src/r1-workbench.ts'),
    local('apps/headless/src/r1-contracts.ts'), local('packages/runner/src/bridge.ts'), local('packages/artifacts/src/store.ts'),
    local('packages/runner/src/run-controller.ts'), local('packages/core/src/rational.ts'),
    local('packages/economics/src/decimal.ts'), local('packages/economics/src/evaluate.ts'),
  ]);
  const projectId = 'project:nist-example', reference = await sealNistTransportReferenceV2(projectId, hash);
  const fixture = { schema: 1, kind: 'nist-seebeck-measurement', id: 'fixture:nist-example', version: '1',
    origin: 'synthetic-fixture', referenceBindingSHA256: reference.bindingSHA256,
    rows: reference.documentary.rows.map((r, i) => ({ temperature: { value: Number(r[0]), unit: 'K' },
      value: { value: Number(r[1]) + (i % 2 ? -2 : 1), unit: 'uV/K' }, uncertainty: null })) };
  const measurement = await prepareNistMeasurement(JSON.stringify(fixture), projectId, hash);
  const selectors = { projectId, expectedRevision: 1, measurementBindingSHA256: measurement.bindingSHA256,
    referenceBindingSHA256: reference.bindingSHA256 };
  const inputs = { nistComparison: selectors };
  const input = { revision: 1, schemaId: 'urn:crystal:v1:JsonRecord', schemaVersion: '1',
    schemaHash: ownedProjectSchemaPins.JsonRecord, inputs, hash: await hash(JSON.stringify(inputs)) };
  const sourceText = readFileSync(path.join(root, 'examples/nist-seebeck-comparison.ts'), 'utf8').replaceAll('\r\n', '\n');
  const source = { documentId: 'doc:nist-example', revision: 1, source: sourceText, hash: await hash(sourceText) };
  const document = { source, input, packs: [], priceOverrides: {}, authoredRecords: [reference, measurement], preferences: {} };
  const store = () => createOwnedProjectStore(new MemoryProjectBackend(), { hash, timestamp: () => '2026-12-19T00:00:00.000Z' });
  const initial = await WorkbenchProjectSession.open(store(), projectId, 'Synthetic comparison', document);
  const portable = await initial.export(), destination = store();
  await destination.import(portable, projectId);
  const project = await WorkbenchProjectSession.open(destination, projectId, 'Unused', document);
  const backend = new MemoryArtifactBackend();
  const artifacts = new ArtifactStore({ projectId, backend, validators: r1Contracts.validators, authorizeSelection: () => true });
  const services = { contracts: ownedCatalogueContracts, createRational: () => new RationalArithmetic(),
    createMoney: () => new FinancialArithmetic(), createEconomics: () => new EconomicsEngine(ownedCatalogueContracts),
    hashText: hash, now: () => performance.now(), yieldControl: () => new Promise(resolve => setTimeout(resolve, 0)) };
  const workbench = new R1Workbench(project, { services, packs: [], input, close() {} }, backend, { baseURL: 'unused',
    identity: { releaseId: 'test:nist-example', sourceCommit: 'test', sdkVersion: 'test', runtimeVersion: 'test' } }, true, []);
  const token = capabilityToken(), runId = 'run:nist-example';
  const native = workbench.native({ runId, source, input, budget: defaultRunBudget, store: artifacts,
    signal: new AbortController().signal, emitLog: () => { throw Error('Unexpected log'); } });
  const broker = native.createBroker(token);
  const bridge = new BridgeSession(runId, { contracts: r1Contracts, capabilityToken: token,
    send(request, complete, signal) { if (signal.aborted) throw Error('Cancelled');
      void broker.dispatch(JSON.parse(JSON.stringify(request))).then(response => complete(JSON.parse(JSON.stringify(response)))); } });
  const realm = createContext(Object.create(null));
  const factory = runInContext(guestSdkFactorySource, realm, { timeout: 1000 });
  realm.sdk = factory(() => 0, JSON.stringify(inputs), JSON.stringify(bridge.methodNames), async (index, payload, invalid) => {
    const name = bridge.methodNames[index];
    const attempt = invalid ? bridge.rejectAttempt(name, new BridgeFault(JSON.parse(payload).code, 'Invalid guest data.')) : bridge.start(name, JSON.parse(payload));
    return JSON.stringify(await attempt.promise);
  });
  assert.ok(Object.isFrozen(realm.sdk.inputsSnapshot));
  assert.ok(Object.isFrozen(realm.sdk.inputsSnapshot.nistComparison));
  assert.deepEqual(JSON.parse(JSON.stringify(realm.sdk.inputsSnapshot)), inputs);
  const stripped = stripTypeScriptTypes(sourceText, { mode: 'strip' });
  assert.equal((stripped.match(/export default async function main/g) ?? []).length, 1);
  await runInContext(stripped.replace('export default async function main', 'async function main') + '\nmain(sdk)', realm, { timeout: 1000 });
  const outputs = await native.finish('succeeded');
  bridge.close(); broker.close();
  const read = async name => {
    const item = outputs.find(a => a.name === name); assert.ok(item);
    return artifacts.read(await artifacts.select(item.id), { offset: 0, limit: 100 }).rows;
  };
  const rows = await read('nist-exact-knot-residuals');
  const summary = (await read('nist-comparison-summary'))[0].value;
  assert.equal(rows.length, 32); assert.equal(summary.counts.matched, 32);
  assert.equal(summary.measurementBindingSHA256, measurement.bindingSHA256);
  assert.equal(summary.referenceBindingSHA256, reference.bindingSHA256);
  assert.equal(summary.measurementSourceSHA256, measurement.sourceSHA256);
  assert.equal(summary.method, 'nist-seebeck-exact-knot-residuals@1');
  assert.equal(summary.physicalIdentity, 'unknown'); assert.equal(summary.statisticalSignificance, 'not-assessed');
  assert.equal(summary.referenceMetadata.material.direction, null);
  assert.ok(Math.abs(summary.maeVPerK - 1.5e-6) <= 1e-18);
  assert.ok(Math.abs(summary.rmseVPerK - Math.sqrt(2.5) * 1e-6) <= 1e-18);
  for (const [i, row] of rows.entries()) {
    assert.equal(row.status, 'matched'); assert.equal(row.experimentalUncertainty, null);
    assert.equal(row.measurementBindingSHA256, measurement.bindingSHA256);
    assert.ok(Math.abs(row.residualVPerK - (i % 2 ? -2e-6 : 1e-6)) <= 1e-18);
  }
  assert.deepEqual(rows.find(row => row.temperatureK === 240.52).reference.flags, ['PRINTED_UNCERTAINTY_INCONSISTENCY']);
  assert.deepEqual(rows.at(-1).reference.flags, ['OUTSIDE_NOMINAL_TITLE_RANGE']);
  assert.equal(await project.export(), portable);
  if (process.env.CRYSTAL_NIST_EXAMPLE_EVIDENCE === '1') console.log('NIST_EXAMPLE_EVIDENCE ' + JSON.stringify({
    scriptSHA256: sha(sourceText), validatorSHA256: sha(files['packages/contracts/generated/validators.mjs']),
    portableSHA256: sha(portable), tableSHA256: sha(JSON.stringify(rows)), summarySHA256: sha(JSON.stringify(summary)),
    selectors, maeVPerK: summary.maeVPerK, rmseVPerK: summary.rmseVPerK, artifacts: outputs.map(a => ({ name: a.name, hash: a.hash })),
    rows, summary,
    graph: Object.fromEntries([...graph].sort(([a], [b]) => a.localeCompare(b))),
  }));
});
