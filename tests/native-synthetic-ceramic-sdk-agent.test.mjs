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
const temporary = mkdtempSync(path.join(tmpdir(), 'crystal-synthetic-ceramic-sdk-'));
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


test('synthetic ceramic remains fixture-only through native SDK and agent handoffs', async t => {
  let networkCalls = 0;
  t.mock.method(globalThis, 'fetch', () => { networkCalls++; throw Error('Unexpected network'); });
  const [{ createR1NativeRun }, { r1Contracts, r1Methods }, { BridgeSession, capabilityToken, guestSdkFactorySource },
    { WorkbenchAutomation }, { createAutomation }, { ArtifactStore, MemoryArtifactBackend }, { defaultRunBudget },
    { SyntheticCeramicController }, { ownedCatalogueContracts }, { RationalArithmetic }, { FinancialArithmetic },
    { EconomicsEngine }, { runDeclaredSyntheticCeramic, inspectDeclaredSyntheticCeramicProject }] = await Promise.all([
    local('apps/headless/src/r1-native.ts'), local('apps/headless/src/r1-contracts.ts'), local('packages/runner/src/bridge.ts'),
    local('apps/headless/src/workbench-automation.ts'), local('apps/headless/src/automation.ts'),
    local('packages/artifacts/src/store.ts'), local('packages/runner/src/run-controller.ts'),
    local('packages/chains/src/chain-ceramic-controller.ts'), local('packages/projects/src/owned-project-contracts.ts'),
    local('packages/core/src/rational.ts'), local('packages/economics/src/decimal.ts'), local('packages/economics/src/evaluate.ts'),
    local('packages/chains/src/chain-ceramic-service.ts')
  ]);
  const hash = async value => sha(value);
  const source = { documentId: 'doc:synthetic-ceramic', revision: 1, source: '', hash: await hash('') };
  const input = { revision: 1, schemaId: 'urn:crystal:v1:JsonRecord', schemaVersion: '1',
    schemaHash: '0'.repeat(64), inputs: {}, hash: await hash('{}') };
  const store = new ArtifactStore({ projectId: 'project:synthetic-ceramic', backend: new MemoryArtifactBackend(),
    validators: r1Contracts.validators, authorizeSelection: () => false });
  const token = capabilityToken(), runId = 'run:synthetic-ceramic';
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
  const automation = new WorkbenchAutomation({ enabled: true, identity: { releaseId: 'test:synthetic-ceramic',
    sourceCommit: 'test', sdkVersion: 'test', runtimeVersion: 'test', compilerVersion: 'not-run',
    bindings: [], registry: r1Contracts.registry }, hash,
    runSyntheticCeramic: runDeclaredSyntheticCeramic, inspectSyntheticCeramicProject: inspectDeclaredSyntheticCeramicProject,
    compile: () => { throw Error('Unexpected compilation'); }, start: () => { throw Error('Unexpected run'); } }, input);
  const agent = createAutomation({ automation: (method, request) => automation.dispatch(method, request) });
  const guest = async (method, request) => JSON.parse(JSON.stringify(await sdk.studies[method](guestJson(JSON.stringify(request)))));
  const cases = ['reference','unrelaxed-volume','shear-context-mismatch','invalid-unit'];
  const summaries = [];
  for (const name of cases) {
    const request = { case: name }, controller = new SyntheticCeramicController();
    assert.equal(await controller.run(name), true);
    const expected = controller.state.result;
    const directInput = { ...request };
    const pending = runDeclaredSyntheticCeramic(directInput);
    directInput.case = 'not-a-case';
    const direct = await pending;
    const viaSdk = await guest('runSyntheticCeramic', request);
    const viaAgent = await agent.runSyntheticCeramic(request);
    const command = await agent.dispatch({ protocolVersion: 1, requestId: 'request:ceramic-run',
      method: 'runSyntheticCeramic', arguments: request });
    assert.equal(command.ok, true);
    for (const result of [direct, viaSdk, viaAgent, command.value]) {
      assert.equal(result.trust, 'native-produced');
      assert.equal(result.scope, 'synthetic-fixture-only');
      assert.equal(result.scientificAdmission, false);
      assert.deepEqual(result.study, expected);
      const [d,e] = result.study.outputs;
      assert.equal(d.status, 'succeeded');
      assert.equal(d.receipt.inputSHA256, result.study.inputsSHA256);
      assert.equal(d.receipt.scientificAdmission, false);
      if (name === 'invalid-unit') {
        assert.equal(e.status, 'failed'); assert.equal(e.code, 'UNSUPPORTED_CAPABILITY'); assert.equal(e.artifact, undefined);
      } else {
        assert.equal(e.status, 'succeeded'); assert.equal(e.receipt.parentSHA256, d.artifact.sha256);
        assert.equal(e.receipt.scientificAdmission, false);
        const dv = d.artifact.value.values.density, ev = e.artifact.value.values;
        assert.equal(e.artifact.value.qualifications.strength, false);
        assert.equal(e.artifact.value.qualifications.scientificAdmission, false);
        if (name === 'reference') {
          assert.equal(dv.value, 5000);
          assert.ok(Math.abs(ev.youngModulus.value / 150e9 - 1) <= 1e-12);
          assert.ok(Math.abs(ev.specificStiffness.value / 30e6 - 1) <= 1e-12);
        } else if (name === 'unrelaxed-volume') {
          assert.equal(dv.status, 'unknown'); assert.equal(ev.youngModulus.status, 'known');
          assert.equal(ev.specificStiffness.status, 'unknown');
        } else {
          assert.equal(dv.status, 'known'); assert.equal(ev.youngModulus.status, 'unknown');
        }
      }
    }
    const project = viaSdk.project;
    const mutable = { project };
    const inspecting = inspectDeclaredSyntheticCeramicProject(mutable);
    mutable.project = '{}';
    const directInspect = await inspecting;
    const sdkInspect = await guest('inspectSyntheticCeramicProject', { project });
    const agentInspect = await agent.inspectSyntheticCeramicProject({ project });
    const inspectCommand = await agent.dispatch({ protocolVersion: 1, requestId: 'request:ceramic-inspect',
      method: 'inspectSyntheticCeramicProject', arguments: { project } });
    assert.equal(inspectCommand.ok, true);
    for (const inspected of [directInspect, sdkInspect, agentInspect, inspectCommand.value]) {
      assert.equal(inspected.trust, 'integrity-checked-untrusted');
      assert.equal(inspected.scientificAdmission, false);
      assert.equal(inspected.project, project);
      assert.deepEqual(inspected.result, expected);
    }
    assert.equal(await controller.reopen(project), true);
    assert.equal(await controller.export(), project);
    await assert.rejects(() => guest('inspectSyntheticCeramicProject', { project: '{}' }));
    summaries.push({ fixture: name, statuses: expected.outputs.map(n => n.status),
      definitionSHA256: expected.definitionSHA256, inputsSHA256: expected.inputsSHA256,
      outputSHA256s: expected.outputs.map(n => n.artifact?.sha256 ?? null), projectSHA256: sha(project) });
  }
  const phaseController = new SyntheticCeramicController();
  await phaseController.run('reference');
  const prior = phaseController.state.result;
  await assert.rejects(() => phaseController.run('phase-mismatch'), { code: 'PHASE_MISMATCH' });
  assert.equal(phaseController.state.result, prior);
  await assert.rejects(() => runDeclaredSyntheticCeramic({ case: 'phase-mismatch' }), { code: 'PHASE_MISMATCH' });
  await assert.rejects(() => guest('runSyntheticCeramic', { case: 'phase-mismatch' }));
  await assert.rejects(() => agent.runSyntheticCeramic({ case: 'phase-mismatch' }));
  summaries.push({ fixture: 'phase-mismatch', rejected: true, priorRetained: true });
  for (const bad of [{ case: 'measured' }, { case: 'reference', token: {} }, { case: {} }, {}]) {
    await assert.rejects(() => guest('runSyntheticCeramic', bad));
    await assert.rejects(() => agent.runSyntheticCeramic(bad), { code: 'VALIDATION_FAILED' });
  }
  const aborted = new AbortController(); aborted.abort();
  await assert.rejects(() => runDeclaredSyntheticCeramic({ case: 'reference' }, aborted.signal), { code: 'CANCELLED' });
  await assert.rejects(() => inspectDeclaredSyntheticCeramicProject({ project: '{}' }, aborted.signal), { code: 'CANCELLED' });
  assert.ok(r1Methods.has('studies.runSyntheticCeramic') && r1Methods.has('studies.inspectSyntheticCeramicProject'));
  assert.equal(r1Contracts.registry.methods.find(m => m.name === 'studies.runSyntheticCeramic').availability, 'implemented');
  assert.equal(JSON.parse(read('apps/headless/src/sdk-profiles.json')).r0.includes('studies.runSyntheticCeramic'), false);
  assert.equal(JSON.parse(read('packages/contracts/registry.json')).methods.find(m => m.name === 'studies.runSyntheticCeramic').availability, 'unavailable');
  assert.match(files['packages/sdk/generated/crystal.d.ts'], /runSyntheticCeramic/);
  await native.finish('succeeded'); bridge.close(); broker.close(); assert.equal(networkCalls, 0);
  if (process.env.CRYSTAL_SYNTHETIC_CERAMIC_SDK_EVIDENCE_PATH) writeFileSync(process.env.CRYSTAL_SYNTHETIC_CERAMIC_SDK_EVIDENCE_PATH,
    JSON.stringify({ graph: Object.fromEntries(graph), generatedValidatorSHA256: sha(files['packages/contracts/generated/validators.mjs']),
      generatedSDKDeclarationSHA256: sha(files['packages/sdk/generated/crystal.d.ts']), summaries,
      scope: 'synthetic-fixture-only', scientificAdmission: false, networkCalls }), { flag: 'wx' });
});
