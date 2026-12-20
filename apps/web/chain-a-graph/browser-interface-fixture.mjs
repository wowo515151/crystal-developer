// Hosted-only observation of the real graph controls and public adapter.
import { runFirstPartyPairDistanceHistogram } from '/dataviewer/solvers/adapters/first-party-pair-distance-histogram-adapter.mjs';
import { browserHistogramSnapshot } from '/dataviewer/solvers/adapters/first-party-pair-distance-histogram-pool.mjs';
import { validateSolverResult } from '/dataviewer/solvers/adapter-contract.mjs';
import { canonical } from '/packages/imports/src/json.js';

const nonce = new URL(location.href).searchParams.get('nonce');
const check = (value, code) => { if (!value) throw Error(code); };
const same = (a, b) => canonical(a) === canonical(b);
const sleep = () => new Promise(resolve => setTimeout(resolve, 25));
const root = document.getElementById('chain-a-graph-panel');
const part = name => root.querySelector('[data-part="' + name + '"]');
const status = () => part('status').textContent;
async function wait(predicate, code) {
  const end = performance.now() + 8000;
  while (!await predicate()) { check(performance.now() < end, code); await sleep(); }
}
async function control(action = 'status') {
  const response = await fetch('/__worker_control', { method: 'POST', headers: {
    'Content-Type': 'application/json', 'X-Fixture-Nonce': nonce
  }, body: JSON.stringify({ action }) });
  check(response.ok, 'CONTROL'); return response.json();
}
async function runGraph(expected = 'Graph outcomes retained.') {
  part('run').click();
  await wait(() => status() === expected || status().startsWith('Graph rejected:'), 'GRAPH_WAIT');
  check(status() === expected, 'GRAPH_STATUS');
}
async function exportGraph() {
  part('package').value = ''; part('export').click();
  await wait(() => (status() === 'Graph package ready in text.' && part('package').value.length > 0) ||
    status().startsWith('Export rejected:'), 'EXPORT_WAIT');
  check(status() === 'Graph package ready in text.', 'EXPORT'); return part('package').value;
}
async function rejected(promise, predicate, code) {
  let matched = false;
  try { await promise; } catch (error) { matched = predicate(error); }
  check(matched, code);
}
let phase = 'READY', report;
try {
  await wait(() => root && part('run') && !part('run').disabled, 'MOUNT');
  phase = 'BASELINE'; await runGraph();
  part('selection').value = 'leftHist'; part('selection').dispatchEvent(new Event('change'));
  const baselineText = await exportGraph(), baseline = JSON.parse(baselineText);
  const projection = baseline.result.results.find(node => node.id === 'leftProject').artifact.value;
  const histogram = baseline.result.results.find(node => node.id === 'leftHist').artifact;
  check(baseline.selection.node === 'leftHist' && baseline.selection.artifactSHA256 === histogram.sha256 &&
    baseline.result.inputs.left.source.id === 'triangle345', 'EXPORT_BINDING');
  // Concurrent public calls ensure the same pool has two real workers before arming.
  const warm = await Promise.all([runFirstPartyPairDistanceHistogram(projection), runFirstPartyPairDistanceHistogram(projection)]);
  check(warm.every(value => same(value, validateSolverResult(histogram.value))), 'PUBLIC_PARITY');
  await wait(async () => (await control()).attached === 2, 'ATTACHED');
  const before = browserHistogramSnapshot();
  check(before.allocated === 2 && before.busy === 0, 'WARM_POOL');
  phase = 'GRAPH_CANCEL'; await control('arm'); part('run').click();
  await wait(async () => (await control()).paused === 2, 'GRAPH_PAUSE');
  part('cancel').click();
  await wait(() => status() === 'Graph outcomes retained.', 'GRAPH_CANCEL_WAIT');
  const held = browserHistogramSnapshot();
  check(held.busy === 2 && held.unavailable === 2 && held.completed === before.completed, 'GRAPH_LEASE');
  const cancelledText = await exportGraph(), cancelled = JSON.parse(cancelledText);
  check(cancelled.result.results.every(node => !['leftHist','rightHist','compare'].includes(node.id) || !node.artifact),
    'CANCELLED_ARTIFACT');
  await rejected(runFirstPartyPairDistanceHistogram(projection), error => error.code === 'RESOURCE_LIMIT', 'PUBLIC_CAPACITY');
  phase = 'PUBLIC_CANCEL'; await control('resume-one');
  await wait(() => browserHistogramSnapshot().completed === before.completed + 1, 'GRAPH_SETTLED');
  await control('arm-resumed');
  const abort = new AbortController();
  const pending = runFirstPartyPairDistanceHistogram(projection, { signal: abort.signal });
  await wait(async () => (await control()).paused === 2, 'PUBLIC_PAUSE');
  abort.abort();
  await rejected(pending, error => error.name === 'AbortError', 'PUBLIC_ABORT');
  const publicHeld = browserHistogramSnapshot();
  check(publicHeld.busy === 2 && publicHeld.unavailable === 2, 'PUBLIC_LEASE');
  phase = 'EXHAUSTED'; await runGraph('Graph rejected: RESOURCE_LIMIT');
  check(await exportGraph() === cancelledText, 'PRESERVE_CANCELLED_EXPORT');
  phase = 'SURVIVOR'; await control('resume-latest');
  await wait(() => browserHistogramSnapshot().completed === before.completed + 2, 'PUBLIC_SETTLED');
  const publicSurvivor = await runFirstPartyPairDistanceHistogram(projection);
  const publicSurvivorState = browserHistogramSnapshot();
  check(same(publicSurvivor, validateSolverResult(histogram.value)) && publicSurvivorState.busy === 1 &&
    publicSurvivorState.unavailable === 1 && publicSurvivorState.allocated === 2 &&
    publicSurvivorState.completed === before.completed + 3, 'PUBLIC_SURVIVOR');
  await runGraph();
  part('selection').value = 'leftHist'; part('selection').dispatchEvent(new Event('change'));
  const survivorText = await exportGraph();
  check(survivorText === baselineText, 'GRAPH_EXPORT_PARITY');
  const survivorState = browserHistogramSnapshot();
  check(survivorState.busy === 1 && survivorState.allocated === 2, 'SURVIVOR_LEASE');
  phase = 'REUSE'; await control('resume-all');
  await wait(() => browserHistogramSnapshot().busy === 0, 'ALL_SETTLED');
  check(await exportGraph() === baselineText, 'LATE_PUBLICATION');
  const final = browserHistogramSnapshot();
  check(final.allocated === 2 && final.quarantined === 0 && final.cancelled === 3 &&
    final.dispatched === final.completed, 'FINAL_POOL');
  report = { ok: true, before, held, publicHeld, publicSurvivorState, publicSurvivorParity: true, survivorState, final,
    definitionSHA256: baseline.result.definitionSHA256, inputsSHA256: baseline.result.inputsSHA256,
    selectedArtifactSHA256: histogram.sha256, cancelled: cancelled.result.results.map(({ id, status, artifact }) =>
      ({ id, status, artifact: !!artifact })), exportMatched: true, publicParity: true };
} catch (error) { report = { ok: false, code: phase + '_' + String(error.message).replace(/[^A-Z_0-9]/g, '').slice(0, 48) }; }
await fetch('/__worker_result', { method: 'POST', headers: {
  'Content-Type': 'application/json', 'X-Fixture-Nonce': nonce
}, body: JSON.stringify(report) });
