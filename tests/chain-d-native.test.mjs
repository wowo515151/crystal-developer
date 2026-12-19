import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { canonical } from '../packages/imports/src/json.ts';
import { chainDDefinition, sealChainDRecord, runChainD, exportChainDProject, reopenChainDProject } from '../packages/chains/src/chain-d.ts';
import { calculateFirstPartyGNM } from '../dataviewer/solvers/adapters/first-party-gnm-core.mjs';

const raw = () => ({ source: { id: 'synthetic:line', representation: 'declared-synthetic-sites@1' },
  frame: 'cartesian', coordinateUnits: 'angstrom',
  sites: [{ id: 'A', position: [0,0,0] }, { id: 'B', position: [1,0,0] },
    { id: 'C', position: [2,0,0] }, { id: 'Unused', position: [8,0,0] }] });
const close = (actual, expected, tolerance = 1e-10) => assert.ok(Math.abs(actual - expected) <= tolerance, actual + ' != ' + expected);
const sha = text => createHash('sha256').update(text).digest('hex');

test('strict-cutoff path projection maps source order and matches analytical GNM spectrum', async () => {
  const input = await sealChainDRecord(raw()), result = await runChainD(chainDDefinition(['C','B','A'], 2, 2), input);
  assert.deepEqual(result.results.map(n => n.status), ['succeeded','succeeded']);
  const projection = result.results[0].artifact.value, model = result.outputs[0].artifact.value.result;
  assert.deepEqual(projection.mapping.map(m => [m.sourceId,m.sourceIndex,m.modelIndex]), [['C',2,0],['B',1,1],['A',0,2]]);
  assert.deepEqual(projection.edges, [[0,1],[1,2]]); // distance exactly 2 Å is excluded
  assert.deepEqual(model.network.edges, projection.edges);
  assert.deepEqual(result.inputs.record, input);
  assert.equal(result.results[1].receipt.inputSHA256, result.results[0].artifact.sha256);
  const eigen = model.metrics.filter(m => m.label.startsWith('GNM positive eigenvalue')).map(m => m.value);
  eigen.forEach((v,i) => close(v, [1,3][i]));
  model.network.nodeValues.forEach((v,i) => close(v, [5/9,2/9,5/9][i]));
  assert.ok(Object.isFrozen(projection.edges));
  const portable = await exportChainDProject(result);
  const reopened = await reopenChainDProject(portable);
  assert.equal(reopened.trust, 'integrity-checked-untrusted'); assert.deepEqual(reopened.result, result);
  await assert.rejects(() => exportChainDProject(structuredClone(result)), /not issued/);
  if (process.env.CRYSTAL_CHAIN_D_EVIDENCE) writeFileSync(join(process.env.CRYSTAL_CHAIN_D_EVIDENCE, 'line-project.json'), portable, { flag: 'wx' });
});

test('complete triangle retains degenerate group and rejects splitting it', async () => {
  const input = await sealChainDRecord(raw());
  const result = await runChainD(chainDDefinition(['A','B','C'], 2.01, 2), input);
  const model = result.outputs[0].artifact.value.result;
  assert.deepEqual(model.network.edges, [[0,1],[0,2],[1,2]]);
  model.metrics.filter(m => m.label.startsWith('GNM positive eigenvalue')).forEach(m => close(m.value, 3));
  model.network.nodeValues.forEach(v => close(v, 2/9));
  const split = await runChainD(chainDDefinition(['A','B','C'], 2.01, 1), input);
  assert.equal(split.results[0].status, 'succeeded'); assert.equal(split.outputs[0].status, 'failed');
  assert.equal(split.outputs[0].artifact, undefined);
  assert.throws(() => calculateFirstPartyGNM({ name: 'Triangle', coordinatesAngstrom: [[0,0,0],[1,0,0],[2,0,0]], cutoffAngstrom: 2.01, modeCount: 1 }), /degenerate/);
});

test('invalid selection, units, duplicate coordinates, disconnected graph and typed edges reject', async () => {
  const input = await sealChainDRecord(raw());
  for (const ids of [['A','A'], ['A','Missing']]) {
    if (ids[0] === ids[1]) await assert.rejects(() => runChainD(chainDDefinition(ids, 2, 1), input), /selection/);
    else {
      const result = await runChainD(chainDDefinition(ids, 2, 1), input);
      assert.equal(result.results[0].status, 'failed'); assert.equal(result.outputs[0].status, 'skipped');
    }
  }
  const disconnected = await runChainD(chainDDefinition(['A','B','C'], 1, 1), input);
  assert.equal(disconnected.results[0].status, 'failed'); assert.equal(disconnected.outputs[0].status, 'skipped');
  const duplicate = raw(); duplicate.sites[1].position = [0,0,0];
  const repeated = await runChainD(chainDDefinition(['A','B'], 2, 1), await sealChainDRecord(duplicate));
  assert.equal(repeated.results[0].status, 'failed');
  const wrongUnits = raw(); wrongUnits.coordinateUnits = 'nm';
  await assert.rejects(async () => runChainD(chainDDefinition(['A','B'], 2, 1), await sealChainDRecord(wrongUnits)), /units/);
  const tamper = structuredClone(input); tamper.sites[0].position[0] = 0.1;
  await assert.rejects(() => runChainD(chainDDefinition(['A','B'], 2, 1), tamper), /hash mismatch/);
  const wrongRule = chainDDefinition(['A','B'], 2, 1); wrongRule.nodes[0].parameters.contactRule = 'distance-le-cutoff';
  await assert.rejects(() => runChainD(wrongRule, input), /contact rule/);
  const edge = chainDDefinition(['A','B'], 2, 1); edge.nodes[1].binding = { input: 'record' };
  await assert.rejects(() => runChainD(edge, input), /input port/);
});

test('cancelled execution and resealed contradictory method never issue successful evidence', async () => {
  const input = await sealChainDRecord(raw()), controller = new AbortController(); controller.abort();
  const cancelled = await runChainD(chainDDefinition(['A','B'], 2, 1), input, controller.signal);
  assert.ok(cancelled.results.every(n => n.status === 'cancelled' && !n.artifact));
  const result = await runChainD(chainDDefinition(['A','B'], 2, 1), input);
  const project = JSON.parse(await exportChainDProject(result)), revision = project.revisions[0], record = revision.document.authoredRecords[0];
  record.result.results[1].receipt.method = 'different-method';
  const { sha256: _old, ...body } = record; record.sha256 = sha(canonical(body));
  revision.hash = sha(JSON.stringify(revision.document));
  await assert.rejects(() => reopenChainDProject(JSON.stringify(project)), /method mismatch/);
  const altered = JSON.parse(await exportChainDProject(result)), changedRevision = altered.revisions[0];
  const changed = changedRevision.document.authoredRecords[0];
  const projection = changed.result.results[0].artifact;
  projection.value.input.coordinatesAngstrom[0][0] = 0.25;
  projection.sha256 = sha(canonical(projection.value));
  const { sha256: _digest, ...changedBody } = changed; changed.sha256 = sha(canonical(changedBody));
  changedRevision.hash = sha(JSON.stringify(changedRevision.document));
  await assert.rejects(() => reopenChainDProject(JSON.stringify(altered)), /source projection mismatch/);
});
