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
const generated = generateNativeContracts(), graph = new Map();
const validatorBytes = generated['packages/contracts/generated/validators.mjs'];
const temporary = mkdtempSync(path.join(tmpdir(), 'crystal-conditioned-property-'));
const validator = path.join(temporary, 'validators.mjs');
writeFileSync(validator, validatorBytes, { flag: 'wx' });
const hook = registerHooks({
  resolve(specifier, context, next) {
    if (specifier.startsWith('node:')) return next(specifier, context);
    if (!specifier.startsWith('.') && !specifier.startsWith('file:')) throw Error('Foreign import held');
    const target = path.resolve(fileURLToPath(new URL(specifier, context.parentURL)));
    if (target === path.join(root, 'packages/contracts/generated/validators.mjs')) return { url: pathToFileURL(validator).href, shortCircuit: true };
    if (!target.startsWith(root + path.sep) || target.split(path.sep).includes('node_modules')) throw Error('Outside owned graph');
    return next(specifier, context);
  },
  load(url, context, next) {
    if (url === pathToFileURL(validator).href) assert.equal(sha(readFileSync(validator)), sha(validatorBytes));
    else if (url.startsWith('file:')) {
      const target = fileURLToPath(url);
      graph.set(path.relative(root, target).replaceAll('\\', '/'), sha(readFileSync(target)));
    }
    return next(url, context);
  },
});
after(() => {
  hook.deregister(); unlinkSync(validator); rmdirSync(temporary);
  if (process.env.CRYSTAL_CONDITIONED_PROPERTY_GRAPH === '1') console.log('PROPERTY_GRAPH ' + JSON.stringify({
    validatorSHA256: sha(validatorBytes), files: Object.fromEntries([...graph].sort(([a], [b]) => a.localeCompare(b))),
  }));
});
const local = file => import(pathToFileURL(path.join(root, file)).href);

