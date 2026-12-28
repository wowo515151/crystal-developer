import assert from 'node:assert/strict';
import { test } from 'node:test';
import { planMultiChainInvalidation, checkMultiChainNodeRetention } from '../packages/sdk/src/chain-invalidation-native.mjs';
import { planMultiChainInvalidation as planBrowserMultiChainInvalidation } from '../packages/sdk/src/chain-invalidation-browser.mjs';
import { dispatchChainInvalidationAgent } from '../packages/sdk/src/chain-invalidation-agent.mjs';

const definition = Object.freeze({
  schemaVersion: 2, id: 'electronicStudy',
  nodes: [
    { id: 'geometry', operator: 'inspect-geometry-v1', parameters: {}, bindings: [{ port: 'structure', input: 'structure' }] },
    { id: 'projection', operator: 'inspect-projection-v1', parameters: {}, bindings: [{ port: 'structure', input: 'structure' }] },
    { id: 'density', operator: 'inspect-density-v1', parameters: {}, bindings: [
      { port: 'structure', input: 'structure' }, { port: 'grid', input: 'stateGrid' }
    ] },
    { id: 'transport', operator: 'inspect-transport-v1', parameters: {}, bindings: [
      { port: 'projection', node: 'projection', output: 'result' }, { port: 'mesh', input: 'transportMesh' }
    ] },
    { id: 'transportReport', operator: 'summarize-transport-v1', parameters: {}, bindings: [
      { port: 'result', node: 'transport', output: 'result' }
    ] },
    { id: 'densityView', operator: 'render-density-v1', parameters: {}, bindings: [
      { port: 'density', node: 'density', output: 'result' }
    ] },
    { id: 'referenceNote', operator: 'retain-reference-note-v1', parameters: {}, bindings: [
      { port: 'note', input: 'referenceNote' }
    ] }
  ],
  outputs: ['geometry', 'projection', 'transportReport', 'densityView', 'referenceNote'],
  limits: { maxNodes: 16, concurrency: 1, timeoutMs: 1000, runTimeoutMs: 2000,
    maxArtifactBytes: 2048, maxTotalArtifactBytes: 8192, maxArtifactDepth: 8 }
});

test('transport mesh invalidates only its typed descendants and refuses stale reuse', async () => {
  const changes = [{ input: 'transportMesh', scope: 'descendants', reason: 'Transport mesh revision changed.' }];
  const plan = await planMultiChainInvalidation(definition, changes);
  assert.deepEqual(plan.invalidated.map(item => item.nodeId), ['transport', 'transportReport']);
  assert.deepEqual(plan.preservedNodeIds, ['geometry', 'projection', 'density', 'densityView', 'referenceNote']);
  assert.throws(() => checkMultiChainNodeRetention(plan, 'transport', plan.definitionSHA256), error =>
    error.code === 'STALE_DEPENDENCY' && error.message.includes('Transport mesh revision changed.'));
  assert.deepEqual(checkMultiChainNodeRetention(plan, 'geometry', plan.definitionSHA256), {
    nodeId: 'geometry', status: 'independent-of-declared-input-changes', integrityRecheckRequired: true
  });
  assert.throws(() => checkMultiChainNodeRetention(plan, 'geometry', '0'.repeat(64)), error =>
    error.code === 'STALE_DEFINITION');
});

test('structure change invalidates the whole study while state-grid change keeps geometry and transport', async () => {
  const structure = await planMultiChainInvalidation(definition, [
    { input: 'structure', scope: 'all', reason: 'Input structure fingerprint changed.' }
  ]);
  assert.deepEqual(structure.invalidated.map(item => item.nodeId),
    ['geometry', 'projection', 'density', 'transport', 'transportReport', 'densityView', 'referenceNote']);
  assert.deepEqual(structure.preservedNodeIds, []);

  const grid = await planMultiChainInvalidation(definition, [
    { input: 'stateGrid', scope: 'descendants', reason: 'State grid coordinates or values changed.' }
  ]);
  assert.deepEqual(grid.invalidated.map(item => item.nodeId), ['density', 'densityView']);
  assert.ok(grid.preservedNodeIds.includes('geometry'));
  assert.ok(grid.preservedNodeIds.includes('transportReport'));
});

