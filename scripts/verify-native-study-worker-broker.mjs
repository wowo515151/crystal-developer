import { Worker } from 'node:worker_threads';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { scheduleNativeStudyWorker, nativeStudyWorkerSnapshot as snapshot } from '../packages/runner/src/native-study-worker-broker.mjs';
import { createNativeHistogramHost, executeNativeChainAGraph } from '../packages/runner/src/native-histogram-host.mjs';
import { NativeScheduler } from '../packages/runner/src/scheduler.ts';
import { syntheticChainAGraph } from '../packages/chains/src/chain-a-graph.ts';
import { runNativeCapturedChainB, capturedChainBNativeSnapshot } from '../apps/headless/src/native-chain-b-host.mjs';

const check = (ok, code) => { if (!ok) throw Error(code); };
const sha = b => createHash('sha256').update(b).digest('hex');
const expected = process.env.EXPECTED_SHA ?? '', probe = process.env.PROBE_ID ?? '';
const profilePath = 'solver-pipeline/hosted-native-study-broker/profile.json';
const profileBytes = readFileSync(profilePath), profile = JSON.parse(profileBytes);
check(process.env.GITHUB_ACTIONS === 'true' && process.env.RUNNER_ENVIRONMENT === 'github-hosted' &&
  process.env.RUNNER_OS === 'Linux' && process.env.GITHUB_REPOSITORY === 'wowo515151/crystal-developer' &&
  process.env.GITHUB_REF === 'refs/heads/main' && process.env.GITHUB_RUN_ATTEMPT === '1' &&
  process.env.GITHUB_WORKFLOW_REF === 'wowo515151/crystal-developer/.github/workflows/native-study-broker.yml@refs/heads/main' &&
  /^[0-9a-f]{40}$/.test(expected) && process.env.GITHUB_SHA === expected &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(probe) &&
  process.version === 'v24.22.3' && process.env.ImageVersion === '20261129.29.1' &&
  sha(profileBytes) === process.env.PROFILE_SHA256 && profile.version === 1, 'IDENTITY');
check(execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim() === expected, 'HEAD');
for (const file of profile.files) {
  check(sha(readFileSync(file.path)) === file.sha256 &&
    execFileSync('git', ['rev-parse', 'HEAD:' + file.path], { encoding: 'utf8' }).trim() === file.gitBlob, 'PIN');
}

const events = [], fixtureOwners = [], fixtureSettlements = [];
const aAbort = new AbortController(), bAbort = new AbortController();
let graphScheduler, report;
let alive = 0, peak = 0;
const observe = (type, id) => {
  events.push({ type, id });
  if (type === 'spawned') { alive++; peak = Math.max(peak, alive); }
  if (type === 'exited') alive--;
};
const outcome = promise => promise.then(value => ({ ok: true, value }), error => ({ ok: false, code: error.code ?? 'UNKNOWN' }));
const tick = () => new Promise(resolve => setTimeout(resolve, 10));
async function bounded(promise, code) {
  let timer;
  try { return await Promise.race([promise, new Promise((_, reject) => { timer = setTimeout(() => reject(Error(code)), 15000); })]); }
  finally { clearTimeout(timer); }
}
async function until(predicate, code) {
  const end = Date.now() + 15000;
  while (!predicate()) { check(Date.now() < end, code); await tick(); }
}
// Fixed fixture workers only. They acknowledge control messages and do no scientific work.
function fixture(id, signal) {
  const owner = new AbortController(); fixtureOwners.push(owner);
  const controlled = signal ? AbortSignal.any([signal, owner.signal]) : owner.signal;
  let ready, worker;
  const started = new Promise(resolve => { ready = resolve; });
  const task = scheduleNativeStudyWorker(async active => {
    if (active.aborted) throw Object.assign(Error('Cancelled'), { code: 'CANCELLED' });
    worker = new Worker(new URL('../tests/fixtures/native-study-worker-control.mjs', import.meta.url), { execArgv: [] });
    observe('spawned', id);
    const exited = new Promise(resolve => worker.once('exit', code => { observe('exited', id); resolve(code); }));
    let stopping;
    const stop = () => stopping ??= worker.terminate().catch(() => exited);
    let abort;
    try {
      return await new Promise((resolve, reject) => {
        abort = () => { void stop(); reject(Object.assign(Error('Cancelled'), { code: 'CANCELLED' })); };
        active.addEventListener('abort', abort, { once: true });
        worker.on('message', message => {
          if (message === 'ready') { observe('ready', id); ready(); }
          else if (message === 'finished') resolve('finished');
          else reject(Object.assign(Error('Fixture failed'), { code: 'OPERATOR_FAILED' }));
        });
        worker.once('error', reject);
        worker.once('exit', () => reject(Object.assign(Error('Unexpected exit'), { code: 'OPERATOR_FAILED' })));
        if (active.aborted) abort();
      });
    } finally {
      active.removeEventListener('abort', abort);
      await stop(); await exited;
      worker.removeAllListeners();
    }
  }, { runId: 'fixture:' + id, signal: controlled });
  fixtureSettlements.push(task.settled);
  return { result: outcome(task.result), settled: task.settled, started,
    send: message => { check(worker, 'FIXTURE_NOT_STARTED'); worker.postMessage(message); } };
}

