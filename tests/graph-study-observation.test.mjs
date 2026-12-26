import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { executeObservedGraph, observedGraphInspection, graphInspectionLines } from '../packages/chains/src/graph-study-observation.ts';
import { NativeScheduler } from '../packages/runner/src/scheduler.ts';
import { sha256Text } from '../packages/chains/src/sha256.ts';
import { canonical } from '../packages/imports/src/json.ts';

const digest = value => sha256Text(canonical(value));
const done = id => ({ value: { marker: id }, receipt: { testOnly: true } });
const source = id => ({ id, operator: 'SyntheticTag@1', parameters: {},
  bindings: [{ port: 'data', input: id }] });
const child = (id, node) => ({ id, operator: 'ReadTag@1', parameters: {},
  bindings: [{ port: 'tag', node, output: 'result' }] });
async function fixture() {
  const definition = { schemaVersion: 2, id: 'twoBranches',
    nodes: [source('left'), child('leftTag', 'left'), source('right'), child('rightTag', 'right'),
      { id: 'compare', operator: 'CollectTag@1', parameters: {}, bindings: [
        { port: 'left', node: 'leftTag', output: 'result' }, { port: 'right', node: 'rightTag', output: 'result' }] }],
    outputs: ['compare', 'leftTag', 'rightTag'], limits: { maxNodes: 5, concurrency: 2, timeoutMs: 30000, runTimeoutMs: 30000,
      maxArtifactBytes: 4096, maxTotalArtifactBytes: 16384, maxArtifactDepth: 8 } };
  const inputs = { left: { label: 'private-marker' }, right: { label: 'fixture' } };
  return { definition, inputs, order: definition.nodes.map(item => item.id),
    definitionSHA256: await digest(definition), inputsSHA256: await digest(inputs) };
}

test('controlled publication preserves the existing wire shape and local identity only', async () => {
  const scheduler = new NativeScheduler({ concurrency: 2 }), owner = new AbortController();
  try {
    const plan = await fixture();
    const graph = await executeObservedGraph(plan, async node => done(node.id), owner.signal, scheduler);
    assert.deepEqual(Object.keys(graph).sort(), ['definition','definitionSHA256','executionKind','inputs','inputsSHA256',
      'outputs','results','schemaVersion']);
    assert.deepEqual(graph.outputs.map(row => row.id), plan.definition.outputs);
    const local = observedGraphInspection(graph, owner.signal);
    assert.deepEqual(local.rows.map(row => row.id), plan.order);
    assert.ok(local.rows.every(row => row.phase === 'settled'));
    assert.equal(local.outputsWithheld, false);
    assert.equal(local.resumeAllowed, false);
    assert.equal(local.executed, false);
    const preview = graphInspectionLines(local);
    assert.equal(preview.rows.length, 5);
    assert.ok(preview.details.includes(plan.definitionSHA256) && preview.details.includes(plan.inputsSHA256));
    assert.ok(!JSON.stringify(preview).includes('private-marker'));
    const forged = { ...structuredClone(graph), inspection: local };
    assert.equal(observedGraphInspection(forged, owner.signal), null);
    assert.throws(() => observedGraphInspection(graph, new AbortController().signal), { code: 'STALE_STUDY' });
    assert.equal(observedGraphInspection(JSON.parse(JSON.stringify(graph)), owner.signal), null);
    owner.abort();
    assert.ok(observedGraphInspection(graph, owner.signal).outputsWithheld);
    assert.ok(!local.outputsWithheld);
  } finally { scheduler.close(); }
});

test('interrupting the fixed-host handoff shows branch phases while occupied slots remain held', { timeout: 5000 }, async () => {
  const scheduler = new NativeScheduler({ concurrency: 2 }), owner = new AbortController();
  const gate = Promise.withResolvers(), entered = Promise.withResolvers(), seen = [];
  const plan = await fixture();
  const pending = executeObservedGraph(plan, async node => {
    seen.push(node.id);
    if (node.id === 'leftTag') entered.resolve();
    if (node.id !== 'left') await gate.promise;
    return done(node.id);
  }, owner.signal, scheduler);
  try {
    await entered.promise;
    owner.abort();
    const graph = await pending;
    assert.equal(scheduler.snapshot().running, 2);
    assert.deepEqual(seen, ['left', 'right', 'leftTag']);
    const report = observedGraphInspection(graph, owner.signal);
    assert.ok(report.cancelled && report.outputsWithheld);
    assert.deepEqual(graph.outputs, []);
    assert.deepEqual(graphInspectionLines(report).rows, [
      'left · succeeded · settled', 'leftTag · cancelled · interrupted after dispatch',
      'right · cancelled · interrupted after dispatch', 'rightTag · cancelled · never dispatched',
      'compare · cancelled · never dispatched']);
    const before = canonical(report);
    gate.resolve();
    await scheduler.drained();
    assert.equal(canonical(observedGraphInspection(graph, owner.signal)), before);
    assert.ok(!JSON.stringify(report).includes('private-marker'));
  } finally { gate.resolve(); owner.abort(); scheduler.close(); }
});

test('repeat and already cancelled attempts do not borrow previous history or output selection', async () => {
  const queue = new NativeScheduler({ concurrency: 2 });
  const plan = await fixture();
  const signal = new AbortController().signal;
  try {
    const first = await executeObservedGraph(plan, async node => done(node.id), signal, queue);
    const stopped = AbortSignal.abort();
    const second = await executeObservedGraph(plan, async () => assert.fail('unexpected callback'), stopped, queue);
    const firstReport = observedGraphInspection(first, signal), secondReport = observedGraphInspection(second, stopped);
    assert.notEqual(firstReport.attemptId, secondReport.attemptId);
    assert.notEqual(firstReport.settlementSHA256, secondReport.settlementSHA256);
    assert.equal(firstReport.outputsWithheld, false);
    assert.equal(secondReport.outputsWithheld, true);
    assert.ok(secondReport.rows.every(row => row.phase === 'never-dispatched' && row.artifactSHA256 === null));
  } finally { queue.close(); }
});

test('static owned route opts in only at fixed browser dispatch and clears imported observations', async () => {
  const read = path => readFile(new URL('../' + path, import.meta.url), 'utf8');
  const [entry, view, host, graph, controller] = await Promise.all([
    read('apps/web/owned-workbench/entry.mjs'), read('apps/web/chain-a-graph/view.mjs'),
    read('packages/runner/src/browser-histogram-host.mjs'), read('packages/chains/src/chain-a-graph.ts'),
    read('packages/chains/src/chain-a-graph-controller.ts') ]);
  assert.match(entry, /mountChainAGraph\(byId\('chain-a-graph-panel'\)/);
  assert.match(view, /executeBrowserChainAGraph\(definition, inputs, signal, true\)/);
  assert.match(host, /scheduler, runBrowserHistogram, observeAttempt === true/);
  assert.match(graph, /observeBrowserAttempt && histogramHost && scheduler\) return executeObservedGraph\(plan, invoke, signal, scheduler\)/);
  assert.match(view, /item.textContent = line/);
  assert.match(controller, /observedGraphInspection\(result, signal\)/);
  assert.match(controller, /outputsWithheld\) \{\s*this.#evidence = null/);
  assert.match(controller, /this.#inspection = null;\s*this.#evidence = evidence/);
});
