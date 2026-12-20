// Hosted-only first-party graph SDK and agent agreement.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { Worker } from 'node:worker_threads';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createContext, runInContext } from 'node:vm';
import { generateNativeContracts } from '../scripts/generate-contracts-native.mjs';

const root = path.resolve(fileURLToPath(new URL('../', import.meta.url)));
const sha = value => createHash('sha256').update(value).digest('hex');
const files = generateNativeContracts(), graph = new Map();
const temporary = mkdtempSync(path.join(tmpdir(), 'crystal-chain-a-graph-sdk-'));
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

test('fixed typed graph agrees across native controller, SDK and agent', async t => {
  let networkCalls = 0;
  t.mock.method(globalThis, 'fetch', () => { networkCalls++; throw Error('Unexpected network'); });
  const [{ createR1NativeRun }, { r1Contracts, r1Methods }, { BridgeSession, capabilityToken, guestSdkFactorySource },
    { WorkbenchAutomation }, { createAutomation }, { ArtifactStore, MemoryArtifactBackend }, { defaultRunBudget },
    { ChainAGraphController }, { ownedCatalogueContracts }, { RationalArithmetic }, { FinancialArithmetic },
    { EconomicsEngine }, { runDeclaredChainAGraph, inspectDeclaredChainAGraphProject }, { canonical },
    { nativeWorkerR1Options, runNativeWorkerChainAGraph }] = await Promise.all([
    local('apps/headless/src/r1-native.ts'), local('apps/headless/src/r1-contracts.ts'), local('packages/runner/src/bridge.ts'),
    local('apps/headless/src/workbench-automation.ts'), local('apps/headless/src/automation.ts'),
    local('packages/artifacts/src/store.ts'), local('packages/runner/src/run-controller.ts'),
    local('packages/chains/src/chain-a-graph-controller.ts'), local('packages/projects/src/owned-project-contracts.ts'),
    local('packages/core/src/rational.ts'), local('packages/economics/src/decimal.ts'), local('packages/economics/src/evaluate.ts'),
    local('packages/chains/src/chain-a-graph-service.ts'), local('packages/imports/src/json.ts'),
    local('apps/headless/src/native-chain-a-worker.mjs')
  ]);
  const hash = async value => sha(value);
  const source = { documentId: 'doc:chain-a-graph', revision: 1, source: '', hash: await hash('') };
  const input = { revision: 1, schemaId: 'urn:crystal:v1:JsonRecord', schemaVersion: '1',
    schemaHash: '0'.repeat(64), inputs: {}, hash: await hash('{}') };
  const store = new ArtifactStore({ projectId: 'project:chain-a-graph', backend: new MemoryArtifactBackend(),
    validators: r1Contracts.validators, authorizeSelection: () => false });
  const token = capabilityToken(), runId = 'run:chain-a-graph';
  const services = { contracts: ownedCatalogueContracts, createRational: () => new RationalArithmetic(),
    createMoney: () => new FinancialArithmetic(), createEconomics: () => new EconomicsEngine(ownedCatalogueContracts),
    hashText: hash, now: () => performance.now(), yieldControl: async () => {} };
  const native = createR1NativeRun(nativeWorkerR1Options({ runId, source, input, budget: defaultRunBudget, store, services,
    signal: new AbortController().signal, emitLog: () => { throw Error('Unexpected log'); } }));
  const broker = native.createBroker(token);
  let lastRequestId;
  const bridge = new BridgeSession(runId, { contracts: r1Contracts, capabilityToken: token,
    send(request, complete, signal) {
      if (signal.aborted) throw Error('Cancelled');
      lastRequestId = request.requestId;
      void broker.dispatch(JSON.parse(JSON.stringify(request))).then(response => complete(JSON.parse(JSON.stringify(response))));
    } });
  const realm = createContext(Object.create(null));
  const factory = runInContext(guestSdkFactorySource, realm, { timeout: 1000 });
  const guestJson = runInContext('(text => JSON.parse(text))', realm, { timeout: 1000 });
  const sdk = factory(() => 0, '{}', JSON.stringify(bridge.methodNames), async (index, payload, invalid) => {
    const name = bridge.methodNames[index];
    const attempt = invalid ? bridge.rejectAttempt(name, new Error('Invalid guest data')) : bridge.start(name, JSON.parse(payload));
    return JSON.stringify(await attempt.promise);
  });
  const automation = new WorkbenchAutomation({ enabled: true, identity: { releaseId: 'test:chain-a-graph',
    sourceCommit: 'test', sdkVersion: 'test', runtimeVersion: 'test', compilerVersion: 'not-run',
    bindings: [], registry: r1Contracts.registry }, hash, runChainAGraph: runNativeWorkerChainAGraph,
    inspectChainAGraphProject: inspectDeclaredChainAGraphProject,
    compile: () => { throw Error('Unexpected compilation'); }, start: () => { throw Error('Unexpected run'); } }, input);
  const agent = createAutomation({ automation: (method, request, signal) => automation.dispatch(method, request, signal) });
  const guest = async (method, request) => JSON.parse(JSON.stringify(await sdk.studies[method](guestJson(JSON.stringify(request)))));
  const summaries = [];
  let healthyStudy;
  for (const [name, statuses] of [['triangles', ['succeeded','succeeded','succeeded','succeeded','succeeded']],
    ['range-failure', ['succeeded','succeeded','failed','skipped','skipped']]]) {
    const controller = new ChainAGraphController();
    assert.equal(await controller.run(name), true);
    const expected = controller.state.evidence.result, selection = controller.state.evidence.selection;
    if (name === 'triangles') healthyStudy = expected;
    const request = { case: name }, mutable = { ...request };
    const pending = runNativeWorkerChainAGraph(mutable); mutable.case = 'unknown';
    const direct = await pending, viaSdk = await guest('runChainAGraph', request), viaAgent = await agent.runChainAGraph(request);
    const command = await agent.dispatch({ protocolVersion: 1, requestId: 'request:graph-run',
      method: 'runChainAGraph', arguments: request });
    assert.equal(command.ok, true);
    for (const result of [direct, viaSdk, viaAgent, command.value]) {
      assert.equal(result.trust, 'native-produced'); assert.equal(result.scientificAdmission, false);
      assert.equal(result.scope, 'synthetic-fixture-only'); assert.deepEqual(result.study, expected);
      assert.deepEqual(result.selection, selection); assert.equal(typeof result.project, 'string');
      assert.deepEqual(result.study.results.map(node => node.status), statuses);
    }
    const project = viaSdk.project;
    assert.equal(await controller.export(), project);
    const mutableInspect = { project }, inspecting = inspectDeclaredChainAGraphProject(mutableInspect);
    mutableInspect.project = '{}';
    const inspected = await inspecting;
    const sdkInspect = await guest('inspectChainAGraphProject', { project });
    const agentInspect = await agent.inspectChainAGraphProject({ project });
    const inspectCommand = await agent.dispatch({ protocolVersion: 1, requestId: 'request:graph-inspect',
      method: 'inspectChainAGraphProject', arguments: { project } });
    assert.equal(inspectCommand.ok, true);
    for (const value of [inspected, sdkInspect, agentInspect, inspectCommand.value]) {
      assert.equal(value.trust, 'integrity-checked-untrusted'); assert.equal(value.scientificAdmission, false);
      assert.equal(value.project, project); assert.deepEqual(value.result, expected); assert.deepEqual(value.selection, selection);
    }
    assert.equal(await controller.reopen(project), true); assert.equal(controller.state.evidence.imported, true);
    assert.equal(await controller.export(), project); controller.dispose();
    if (name === 'triangles') {
      const nodes = Object.fromEntries(expected.results.map(node => [node.id, node]));
      for (const entry of nodes.compare.artifact.value.entries) {
        assert.equal(entry.histogram.artifactSHA256, nodes[entry.histogram.node].artifact.sha256);
        assert.equal(entry.projection.artifactSHA256, nodes[entry.projection.node].artifact.sha256);
        assert.deepEqual(entry.source, expected.inputs[entry.input].source);
      }
      const selected = new ChainAGraphController(); await selected.run(name); selected.select('leftHist');
      const selectedProject = await selected.export();
      const imported = await inspectDeclaredChainAGraphProject({ project: selectedProject });
      assert.equal(imported.selection.node, 'leftHist'); assert.equal(imported.selection.artifactSHA256, nodes.leftHist.artifact.sha256);
      const bad = JSON.parse(selectedProject); bad.selection.artifactSHA256 = '0'.repeat(64);
      delete bad.sha256; bad.sha256 = sha(canonical(bad));
      await assert.rejects(() => inspectDeclaredChainAGraphProject({ project: canonical(bad) }));
      selected.dispose();
    } else {
      assert.equal(expected.results[3].code, 'DEPENDENCY_FAILED'); assert.equal(expected.results[4].code, 'DEPENDENCY_FAILED');
      assert.equal(expected.results[4].artifact, undefined);
    }
    summaries.push({ fixture: name, statuses, definitionSHA256: expected.definitionSHA256,
      inputsSHA256: expected.inputsSHA256, projectSHA256: sha(project) });
  }
  // Forward the real worker message and observe its exit. Cancellation remains
  // host-side; neither the SDK arguments nor the serialized command carries it.
  const originalPost = Worker.prototype.postMessage, exits = [];
  let onStart = null, cancellations = 0;
  t.mock.method(Worker.prototype, 'postMessage', function (...args) {
    if (args[0] === 'start') {
      exits.push(new Promise(resolve => this.once('exit', resolve)));
      const action = onStart;
      const result = originalPost.apply(this, args);
      if (action) { onStart = null; cancellations++; action(); }
      return result;
    }
    return originalPost.apply(this, args);
  });
  let sibling;
  onStart = () => {
    const targetId = lastRequestId;
    sibling = agent.dispatch({ protocolVersion: 1, requestId: 'request:graph-sibling',
      method: 'runChainAGraph', arguments: { case: 'triangles' } });
    broker.cancel(targetId);
  };
  const sdkCancelled = assert.rejects(() => guest('runChainAGraph', { case: 'triangles' }));
  await sdkCancelled;
  assert.ok(sibling);
  const agentSurvivor = await sibling;
  assert.equal(agentSurvivor.ok, true);
  assert.deepEqual(agentSurvivor.value.study, healthyStudy);
  const agentAbort = new AbortController();
  sibling = null;
  onStart = () => {
    sibling = guest('runChainAGraph', { case: 'triangles' });
    agentAbort.abort();
  };
  const agentCancelled = await agent.dispatch({ protocolVersion: 1, requestId: 'request:graph-cancel',
    method: 'runChainAGraph', arguments: { case: 'triangles' } }, agentAbort.signal);
  assert.equal(agentCancelled.ok, false);
  assert.equal(agentCancelled.error.code, 'CANCELLED');
  assert.ok(sibling);
  assert.deepEqual((await sibling).study, healthyStudy);
  await Promise.all(exits);
  assert.equal(cancellations, 2);
  assert.ok(exits.length >= 4);
  for (const request of [{ case: 'invalid-port' }, { case: 'unknown' }, { case: 'triangles', graph: {} }, {}]) {
    await assert.rejects(() => guest('runChainAGraph', request));
    await assert.rejects(() => agent.runChainAGraph(request));
  }
  await assert.rejects(() => guest('inspectChainAGraphProject', { project: '{}' }));
  const abort = new AbortController(); abort.abort();
  await assert.rejects(() => runDeclaredChainAGraph({ case: 'triangles' }, abort.signal), { code: 'CANCELLED' });
  await assert.rejects(() => inspectDeclaredChainAGraphProject({ project: '{}' }, abort.signal), { code: 'CANCELLED' });
  const live = new AbortController(), pending = runDeclaredChainAGraph({ case: 'triangles' }, live.signal);
  live.abort(); await assert.rejects(() => pending, { code: 'CANCELLED' });
  assert.ok(r1Methods.has('studies.runChainAGraph') && r1Methods.has('studies.inspectChainAGraphProject'));
  assert.equal(r1Contracts.registry.methods.find(m => m.name === 'studies.runChainAGraph').availability, 'implemented');
  assert.equal(JSON.parse(read('apps/headless/src/sdk-profiles.json')).r0.includes('studies.runChainAGraph'), false);
  assert.equal(JSON.parse(read('packages/contracts/registry.json')).methods.find(m => m.name === 'studies.runChainAGraph').availability, 'unavailable');
  assert.match(files['packages/sdk/generated/crystal.d.ts'], /runChainAGraph/);
  const generated = JSON.parse(files['packages/contracts/generated/manifest.json']);
  assert.equal(generated.schemaCount, 234); assert.equal(generated.methodCount, 127);
  await native.finish('succeeded'); bridge.close(); broker.close(); assert.equal(networkCalls, 0);
  if (process.env.CRYSTAL_CHAIN_A_GRAPH_SDK_EVIDENCE_PATH) writeFileSync(process.env.CRYSTAL_CHAIN_A_GRAPH_SDK_EVIDENCE_PATH,
    JSON.stringify({ graph: Object.fromEntries(graph), generatedValidatorSHA256: sha(files['packages/contracts/generated/validators.mjs']),
      generatedSDKDeclarationSHA256: sha(files['packages/sdk/generated/crystal.d.ts']), summaries,
      schemaCount: generated.schemaCount, methodCount: generated.methodCount,
      scope: 'synthetic-fixture-only', scientificAdmission: false, networkCalls,
      workerCancellation: { cancellations, startedAndExited: exits.length, sdkAndAgentSurvivors: true } }), { flag: 'wx' });
});