for (const partition of [null, 'seebeck', 'density', '*']) test('conditioned native property selection and coverage: ' + (partition ?? 'complete'), async () => {
  const [{ createDataQueryFixture }, { derivationFixture }, { RationalArithmetic }, { FinancialArithmetic },
    { EconomicsEngine }, { ownedCatalogueContracts }, { createR1NativeRun }, { r1Contracts },
    { BridgeSession, capabilityToken, guestSdkFactorySource }, { ArtifactStore, MemoryArtifactBackend }, { defaultRunBudget }] = await Promise.all([
    local('tests/data-query/cases.mjs'), local('tests/derivation/cases.ts'), local('packages/core/src/rational.ts'),
    local('packages/economics/src/decimal.ts'), local('packages/economics/src/evaluate.ts'), local('packages/projects/src/owned-project-contracts.ts'),
    local('apps/headless/src/r1-native.ts'), local('apps/headless/src/r1-contracts.ts'), local('packages/runner/src/bridge.ts'),
    local('packages/artifacts/src/store.ts'), local('packages/runner/src/run-controller.ts'),
  ]);
  const transport = derivationFixture().records[0];
  const absorption = { ...structuredClone(transport), id: 'fixture:absorption', propertyId: 'optical_absorption_coefficient', unit: '1/cm',
    value: { kind: 'scalar', value: { status: 'known', value: 12 } },
    conditions: { temperature: { value: 500, unit: 'K' }, frequency: { value: 5e14, unit: 'Hz' }, direction: 'x',
      tensorConvention: 'declared Cartesian', form: 'film', measurementMethod: 'synthetic:hand-optical' } };
  const elements = JSON.parse(readFileSync(path.join(root, 'packages/contracts/schemas/v1/Element.schema.json'))).enum;
  const fixture = createDataQueryFixture({ ...r1Contracts.validators, elements }, () => new RationalArithmetic(), records => {
    records.properties.push(structuredClone(transport), structuredClone(absorption));
    const other = structuredClone(transport); other.id = 'fixture:seebeck:b'; other.subject.id = 'fixture:pellet:b';
    records.properties.push(other, { ...structuredClone(other), id: 'fixture:seebeck:b:duplicate' });
  });
  if (partition !== null) {
    const manifestURL = fixture.pointer.baseURL + 'manifest.json';
    const manifest = JSON.parse(new TextDecoder().decode(fixture.requests.get(manifestURL)));
    const original = manifest.shards.find(shard => shard.kind === 'properties');
    manifest.shards.push({ ...original, id: 'shard:unread-properties', path: 'unread-properties.json',
      propertyIds: partition === '*' ? [] : [partition] });
    const bytes = new TextEncoder().encode(JSON.stringify(manifest));
    fixture.requests.set(manifestURL, bytes);
    const { CatalogueRegistry } = await local('packages/data/src/catalogue.ts');
    fixture.registry = new CatalogueRegistry('https://catalogue.invalid', {
      'tutorial-solid-state@1': { ...fixture.pointer, manifestSHA256: sha(bytes) },
    }, fixture.services, { ...r1Contracts.validators, elements });
  }
  const services = { catalogues: fixture.registry, contracts: ownedCatalogueContracts, createRational: () => new RationalArithmetic(),
    createMoney: () => new FinancialArithmetic(), createEconomics: () => new EconomicsEngine(ownedCatalogueContracts),
    now: () => performance.now(), yieldControl: async () => {}, hashText: hash };
  const inputs = {}, input = { revision: 1, schemaId: 'urn:crystal:v1:JsonRecord', schemaVersion: '1', schemaHash: 'a'.repeat(64), inputs, hash: await hash('{}') };
  const source = '', sourceSnapshot = { documentId: 'document:conditioned', revision: 1, source, hash: await hash(source) };
  const store = new ArtifactStore({ projectId: 'project:conditioned', backend: new MemoryArtifactBackend(), validators: r1Contracts.validators, authorizeSelection: () => false });
  const runId = 'run:conditioned', token = capabilityToken();
  const native = createR1NativeRun({ runId, source: sourceSnapshot, input, budget: defaultRunBudget, store,
    signal: new AbortController().signal, services, emitLog: () => { throw Error('Unexpected log'); } });
  const broker = native.createBroker(token);
  const bridge = new BridgeSession(runId, { contracts: r1Contracts, capabilityToken: token,
    send(request, complete, signal) { if (signal.aborted) throw Error('Cancelled');
      void broker.dispatch(JSON.parse(JSON.stringify(request))).then(response => complete(JSON.parse(JSON.stringify(response)))); } });
  const realm = createContext(Object.create(null)), factory = runInContext(guestSdkFactorySource, realm, { timeout: 1000 });
  const guestJson = runInContext('JSON.parse', realm, { timeout: 1000 });
  const sdk = factory(() => 0, '{}', JSON.stringify(bridge.methodNames), async (index, payload, invalid) => {
    assert.equal(invalid, false); return JSON.stringify(await bridge.start(bridge.methodNames[index], JSON.parse(payload)).promise);
  });
  const plain = value => JSON.parse(JSON.stringify(value));
  const call = (method, value) => method(guestJson(JSON.stringify(value)));
  const catalog = await sdk.catalog.open('tutorial-solid-state@1');
  const found = await call(sdk.materials.search, { catalog, subjectKinds: ['specimen'], evidencePolicy: 'tutorial-records', unknown: 'separate', limit: 100 });
  const conditions = structuredClone(transport.conditions);
  conditions.temperature = { value: 226.85, unit: 'degC' };
  conditions.carrierConcentration = { value: 1e19, unit: '1/cm3' };
  const request = { catalog, subjects: found.matches, properties: [{ id: 'seebeck', conditions, minimum: 100, maximum: 250 }],
    evidencePolicy: 'tutorial-records', unknown: 'separate', limit: 100 };
  const select = value => call(sdk.properties.selectConditioned, value);
  const rows = async ref => plain((await sdk.results.page(ref, guestJson('{"offset":0,"limit":100}'))).rows);
  const result = await select(request), selected = await rows(result.selected), unknown = await rows(result.unknown);
  if (partition !== null) {
    assert.equal(result.coverage.status, 'partial');
    assert.equal(selected.length, partition === 'density' ? 1 : 0);
    assert.equal(unknown.length, partition === 'density' ? 2 : 3);
    if (partition !== 'density') assert.ok(result.diagnostics.some(d => d.message.includes('PROPERTY_SHARD_COVERAGE_INCOMPLETE')));
    assert.deepEqual([...selected, ...unknown].find(row => row.id === transport.id).record, transport);
    const legacy = await call(sdk.properties.select, { ...request, properties: [{ id: 'seebeck', at: { temperatureK: 500 } }] });
    assert.equal((await rows(legacy.selected)).length, partition === 'density' ? 1 : 0);
    assert.equal(legacy.coverage.status, 'partial');
    bridge.close(); broker.close(); await native.finish('cancelled');
    return;
  }
  assert.deepEqual(selected.map(row => row.id), [transport.id]);
  assert.deepEqual(unknown.map(row => row.id).sort(), ['fixture:seebeck:b', 'fixture:seebeck:b:duplicate']);
  assert.ok(result.diagnostics.some(d => d.message.includes('MULTIPLE_COMPATIBLE_OBSERVATIONS')));
  assert.deepEqual(selected[0].record.conditions, transport.conditions);
  const optical = await select({ ...request, properties: [{ id: 'optical_absorption_coefficient',
    conditions: { ...absorption.conditions, frequency: { value: 5e11, unit: 'kHz' } }, minimum: 1200, maximum: 1200 }] });
  const opticalRows = await rows(optical.selected);
  assert.deepEqual(opticalRows.map(row => row.id), [absorption.id]);
  assert.equal(opticalRows[0].record.unit, '1/cm');
  const offFrequency = await select({ ...request, properties: [{ id: 'optical_absorption_coefficient',
    conditions: { ...absorption.conditions, frequency: { value: 6e14, unit: 'Hz' } } }] });
  assert.equal((await rows(offFrequency.selected)).length, 0);
  assert.ok(offFrequency.diagnostics.some(d => d.message.includes('conditions.frequency')));
  const wrong = await select({ ...request, properties: [{ id: 'seebeck', conditions: { ...conditions, direction: 'transverse' } }] });
  assert.equal((await rows(wrong.selected)).length, 0); assert.equal((await rows(wrong.unknown)).length, 3);
  const incomplete = { ...conditions }; delete incomplete.doping;
  const missing = await select({ ...request, properties: [{ id: 'seebeck', conditions: incomplete }] });
  assert.equal((await rows(missing.selected)).length, 0); assert.ok(missing.diagnostics.some(d => d.message.includes('conditions.doping')));
  const policy = await select({ ...request, evidencePolicy: 'reviewed-source' });
  assert.equal((await rows(policy.selected)).length, 0);
  assert.equal(r1Contracts.validators.validatePropertiesSelectArguments([request]), false);
  assert.equal(r1Contracts.validators.validatePropertiesSelectConditionedArguments([{ ...request, properties: [{ id: 'seebeck' }] }]), false);
  await assert.rejects(select({ ...request, properties: [{ id: 'seebeck', conditions: { ...conditions, temperature: { value: 1, unit: 'Pa' } } }] }));
  await assert.rejects(select({ ...request, properties: [{ id: 'seebeck', conditions, minimum: 2, maximum: 1 }] }));
  await assert.rejects(select({ ...request, properties: [request.properties[0], request.properties[0]] }));
  await assert.rejects(select({ ...request, catalog: { ...catalog, runId: 'run:foreign' } }));
  await assert.rejects(select({ ...request, subjects: { ...found.matches, id: 'collection:forged' } }));
  const empty = await call(sdk.materials.search, { catalog, subjectKinds: ['specimen'], phaseIds: ['fixture:absent'], evidencePolicy: 'tutorial-records', unknown: 'separate', limit: 100 });
  assert.equal((await rows(empty.matches)).length, 0);
  const emptyRequest = { ...request, subjects: empty.matches };
  const emptyResult = await select(emptyRequest);
  assert.equal((await rows(emptyResult.selected)).length, 0);
  await assert.rejects(select({ ...emptyRequest, properties: [{ id: 'seebeck', conditions, minimum: 2, maximum: 1 }] }));
  await assert.rejects(select({ ...emptyRequest, properties: [request.properties[0], request.properties[0]] }));
  await assert.rejects(select({ ...emptyRequest, properties: [{ id: 'seebeck', conditions, minimum: Infinity }] }));
  const noContext = await select({ ...request, properties: [{ id: 'seebeck', conditions: {} }] });
  assert.equal((await rows(noContext.selected)).length, 0);
  console.log('CONDITIONED_PROPERTY_RESULT ' + JSON.stringify({ selected: selected.map(row => row.id), unknown: unknown.map(row => row.id),
    optical: opticalRows.map(row => ({ id: row.id, value: row.record.value, unit: row.record.unit })),
    offFrequencyDiagnostics: plain(offFrequency.diagnostics), scope: 'synthetic native SDK/bridge fixture; no physical qualification' }));
  bridge.close(); broker.close(); await native.finish('cancelled');
});
