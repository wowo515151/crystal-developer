// Hosted-only: real production deadlines, with a fixed worker paused in its core.
import { runFirstPartyPairDistanceHistogram } from '/dataviewer/solvers/adapters/first-party-pair-distance-histogram-adapter.mjs';
import { browserHistogramSnapshot as snapshot } from '/dataviewer/solvers/adapters/first-party-pair-distance-histogram-pool.mjs';
import { validateSolverResult } from '/dataviewer/solvers/adapter-contract.mjs';
import { canonical } from '/packages/imports/src/json.js';

const nonce = new URL(location.href).searchParams.get('nonce');
const root = document.getElementById('chain-a-graph-panel');
const part = name => root.querySelector('[data-part="' + name + '"]');
const status = () => part('status').textContent;
const check = (value, code) => { if (!value) throw Error(code); };
const same = (a, b) => canonical(a) === canonical(b);
async function wait(predicate, code) {
  const end = performance.now() + 8000;
  while (!await predicate()) {
    check(performance.now() < end, code);
    await new Promise(resolve => setTimeout(resolve, 25));
  }
}
async function control(action = 'status') {
  const response = await fetch('/__worker_control', { method: 'POST', headers: {
    'Content-Type': 'application/json', 'X-Fixture-Nonce': nonce
  }, body: JSON.stringify({ action }) });
  check(response.ok, 'CONTROL'); return response.json();
}
async function graph() {
  part('run').click();
  await wait(() => status() === 'Graph outcomes retained.' || status().startsWith('Graph rejected:'), 'GRAPH_WAIT');
  check(status() === 'Graph outcomes retained.', 'GRAPH_STATUS');
}
async function exportGraph() {
  part('package').value = ''; part('export').click();
  await wait(() => status() === 'Graph package ready in text.' && part('package').value.length > 0, 'EXPORT_WAIT');
  return part('package').value;
}
let phase = 'READY', report;
try {
  await wait(() => root && part('run') && !part('run').disabled, 'MOUNT');
  await graph();
  part('selection').value = 'leftHist'; part('selection').dispatchEvent(new Event('change'));
  const baselineText = await exportGraph(), baseline = JSON.parse(baselineText);
  const projection = baseline.result.results.find(node => node.id === 'leftProject').artifact.value;
  const expected = validateSolverResult(baseline.result.results.find(node => node.id === 'leftHist').artifact.value);
  const warm = await Promise.all([runFirstPartyPairDistanceHistogram(projection), runFirstPartyPairDistanceHistogram(projection)]);
  check(warm.every(value => same(value, expected)), 'WARM_PARITY');
  await wait(async () => (await control()).attached === 2, 'ATTACHED');
  const before = snapshot();
  check(before.allocated === 2 && before.busy === 0, 'WARM_POOL');

  phase = 'GRAPH_DEADLINE'; await control('arm-one');
  const graphStart = performance.now();
  part('run').click();
  await wait(async () => (await control()).paused === 1, 'GRAPH_PAUSE');
  await wait(() => status() === 'Graph outcomes retained.' || status().startsWith('Graph rejected:'), 'GRAPH_TIMEOUT_WAIT');
  const graphElapsedMs = performance.now() - graphStart;
  check(status() === 'Graph outcomes retained.' && graphElapsedMs >= 1900, 'GRAPH_DEADLINE');
  const graphHeld = snapshot(), timedText = await exportGraph(), timed = JSON.parse(timedText);
  const timedNodes = timed.result.results.filter(node => node.status === 'timed-out');
  check(graphHeld.busy === 1 && graphHeld.unavailable === 1 && graphHeld.allocated === 2 &&
    timedNodes.some(node => node.id === 'leftHist' || node.id === 'rightHist') &&
    timedNodes.every(node => !node.artifact && node.code === 'TIMED_OUT'), 'GRAPH_HELD');
  check(same(await runFirstPartyPairDistanceHistogram(projection), expected) && snapshot().busy === 1, 'GRAPH_INDEPENDENT');
  await control('resume-all');
  await wait(() => snapshot().busy === 0, 'GRAPH_SETTLED');
  const graphLateSuppressed = await exportGraph() === timedText;
  check(graphLateSuppressed && snapshot().allocated === 2, 'GRAPH_LATE');

  phase = 'PUBLIC_DEADLINE'; await control('arm');
  const publicStart = performance.now();
  const pending = runFirstPartyPairDistanceHistogram(projection).then(
    () => { throw Error('PUBLIC_UNEXPECTED_SUCCESS'); }, error => error);
  await wait(async () => (await control()).paused === 1, 'PUBLIC_PAUSE');
  await control('disarm-idle');
  const error = await pending, publicElapsedMs = performance.now() - publicStart;
  check(error.name === 'TimeoutError' && publicElapsedMs >= 30000, 'PUBLIC_DEADLINE');
  const publicHeld = snapshot();
  check(publicHeld.busy === 1 && publicHeld.unavailable === 1 && publicHeld.allocated === 2, 'PUBLIC_HELD');
  check(same(await runFirstPartyPairDistanceHistogram(projection), expected) && snapshot().busy === 1, 'PUBLIC_INDEPENDENT');
  await control('resume-all');
  await wait(() => snapshot().busy === 0, 'PUBLIC_SETTLED');
  const publicLateSuppressed = await exportGraph() === timedText;
  check(publicLateSuppressed, 'PUBLIC_LATE');
  await graph(); part('selection').value = 'leftHist'; part('selection').dispatchEvent(new Event('change'));
  const reused = await exportGraph() === baselineText, final = snapshot();
  check(reused && final.allocated === 2 && final.busy === 0 && final.dispatched === final.completed, 'REUSE');
  report = { ok: true, before, graphElapsedMs, graphHeld, timedNodes: timedNodes.map(({ id, status, code }) => ({ id, status, code })),
    publicElapsedMs, publicError: error.name, publicHeld, graphLateSuppressed, publicLateSuppressed, reused, final };
} catch (error) { report = { ok: false, code: phase + '_' + String(error.message).replace(/[^A-Z_0-9]/g, '').slice(0, 48) }; }
await fetch('/__worker_result', { method: 'POST', headers: {
  'Content-Type': 'application/json', 'X-Fixture-Nonce': nonce
}, body: JSON.stringify(report) });