try {
check(snapshot().running === 0 && snapshot().queued === 0, 'INITIAL');
const firstAbort = new AbortController();
const first = fixture('first', firstAbort.signal), second = fixture('second');
await bounded(Promise.all([first.started, second.started]), 'HOLDERS_READY');
check(snapshot().running === 2 && alive === 2, 'FULL');

const { definition, inputs } = structuredClone(await syntheticChainAGraph());
definition.limits.timeoutMs = 15000; definition.limits.runTimeoutMs = 30000;
const aEvents = [];
graphScheduler = new NativeScheduler({ concurrency: 2 });
const a = outcome(executeNativeChainAGraph(definition, inputs, aAbort.signal, graphScheduler, e => aEvents.push(e)));
const fixtureData = JSON.parse(readFileSync('tests/fixtures/rdkit-descriptors-reference.json', 'utf8')).cases[0];
check(fixtureData.id === 'rdkit-water-v2000', 'B_FIXTURE');
const sdf = fixtureData.input.molBlock + '> <PUBCHEM_COMPOUND_CID>\n1\n\n$$$$\n';
const capture = { cid:'1', sourceUrl:'https://pubchem.ncbi.nlm.nih.gov/compound/1',
  retrievalUrl:'https://pubchem.ncbi.nlm.nih.gov/rest/pug/compound/cid/1/SDF?record_type=3d',
  retrievedAt:'2026-12-20T00:00:00Z', rights:'Authored fixture only; not retrieved from PubChem.',
  representation:'PubChem SDF text returned by maintained client', dimension:3,
  identityCheck:'Embedded CID matches the requested CID.', sdf, sha256:sha(sdf) };
const b = outcome(runNativeCapturedChainB({ version:1, capture,
  options:{ forceFieldTable:'MMFF94', maxIterations:1000, conformerCount:2 } }, bAbort.signal));
await until(() => snapshot().queued >= 3, 'SHARED_QUEUE');
const queued = snapshot(), bQueued = capturedChainBNativeSnapshot();
check(queued.running === 2 && bQueued.workersStarted === 0 && aEvents.length === 0, 'QUEUED_NO_WORKER');
aAbort.abort(); bAbort.abort();
const [aResult, bResult] = await bounded(Promise.all([a,b]), 'QUEUED_CANCEL');
await graphScheduler.drained();
check(!aResult.ok || aResult.value.results.filter(n => n.id.endsWith('Hist')).every(n => n.status !== 'succeeded'), 'A_CANCEL');
check(!bResult.ok && bResult.code === 'CANCELLED' && capturedChainBNativeSnapshot().workersStarted === 0 &&
  aEvents.length === 0 && snapshot().queued === 0, 'B_CANCEL');

const failure = fixture('failure');
check(snapshot().running === 2 && snapshot().queued === 1, 'REQUEUE');
firstAbort.abort();
const held = snapshot();
check(held.running === 2 && held.queued === 1 && !events.some(e => e.type === 'exited' && e.id === 'first'), 'RETAIN_UNTIL_EXIT');
check(!(await bounded(first.result, 'FIRST_CANCEL')).ok, 'CANCEL_RESULT');
await bounded(first.settled, 'FIRST_EXIT');
await bounded(failure.started, 'FAILURE_READY');
failure.send('fail');
const failed = await bounded(failure.result, 'FAILURE_RESULT');
check(!failed.ok && failed.code === 'OPERATOR_FAILED', 'FAILURE');
await bounded(failure.settled, 'FAILURE_EXIT');
second.send('finish');
check((await bounded(second.result, 'SECOND_RESULT')).ok, 'SIBLING');
await bounded(second.settled, 'SECOND_EXIT');
const reuse = fixture('reuse');
await bounded(reuse.started, 'REUSE_READY'); reuse.send('finish');
check((await bounded(reuse.result, 'REUSE_RESULT')).ok, 'REUSE');
await bounded(reuse.settled, 'REUSE_EXIT');

// The real A host must own its validated input before waiting for a slot.
const holdA = fixture('snapshot-holder-a'), holdB = fixture('snapshot-holder-b');
await bounded(Promise.all([holdA.started, holdB.started]), 'SNAPSHOT_HOLDERS');
const mutable = { name:'Original', coordinatesAngstrom:[[0,0,0],[3,0,0]],
  siteLabels:['left','right'], binEdgesAngstrom:[0,2,4] };
const snapshotEvents = [];
const histogram = outcome(createNativeHistogramHost(e => snapshotEvents.push(e))(mutable, new AbortController().signal));
check(snapshot().queued === 1 && snapshotEvents.length === 0, 'SNAPSHOT_QUEUED');
mutable.name = 'Changed'; mutable.coordinatesAngstrom[1][0] = 9;
mutable.coordinatesAngstrom.push([4,0,0]); mutable.siteLabels[0] = 'changed'; mutable.binEdgesAngstrom[1] = 1;
holdA.send('finish'); holdB.send('finish');
await bounded(Promise.all([holdA.settled, holdB.settled]), 'SNAPSHOT_HOLDERS_EXIT');
const captured = await bounded(histogram, 'SNAPSHOT_RESULT');
check(captured.ok && captured.value.pairMeasurement.distanceAngstrom === 3 &&
  captured.value.pairMeasurement.firstLabel === 'left' && captured.value.pairMeasurement.secondLabel === 'right' &&
  captured.value.network.label.endsWith('Original') && captured.value.network.nodeCoordinatesAngstrom.length === 2 &&
  captured.value.metrics.some(m => m.label === 'Bin 2 pair count [2, 4] Å' && m.value === 1) &&
  snapshotEvents.some(e => e.type === 'exited' && e.name === 'Original'), 'SNAPSHOT_ORIGINAL');
const final = snapshot(), bFinal = capturedChainBNativeSnapshot();
check(final.running === 0 && final.queued === 0 && alive === 0 && peak === 2 &&
  events.filter(e => e.type === 'spawned').length === events.filter(e => e.type === 'exited').length &&
  bFinal.workersStarted === 0 && bFinal.workersExited === 0, 'DRAIN');
report = { sourceCommit:expected, probeId:probe,
  runId:process.env.GITHUB_RUN_ID, profileSHA256:sha(profileBytes), node:process.versions.node,
  imageVersion:process.env.ImageVersion, queued, held, final, bQueued, bFinal, peak,
  events, queuedARejectedBeforeWorker:true, queuedBRejectedBeforeWorker:true,
  runningCancellationRetainedUntilExit:true, failureAndReuse:true, queuedAOwnsOriginalSnapshot:true,
  scope:'Nonnumerical workers exercise broker lifecycle; A/B queued cancellation prevents start. A fixed first-party histogram also verifies the queued input snapshot. No B execution or OCL qualification.' };
} finally {
  aAbort.abort(); bAbort.abort();
  for (const owner of fixtureOwners) owner.abort();
  await bounded(Promise.all(fixtureSettlements), 'FIXTURE_CLEANUP');
  if (graphScheduler) { graphScheduler.close(); await bounded(graphScheduler.drained(), 'GRAPH_CLEANUP'); }
}
console.log('NATIVE_STUDY_BROKER_RESULT=' + JSON.stringify(report));
