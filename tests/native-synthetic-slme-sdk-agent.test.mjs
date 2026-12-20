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
const temporary = mkdtempSync(path.join(tmpdir(), 'crystal-synthetic-slme-sdk-'));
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


test('synthetic SLME remains fixture-only through native SDK and agent handoffs', async t => {
  let networkCalls = 0;
  t.mock.method(globalThis, 'fetch', () => { networkCalls++; throw Error('Unexpected network'); });
  const [{ createR1NativeRun }, { r1Contracts, r1Methods }, { BridgeSession, capabilityToken, guestSdkFactorySource },
    { WorkbenchAutomation }, { createAutomation }, { ArtifactStore, MemoryArtifactBackend }, { defaultRunBudget },
    { SyntheticSLMEController }, { ownedCatalogueContracts }, { RationalArithmetic }, { FinancialArithmetic },
    { EconomicsEngine }, { runDeclaredSyntheticSLME, inspectDeclaredSyntheticSLMEProject }, { canonical }] = await Promise.all([
    local('apps/headless/src/r1-native.ts'), local('apps/headless/src/r1-contracts.ts'), local('packages/runner/src/bridge.ts'),
    local('apps/headless/src/workbench-automation.ts'), local('apps/headless/src/automation.ts'),
    local('packages/artifacts/src/store.ts'), local('packages/runner/src/run-controller.ts'),
    local('packages/chains/src/chain-slme-controller.ts'), local('packages/projects/src/owned-project-contracts.ts'),
    local('packages/core/src/rational.ts'), local('packages/economics/src/decimal.ts'), local('packages/economics/src/evaluate.ts'),
    local('packages/chains/src/chain-slme-service.ts'), local('packages/imports/src/json.ts')
  ]);
  const hash = async value => sha(value);
  const source = { documentId: 'doc:synthetic-slme', revision: 1, source: '', hash: await hash('') };
  const input = { revision: 1, schemaId: 'urn:crystal:v1:JsonRecord', schemaVersion: '1',
    schemaHash: '0'.repeat(64), inputs: {}, hash: await hash('{}') };
  const store = new ArtifactStore({ projectId: 'project:synthetic-slme', backend: new MemoryArtifactBackend(),
    validators: r1Contracts.validators, authorizeSelection: () => false });
  const token = capabilityToken(), runId = 'run:synthetic-slme';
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
  const automation = new WorkbenchAutomation({ enabled: true, identity: { releaseId: 'test:synthetic-slme',
    sourceCommit: 'test', sdkVersion: 'test', runtimeVersion: 'test', compilerVersion: 'not-run',
    bindings: [], registry: r1Contracts.registry }, hash,
    runSyntheticSLME: runDeclaredSyntheticSLME, inspectSyntheticSLMEProject: inspectDeclaredSyntheticSLMEProject,
    compile: () => { throw Error('Unexpected compilation'); }, start: () => { throw Error('Unexpected run'); } }, input);
  const agent = createAutomation({ automation: (method, request) => automation.dispatch(method, request) });
  const guest = async (method, request) => JSON.parse(JSON.stringify(await sdk.studies[method](guestJson(JSON.stringify(request)))));
  const cases = [['complete', null], ['missing-coverage', 'OUTSIDE_COVERAGE'],
    ['context-mismatch', 'ABSORPTION_CONTEXT_MISMATCH']];
  const summaries = [];
  for (const [name, reason] of cases) {
    const request = { case: name }, controller = new SyntheticSLMEController();
    assert.equal(await controller.run(name), true);
    const expected = controller.state.result;
    const directInput = { ...request };
    const pending = runDeclaredSyntheticSLME(directInput);
    directInput.case = 'not-a-case';
    const direct = await pending;
    assert.equal(typeof direct.project, 'string');
    const viaSdk = await guest('runSyntheticSLME', request);
    const viaAgent = await agent.runSyntheticSLME(request);
    const command = await agent.dispatch({ protocolVersion: 1, requestId: 'request:slme-run',
      method: 'runSyntheticSLME', arguments: request });
    assert.equal(command.ok, true);
    for (const result of [direct, viaSdk, viaAgent, command.value]) {
      assert.equal(result.trust, 'native-produced');
      assert.equal(result.scope, 'synthetic-fixture-only');
      assert.equal(result.scientificAdmission, false);
      assert.deepEqual(result.study, expected);
      const node = result.study.outputs[0], value = node.artifact.value;
      assert.equal(node.status, 'succeeded');
      assert.equal(node.receipt.inputSHA256, sha(canonical(result.study.inputs.bundle)));
      assert.equal(node.receipt.outputSHA256, node.artifact.sha256);
      assert.equal(node.receipt.scientificAdmission, false);
      assert.equal(value.illumination.scope, 'synthetic-fixture');
      assert.equal(value.illumination.fullReferencePowerWPerM2, 199884);
      assert.equal(value.scientificAdmission, false);
      assert.equal(value.achievedDeviceEfficiency, false);
      assert.equal(value.slmeValidated, false);
      if (reason) {
        assert.equal(value.status, 'unknown');
        assert.equal(value.reason, reason);
        assert.equal(value.efficiencyFractionFiniteEstimate, null);
      } else {
        assert.equal(value.status, 'calculated-reference-screening');
        assert.ok(Math.abs(value.shortCircuitCurrentAPerM2 - 388.4641100415724) <= 1e-8);
        assert.equal(value.experimentalUncertainty, null);
      }
    }
    const project = viaSdk.project;
    assert.equal(direct.project, project);
    assert.equal(viaAgent.project, project);
    const mutable = { project };
    const inspecting = inspectDeclaredSyntheticSLMEProject(mutable);
    mutable.project = '{}';
    const directInspect = await inspecting;
    const sdkInspect = await guest('inspectSyntheticSLMEProject', { project });
    const agentInspect = await agent.inspectSyntheticSLMEProject({ project });
    const inspectCommand = await agent.dispatch({ protocolVersion: 1, requestId: 'request:slme-inspect',
      method: 'inspectSyntheticSLMEProject', arguments: { project } });
    assert.equal(inspectCommand.ok, true);
    for (const inspected of [directInspect, sdkInspect, agentInspect, inspectCommand.value]) {
      assert.equal(inspected.trust, 'integrity-checked-untrusted');
      assert.equal(inspected.scientificAdmission, false);
      assert.equal(inspected.project, project);
      assert.deepEqual(inspected.result, expected);
    }
    assert.equal(await controller.reopen(project), true);
    assert.equal(await controller.export(), project);
    await assert.rejects(() => guest('inspectSyntheticSLMEProject', { project: '{}' }));
    const tampered = JSON.parse(project), r = tampered.result;
    r.inputs.bundle.scenario.thicknessM = 1e-6;
    r.inputsSHA256 = sha(canonical(r.inputs));
    const node = r.results[0]; node.artifact.value.scenario.thicknessM = 1e-6;
    node.artifact.sha256 = sha(canonical(node.artifact.value));
    node.receipt.inputSHA256 = sha(canonical(r.inputs.bundle)); node.receipt.outputSHA256 = node.artifact.sha256;
    r.outputs = structuredClone(r.results);
    const { sha256: _old, ...body } = tampered; tampered.sha256 = sha(canonical(body));
    await assert.rejects(() => guest('inspectSyntheticSLMEProject', { project: JSON.stringify(tampered) }));
    await assert.rejects(() => agent.inspectSyntheticSLMEProject({ project: JSON.stringify(tampered) }));
    summaries.push({ fixture: name, status: expected.outputs[0].artifact.value.status, reason,
      definitionSHA256: expected.definitionSHA256, inputsSHA256: expected.inputsSHA256,
      outputSHA256: expected.outputs[0].artifact.sha256, projectSHA256: sha(project) });
  }
  for (const bad of [{ case: 'measured' }, { case: 'complete', token: {} }, { case: {} }, {}]) {
    await assert.rejects(() => guest('runSyntheticSLME', bad));
    await assert.rejects(() => agent.runSyntheticSLME(bad), { code: 'VALIDATION_FAILED' });
  }
  const aborted = new AbortController(); aborted.abort();
  await assert.rejects(() => runDeclaredSyntheticSLME({ case: 'complete' }, aborted.signal), { code: 'CANCELLED' });
  await assert.rejects(() => inspectDeclaredSyntheticSLMEProject({ project: '{}' }, aborted.signal), { code: 'CANCELLED' });
  // Cancellation during asynchronous preparation supersedes publication. This does
  // not assert that a worker or synchronous calculation was terminated.
  const duringRun = new AbortController();
  const pendingRun = runDeclaredSyntheticSLME({ case:'complete' }, duringRun.signal);
  duringRun.abort();
  await assert.rejects(pendingRun, { code:'CANCELLED' });
  const duringInspect = new AbortController();
  const pendingInspect = inspectDeclaredSyntheticSLMEProject({ project: '{}' }, duringInspect.signal);
  duringInspect.abort();
  await assert.rejects(pendingInspect, { code:'CANCELLED' });
  assert.ok(r1Methods.has('studies.runSyntheticSLME') && r1Methods.has('studies.inspectSyntheticSLMEProject'));
  assert.equal(r1Contracts.registry.methods.find(m => m.name === 'studies.runSyntheticSLME').availability, 'implemented');
  assert.equal(JSON.parse(read('apps/headless/src/sdk-profiles.json')).r0.includes('studies.runSyntheticSLME'), false);
  assert.equal(JSON.parse(read('packages/contracts/registry.json')).methods.find(m => m.name === 'studies.runSyntheticSLME').availability, 'unavailable');
  assert.match(files['packages/sdk/generated/crystal.d.ts'], /runSyntheticSLME/);
  await native.finish('succeeded'); bridge.close(); broker.close(); assert.equal(networkCalls, 0);
  if (process.env.CRYSTAL_SYNTHETIC_SLME_SDK_EVIDENCE_PATH) writeFileSync(process.env.CRYSTAL_SYNTHETIC_SLME_SDK_EVIDENCE_PATH,
    JSON.stringify({ graph: Object.fromEntries(graph), generatedValidatorSHA256: sha(files['packages/contracts/generated/validators.mjs']),
      generatedSDKDeclarationSHA256: sha(files['packages/sdk/generated/crystal.d.ts']), summaries,
      scope: 'synthetic-fixture-only', scientificAdmission: false, networkCalls, resealedTamperRejected:true,
      cancellationPublicationSuppressed:true }), { flag: 'wx' });
});
