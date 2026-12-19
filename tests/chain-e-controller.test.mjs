import assert from 'node:assert/strict';
import { test } from 'node:test';
import { once } from 'node:events';
import { ChainEController, inspectChainE } from '../packages/chains/src/chain-e-controller.ts';
import { createChainEServer } from '../scripts/serve-chain-e.mjs';

test('focused controller retains native geometry, exports and reopens without native authority', async () => {
  const controller = new ChainEController();
  assert.equal(await controller.run('orthorhombic', [1,1,0]), true);
  const view = inspectChainE(controller.state.result);
  assert.equal(view.source.id, 'synthetic:orthorhombic');
  assert.deepEqual(view.original.metadata.dimensionTypes, [1,1,1]);
  assert.deepEqual(view.geometry.siteMapping.map(s => s.sourceIndex), [0,1]);
  assert.ok(Math.abs(view.plane.dSpacingAngstrom - 6 / Math.sqrt(13)) < 1e-12);
  assert.deepEqual(view.steps.map(s => [s.operator,s.status]), [['record-geometry@1','succeeded'],['reciprocal-plane@1','succeeded']]);
  const portable = await controller.export();
  const reopened = new ChainEController();
  assert.equal(await reopened.reopen(portable), true);
  assert.equal(reopened.state.imported, true);
  assert.deepEqual(inspectChainE(reopened.state.result), view);
  assert.equal(await reopened.export(), portable);
  await assert.rejects(() => reopened.reopen('{"invalid":true}'));
  assert.equal(reopened.state.imported, true);
  assert.deepEqual(inspectChainE(reopened.state.result), view);
});

test('superseded run and reopen cannot publish late results', async () => {
  const native = new ChainEController();
  await native.run('cubic', [1,0,0]);
  const result = native.state.result, portable = await native.export();
  let finishRun, finishReopen, capturedSignal, startRun;
  const started = new Promise(resolve => { startRun = resolve; });
  const services = {
    run: (_definition, _input, signal) => { capturedSignal = signal; return new Promise(resolve => { finishRun = resolve; startRun(); }); },
    reopen: () => new Promise(resolve => { finishReopen = resolve; }),
    export: () => { throw Error('Unexpected native export'); }
  };
  const controller = new ChainEController(services);
  const running = controller.run('cubic', [1,0,0]);
  // The run first seals its input. Wait for the actual service handoff.
  await started;
  const reopening = controller.reopen(portable);
  assert.equal(capturedSignal.aborted, true);
  finishRun(result);
  assert.equal(await running, false);
  finishReopen({ result });
  assert.equal(await reopening, true);
  assert.equal(controller.state.imported, true);
  const pending = controller.reopen(portable);
  controller.cancel(); finishReopen({ result: null });
  assert.equal(await pending, false);
  assert.equal(controller.state.result, result);
  assert.equal(await controller.export(), portable);
});

test('fixed loopback server serves browser modules and denies other routes', async () => {
  const server = createChainEServer();
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const base = 'http://127.0.0.1:' + server.address().port;
  try {
    const page = await fetch(base + '/');
    assert.equal(page.status, 200);
    assert.match(page.headers.get('content-security-policy'), /connect-src 'self'/);
    assert.match(await page.text(), /Declared synthetic cells only/);
    const module = await fetch(base + '/packages/chains/src/chain-e-controller.ts');
    assert.equal(module.status, 200);
    const text = await module.text();
    assert.match(text, /class ChainEController/);
    assert.doesNotMatch(text, /type ChainEFixtureId/);
    assert.equal((await fetch(base + '/README.md')).status, 404);
    assert.equal((await fetch(base + '/', { method: 'POST' })).status, 404);
  } finally { await new Promise(resolve => server.close(resolve)); }
});
