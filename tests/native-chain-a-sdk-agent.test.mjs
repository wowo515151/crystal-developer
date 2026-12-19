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
const temporary = mkdtempSync(path.join(tmpdir(), 'crystal-chain-a-sdk-'));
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


test('caller-supplied Chain A captures retain unverified identity and bounded outcomes across interfaces', async t => {
  let networkCalls = 0;
  t.mock.method(globalThis, 'fetch', () => { networkCalls++; throw Error('Unexpected network'); });
  const [{ createR1NativeRun }, { r1Contracts, r1Methods }, { BridgeSession, capabilityToken, guestSdkFactorySource, BridgeFault },
    { WorkbenchAutomation }, { createAutomation }, { ArtifactStore, MemoryArtifactBackend }, { defaultRunBudget },
    { runCapturedCohort, selectChainAResult, reopenChainAStudy }, { ChainAController },
    { ownedCatalogueContracts }, { RationalArithmetic }, { FinancialArithmetic }, { EconomicsEngine },
    { runDeclaredChainA, inspectDeclaredChainAProject }] = await Promise.all([
    local('apps/headless/src/r1-native.ts'), local('apps/headless/src/r1-contracts.ts'), local('packages/runner/src/bridge.ts'),
    local('apps/headless/src/workbench-automation.ts'), local('apps/headless/src/automation.ts'),
    local('packages/artifacts/src/store.ts'), local('packages/runner/src/run-controller.ts'),
    local('packages/chains/src/chain-a-study.ts'), local('packages/chains/src/chain-a-controller.ts'),
    local('packages/projects/src/owned-project-contracts.ts'), local('packages/core/src/rational.ts'),
    local('packages/economics/src/decimal.ts'), local('packages/economics/src/evaluate.ts'),
    local('packages/chains/src/chain-a-service.ts')
  ]);
  const captureRecord = (cid, dimension = 3) => {
    const atoms = [0, 1, 2].map(i => [i, i % 2, 0].map(x => x.toFixed(4).padStart(10)).join('') + ' C');
    const sdf = [cid, 'Authored synthetic fixture ' + dimension + 'D', '', '  3  0 V2000', ...atoms,
      'M  END', '> <PUBCHEM_COMPOUND_CID>', cid, '', '$$$$', ''].join('\n');
    return { cid, sourceUrl: 'https://pubchem.ncbi.nlm.nih.gov/compound/' + cid,
      retrievalUrl: 'https://pubchem.ncbi.nlm.nih.gov/rest/pug/compound/cid/' + cid + '/SDF?record_type=' + dimension + 'd',
      retrievedAt: '2026-12-19T00:00:00Z', rights: 'Caller synthetic test claim only',
      representation: 'PubChem SDF text returned by maintained client', dimension,
      identityCheck: 'Embedded CID matches the requested CID.', sdf, sha256: sha(sdf) };
  };
  const capture = { schemaVersion: 2, cids: ['11','12','13'], records: [captureRecord('11'), captureRecord('12', 2),
    { cid: '13', unavailable: { code: 'not-found', message: 'Synthetic missing' } }] };
  const request = { capture, selectedCID: '11' };
  const expected = selectChainAResult(await runCapturedCohort(capture), '11');
  assert.deepEqual(expected.rows.map(r => r.status), ['succeeded','rejected','unavailable']);
  assert.deepEqual(expected.counts, { requested: 3, captured: 2, unavailable: 1, eligible: 1,
    completed: 1, rejected: 1, cancelled: 0, failed: 0, scientificallyQualified: 0 });
  const hash = async value => sha(value);
  const source = { documentId: 'doc:chain-a', revision: 1, source: '', hash: await hash('') };
  const input = { revision: 1, schemaId: 'urn:crystal:v1:JsonRecord', schemaVersion: '1',
    schemaHash: '0'.repeat(64), inputs: {}, hash: await hash('{}') };
  const store = new ArtifactStore({ projectId: 'project:chain-a', backend: new MemoryArtifactBackend(),
    validators: r1Contracts.validators, authorizeSelection: () => false });
  const token = capabilityToken(), runId = 'run:chain-a';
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
  const realm = createContext(Object.create(null));
  const factory = runInContext(guestSdkFactorySource, realm, { timeout: 1000 });
  const guestJson = runInContext('(text => JSON.parse(text))', realm, { timeout: 1000 });
  const sdk = factory(() => 0, '{}', JSON.stringify(bridge.methodNames), async (index, payload, invalid) => {
    const name = bridge.methodNames[index];
    const attempt = invalid ? bridge.rejectAttempt(name, new BridgeFault(JSON.parse(payload).code, 'Invalid guest data.'))
      : bridge.start(name, JSON.parse(payload));
    return JSON.stringify(await attempt.promise);
  });
  const automation = new WorkbenchAutomation({ enabled: true, identity: { releaseId: 'test:chain-a',
    sourceCommit: 'test', sdkVersion: 'test', runtimeVersion: 'test', compilerVersion: 'not-run',
    bindings: [], registry: r1Contracts.registry }, hash,
    runChainA: runDeclaredChainA, inspectChainAProject: inspectDeclaredChainAProject,
    compile: () => { throw Error('Unexpected compilation'); }, start: () => { throw Error('Unexpected run'); } }, input);
  const agent = createAutomation({ automation: (method, request) => automation.dispatch(method, request) });
  const guest = async (method, request) => JSON.parse(JSON.stringify(await sdk.studies[method](guestJson(JSON.stringify(request)))));
  const directInput = structuredClone(request);
  const pending = runDeclaredChainA(directInput);
  directInput.capture.records[0].rights = 'mutated';
  directInput.selectedCID = '12';
  const direct = await pending;
  assert.deepEqual(direct.study, expected);
  const controller = new ChainAController();
  assert.equal(await controller.run(capture), true); controller.select('11');
  assert.deepEqual(controller.state.study, expected);
  const guestResult = await guest('runChainA', request);
  const host = await agent.runChainA(request);
  const command = await agent.dispatch({ protocolVersion: 1, requestId: 'request:chain-a', method: 'runChainA', arguments: request });
  assert.equal(command.ok, true);
  for (const result of [direct, guestResult, host, command.value]) {
    assert.equal(result.trust, 'native-produced');
    assert.equal(result.sourceCaptureTrust, 'caller-supplied-unverified');
    assert.equal(result.scope, 'finite-supplied-point-distances');
    assert.equal(result.scientificallyQualified, 0);
    assert.deepEqual(result.study, expected);
    assert.deepEqual((await reopenChainAStudy(result.project)).study, expected);
  }
  const imported = await guest('inspectChainAProject', { project: guestResult.project });
  const hostImported = await agent.inspectChainAProject({ project: guestResult.project });
  const inspectCommand = await agent.dispatch({ protocolVersion: 1, requestId: 'request:inspect-a',
    method: 'inspectChainAProject', arguments: { project: guestResult.project } });
  assert.equal(inspectCommand.ok, true); assert.deepEqual(inspectCommand.value, imported);
  assert.deepEqual(hostImported, imported); assert.equal(imported.trust, 'integrity-checked-untrusted');
  assert.equal(imported.sourceCaptureTrust, 'caller-supplied-unverified'); assert.deepEqual(imported.study, expected);
  const mutable = { project: guestResult.project };
  const inspecting = inspectDeclaredChainAProject(mutable); mutable.project = '{}';
  assert.equal((await inspecting).project, guestResult.project);
  const legacy = { capture: { schemaVersion: 1, records: [captureRecord('962'), captureRecord('241', 2)] }, selectedCID: '241' };
  const legacyResult = await guest('runChainA', legacy);
  assert.equal(legacyResult.study.selection.cid, '241');
  assert.equal(legacyResult.study.selection.artifactSHA256, null);
  assert.equal(legacyResult.study.counts.requested, 2);
  assert.equal(legacyResult.study.counts.rejected, 1);
  assert.equal(legacyResult.sourceCaptureTrust, 'caller-supplied-unverified');
  const altered = JSON.parse(guestResult.project); altered.entries.find(e => e.id === 'inputs').data.selection.cid = '12';
  await assert.rejects(() => guest('inspectChainAProject', { project: JSON.stringify(altered) }));
  await assert.rejects(() => agent.inspectChainAProject({ project: JSON.stringify(altered) }));
  for (const bad of [{ ...request, selectedCID: '99' }, { ...request, capture: { ...capture, cids: ['12','11','13'] } },
    { ...request, source: {} }]) {
    await assert.rejects(() => guest('runChainA', bad));
    await assert.rejects(() => agent.runChainA(bad), { code: 'VALIDATION_FAILED' });
  }
  const aborted = new AbortController(); aborted.abort();
  await assert.rejects(() => runDeclaredChainA(request, aborted.signal), { code: 'CANCELLED' });
  await assert.rejects(() => inspectDeclaredChainAProject({ project: guestResult.project }, aborted.signal), { code: 'CANCELLED' });
  const envelope = { protocolVersion: 1, runId, requestId: 'request:fixed-chain-a', capabilityToken: token,
    method: 'studies.runChainA', arguments: [request] };
  assert.equal((await broker.dispatch(envelope)).ok, true);
  const conflict = await broker.dispatch(envelope); assert.equal(conflict.ok, false);
  assert.equal(conflict.error.code, 'IDEMPOTENCY_CONFLICT');
  const unauthorized = await broker.dispatch({ ...envelope, requestId: 'request:wrong-token', capabilityToken: '0'.repeat(64) });
  assert.equal(unauthorized.ok, false); assert.equal(unauthorized.error.code, 'INVALID_REQUEST');
  assert.ok(r1Methods.has('studies.runChainA') && r1Methods.has('studies.inspectChainAProject'));
  assert.equal(r1Contracts.registry.methods.find(m => m.name === 'studies.runChainA').availability, 'implemented');
  assert.match(files['packages/sdk/generated/crystal.d.ts'], /runChainA/);
  await native.finish('succeeded'); bridge.close(); broker.close(); assert.equal(networkCalls, 0);
  if (process.env.CRYSTAL_NATIVE_CHAIN_A_SDK_EVIDENCE_PATH) writeFileSync(process.env.CRYSTAL_NATIVE_CHAIN_A_SDK_EVIDENCE_PATH,
    JSON.stringify({ graph: Object.fromEntries(graph), generatedValidatorSHA256: sha(files['packages/contracts/generated/validators.mjs']),
      generatedSDKDeclarationSHA256: sha(files['packages/sdk/generated/crystal.d.ts']),
      captureSHA256: expected.captureSHA256, selection: expected.selection, counts: expected.counts,
      studySHA256: sha(JSON.stringify(expected)), sourceCaptureTrust: guestResult.sourceCaptureTrust,
      scope: guestResult.scope, scientificallyQualified: guestResult.scientificallyQualified,
      projectSHA256: sha(guestResult.project) }), { flag: 'wx' });
});
