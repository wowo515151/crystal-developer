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

// The existing isolated first-party contract/SDK-factory harness. No production
// compiler, VM or generated distribution is installed or substituted.
const root = path.resolve(fileURLToPath(new URL('../', import.meta.url)));
const sha = value => createHash('sha256').update(value).digest('hex');
const files = generateNativeContracts(), graph = new Map();
const temporary = mkdtempSync(path.join(tmpdir(), 'crystal-d-f-sdk-'));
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

test('acquired D and fictional F comparison cross isolated SDK and serialized agent boundaries', async t => {
  let networkCalls = 0, phase = 'IMPORT';
  t.mock.method(globalThis, 'fetch', () => { networkCalls++; throw Error('Unexpected network'); });
  // Global test seam also affects other UUID callers. Production identity
  // variability/uniqueness is not qualified; tokens retain real random bytes.
  t.mock.method(globalThis.crypto, 'randomUUID', () => '00000000-0000-4000-8000-000000000001');
  try {
    const [{ createR1NativeRun }, { r1Contracts, r1Methods }, { BridgeSession, capabilityToken, guestSdkFactorySource, BridgeFault },
      { WorkbenchAutomation }, { createAutomation }, { ArtifactStore, MemoryArtifactBackend }, { defaultRunBudget },
      { ownedCatalogueContracts }, { RationalArithmetic }, { FinancialArithmetic }, { EconomicsEngine },
      { CatalogueRegistry }, service, { prepareChainDAcquisition, runChainDAcquired }, { inspectChainD },
      { canonical }, { reopenChainFComparison }] = await Promise.all([
      local('apps/headless/src/r1-native.ts'), local('apps/headless/src/r1-contracts.ts'), local('packages/runner/src/bridge.ts'),
      local('apps/headless/src/workbench-automation.ts'), local('apps/headless/src/automation.ts'),
      local('packages/artifacts/src/store.ts'), local('packages/runner/src/run-controller.ts'),
      local('packages/projects/src/owned-project-contracts.ts'), local('packages/core/src/rational.ts'),
      local('packages/economics/src/decimal.ts'), local('packages/economics/src/evaluate.ts'),
      local('packages/data/src/catalogue.ts'), local('packages/chains/src/chain-comparison-sdk-service.ts'),
      local('packages/chains/src/chain-d-acquired.ts'), local('packages/chains/src/chain-d-controller.ts'),
      local('packages/imports/src/json.ts'), local('packages/chains/src/chain-f.ts')
    ]);
    const published = JSON.parse(read('packages/data/published-packs.json')).packs.find(p => p.id === 'crystal:synthetic:curated-v1');
    const prefix = 'apps/web/public/data-packs/' + published.basePath;
    const manifestBytes = read(prefix + published.manifestPath);
    assert.equal(sha(manifestBytes), published.manifestSHA256);
    const manifest = JSON.parse(manifestBytes), allowed = new Set([published.manifestPath, ...manifest.shards.map(s => s.path)]);
    const origin = 'https://crystal.invalid', baseURL = origin + '/crystal-developer/data-packs/' + published.basePath;
    const catalogues = new CatalogueRegistry(origin, { 'tutorial-solid-state@1': {
      id: published.id, version: published.version, manifestSHA256: published.manifestSHA256,
      manifestPath: published.manifestPath, baseURL
    } }, {
      async fetch(url, maxBytes, signal) {
        assert.ok(!signal?.aborted && url.startsWith(baseURL));
        const relative = url.slice(baseURL.length); assert.ok(allowed.has(relative));
        const bytes = read(prefix + relative); assert.ok(bytes.length <= maxBytes);
        return { status: 200, url, bytes: new Uint8Array(bytes) };
      },
      sha256: async bytes => sha(bytes), hashText: async text => sha(text), now: () => performance.now(),
      yieldControl: async () => {}, createArithmetic: () => new RationalArithmetic(), createMoney: () => new FinancialArithmetic()
    }, ownedCatalogueContracts);
    const hash = async text => sha(text);
    const source = { documentId: 'doc:comparison-sdk', revision: 1, source: '', hash: await hash('') };
    const input = { revision: 1, schemaId: 'urn:crystal:v1:JsonRecord', schemaVersion: '1',
      schemaHash: '0'.repeat(64), inputs: {}, hash: await hash('{}') };
    const store = new ArtifactStore({ projectId: 'project:comparison-sdk', backend: new MemoryArtifactBackend(),
      validators: r1Contracts.validators, authorizeSelection: () => false });
    const token = capabilityToken(), runId = 'run:comparison-sdk';
    const services = { contracts: ownedCatalogueContracts, catalogues, createRational: () => new RationalArithmetic(),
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
    const automation = new WorkbenchAutomation({ enabled: true, identity: { releaseId: 'test:comparison',
      sourceCommit: 'test', sdkVersion: 'test', runtimeVersion: 'test', compilerVersion: 'not-run',
      bindings: [], registry: r1Contracts.registry }, hash,
      runAcquiredChainD: service.runDeclaredAcquiredChainD,
      inspectAcquiredChainDProject: service.inspectDeclaredAcquiredChainDProject,
      compareChainF: request => service.compareDeclaredChainFBounded(request, catalogues),
      inspectChainFComparison: service.inspectDeclaredChainFComparisonBounded,
      compile: () => { throw Error('Unexpected compilation'); }, start: () => { throw Error('Unexpected run'); } }, input);
    const agent = createAutomation({ automation: (method, request) => automation.dispatch(method, request) });
    const guest = async (method, request) => JSON.parse(JSON.stringify(await sdk.studies[method](guestJson(JSON.stringify(request)))));
    let commandId = 0;
    const command = async (method, arguments_) => {
      const response = await agent.dispatch({ protocolVersion: 1, requestId: 'request:comparison-' + ++commandId, method, arguments: arguments_ });
      assert.equal(response.ok, true, JSON.stringify(response.error)); return response.value;
    };
    phase = 'DISCOVERY';
    const names = ['runAcquiredChainD','inspectAcquiredChainDProject','compareChainF','inspectChainFComparison'];
    for (const name of names) {
      assert.ok(r1Methods.has('studies.' + name));
      assert.equal(r1Contracts.registry.methods.find(m => m.name === 'studies.' + name).availability, 'implemented');
      assert.match(files['packages/sdk/generated/crystal.d.ts'], new RegExp(name));
    }
    const capabilities = await agent.getCapabilities();
    assert.ok(names.every(name => capabilities.methods.includes(name)));
    const globalRegistry = JSON.parse(read('packages/contracts/registry.json'));
    for (const name of names) {
      const reference = await agent.getApiReference({ section: name });
      assert.equal(reference.methods.length, 1);
      assert.equal(reference.methods[0].availability, 'implemented');
      assert.equal(globalRegistry.methods.find(m => m.name === name).availability, 'unavailable');
      assert.equal(globalRegistry.methods.find(m => m.name === 'studies.' + name).availability, 'unavailable');
    }
    phase = 'D_CAPTURE';
    const atoms = [0,1,2].map(x => [x,0,0].map(v => v.toFixed(4).padStart(10)).join('') + ' C');
    const sdf = ['11','Authored line 3D','','  3  0  0  0  0  0            999 V2000', ...atoms,
      'M  END','> <PUBCHEM_COMPOUND_CID>','11','','$$$$',''].join('\n');
    const capture = { cid: '11', sourceUrl: 'https://pubchem.ncbi.nlm.nih.gov/compound/11',
      retrievalUrl: 'https://pubchem.ncbi.nlm.nih.gov/rest/pug/compound/cid/11/SDF?record_type=3d',
      retrievedAt: '2026-12-20T00:00:00Z', rights: 'Caller-declared authored fixture',
      representation: 'PubChem SDF text returned by maintained client', dimension: 3,
      identityCheck: 'Embedded CID matches the requested CID.', sdf, sha256: sha(sdf) };
    const d = { capture, siteIds: ['C3','C2','C1'], cutoffAngstrom: 2, modeCount: 2 };
    const handle = await prepareChainDAcquisition(capture);
    const expectedD = await runChainDAcquired(handle, d.siteIds, d.cutoffAngstrom, d.modeCount);
    const mutable = structuredClone(d), pending = service.runDeclaredAcquiredChainD(mutable);
    mutable.siteIds.reverse(); mutable.capture.cid = '99';
    const dValues = [await pending, await guest('runAcquiredChainD', d), await agent.runAcquiredChainD(d), await command('runAcquiredChainD', d)];
    for (const value of dValues) {
      assert.equal(value.trust, 'native-produced'); assert.equal(value.sourceCaptureTrust, 'caller-supplied-unverified');
      assert.equal(value.scientificQualification, false); assert.deepEqual(value.result, expectedD);
      assert.deepEqual(value.result.results[0].artifact.value.mapping.map(m => [m.sourceId,m.sourceIndex,m.modelIndex]),
        [['C3',2,0],['C2',1,1],['C1',0,2]]);
      const metrics = inspectChainD(value.result).model.metrics;
      const close = (a,b) => Math.abs(a-b) <= 1e-10;
      const values = prefix => metrics.filter(m => m.label.startsWith(prefix)).map(m => m.value);
      assert.equal(values('GNM positive eigenvalue').length, 2);
      assert.ok(values('GNM positive eigenvalue').every((v,i) => close(v,[1,3][i])));
      assert.deepEqual(values('GNM relative fluctuation site').length, 3);
      assert.ok(values('GNM relative fluctuation site').every((v,i) => close(v,[5/9,2/9,5/9][i])));
    }
    phase = 'D_INSPECT';
    const dp = dValues[1].project;
    for (const value of [await service.inspectDeclaredAcquiredChainDProject({ project: dp }),
      await guest('inspectAcquiredChainDProject', { project: dp }), await agent.inspectAcquiredChainDProject({ project: dp }),
      await command('inspectAcquiredChainDProject', { project: dp })]) {
      assert.equal(value.trust, 'integrity-checked-untrusted'); assert.equal(value.sourceCaptureTrust, 'caller-supplied-unverified');
      assert.deepEqual(value.result, expectedD); assert.equal(value.project, dp);
    }
    phase = 'D_NEGATIVE';
    for (const bad of [{ ...d, capture: { ...capture, dimension: 2 } }, { ...d, capture: { ...capture, sha256: '0'.repeat(64) } },
      { ...d, siteIds: ['C1','C1'] }, { ...d, modeCount: 3 }, { ...d, siteIds: ['C1','C99'] }, { ...d, handle: {} }]) {
      await assert.rejects(() => guest('runAcquiredChainD', bad));
      await assert.rejects(() => agent.runAcquiredChainD(bad));
    }
    await assert.rejects(() => runChainDAcquired(structuredClone(handle), d.siteIds, 2, 2));
    const reseal = (project, mutate) => {
      const p = JSON.parse(project), rev = p.revisions.at(-1), record = rev.document.authoredRecords[0];
      mutate(record); const { sha256: _old, ...body } = record; record.sha256 = sha(canonical(body));
      rev.hash = sha(JSON.stringify(rev.document)); return JSON.stringify(p);
    };
    const damagedD = reseal(dp, r => { r.result.results[0].receipt.mapping[0].sourceIndex = 0; });
    await assert.rejects(() => guest('inspectAcquiredChainDProject', { project: damagedD }));
    await assert.rejects(() => agent.inspectAcquiredChainDProject({ project: damagedD }));
    phase = 'F_COMPARE';
    const request = { version: 1, cases: [{ studyId: 'synthetic:reference:pellet-a', unknowns: [] },
      { studyId: 'synthetic:reference:pellet-b', unknowns: [] }],
      objectives: [{ field: 'costPerKgAccepted', direction: 'minimize', tolerance: { absolute: '0', relative: '0' } }],
      weighted: [{ field: 'costPerKgAccepted', weight: '1', lower: '0', upper: '100', clipping: 'reject' }] };
    const directF = await service.compareDeclaredChainFBounded(request, catalogues);
    const fValues = [directF, await guest('compareChainF', request), await agent.compareChainF(request), await command('compareChainF', request)];
    for (const value of fValues) {
      assert.equal(value.trust, 'native-produced');
      assert.equal(value.kind, 'chain-f-comparison-wire'); assert.equal(value.version, 1);
      assert.deepEqual(value.summary, directF.summary);
      assert.deepEqual(value.summary.counts, { requested: 2, processed: 2, comparable: 2, excluded: 0 });
      assert.deepEqual(value.summary.frontier, ['synthetic:reference:pellet-a']);
      assert.deepEqual(value.summary.weightedOrder.map(g => g.score), ['0.65','0.6']);
    }
    const full = await reopenChainFComparison(fValues[1].project);
    const individual = await Promise.all(full.evidence.projects.map(async project => {
      const { reopenChainFProject } = await local('packages/chains/src/chain-f.ts');
      return reopenChainFProject(project);
    }));
    assert.deepEqual(individual.map(x => x.evidence.result.outputs[0].artifact.value.cost.costPerKgAccepted.value), ['35','40']);
    phase = 'F_INSPECT';
    const fp = fValues[1].project;
    for (const value of [await service.inspectDeclaredChainFComparisonBounded({ project: fp }),
      await guest('inspectChainFComparison', { project: fp }), await agent.inspectChainFComparison({ project: fp }),
      await command('inspectChainFComparison', { project: fp })]) {
      assert.equal(value.trust, 'integrity-checked-untrusted'); assert.equal(value.project, fp);
      assert.deepEqual(value.summary, fValues[1].summary);
    }
    const unknown = structuredClone(request); unknown.cases[1].unknowns = ['prices'];
    const excluded = await guest('compareChainF', unknown);
    assert.deepEqual(excluded.summary.counts, { requested: 2, processed: 2, comparable: 1, excluded: 1 });
    assert.equal(excluded.summary.rows[1].status, 'unavailable');
    phase = 'F_NEGATIVE';
    for (const bad of [{ ...request, cases: [request.cases[0],request.cases[0]] },
      { ...request, objectives: [{ ...request.objectives[0], tolerance: { absolute: '0', relative: '1' } }] },
      { ...request, weighted: [{ ...request.weighted[0], weight: '0' }] }, { ...request, rows: [] }]) {
      await assert.rejects(() => guest('compareChainF', bad));
      await assert.rejects(() => agent.compareChainF(bad));
    }
    const damagedF = reseal(fp, r => { r.comparison.rows[0].caseSHA256 = '0'.repeat(64); });
    await assert.rejects(() => guest('inspectChainFComparison', { project: damagedF }));
    await assert.rejects(() => agent.inspectChainFComparison({ project: damagedF }));
    phase = 'BOUNDARIES';
    const abort = new AbortController(); abort.abort();
    await assert.rejects(() => service.runDeclaredAcquiredChainD(d, abort.signal), { code: 'CANCELLED' });
    await assert.rejects(() => service.compareDeclaredChainFBounded(request, catalogues, abort.signal), { code: 'CANCELLED' });
    await assert.rejects(() => service.inspectDeclaredChainFComparisonBounded({ project: fp }, abort.signal), { code: 'CANCELLED' });
    await assert.rejects(() => agent.inspectChainFComparison({ project: 'x'.repeat(1046529) }));
    // Hold only the forwarding of an already completed real native response.
    // This tests publication suppression, not CPU or worker termination.
    let release, reached;
    const ready = new Promise(resolve => { reached = resolve; });
    const delayedToken = capabilityToken(), delayedBroker = native.createBroker(delayedToken);
    const delayed = new BridgeSession(runId, { contracts: r1Contracts, capabilityToken: delayedToken,
      send(request, complete) {
        void delayedBroker.dispatch(JSON.parse(JSON.stringify(request))).then(response => {
          release = () => complete(JSON.parse(JSON.stringify(response))); reached(response);
        });
      } });
    const attempt = delayed.start('studies.inspectChainFComparison', [{ project: fp }]);
    assert.equal((await ready).ok, true);
    delayed.close();
    const stopped = await attempt.promise;
    assert.equal(stopped.ok, false); assert.equal(stopped.error.code, 'CANCELLED');
    assert.equal(release(), false); assert.equal(delayed.safeSnapshot().ignoredResponses, 1); delayedBroker.close();
    const envelope = { protocolVersion: 1, runId, requestId: 'request:comparison-token', capabilityToken: token,
      method: 'studies.runAcquiredChainD', arguments: [d] };
    assert.equal((await broker.dispatch(envelope)).ok, true);
    const duplicate = await broker.dispatch({ ...envelope, arguments: [{ ...d, modeCount: 1 }] });
    assert.equal(duplicate.error.code, 'IDEMPOTENCY_CONFLICT');
    const denied = await broker.dispatch({ ...envelope, requestId: 'request:wrong-token', capabilityToken: '0'.repeat(64) });
    assert.equal(denied.error.code, 'INVALID_REQUEST');
    assert.equal(r1Contracts.registry.methods.find(m => m.name === 'studies.compareChainF').availability, 'implemented');
    assert.equal(networkCalls, 0);
    await native.finish('succeeded'); bridge.close(); broker.close();
    writeFileSync(process.env.CRYSTAL_COMPARISON_SDK_EVIDENCE_PATH, JSON.stringify({
      graph: Object.fromEntries(graph), generatedValidatorSHA256: sha(files['packages/contracts/generated/validators.mjs']),
      generatedSDKDeclarationSHA256: sha(files['packages/sdk/generated/crystal.d.ts']),
      d: { captureSHA256: capture.sha256, definitionSHA256: expectedD.definitionSHA256, inputsSHA256: expectedD.inputsSHA256,
        artifactSHA256: expectedD.results.map(n => n.artifact.sha256), projectSHA256: sha(dp) },
      f: { counts: directF.summary.counts, frontier: directF.summary.frontier,
        scores: directF.summary.weightedOrder.map(g => g.score), projectSHA256: sha(fp) },
      networkCalls, testSubstitution: 'Global randomUUID fixed for parity; production UUID variability/uniqueness unqualified.',
      scope: 'isolated-first-party-native-opt-in', scientificAdmission: false
    }), { flag: 'wx' });
  } catch (error) {
    console.error('COMPARISON_SDK_PHASE ' + phase);
    throw error;
  }
});
