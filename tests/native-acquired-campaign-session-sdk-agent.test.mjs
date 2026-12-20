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

test('native acquired campaign retains only its own settled cancellation for resume', async t => {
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
    let startRequestId;
    const bridge = new BridgeSession(runId, { contracts: r1Contracts, capabilityToken: token,
      send(request, complete, signal) {
        if (signal.aborted) throw Error('Cancelled');
        if (request.method === 'studies.startAcquiredChainACampaignSession') startRequestId = request.requestId;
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
    const { AcquiredCampaignSession } = await local('packages/chains/src/chain-acquired-campaign-session.ts');
    const owner = new AcquiredCampaignSession();
    const automation = new WorkbenchAutomation({ enabled: true, identity: { releaseId: 'test:acquired-campaign',
      sourceCommit: 'test', sdkVersion: 'test', runtimeVersion: 'test', compilerVersion: 'not-run',
      bindings: [], registry: r1Contracts.registry }, hash,
      startAcquiredChainACampaignSession: (request, signal) => owner.start(request, signal),
      resumeAcquiredChainACampaignSession: (request, signal) => owner.resume(request, signal),
      getAcquiredChainACampaignSession: () => owner.status(),
      closeAcquiredChainACampaignSession: () => owner.close(),
      runAcquiredChainACampaign: service.runDeclaredAcquiredChainACampaign,
      inspectAcquiredChainACampaignProject: service.inspectDeclaredAcquiredChainACampaignProject,
      compile: () => { throw Error('Unexpected compilation'); }, start: () => { throw Error('Unexpected run'); } }, input);
    const agent = createAutomation({ automation: (method, request, signal) => automation.dispatch(method, request, signal) });
    const guest = async (method, request) => JSON.parse(JSON.stringify(await sdk.studies[method](guestJson(JSON.stringify(request)))));
    const global = JSON.parse(readFileSync(path.join(root, 'packages/contracts/registry.json'), 'utf8'));
    phase = 'DISCOVERY';
    for (const name of ['startAcquiredChainACampaignSession','resumeAcquiredChainACampaignSession',
      'getAcquiredChainACampaignSession','closeAcquiredChainACampaignSession']) {
      assert.ok(r1Methods.has('studies.' + name));
      assert.equal(global.methods.find(m => m.name === 'studies.' + name).availability, 'unavailable');
      assert.equal(global.methods.find(m => m.name === name).availability, 'unavailable');
      assert.equal((await agent.getApiReference({ section: name })).methods[0].availability, 'implemented');
    }
    const captureRecord = (cid, dimension) => {
      const offset = cid === '12' ? 2 : 1;
      const atoms = [[0,0,0],[offset,0,0],[offset,1,0]].map(x => x.map(n => n.toFixed(4).padStart(10)).join('') + ' C');
      const sdf = [cid, 'Authored synthetic fixture ' + dimension + 'D', '', '  3  0  0  0  0  0            999 V2000',
        ...atoms, 'M  END', '> <PUBCHEM_COMPOUND_CID>', cid, '', '$$$$', ''].join('\n');
      return { cid, sourceUrl: 'https://pubchem.ncbi.nlm.nih.gov/compound/' + cid,
        retrievalUrl: 'https://pubchem.ncbi.nlm.nih.gov/rest/pug/compound/cid/' + cid + '/SDF?record_type=' + dimension + 'd',
        retrievedAt: '2026-12-20T00:00:00Z', rights: 'Authored synthetic fixture. No provider retrieval.',
        representation: 'PubChem SDF text returned by maintained client', dimension,
        identityCheck: 'Embedded CID matches the requested CID.', sdf, sha256: sha(sdf) };
    };
    const request = { capture: { schemaVersion: 2, cids: ['11','12','14','13'], records: [captureRecord('11', 3),
      captureRecord('12', 3), captureRecord('14', 2), { cid: '13', unavailable: { code: 'NOT_FOUND', message: 'Authored unavailable' } }] },
      selectedCID: '11', cacheEnabled: true };
    phase = 'UI_BASELINE';
    const study = new ChainAController(), campaign = new CampaignController();
    await study.run(request.capture); study.select(request.selectedCID); campaign.setCacheEnabled(true);
    await campaign.runAcquired(study.campaignSnapshot());
    const baseline = campaign.state.evidence;
    assert.ok(baseline);
    phase = 'BASELINE_' + baseline.acquiredCoverage.map(row => row.status).join('_').toUpperCase();
    assert.deepEqual(baseline.acquiredCoverage.map(row => row.status), ['succeeded','succeeded','ineligible','unavailable']);
    campaign.clearCache();

    // A transparent test-only hold of the actual second campaign geometry hash.
    // The production owner has no pause or test callback parameter.
    const holdSecond = () => {
      const digest = crypto.subtle.digest.bind(crypto.subtle);
      let enter, release, armed = true;
      const entered = new Promise(resolve => { enter = resolve; });
      const released = new Promise(resolve => { release = resolve; });
      crypto.subtle.digest = async (algorithm, bytes) => {
        let target = false;
        if (armed) {
          let value;
          try { value = JSON.parse(new TextDecoder().decode(bytes)); } catch {}
          // Capture the synchronous caller before awaiting WebCrypto. The study
          // also hashes geometry directly; only campaign perform() is held.
          const stack = value?.source?.id === 'pubchem12' ? new Error().stack ?? '' : '';
          target = value?.source?.id === 'pubchem12' && Array.isArray(value.coordinatesAngstrom) &&
            /\bat hash \([^\n]*chain-campaign\.ts:\d+:\d+\)\n\s*at perform \(/.test(stack);
        }
        const result = await digest(algorithm, bytes);
        if (target && armed) { armed = false; enter(); await released; }
        return result;
      };
      return { entered, release, restore() { release(); crypto.subtle.digest = digest; } };
    };
    const waitEntered = gate => {
      let timer;
      return Promise.race([gate.entered, new Promise((_, reject) => {
        timer = setTimeout(() => reject(Error('DIGEST_HOLD_TIMEOUT')), 15000);
      })]).finally(() => clearTimeout(timer));
    };
    phase = 'NATIVE_CANCEL';
    const gate = holdSecond();
    let partial;
    try {
      const pending = guest('startAcquiredChainACampaignSession', request).then(
        value => ({ value }), error => ({ error }));
      await waitEntered(gate);
      const originalRequestId = startRequestId;
      assert.ok(originalRequestId);
      const running = await guest('getAcquiredChainACampaignSession', {});
      assert.deepEqual(running, { state: 'running', reference: null, summary: null });
      await assert.rejects(() => guest('startAcquiredChainACampaignSession', request),
        error => error.code === 'RESOURCE_LIMIT');
      // Cancel the original request, not the overlapping attempt, through
      // the same broker cancellation used by the runtime.
      broker.cancel(originalRequestId); gate.release();
      const cancelled = await pending;
      assert.equal(cancelled.error?.code, 'CANCELLED');
      partial = await guest('getAcquiredChainACampaignSession', {});
    } finally { gate.restore(); }
    phase = 'NATIVE_CANCEL_' + partial.state.toUpperCase() + '_' +
      (partial.summary?.coverage.map(row => row.status).join('_').toUpperCase() ?? 'NO_COVERAGE');
    assert.equal(partial.state, 'ready'); assert.ok(partial.reference);
    assert.deepEqual(partial.summary.coverage.map(row => row.status), ['succeeded','skipped','ineligible','unavailable']);
    assert.equal(partial.summary.requested, 4);
    assert.equal(partial.summary.coverage[0].artifactSHA256, baseline.acquiredCoverage[0].artifactSHA256);
    await assert.rejects(() => agent.resumeAcquiredChainACampaignSession({ reference: partial.reference }));
    phase = 'NATIVE_RESUME';
    const resumed = await guest('resumeAcquiredChainACampaignSession', { reference: partial.reference });
    assert.equal(resumed.reference, null); assert.equal(resumed.result.summary.evidenceSHA256, baseline.evidenceSHA256);
    assert.equal(resumed.result.summary.coverage[0].artifactSHA256, partial.summary.coverage[0].artifactSHA256);
    assert.equal((await guest('getAcquiredChainACampaignSession', {})).state, 'empty');
    await assert.rejects(() => guest('resumeAcquiredChainACampaignSession', { reference: partial.reference }),
      error => error.code === 'HANDLE_INVALID');

    phase = 'OWNER_CLOSE';
    const closingGate = holdSecond();
    try {
      const pending = guest('startAcquiredChainACampaignSession', request).then(
        value => ({ value }), error => ({ error }));
      await waitEntered(closingGate);
      let closed = false;
      const closing = guest('closeAcquiredChainACampaignSession', {}).then(value => { closed = true; return value; });
      assert.deepEqual(await guest('getAcquiredChainACampaignSession', {}),
        { state: 'closing', reference: null, summary: null });
      assert.equal(closed, false);
      closingGate.release();
      assert.equal((await pending).error?.code, 'CANCELLED');
      assert.equal((await closing).state, 'empty');
    } finally { closingGate.restore(); }
    const afterClose = await guest('startAcquiredChainACampaignSession', request);
    assert.equal(afterClose.result.summary.evidenceSHA256, baseline.evidenceSHA256);
    assert.equal(afterClose.reference, null);

    phase = 'AGENT_CANCEL';
    const agentGate = holdSecond(), abort = new AbortController();
    let agentPartial;
    try {
      const pending = agent.dispatch({ protocolVersion: 1, requestId: 'request:agent-start',
        method: 'startAcquiredChainACampaignSession', arguments: request }, abort.signal);
      await waitEntered(agentGate);
      assert.equal((await agent.getAcquiredChainACampaignSession({})).state, 'running');
      abort.abort(); agentGate.release();
      const cancelled = await pending;
      assert.equal(cancelled.ok, false); assert.equal(cancelled.error.code, 'CANCELLED');
      agentPartial = await agent.getAcquiredChainACampaignSession({});
    } finally { agentGate.restore(); }
    assert.equal(agentPartial.state, 'ready');
    phase = 'AGENT_RESUME';
    const agentResult = await agent.resumeAcquiredChainACampaignSession({ reference: agentPartial.reference });
    assert.equal(agentResult.result.summary.evidenceSHA256, baseline.evidenceSHA256);
    assert.equal(agentResult.reference, null);
    assert.equal((await agent.getAcquiredChainACampaignSession({})).state, 'empty');
    const pre = new AbortController(); pre.abort();
    const preResult = await agent.dispatch({ protocolVersion: 1, requestId: 'request:pre-abort',
      method: 'startAcquiredChainACampaignSession', arguments: request }, pre.signal);
    assert.equal(preResult.ok, false); assert.equal(preResult.error.code, 'CANCELLED');
    assert.equal((await agent.getAcquiredChainACampaignSession({})).state, 'empty');
    await assert.rejects(() => agent.resumeAcquiredChainACampaignSession({ reference: { ...agentPartial.reference, token: '0'.repeat(64) } }));
    await assert.rejects(() => agent.startAcquiredChainACampaignSession({ ...request, selectedCID: '99' }));
    phase = 'INSPECT';
    const inspected = await agent.inspectAcquiredChainACampaignProject({ project: agentResult.result.project });
    assert.equal(inspected.trust, 'integrity-checked-untrusted');
    assert.deepEqual(inspected.summary, agentResult.result.summary);
    await assert.rejects(() => agent.resumeAcquiredChainACampaignSession({ reference: inspected }));
    assert.equal(networkCalls, 0);
    await owner.dispose(); await native.finish('succeeded'); bridge.close(); broker.close();
    writeFileSync(process.env.CRYSTAL_ACQUIRED_SESSION_SDK_EVIDENCE_PATH, JSON.stringify({ graph: Object.fromEntries(graph),
      generatedValidatorSHA256: sha(files['packages/contracts/generated/validators.mjs']),
      generatedSDKDeclarationSHA256: sha(files['packages/sdk/generated/crystal.d.ts']),
      scope: 'authored-native-campaign-session', sourceCaptureTrust: 'caller-supplied-unverified',
      scientificQualification: 0, networkCalls, baselineEvidenceSHA256: baseline.evidenceSHA256,
      partialEvidenceSHA256: partial.summary.evidenceSHA256, resumedEvidenceSHA256: resumed.result.summary.evidenceSHA256,
      requested: partial.summary.requested, partialStatuses: partial.summary.coverage.map(row => row.status),
      resumedStatuses: resumed.result.summary.coverage.map(row => row.status),
      sameOwnerRequired: true, activeTokenPublished: false, lateCancelledReplyRejected: true,
      closeWaitedForSettlement: true, ownerReusableAfterClose: true }), { flag: 'wx' });
  } catch (error) { console.error('ACQUIRED_SESSION_SDK_PHASE ' + phase); throw error; }
});
