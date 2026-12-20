import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { executeChain, geometryContentHash } from '../packages/chains/src/chain-a.ts';
import { syntheticChainAGraph, planChainAGraph, executeChainAGraph, inspectChainAGraph } from '../packages/chains/src/chain-a-graph.ts';
import { NativeScheduler } from '../packages/runner/src/scheduler.ts';
import { campaignMethod, campaignMethodAvailability, campaignMethodBundleSHA256, runChainCampaign } from '../packages/chains/src/chain-campaign.ts';

const sha = value => createHash('sha256').update(value).digest('hex');
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const fixture = async () => structuredClone(await syntheticChainAGraph());
const byId = result => Object.fromEntries(result.results.map(node => [node.id, node]));

test('current component inventory and historical bundles remain distinct', async () => {
  const paths = ['dataviewer/solvers/adapter-contract.mjs',
    'dataviewer/solvers/adapters/first-party-pair-distance-histogram-contract.mjs',
    'dataviewer/solvers/adapters/first-party-pair-distance-histogram-core.mjs',
    'dataviewer/solvers/adapters/molstar-view-contract.mjs','packages/chains/src/chain-a.ts',
    'packages/chains/src/chain-a-result-cache.ts','packages/chains/src/chain-executor.ts','packages/chains/src/sha256.ts',
    'packages/contracts/src/json.ts','packages/imports/src/json.ts','packages/runner/src/scheduler.ts'];
  const inventory = paths.map(path => ({ path, sha256LF: sha(readFileSync(new URL('../' + path, import.meta.url), 'utf8').replaceAll('\r\n','\n')) }));
  assert.equal(sha(JSON.stringify(inventory)), campaignMethodBundleSHA256);
  assert.equal(campaignMethodAvailability('3581c2dd1777f6fbea47658a2f434aabe316a041f957df0021a8910a79b73d8c'), 'historical-unavailable-for-replay');
  const manifest = { schemaVersion: 1, id: 'historical', method: campaignMethod,
    methodBundleSHA256: 'faf0b80a1b248a8526ecd239351b4ff3990d9ae9b4233e9a3fa8524d474ad9b7',
    policy: { duplicates: 'first-content-and-definition', concurrency: 1, minStartIntervalMs: 0 }, entries: [] };
  assert.equal(campaignMethodAvailability(manifest.methodBundleSHA256), 'historical-unavailable-for-replay');
  await assert.rejects(() => runChainCampaign(manifest), /Historical campaign method unavailable/);
  assert.throws(() => campaignMethodAvailability('0'.repeat(64)), /unavailable/);
});

test('actual histograms join as source-bound references and reopen inertly', async () => {
  const { definition, inputs } = await fixture();
  const result = await executeChainAGraph(definition, inputs), nodes = byId(result);
  assert.ok(result.results.every(node => node.status === 'succeeded'));
  const left = nodes.leftHist.artifact.value, metrics = Object.fromEntries(left.metrics.map(m => [m.label,m.value]));
  assert.equal(left.pairMeasurement.distanceAngstrom, 5);
  assert.equal(metrics['Mean pair separation'], 4);
  assert.ok(Math.abs(metrics['RMS pair separation'] - Math.sqrt(50/3)) < 1e-12);
  const entries = nodes.compare.artifact.value.entries;
  assert.deepEqual(entries.map(e => [e.port,e.source.id,e.projection.node,e.histogram.node]),
    [['left','triangle345','leftProject','leftHist'],['right','triangleEqual','rightProject','rightHist']]);
  for (const entry of entries) {
    assert.equal(entry.projection.artifactSHA256, nodes[entry.projection.node].artifact.sha256);
    assert.equal(entry.histogram.artifactSHA256, nodes[entry.histogram.node].artifact.sha256);
  }
  const inspected = await inspectChainAGraph(JSON.parse(JSON.stringify(result)), definition, inputs);
  assert.equal(inspected.trust, 'integrity-checked-untrusted');
  assert.deepEqual(inspected.result, result);
  const tampered = structuredClone(result);
  tampered.results.at(-1).artifact.value.entries[0].histogram.node = 'rightHist';
  await assert.rejects(() => inspectChainAGraph(tampered, definition, inputs), /artifact binding/);
  const altered = structuredClone(result), join = altered.results.at(-1);
  join.artifact.value.entries[0].histogram.node = 'rightHist';
  const canonical = v => Array.isArray(v) ? '[' + v.map(canonical).join(',') + ']' :
    v && typeof v === 'object' ? '{' + Object.keys(v).sort().map(k => JSON.stringify(k) + ':' + canonical(v[k])).join(',') + '}' : JSON.stringify(v);
  join.artifact.sha256 = sha(canonical(join.artifact.value)); join.receipt.outputSHA256 = join.artifact.sha256;
  altered.outputs[0] = structuredClone(join);
  await assert.rejects(() => inspectChainAGraph(altered, definition, inputs), /collection lineage/);
});

