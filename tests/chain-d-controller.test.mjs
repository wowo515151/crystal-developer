import assert from 'node:assert/strict';
import { once } from 'node:events';
import { test } from 'node:test';
import { ChainDController, inspectChainD } from '../packages/chains/src/chain-d-controller.ts';
import { createChainDServer } from '../scripts/serve-chain-d.mjs';
import { createResearchHubServer } from '../scripts/serve-research-hub.mjs';
const close = (a, b) => assert.ok(Math.abs(a - b) < 1e-10, a + ' != ' + b);
test('declared path and complete graph retain mapping, strict edges and analytical metrics', async () => {
  const controller = new ChainDController();
  await controller.run('line', ['C','B','A'], 2, 2);
  const path = inspectChainD(controller.state.result);
  assert.deepEqual(path.mapping.map(m => [m.sourceId,m.sourceIndex,m.modelIndex]), [['C',2,0],['B',1,1],['A',0,2]]);
  assert.deepEqual(path.edges, [[0,1],[1,2]]);
  path.model.metrics.filter(m => m.label.startsWith('GNM positive eigenvalue')).forEach((m,i) => close(m.value, [1,3][i]));
  path.model.network.nodeValues.forEach((v,i) => close(v, [5/9,2/9,5/9][i]));
  const project = await controller.export();
  await controller.run('line', ['A','B','C'], 2.01, 2);
  const complete = inspectChainD(controller.state.result);
  assert.deepEqual(complete.edges, [[0,1],[0,2],[1,2]]);
  complete.model.metrics.filter(m => m.label.startsWith('GNM positive eigenvalue')).forEach(m => close(m.value, 3));
  complete.model.network.nodeValues.forEach(v => close(v, 2/9));
  await controller.reopen(project); assert.equal(controller.state.imported, true);
  assert.deepEqual(inspectChainD(controller.state.result), path); assert.equal(await controller.export(), project);
  await assert.rejects(() => controller.reopen('{}')); assert.equal(controller.state.imported, true);
});
test('invalid, disconnected, coincident and split-group selections withhold model output', async () => {
  const controller = new ChainDController();
  await controller.run('line', ['A','B','C'], 2.01, 1);
  let view = inspectChainD(controller.state.result);
  assert.equal(view.steps[1].status, 'failed'); assert.equal(view.model, null);
  const failedProject = await controller.export();
  await controller.reopen(failedProject);
  assert.equal(controller.state.imported, true); assert.equal(inspectChainD(controller.state.result).model, null);
  const previous = controller.state.result;
  await assert.rejects(() => controller.run('line', ['A','A'], 2, 1));
  assert.equal(controller.state.result, previous);
  for (const [fixture, ids, cutoff] of [['line',['A','Missing'],2],['line',['A','B','C'],1],['coincident',['A','B'],2]]) {
    await controller.run(fixture, ids, cutoff, 1); view = inspectChainD(controller.state.result);
    assert.equal(view.steps[0].status, 'failed'); assert.equal(view.steps[1].status, 'skipped'); assert.equal(view.model, null);
  }
});
test('superseded and cancelled operations cannot publish late results', async () => {
  let start, finish, signal;
  const started = new Promise(resolve => { start = resolve; });
  const controller = new ChainDController({ run: (_definition, _record, s) => {
    signal = s; start(); return new Promise(resolve => { finish = resolve; });
  }, reopen: async () => { throw Error('invalid'); }, export: async () => '' });
  const pending = controller.run('line', ['A','B'], 2, 1); await started;
  await assert.rejects(() => controller.reopen('{}')); assert.equal(signal.aborted, true);
  finish({ stale: true }); assert.equal(await pending, false); assert.equal(controller.state.result, null);
  const again = controller.run('line', ['A','B'], 2, 1);
  await Promise.resolve(); controller.cancel(); assert.equal(await again, false);
});
test('standalone and hub serve the closed fixed Chain D module graph', async () => {
  for (const server of [createChainDServer(), await createResearchHubServer()]) {
    server.listen(0, '127.0.0.1'); await once(server, 'listening');
    const base = 'http://127.0.0.1:' + server.address().port;
    try {
      const page = await fetch(base + '/apps/web/chain-d/index.html'); assert.equal(page.status, 200);
      const queue = [base + '/apps/web/chain-d/entry.mjs'], seen = new Set();
      while (queue.length) {
        const url = queue.shift(); if (seen.has(url)) continue; seen.add(url);
        const response = await fetch(url); assert.equal(response.status, 200, url);
        for (const match of (await response.text()).matchAll(/(?:\bfrom\s*|\bimport\s*)['"]([^'"]+)['"]/g)) {
          assert.ok(match[1].startsWith('.')); const next = new URL(match[1], url); assert.equal(next.origin, base); queue.push(next.href);
        }
      }
      assert.ok(seen.size >= 12); assert.equal((await fetch(base + '/README.md')).status, 404);
      assert.equal((await fetch(base + '/apps/web/chain-d/index.html', { method: 'POST' })).status, 404);
    } finally { await new Promise(resolve => server.close(resolve)); }
  }
});
