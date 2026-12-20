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

// The same isolated first-party validator mechanism used by the accepted native cohorts.
const root = path.resolve(fileURLToPath(new URL('../', import.meta.url)));
const sha = value => createHash('sha256').update(value).digest('hex');
const files = generateNativeContracts(), graph = new Map();
const temporary = mkdtempSync(path.join(tmpdir(), 'crystal-acquired-campaign-sdk-'));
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

test('bounded acquired campaign shares native UI-controller evidence with opt-in SDK and agent', async t => {
  let networkCalls = 0, phase = 'IMPORT';
  t.mock.method(globalThis, 'fetch', () => { networkCalls++; throw Error('Unexpected network'); });
  try {
    const [{ createR1NativeRun }, { r1Contracts, r1Methods }, { BridgeSession, capabilityToken, guestSdkFactorySource },
      { WorkbenchAutomation }, { createAutomation }, { ArtifactStore, MemoryArtifactBackend }, { defaultRunBudget },
      { ownedCatalogueContracts }, { RationalArithmetic }, { FinancialArithmetic }, { EconomicsEngine },
      { CatalogueRegistry }, service, { ChainAController }, { CampaignController }, { reopenCampaignProject }] = await Promise.all([
      local('apps/headless/src/r1-native.ts'), local('apps/headless/src/r1-contracts.ts'), local('packages/runner/src/bridge.ts'),
      local('apps/headless/src/workbench-automation.ts'), local('apps/headless/src/automation.ts'),
      local('packages/artifacts/src/store.ts'), local('packages/runner/src/run-controller.ts'),
      local('packages/projects/src/owned-project-contracts.ts'), local('packages/core/src/rational.ts'),
      local('packages/economics/src/decimal.ts'), local('packages/economics/src/evaluate.ts'),
      local('packages/data/src/catalogue.ts'), local('packages/chains/src/chain-acquired-campaign-sdk-service.ts'),
      local('packages/chains/src/chain-a-controller.ts'), local('packages/chains/src/chain-campaign-controller.ts'),
      local('packages/chains/src/chain-campaign-project.ts')
    ]);
    const hash = async text => sha(text), noFetch = async () => { networkCalls++; throw Error('Unexpected catalogue access'); };
    const catalogues = new CatalogueRegistry('https://crystal.invalid', {}, {
      fetch: noFetch, sha256: async bytes => sha(bytes), hashText: hash, now: () => performance.now(),
      yieldControl: async () => {}, createArithmetic: () => new RationalArithmetic(), createMoney: () => new FinancialArithmetic()
    }, ownedCatalogueContracts);
    const source = { documentId: 'doc:acquired-campaign', revision: 1, source: '', hash: await hash('') };
    const input = { revision: 1, schemaId: 'urn:crystal:v1:JsonRecord', schemaVersion: '1',
      schemaHash: '0'.repeat(64), inputs: {}, hash: await hash('{}') };
    const store = new ArtifactStore({ projectId: 'project:acquired-campaign', backend: new MemoryArtifactBackend(),
      validators: r1Contracts.validators, authorizeSelection: () => false });
    const token = capabilityToken(), runId = 'run:acquired-campaign';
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
      const attempt = invalid ? bridge.rejectAttempt(name, new Error('Invalid guest data')) : bridge.start(name, JSON.parse(payload));
      return JSON.stringify(await attempt.promise);
    });
    const automation = new WorkbenchAutomation({ enabled: true, identity: { releaseId: 'test:acquired-campaign',
      sourceCommit: 'test', sdkVersion: 'test', runtimeVersion: 'test', compilerVersion: 'not-run',
      bindings: [], registry: r1Contracts.registry },
      runAcquiredChainACampaign: service.runDeclaredAcquiredChainACampaign,
      inspectAcquiredChainACampaignProject: service.inspectDeclaredAcquiredChainACampaignProject,
      compile: () => { throw Error('Unexpected compilation'); }, start: () => { throw Error('Unexpected run'); } }, input);
    const agent = createAutomation({ automation: (method, request, signal) => automation.dispatch(method, request, signal) });
    const guest = async (method, request) => JSON.parse(JSON.stringify(await sdk.studies[method](guestJson(JSON.stringify(request)))));
    const global = JSON.parse(readFileSync(path.join(root, 'packages/contracts/registry.json'), 'utf8'));
    phase = 'DISCOVERY';
    for (const name of ['runAcquiredChainACampaign', 'inspectAcquiredChainACampaignProject']) {
      assert.ok(r1Methods.has('studies.' + name));
      assert.equal(global.methods.find(m => m.name === 'studies.' + name).availability, 'unavailable');
      assert.equal(global.methods.find(m => m.name === name).availability, 'unavailable');
      assert.equal((await agent.getApiReference({ section: name })).methods[0].availability, 'implemented');
    }
    // Authored SDF, not a provider retrieval or an authenticated scientific identity.
    const captureRecord = (cid, dimension) => {
      const atoms = [[0,0,0],[1,0,0],[1,1,0]].map(x => x.map(n => n.toFixed(4).padStart(10)).join('') + ' C');
      const sdf = [cid, 'Authored synthetic fixture ' + dimension + 'D', '', '  3  0  0  0  0  0            999 V2000',
        ...atoms, 'M  END', '> <PUBCHEM_COMPOUND_CID>', cid, '', '$$$$', ''].join('\n');
      return { cid, sourceUrl: 'https://pubchem.ncbi.nlm.nih.gov/compound/' + cid,
        retrievalUrl: 'https://pubchem.ncbi.nlm.nih.gov/rest/pug/compound/cid/' + cid + '/SDF?record_type=' + dimension + 'd',
        retrievedAt: '2026-12-20T00:00:00Z', rights: 'Authored synthetic fixture. No provider retrieval.',
        representation: 'PubChem SDF text returned by maintained client', dimension,
        identityCheck: 'Embedded CID matches the requested CID.', sdf, sha256: sha(sdf) };
    };
    const request = { capture: { schemaVersion: 2, cids: ['11','12','13'], records: [captureRecord('11', 3),
      captureRecord('12', 2), { cid: '13', unavailable: { code: 'NOT_FOUND', message: 'Authored unavailable' } }] },
      selectedCID: '11', cacheEnabled: true };
    phase = 'UI';
    const study = new ChainAController(), campaign = new CampaignController();
    await study.run(request.capture); study.select(request.selectedCID); campaign.setCacheEnabled(true);
    await campaign.runAcquired(study.campaignSnapshot());
    const ui = campaign.state.evidence, project = await campaign.export();
    assert.ok(ui && project);
    phase = 'RUN';
    const mutable = structuredClone(request), pending = service.runDeclaredAcquiredChainACampaign(mutable);
    mutable.capture.records[0].sdf = 'changed'; mutable.selectedCID = '12';
    const values = [await pending, await guest('runAcquiredChainACampaign', request), await agent.runAcquiredChainACampaign(request)];
    for (const value of values) {
      assert.equal(value.kind, 'acquired-chain-a-campaign-wire'); assert.equal(value.trust, 'native-produced');
      assert.equal(value.sourceCaptureTrust, 'caller-supplied-unverified'); assert.equal(value.scientificallyQualified, 0);
      assert.deepEqual(value.summary, values[0].summary);
      assert.equal(value.summary.evidenceSHA256, ui.evidenceSHA256);
      assert.equal(value.summary.manifestSHA256, ui.manifestSHA256);
      assert.deepEqual(value.summary.coverage.map(r => r.status), ['succeeded','ineligible','unavailable']);
      assert.equal(value.summary.requested, 3);
      assert.equal(value.summary.selection.cid, '11');
    }
    phase = 'INSPECT';
    const portable = values[0].project, opened = await reopenCampaignProject(portable);
    assert.equal(opened.trust, 'integrity-checked-untrusted');
    assert.equal(opened.evidence.evidenceSHA256, ui.evidenceSHA256);
    for (const value of [await service.inspectDeclaredAcquiredChainACampaignProject({ project: portable }),
      await guest('inspectAcquiredChainACampaignProject', { project: portable }), await agent.inspectAcquiredChainACampaignProject({ project: portable })]) {
      assert.equal(value.trust, 'integrity-checked-untrusted'); assert.equal(value.project, portable);
      assert.deepEqual(value.summary, values[0].summary);
    }
    phase = 'NEGATIVE';
    for (const bad of [{ ...request, selectedCID: '99' }, { ...request, cacheEnabled: 'true' },
      { ...request, capture: { ...request.capture, cids: ['11','11','13'] } }, { ...request, handle: {} }]) {
      await assert.rejects(() => guest('runAcquiredChainACampaign', bad));
      await assert.rejects(() => agent.runAcquiredChainACampaign(bad));
    }
    const damaged = JSON.parse(portable);
    damaged.revisions.at(-1).document.authoredRecords[0].evidence.manifest.acquisition.capture.records[0].sdf = 'changed';
    await assert.rejects(() => agent.inspectAcquiredChainACampaignProject({ project: JSON.stringify(damaged) }));
    const abort = new AbortController(); abort.abort();
    await assert.rejects(() => service.runDeclaredAcquiredChainACampaign(request, abort.signal), { code: 'CANCELLED' });
    await assert.rejects(() => service.inspectDeclaredAcquiredChainACampaignProject({ project: portable }, abort.signal), { code: 'CANCELLED' });
    const response = await agent.dispatch({ protocolVersion: 1, requestId: 'request:cancelled',
      method: 'runAcquiredChainACampaign', arguments: request }, abort.signal);
    assert.equal(response.ok, false); assert.equal(response.error.code, 'CANCELLED');
    // Hold the real first digest, then cancel through the host's out-of-band signal.
    const digest = crypto.subtle.digest.bind(crypto.subtle), during = new AbortController();
    let enter, releaseDigest;
    const entered = new Promise(resolve => { enter = resolve; });
    const released = new Promise(resolve => { releaseDigest = resolve; });
    crypto.subtle.digest = async (...args) => {
      const result = await digest(...args); enter(); await released; return result;
    };
    try {
      const pending = agent.dispatch({ protocolVersion: 1, requestId: 'request:cancel-during',
        method: 'runAcquiredChainACampaign', arguments: request }, during.signal);
      await entered; during.abort(); releaseDigest();
      const cancelled = await pending;
      assert.equal(cancelled.ok, false); assert.equal(cancelled.error.code, 'CANCELLED');
    } finally { releaseDigest(); crypto.subtle.digest = digest; }
    phase = 'BOUNDARIES';
    let release, reached;
    const ready = new Promise(resolve => { reached = resolve; }), delayedToken = capabilityToken(), delayedBroker = native.createBroker(delayedToken);
    const delayed = new BridgeSession(runId, { contracts: r1Contracts, capabilityToken: delayedToken,
      send(request, complete) {
        void delayedBroker.dispatch(JSON.parse(JSON.stringify(request))).then(result => {
          release = () => complete(JSON.parse(JSON.stringify(result))); reached(result);
        });
      } });
    const attempt = delayed.start('studies.inspectAcquiredChainACampaignProject', [{ project: portable }]);
    assert.equal((await ready).ok, true); delayed.close();
    const stopped = await attempt.promise;
    assert.equal(stopped.ok, false); assert.equal(stopped.error.code, 'CANCELLED');
    assert.equal(release(), false); assert.equal(delayed.safeSnapshot().ignoredResponses, 1); delayedBroker.close();
    const envelope = { protocolVersion: 1, runId, requestId: 'request:acquired-campaign-token', capabilityToken: token,
      method: 'studies.inspectAcquiredChainACampaignProject', arguments: [{ project: portable }] };
    assert.equal((await broker.dispatch(envelope)).ok, true);
    assert.equal((await broker.dispatch({ ...envelope, arguments: [{ project: portable + ' ' }] })).error.code, 'IDEMPOTENCY_CONFLICT');
    assert.equal((await broker.dispatch({ ...envelope, requestId: 'request:wrong-token', capabilityToken: '0'.repeat(64) })).error.code, 'INVALID_REQUEST');
    assert.equal(networkCalls, 0);
    await native.finish('succeeded'); bridge.close(); broker.close(); campaign.clearCache();
    writeFileSync(process.env.CRYSTAL_ACQUIRED_CAMPAIGN_SDK_EVIDENCE_PATH, JSON.stringify({ graph: Object.fromEntries(graph),
      generatedValidatorSHA256: sha(files['packages/contracts/generated/validators.mjs']),
      generatedSDKDeclarationSHA256: sha(files['packages/sdk/generated/crystal.d.ts']),
      summary: values[0].summary, projectSHA256: sha(portable), networkCalls, scientificQualification: 0,
      scope: 'authored-capture-native-campaign-opt-in', sourceCaptureTrust: 'caller-supplied-unverified' }), { flag: 'wx' });
  } catch (error) { console.error('ACQUIRED_CAMPAIGN_SDK_PHASE ' + phase); throw error; }
});