test('single-binding Chain A keeps its native result and receipt semantics', async () => {
  const { definition, inputs } = await fixture();
  const graph = await executeChainAGraph(definition, inputs);
  const single = { schemaVersion: 1, id: 'single', nodes: [
    { id: 'project', operator: 'project-finite-points@1', parameters: definition.nodes[0].parameters, binding: { input: 'geometry' } },
    { id: 'histogram', operator: 'pair-distance-histogram@1', parameters: {}, binding: { node: 'project', port: 'result' } }
  ], outputs: ['histogram'], limits: { maxNodes: 2, concurrency: 1, timeoutMs: 2000, runTimeoutMs: 10000 } };
  const result = await executeChain(single, { geometry: inputs.left });
  assert.equal(result.schemaVersion, 1); assert.equal(result.executionKind, 'native');
  assert.deepEqual(result.results.map(node => node.status), ['succeeded','succeeded']);
  assert.deepEqual(result.results[0].artifact, graph.results[0].artifact);
  assert.deepEqual(result.outputs[0].artifact, byId(graph).leftHist.artifact);
  assert.deepEqual(result.outputs[0].receipt, byId(graph).leftHist.receipt);
});

test('failed branch skips join and retains independent evidence', async () => {
  const { definition, inputs } = await fixture();
  inputs.right.coordinatesAngstrom[1][0] = 201;
  inputs.right.source.sha256 = await geometryContentHash(inputs.right, 'finite-3d');
  const result = await executeChainAGraph(definition, inputs), nodes = byId(result);
  assert.equal(nodes.leftHist.status, 'succeeded'); assert.equal(nodes.rightProject.status, 'failed');
  assert.equal(nodes.rightHist.status, 'skipped'); assert.equal(nodes.compare.status, 'skipped');
  assert.equal(nodes.compare.code, 'DEPENDENCY_FAILED'); assert.equal(nodes.compare.artifact, undefined);
  assert.equal((await inspectChainAGraph(result, definition, inputs)).trust, 'integrity-checked-untrusted');
});

test('preflight rejects malformed ports, cycles, unsafe data and wrong meanings before scheduling', async () => {
  const { definition, inputs } = await fixture();
  class Counting extends NativeScheduler {
    count = 0;
    scheduleTracked(...args) { this.count++; return super.scheduleTracked(...args); }
  }
  const scheduler = new Counting({ concurrency: 2 });
  const changes = [
    d => d.nodes[4].bindings.pop(),
    d => { d.nodes[4].bindings[1].port = 'left'; },
    d => { d.nodes[4].bindings[1].port = 'other'; },
    d => { d.nodes[4].bindings[1].node = 'rightProject'; },
    d => { d.nodes[4].bindings[1].node = 'leftHist'; },
    d => { d.nodes[1].bindings[0].node = 'compare'; },
    d => { d.nodes[4].bindings[0].node = 'missing'; },
    d => { d.nodes[4].bindings[0].output = 'other'; },
    d => { d.nodes[3].id = 'leftHist'; },
    d => { d.nodes[0].parameters.moduleUrl = 'https://invalid.example/operator'; },
    d => { d.nodes[4].operator = 'unknown@1'; },
    d => { d.nodes[1].operator = ['pair-distance-histogram@1']; },
    d => { d.limits.concurrency = 5; }
  ];
  for (const change of changes) {
    const copy = structuredClone(definition); change(copy);
    await assert.rejects(() => executeChainAGraph(copy, inputs, undefined, scheduler));
  }
  const wrongSource = structuredClone(inputs);
  wrongSource.right.source.dimensionality = '2d';
  wrongSource.right.source.sha256 = await geometryContentHash(wrongSource.right, '2d');
  await assert.rejects(() => executeChainAGraph(definition, wrongSource, undefined, scheduler));
  assert.equal(scheduler.count, 0);
  await planChainAGraph(definition, inputs);
});

