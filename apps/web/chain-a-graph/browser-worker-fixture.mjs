// Hosted-only driver of the fixed browser host. The debugger is controlled
// by the hosted harness and never supplies production settlement authority.
import { syntheticChainAGraph, executeChainAGraph } from '/packages/chains/src/chain-a-graph.js';
import { executeBrowserChainAGraph, runBrowserHistogram, browserHistogramSnapshot } from '/packages/runner/src/browser-histogram-host.mjs';
import { canonical } from '/packages/imports/src/json.js';

const nonce = new URL(location.href).searchParams.get('nonce');
const check = (value, code) => { if (!value) throw Error(code); };
const sleep = () => new Promise(resolve => setTimeout(resolve, 25));
async function wait(predicate, code) {
  const end = performance.now() + 12000;
  while (!await predicate()) { check(performance.now() < end, code); await sleep(); }
}
async function control(action = 'status') {
  const response = await fetch('/__worker_control', { method: 'POST', headers: {
    'Content-Type': 'application/json', 'X-Fixture-Nonce': nonce
  }, body: JSON.stringify({ action }) });
  check(response.ok, 'CONTROL'); return response.json();
}
const same = (a, b) => canonical(a) === canonical(b);
let phase = 'BASELINE', report;
try {
  const { definition, inputs } = structuredClone(await syntheticChainAGraph());
  // Allow the hosted debugger to attach within a bounded test deadline.
  // The production pool and scheduler limits are unchanged.
  definition.limits = { ...definition.limits, timeoutMs: 15000, runTimeoutMs: 30000 };
  const baseline = await executeChainAGraph(definition, inputs);
  check(baseline.results.every(node => node.status === 'succeeded'), 'BASELINE');
  const projected = baseline.results.find(node => node.id === 'leftProject').artifact.value;
  phase = 'PAUSE';
  const abort = new AbortController();
  const cancelled = executeBrowserChainAGraph(definition, inputs, abort.signal);
  await wait(async () => (await control()).paused === 2 && browserHistogramSnapshot().started === 2, 'PAUSE_TIMEOUT');
  const before = browserHistogramSnapshot();
  check(before.allocated === 2 && before.busy === 2 && before.dispatched === 2 && before.completed === 0, 'DISPATCH');
  phase = 'CANCEL';
  abort.abort();
  const stopped = await cancelled, stoppedText = canonical(stopped);
  await wait(() => browserHistogramSnapshot().cancelled === 2, 'CANCEL_SIGNAL');
  const held = browserHistogramSnapshot();
  check(held.busy === 2 && held.completed === 0 && stopped.results.every(node => !node.artifact ||
    !['leftHist','rightHist','compare'].includes(node.id)), 'CANCEL_LEASE');
  let exhausted = false;
  try { await runBrowserHistogram(projected, new AbortController().signal); }
  catch (error) { exhausted = error.code === 'RESOURCE_LIMIT'; }
  check(exhausted && browserHistogramSnapshot().allocated === 2, 'CAPACITY');
  let graphExhausted = false;
  try { await executeBrowserChainAGraph(definition, inputs); }
  catch (error) { graphExhausted = error.code === 'RESOURCE_LIMIT'; }
  check(graphExhausted, 'GRAPH_CAPACITY');
  phase = 'SURVIVOR';
  await control('resume-one');
  await wait(() => browserHistogramSnapshot().completed === 1, 'FIRST_SETTLEMENT');
  const survivor = await executeBrowserChainAGraph(definition, inputs);
  check(same(survivor, baseline), 'SURVIVOR_PARITY');
  const survivorState = browserHistogramSnapshot();
  check(survivorState.busy === 1 && survivorState.allocated === 2 && survivorState.completed === 3 &&
    canonical(stopped) === stoppedText, 'SURVIVOR_LEASE');
  phase = 'REUSE';
  await control('resume-all');
  await wait(() => browserHistogramSnapshot().busy === 0, 'FINAL_SETTLEMENT');
  const reused = await executeBrowserChainAGraph(definition, inputs);
  check(same(reused, baseline), 'REUSE_PARITY');
  const final = browserHistogramSnapshot();
  check(final.allocated === 2 && final.busy === 0 && final.quarantined === 0 && final.dispatched === 6 &&
    final.started === 6 && final.completed === 6 && final.cancelled === 2 && canonical(stopped) === stoppedText, 'FINAL');
  report = { ok: true, definitionSHA256: baseline.definitionSHA256, inputsSHA256: baseline.inputsSHA256,
    artifacts: baseline.results.map(node => node.artifact.sha256), before, held, survivorState, final,
    stopped: stopped.results.map(node => ({ id: node.id, status: node.status, artifact: !!node.artifact })), exhausted, graphExhausted };
} catch (error) {
  report = { ok: false, code: phase + '_' + String(error.message).replace(/[^A-Z_0-9]/g, '').slice(0, 48) };
}
await fetch('/__worker_result', { method: 'POST', headers: {
  'Content-Type': 'application/json', 'X-Fixture-Nonce': nonce
}, body: JSON.stringify(report) });