test('versioned plans bind the exact method and capture edit reasons before hashing', async () => {
  const graph = structuredClone(definition);
  graph.nodes[0].operator = 'Geometry@1';
  const edits = [{ input: 'transportMesh', scope: 'descendants', reason: 'Mesh changed.' }];
  const pending = planMultiChainInvalidation(graph, edits);
  edits[0].input = 'structure';
  edits[0].reason = 'Different edit.';
  graph.nodes[0].operator = 'Geometry@2';
  const saved = await pending;
  assert.equal(saved.changes[0].input, 'transportMesh');
  assert.deepEqual(saved.invalidated[0].reasons, saved.changes);
  const current = await planMultiChainInvalidation(graph, saved.changes);
  assert.notEqual(current.definitionSHA256, saved.definitionSHA256);
  assert.throws(() => checkMultiChainNodeRetention(current, 'geometry', saved.definitionSHA256),
    { code: 'STALE_DEFINITION' });
  for (const operator of ['Geometry@0', 'Geometry@01', 'Geometry@', 'Geometry@1@2', 'Geometry@1.0']) {
    graph.nodes[0].operator = operator;
    await assert.rejects(planMultiChainInvalidation(graph, []), { code: 'VALIDATION_FAILED' });
  }
});

test('native SDK and serialized agent return the same typed invalidation plan', async () => {
  const versioned = structuredClone(definition);
  versioned.nodes[0].operator = 'Geometry@12';
  const changes = [{ input: 'transportMesh', scope: 'descendants', reason: 'Mesh changed.' }];
  const native = await planMultiChainInvalidation(versioned, changes);
  assert.deepEqual(await planBrowserMultiChainInvalidation(versioned, changes), native);
  const command = JSON.stringify({ protocolVersion: 1, requestId: 'invalidation-parity',
    method: 'studies.planMultiChainInvalidation', arguments: [{ definition:versioned, changes }] });
  const agent = JSON.parse(await dispatchChainInvalidationAgent(command));
  assert.equal(agent.ok, true);
  assert.equal(agent.requestId, 'invalidation-parity');
  assert.deepEqual(agent.value, native);
  const staleCommand = JSON.stringify({ protocolVersion: 1, requestId: 'stale-check',
    method: 'studies.checkMultiChainNodeRetention', arguments: [{ definition:versioned, changes, nodeId: 'transport',
      previousDefinitionSHA256: native.definitionSHA256 }] });
  assert.equal(JSON.parse(await dispatchChainInvalidationAgent(staleCommand)).error.code, 'STALE_DEPENDENCY');
  const aborted = new AbortController(); aborted.abort();
  assert.equal(JSON.parse(await dispatchChainInvalidationAgent(command, aborted.signal)).error.code, 'CANCELLED');
});

test('unknown inputs, duplicate edits and malformed graphs fail closed', async () => {
  await assert.rejects(() => planMultiChainInvalidation(definition, [
    { input: 'missingMesh', scope: 'descendants', reason: 'Unknown input changed.' }
  ]), error => error.code === 'VALIDATION_FAILED');
  await assert.rejects(() => planMultiChainInvalidation(definition, [
    { input: 'transportMesh', scope: 'descendants', reason: 'First edit.' },
    { input: 'transportMesh', scope: 'all', reason: 'Conflicting edit.' }
  ]), error => error.code === 'VALIDATION_FAILED');
  const cycle = structuredClone(definition);
  cycle.nodes[0].bindings = [{ port: 'fromProjection', node: 'projection', output: 'result' }];
  cycle.nodes[1].bindings = [{ port: 'fromGeometry', node: 'geometry', output: 'result' }];
  await assert.rejects(() => planMultiChainInvalidation(cycle, [
    { input: 'transportMesh', scope: 'descendants', reason: 'Mesh changed.' }
  ]), error => error.code === 'VALIDATION_FAILED');
  const command = JSON.stringify({ protocolVersion: 1, requestId: 'wrong', method: 'studies.planMultiChainInvalidation',
    arguments: [{ definition, changes: [{ input: 'missing', scope: 'all', reason: 'Unknown.' }] }] });
  assert.equal(JSON.parse(await dispatchChainInvalidationAgent(command)).error.code, 'VALIDATION_FAILED');
});
