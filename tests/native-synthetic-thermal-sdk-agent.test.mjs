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
const temporary = mkdtempSync(path.join(tmpdir(), 'crystal-synthetic-thermal-sdk-'));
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


test('synthetic thermal remains fixture-only through native SDK and agent handoffs', async t => {
  let networkCalls = 0;
  t.mock.method(globalThis, 'fetch', () => { networkCalls++; throw Error('Unexpected network'); });
  const [{ createR1NativeRun }, { r1Contracts, r1Methods }, { BridgeSession, capabilityToken, guestSdkFactorySource },
    { WorkbenchAutomation }, { createAutomation }, { ArtifactStore, MemoryArtifactBackend }, { defaultRunBudget },
    { SyntheticThermalController }, { ownedCatalogueContracts }, { RationalArithmetic }, { FinancialArithmetic },
    { EconomicsEngine }, { runDeclaredSyntheticThermal, inspectDeclaredSyntheticThermalProject }] = await Promise.all([
    local('apps/headless/src/r1-native.ts'), local('apps/headless/src/r1-contracts.ts'), local('packages/runner/src/bridge.ts'),
    local('apps/headless/src/workbench-automation.ts'), local('apps/headless/src/automation.ts'),
    local('packages/artifacts/src/store.ts'), local('packages/runner/src/run-controller.ts'),
    local('packages/chains/src/chain-thermal-controller.ts'), local('packages/projects/src/owned-project-contracts.ts'),
    local('packages/core/src/rational.ts'), local('packages/economics/src/decimal.ts'), local('packages/economics/src/evaluate.ts'),
    local('packages/chains/src/chain-thermal-service.ts')
  ]);
  const hash = async value => sha(value);
  const source = { documentId: 'doc:synthetic-thermal', revision: 1, source: '', hash: await hash('') };
  const input = { revision: 1, schemaId: 'urn:crystal:v1:JsonRecord', schemaVersion: '1',
    schemaHash: '0'.repeat(64), inputs: {}, hash: await hash('{}') };
  const store = new ArtifactStore({ projectId: 'project:synthetic-thermal', backend: new MemoryArtifactBackend(),
    validators: r1Contracts.validators, authorizeSelection: () => false });
  const token = capabilityToken(), runId = 'run:synthetic-thermal';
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
  // This synthetic, first-party SDK realm exercises the existing guest factory.
  // It does not qualify the production VM or a generated production distribution.
  const realm = createContext(Object.create(null));
  const factory = runInContext(guestSdkFactorySource, realm, { timeout: 1000 });
  const guestJson = runInContext('(text => JSON.parse(text))', realm, { timeout: 1000 });
  const sdk = factory(() => 0, '{}', JSON.stringify(bridge.methodNames), async (index, payload, invalid) => {
    const name = bridge.methodNames[index];
    const attempt = invalid ? bridge.rejectAttempt(name, new Error('Invalid guest data'))
      : bridge.start(name, JSON.parse(payload));
    return JSON.stringify(await attempt.promise);
  });
  const automation = new WorkbenchAutomation({ enabled: true, identity: { releaseId: 'test:synthetic-thermal',
    sourceCommit: 'test', sdkVersion: 'test', runtimeVersion: 'test', compilerVersion: 'not-run',
    bindings: [], registry: r1Contracts.registry }, hash,
    runSyntheticThermal: runDeclaredSyntheticThermal, inspectSyntheticThermalProject: inspectDeclaredSyntheticThermalProject,
    compile: () => { throw Error('Unexpected compilation'); }, start: () => { throw Error('Unexpected run'); } }, input);
  const agent = createAutomation({ automation: (method, request) => automation.dispatch(method, request) });
  const guest = async (method, request) => JSON.parse(JSON.stringify(await sdk.studies[method](guestJson(JSON.stringify(request)))));

  const cases = ['reference','strength-required','elastic-not-thermal','wrong-form','bounds-required','missing-thermal'];
  const summaries = [];
  for (const name of cases) {
    const request = { case: name }, controller = new SyntheticThermalController();
    assert.equal(await controller.run(name), true);
    const expected = controller.state.result;
    const mutable = { ...request }, pending = runDeclaredSyntheticThermal(mutable);
    mutable.case = 'invalid';
    const direct = await pending;
    const viaSdk = await guest('runSyntheticThermal', request);
    const viaAgent = await agent.runSyntheticThermal(request);
    const command = await agent.dispatch({ protocolVersion: 1, requestId: 'request:thermal-run',
      method: 'runSyntheticThermal', arguments: request });
    assert.equal(command.ok, true);
    for (const result of [direct, viaSdk, viaAgent, command.value]) {
      assert.equal(result.trust, 'native-produced');
      assert.equal(result.scope, 'synthetic-fixture-only');
      assert.equal(result.scientificAdmission, false);
      assert.deepEqual(result.study, expected);
      const node = result.study.results[0], value = node.artifact.value;
      assert.equal(node.status, 'succeeded');
      assert.equal(node.receipt.inputSHA256, result.study.inputsSHA256);
      assert.ok(Object.values(value.qualifications).every(x => x === false));
      assert.equal(value.status, name === 'reference' ? 'pass' : 'unknown');
      if (name === 'reference') assert.ok(Math.abs(value.resistance.value - 0.05) <= 1e-14);
    }
    const project = viaSdk.project, mutableInspect = { project };
    const inspecting = inspectDeclaredSyntheticThermalProject(mutableInspect);
    mutableInspect.project = '{}';
    const inspected = [await inspecting, await guest('inspectSyntheticThermalProject', { project }),
      await agent.inspectSyntheticThermalProject({ project })];
    const cmd = await agent.dispatch({ protocolVersion: 1, requestId: 'request:thermal-inspect',
      method: 'inspectSyntheticThermalProject', arguments: { project } });
    assert.equal(cmd.ok, true); inspected.push(cmd.value);
    for (const item of inspected) {
      assert.equal(item.trust, 'integrity-checked-untrusted');
      assert.equal(item.scientificAdmission, false);
      assert.equal(item.project, project);
      assert.deepEqual(item.result, expected);
    }
    assert.equal(await controller.reopen(project), true);
    assert.equal(await controller.export(), project);
    await assert.rejects(() => guest('inspectSyntheticThermalProject', { project: '{}' }));
    summaries.push({ fixture: name, status: expected.results[0].artifact.value.status,
      definitionSHA256: expected.definitionSHA256, inputsSHA256: expected.inputsSHA256,
      outputSHA256: expected.results[0].artifact.sha256, projectSHA256: sha(project) });
  }
  for (const bad of [{ case: 'measured' }, { case: 'reference', token: {} }, {}]) {
    await assert.rejects(() => guest('runSyntheticThermal', bad));
    await assert.rejects(() => agent.runSyntheticThermal(bad), { code: 'VALIDATION_FAILED' });
  }
  const aborted = new AbortController(); aborted.abort();
  await assert.rejects(() => runDeclaredSyntheticThermal({ case: 'reference' }, aborted.signal), { code: 'CANCELLED' });
  await assert.rejects(() => inspectDeclaredSyntheticThermalProject({ project: '{}' }, aborted.signal), { code: 'CANCELLED' });
  assert.ok(r1Methods.has('studies.runSyntheticThermal') && r1Methods.has('studies.inspectSyntheticThermalProject'));
  assert.equal(networkCalls, 0);
  writeFileSync(process.env.CRYSTAL_SYNTHETIC_THERMAL_SDK_EVIDENCE_PATH, JSON.stringify({
    graph: Object.fromEntries(graph), generatedValidatorSHA256: sha(files['packages/contracts/generated/validators.mjs']),
    generatedSDKDeclarationSHA256: sha(files['packages/sdk/generated/crystal.d.ts']), summaries,
    scope: 'synthetic-fixture-only', scientificAdmission: false, networkCalls }), { flag: 'wx' });
});