test('inputs are captured before asynchronous validation and byte/depth limits withhold artifacts', async () => {
  const { definition, inputs } = await fixture(), original = structuredClone(inputs);
  const pending = executeChainAGraph(definition, inputs);
  inputs.left.coordinatesAngstrom[1][0] = 99; definition.nodes[0].parameters.name = 'changed';
  const result = await pending;
  assert.deepEqual(result.inputs, original); assert.equal(result.definition.nodes[0].parameters.name, 'triangle');
  const base = structuredClone(result.definition);
  base.limits.concurrency = 1;
  const first = result.results[0], bytes = Buffer.byteLength(JSON.stringify({ value: first.artifact.value, receipt: first.receipt }));
  base.limits.maxTotalArtifactBytes = bytes + 1;
  const bounded = await executeChainAGraph(base, original);
  assert.equal(bounded.results[0].status, 'succeeded');
  assert.ok(bounded.results.some(node => node.code === 'RESOURCE_LIMIT'));
  assert.ok(bounded.results.filter(node => node.status !== 'succeeded').every(node => !node.artifact));
  for (const limits of [{ maxArtifactBytes: 1 }, { maxArtifactDepth: 1 }]) {
    const d = structuredClone(result.definition); Object.assign(d.limits, limits);
    const limited = await executeChainAGraph(d, original);
    assert.ok(limited.results.every(node => !node.artifact));
    assert.ok(limited.results.some(node => node.code === 'RESOURCE_LIMIT'));
  }
});

class GatedScheduler extends NativeScheduler {
  starts = [];
  release;
  entered;
  constructor(options) {
    super(options);
    this.gate = new Promise(resolve => { this.release = resolve; });
    this.entered = new Promise(resolve => { this.markEntered = resolve; });
  }
  scheduleTracked(task, options) {
    return super.scheduleTracked(async signal => {
      this.starts.push(options.runId);
      const value = await task(signal);
      if (options.runId.endsWith(':leftProject')) { this.markEntered(); await this.gate; }
      return value;
    }, options);
  }
}
test('timed-out callback retains its run slot until settlement and global capacity stays bounded', async () => {
  const { definition, inputs } = await fixture();
  definition.limits.concurrency = 1; definition.limits.timeoutMs = 150;
  const scheduler = new GatedScheduler({ concurrency: 2 });
  const pending = executeChainAGraph(definition, inputs, undefined, scheduler);
  try {
    await Promise.race([scheduler.entered, wait(2000).then(() => { throw Error('gate timeout'); })]);
    await wait(220);
    assert.equal(scheduler.starts.length, 1); assert.equal(scheduler.snapshot().running, 1);
    scheduler.release();
    const result = await pending, nodes = byId(result);
    assert.equal(nodes.leftProject.status, 'timed-out'); assert.equal(nodes.leftProject.artifact, undefined);
    assert.equal(nodes.compare.status, 'skipped');
  } finally { scheduler.release(); await scheduler.drained(); }
});

test('cancellation returns withheld outcomes while native callback still owns its slot', async () => {
  const { definition, inputs } = await fixture(), scheduler = new GatedScheduler({ concurrency: 1 });
  definition.limits.concurrency = 1;
  const controller = new AbortController(), pending = executeChainAGraph(definition, inputs, controller.signal, scheduler);
  try {
    await Promise.race([scheduler.entered, wait(2000).then(() => { throw Error('gate timeout'); })]);
    controller.abort();
    const result = await Promise.race([pending, wait(2000).then(() => { throw Error('result timeout'); })]);
    assert.ok(result.results.every(node => node.status === 'cancelled' && !node.artifact));
    assert.equal(scheduler.snapshot().running, 1); assert.equal(scheduler.starts.length, 1);
    const probe = scheduler.scheduleTracked(async () => 'released', { runId: 'native-capacity-probe' });
    assert.equal(scheduler.snapshot().queued, 1); assert.equal(scheduler.starts.length, 1);
    scheduler.release(); await probe.result; await probe.settled; await scheduler.drained();
    assert.equal(scheduler.snapshot().running, 0); assert.equal(scheduler.starts.length, 2);
  } finally { scheduler.release(); await scheduler.drained(); }
});

test('native settlement acknowledges queued cancellation and trusted stop completion', async () => {
  const scheduler = new NativeScheduler({ concurrency: 1 });
  let enter, finishWork, acknowledge;
  const entered = new Promise(resolve => { enter = resolve; });
  const work = new Promise(resolve => { finishWork = resolve; });
  const stop = new Promise(resolve => { acknowledge = resolve; });
  const active = new AbortController(), queued = new AbortController();
  const running = scheduler.scheduleTracked(async () => { enter(); await work; return 'done'; }, {
    runId: 'running', signal: active.signal, hardStop: async () => { await stop; finishWork(); }
  });
  await entered;
  const waiting = scheduler.scheduleTracked(async () => { throw Error('queued task started'); }, { runId: 'queued', signal: queued.signal });
  queued.abort(); await assert.rejects(waiting.result, error => error.code === 'CANCELLED'); await waiting.settled;
  active.abort(); await assert.rejects(running.result, error => error.code === 'CANCELLED');
  let released = false; void running.settled.then(() => { released = true; });
  await Promise.resolve(); assert.equal(released, false); assert.equal(scheduler.snapshot().running, 1);
  acknowledge(); await running.settled; await scheduler.drained(); assert.equal(scheduler.snapshot().running, 0);
});
