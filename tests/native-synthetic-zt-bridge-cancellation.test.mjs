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
const temporary = mkdtempSync(path.join(tmpdir(), 'crystal-synthetic-zt-cancel-'));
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


const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; };
async function bounded(promise, label) {
  let timer;
  try {
    return await Promise.race([promise, new Promise((_, reject) => {
      timer = setTimeout(() => reject(Error('Timed out: ' + label)), 5000);
    })]);
  } finally { clearTimeout(timer); }
}

test('in-flight synthetic ZT bridge cancellation retains prior evidence and rejects late output', { timeout: 30000 }, async () => {
  const [{ createR1NativeRun }, { r1Contracts }, { BridgeSession, capabilityToken, guestSdkFactorySource },
    { ArtifactStore, MemoryArtifactBackend }, { defaultRunBudget }, { NativeScheduler }, { ownedCatalogueContracts },
    { RationalArithmetic }, { FinancialArithmetic }, { EconomicsEngine }] = await Promise.all([
    local('apps/headless/src/r1-native.ts'), local('apps/headless/src/r1-contracts.ts'), local('packages/runner/src/bridge.ts'),
    local('packages/artifacts/src/store.ts'), local('packages/runner/src/run-controller.ts'),
    local('packages/runner/src/scheduler.ts'), local('packages/projects/src/owned-project-contracts.ts'),
    local('packages/core/src/rational.ts'), local('packages/economics/src/decimal.ts'), local('packages/economics/src/evaluate.ts')
  ]);
  const hash = async value => sha(value);
  const source = { documentId: 'doc:zt-cancel', revision: 1, source: '', hash: await hash('') };
  const input = { revision: 1, schemaId: 'urn:crystal:v1:JsonRecord', schemaVersion: '1',
    schemaHash: '0'.repeat(64), inputs: {}, hash: await hash('{}') };
  const store = new ArtifactStore({ projectId: 'project:zt-cancel', backend: new MemoryArtifactBackend(),
    validators: r1Contracts.validators, authorizeSelection: () => false });
  const token = capabilityToken(), runId = 'run:zt-cancel';
  const services = { contracts: ownedCatalogueContracts, createRational: () => new RationalArithmetic(),
    createMoney: () => new FinancialArithmetic(), createEconomics: () => new EconomicsEngine(ownedCatalogueContracts),
    hashText: hash, now: () => performance.now(), yieldControl: async () => {} };
  const native = createR1NativeRun({ runId, source, input, budget: defaultRunBudget, store, services,
    signal: new AbortController().signal, emitLog: () => { throw Error('Unexpected log'); } });
  const realm = createContext(Object.create(null));
  const factory = runInContext(guestSdkFactorySource, realm, { timeout: 1000 });
  const guestJson = runInContext('(text => JSON.parse(text))', realm, { timeout: 1000 });
  const brokers = [], bridges = [];
  function connect(holdSuccessfulResponse = false) {
    const broker = native.createBroker(token); brokers.push(broker);
    const dispatches = new Map(), responseReady = deferred();
    const bridge = new BridgeSession(runId, { contracts: r1Contracts, capabilityToken: token,
      send(request, complete, signal) {
        // In-process transport adapter mirrors bridge-cancel delivery to the real broker.
        signal.addEventListener('abort', () => broker.cancel(request.requestId), { once: true });
        const dispatch = broker.dispatch(JSON.parse(JSON.stringify(request))).then(response => {
          const wire = JSON.parse(JSON.stringify(response));
          responseReady.resolve({ response: wire, complete });
          if (!holdSuccessfulResponse) complete(wire);
          return wire;
        });
        dispatches.set(request.requestId, dispatch);
      } });
    bridges.push(bridge);
    const sdk = factory(() => 0, '{}', JSON.stringify(bridge.methodNames), async (index, payload, invalid) => {
      const name = bridge.methodNames[index];
      const attempt = invalid ? bridge.rejectAttempt(name, new Error('Invalid guest data')) : bridge.start(name, JSON.parse(payload));
      return JSON.stringify(await attempt.promise);
    });
    const run = () => sdk.studies.runSyntheticZT(guestJson('{"case":"reference"}'))
      .then(value => ({ ok: true, value: JSON.parse(JSON.stringify(value)) }), error => ({ ok: false, code: error.code }));
    return { broker, bridge, dispatches, responseReady, run };
  }
  const reached = deferred(), release = deferred(), unblock = deferred();
  const originalSchedule = NativeScheduler.prototype.scheduleTracked;
  let scheduler, nativeSignal, calls = 0, blockers = [], blockerCompletion, recovery;
  try {
    const connection = connect();
    const first = await bounded(connection.run(), 'completed prior request');
    assert.equal(first.ok, true);
    assert.equal(first.value.study.outputs[0].artifact.value.status, 'known');
    const priorHash = sha(JSON.stringify(first.value));
    NativeScheduler.prototype.scheduleTracked = function(task, options) {
      if (options.runId !== 'syntheticZT:zt' || ++calls !== 1) return originalSchedule.call(this, task, options);
      // Hold only the real inner task after it has calculated its native result.
      scheduler = this;
      return originalSchedule.call(this, async signal => {
        const value = await task(signal);
        nativeSignal = signal; reached.resolve(value);
        await release.promise;
        return value;
      }, options);
    };
    const pending = connection.run();
    const computed = await bounded(reached.promise, 'native calculation reached hold');
    assert.equal(calls, 1); assert.equal(computed.status, 'succeeded');
    assert.equal(computed.artifact.value.status, 'known');
    assert.equal(connection.bridge.pendingCount, 1);
    assert.equal(connection.broker.safeSnapshot().pending, 1);
    assert.equal(scheduler.snapshot().running, 1);
    const entered = Array.from({ length: 3 }, deferred);
    blockers = entered.map((entry, index) => scheduler.scheduleTracked(async () => {
      entry.resolve(); await unblock.promise; return index;
    }, { runId: 'test:held-slot:' + index, timeoutMs: 10000 }));
    blockerCompletion = Promise.all(blockers.map(async item => {
      try { return await item.result; } finally { await item.settled; }
    }));
    await bounded(Promise.all(entered.map(x => x.promise)), 'remaining slots occupied');
    assert.equal(scheduler.snapshot().running, 4);
    connection.bridge.close();
    const cancelled = await bounded(pending, 'guest cancellation');
    assert.deepEqual(cancelled, { ok: false, code: 'CANCELLED' });
    assert.equal(nativeSignal.aborted, true);
    const brokerResult = await bounded(connection.dispatches.get('request:2'), 'broker cancellation');
    assert.equal(brokerResult.ok, false); assert.equal(brokerResult.error.code, 'CANCELLED');
    assert.equal(connection.broker.safeSnapshot().pending, 0);
    assert.equal(scheduler.snapshot().running, 4);
    let recovered = false;
    recovery = scheduler.scheduleTracked(() => { recovered = true; return 'recovered'; },
      { runId: 'test:recovery', timeoutMs: 10000 });
    assert.deepEqual(scheduler.snapshot(), { running: 4, queued: 1, closed: false,
      capacity: 4, available: 0, held: 1, stopRequested: 1 });
    assert.equal(recovered, false);
    release.resolve();
    assert.equal(await bounded(recovery.result, 'slot recovery'), 'recovered');
    await bounded(recovery.settled, 'recovery settlement');
    assert.equal(scheduler.snapshot().running, 3);
    unblock.resolve(); assert.deepEqual(await bounded(blockerCompletion, 'blocker settlement'), [0, 1, 2]);
    await bounded(scheduler.drained(), 'scheduler drain');
    assert.equal(scheduler.snapshot().running, 0);
    assert.equal(sha(JSON.stringify(first.value)), priorHash);
    assert.deepEqual(connection.bridge.safeSnapshot().outcomes.map(x => x.state), ['fulfilled', 'cancelled']);
    NativeScheduler.prototype.scheduleTracked = originalSchedule;

    const delayed = connect(true);
    const latePending = delayed.run();
    const late = await bounded(delayed.responseReady.promise, 'real successful response');
    assert.equal(late.response.ok, true);
    assert.equal(late.response.value.study.outputs[0].artifact.value.status, 'known');
    assert.equal(delayed.bridge.pendingCount, 1);
    delayed.bridge.close();
    assert.deepEqual(await bounded(latePending, 'late guest cancellation'), { ok: false, code: 'CANCELLED' });
    assert.equal(late.complete(late.response), false);
    assert.equal(delayed.bridge.safeSnapshot().ignoredResponses, 1);
    assert.deepEqual(delayed.bridge.safeSnapshot().outcomes.map(x => x.state), ['cancelled']);
    assert.equal(sha(JSON.stringify(first.value)), priorHash);
    if (process.env.CRYSTAL_ZT_CANCEL_EVIDENCE_PATH) writeFileSync(process.env.CRYSTAL_ZT_CANCEL_EVIDENCE_PATH,
      JSON.stringify({ graph: Object.fromEntries(graph), generatedValidatorSHA256: sha(files['packages/contracts/generated/validators.mjs']),
        generatedSDKDeclarationSHA256: sha(files['packages/sdk/generated/crystal.d.ts']),
        priorSHA256: priorHash, priorOutcome: 'fulfilled', activeOutcome: cancelled.code, brokerOutcome: brokerResult.error.code,
        computedBeforeHold: computed.status, heldSlotsAfterAbort: 4, queuedBeforeRelease: 1, recoveredSlots: 1,
        runningAfterDrain: scheduler.snapshot().running, lateNativeResponse: 'success', lateAccepted: false,
        ignoredResponses: delayed.bridge.safeSnapshot().ignoredResponses, scientificAdmission: false }),
      { flag: 'wx' });
  } finally {
    NativeScheduler.prototype.scheduleTracked = originalSchedule;
    for (const bridge of bridges) bridge.close();
    release.resolve(); unblock.resolve();
    for (const broker of brokers) broker.close();
    if (blockerCompletion) await blockerCompletion.catch(() => {});
    if (scheduler) await bounded(scheduler.drained(), 'cleanup drain');
    await native.finish('cancelled');
  }
});
