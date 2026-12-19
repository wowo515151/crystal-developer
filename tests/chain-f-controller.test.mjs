import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { once } from 'node:events';
import { createChainFServer } from '../scripts/serve-chain-f.mjs';
import { ChainFController, inspectChainF } from '../packages/chains/src/chain-f-controller.ts';

const sha = value => createHash('sha256').update(value).digest('hex');
function retain(name, value) {
  if (process.env.CRYSTAL_CHAIN_F_CONTROLLER_DIR)
    writeFileSync(path.join(process.env.CRYSTAL_CHAIN_F_CONTROLLER_DIR, name), value, { flag: 'wx' });
}
function deferred() {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
test('native host, controller, conditional cases and inert portable inspection share exact evidence', async t => {
  const server = await createChainFServer();
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  const origin = 'http://127.0.0.1:' + server.address().port;
  async function request(route, signal, value) {
    const response = await fetch(origin + route, value === undefined ? { signal } : {
      method: 'POST', signal, headers: { 'Content-Type': 'application/json', Origin: origin },
      body: JSON.stringify(value)
    });
    const body = await response.json();
    if (!response.ok) throw Object.assign(new Error(body.error?.message ?? 'Rejected'), { code: body.error?.code });
    return body;
  }
  const client = {
    choices: signal => request('/chain-f/cases', signal),
    run: (studyId, unknowns, signal) => request('/chain-f/run', signal, { studyId, unknowns }),
    inspect: (project, signal) => request('/chain-f/inspect', signal, { project })
  };
  const controller = new ChainFController(client);
  assert.equal(await controller.load(), true);
  assert.deepEqual(controller.state.choices.map(c => c.source.studyId),
    ['synthetic:reference:pellet-a','synthetic:reference:pellet-b']);
  assert.equal(await controller.run('synthetic:reference:pellet-a', []), true);
  const baseline = controller.state.presentation, view = inspectChainF(baseline);
  const cost = baseline.evidence.result.outputs[0].artifact.value.cost;
  assert.equal(baseline.trust, 'native-produced');
  assert.equal(view.source.specimenId, 'specimen:synthetic:pellet-a');
  assert.equal(view.source.phaseId, 'phase:synthetic:alumina');
  assert.equal(view.source.recipeId, 'recipe:densify-a');
  assert.equal(view.source.productForm, 'dense-polycrystalline-pellet');
  assert.deepEqual(view.steps.map(s => [s.id, s.status]), [['route','succeeded'],['flow','succeeded'],['cost','succeeded']]);
  assert.deepEqual(cost.costPerKgAccepted, { status: 'known', value: '35' });
  assert.deepEqual(cost.acceptedMassKg, { status: 'known', value: '1' });
  assert.deepEqual(cost.consumedMaterialValue, { status: 'known', value: '25' });
  assert.deepEqual(cost.purchaseCashOutlay, { status: 'known', value: '26' });
  assert.equal(cost.categories.find(c => c.category === 'equipment')?.cost, '10');
  assert.equal(cost.currency, 'CAD');
  assert.ok(Object.isFrozen(view.effective));
  const project = controller.export();
  retain('baseline-project.json', project);
  assert.equal(await controller.reopen(project), true);
  const imported = controller.state.presentation;
  assert.equal(imported.trust, 'integrity-checked-untrusted');
  assert.deepEqual(imported.evidence, baseline.evidence);
  assert.equal(controller.export(), project);
  await assert.rejects(() => controller.reopen(project.replace('chain-f-source', 'changed-source')));
  assert.equal(controller.state.presentation, imported);
  assert.equal(await controller.run('synthetic:reference:pellet-b', []), true);
  assert.equal(controller.state.presentation.evidence.case.source.specimenId, 'specimen:synthetic:pellet-b');
  assert.deepEqual(controller.state.presentation.evidence.result.outputs[0].artifact.value.cost.costPerKgAccepted,
    { status: 'known', value: '40' });
  assert.equal(await controller.run('synthetic:reference:pellet-a', ['recovery','acceptance','energy','prices']), true);
  const incomplete = controller.state.presentation;
  const uncertain = incomplete.evidence.result.outputs[0].artifact.value.cost;
  assert.equal(uncertain.financiallyRankable, false);
  assert.equal(uncertain.costPerKgAccepted.status, 'unknown');
  assert.ok(uncertain.missing.some(reason => reason.startsWith('energy:')));
  assert.ok(uncertain.missing.some(reason => reason.includes('price')));
  assert.deepEqual(incomplete.evidence.case.unreported, ['recovery','acceptance','energy','prices']);
  retain('incomplete-project.json', controller.export());
  retain('summary.json', JSON.stringify({ baselineSHA256: sha(project), incompleteSHA256: sha(controller.export()),
    source: view.source, baselineCost: { currency: cost.currency, priceDate: cost.priceDate,
      costPerKgAccepted: cost.costPerKgAccepted, consumedMaterialValue: cost.consumedMaterialValue,
      purchaseCashOutlay: cost.purchaseCashOutlay, equipment: cost.categories.find(c => c.category === 'equipment') },
    incomplete: { unreported: incomplete.evidence.case.unreported, costPerKgAccepted: uncertain.costPerKgAccepted,
      financiallyRankable: uncertain.financiallyRankable, missing: uncertain.missing } }, null, 2));
  await assert.rejects(() => client.run('other', [], undefined));
  await assert.rejects(() => client.run('synthetic:reference:pellet-a', ['energy','energy'], undefined));
  const post = (body, headers = {}) => fetch(origin + '/chain-f/run', { method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: origin, ...headers }, body });
  assert.equal((await post(JSON.stringify({ studyId: 'synthetic:reference:pellet-a', unknowns: [], extra: true }))).status, 400);
  assert.equal((await post('{}', { Origin: 'https://example.invalid' })).status, 400);
  assert.equal((await post(Buffer.from([0xff]))).status, 400);
  assert.equal((await post(' '.repeat(2 * 1024 * 1024 + 1))).status, 400);
  assert.equal((await fetch(origin + '/')).status, 200);
  assert.equal((await fetch(origin + '/packages/chains/src/chain-f-controller.ts')).status, 200);
  assert.equal((await fetch(origin + '/packages/data/published-packs.json')).status, 404);
});
test('superseded runs and inspections cannot replace retained evidence', async () => {
  const first = deferred(), second = deferred(), third = deferred();
  let runSignal;
  const controller = new ChainFController({
    choices: async () => [],
    run: (_id, _unknowns, signal) => { runSignal = signal; return first.promise; },
    inspect: project => project === 'second' ? second.promise : third.promise
  });
  const old = controller.run('a', []);
  const current = controller.reopen('second');
  assert.equal(runSignal.aborted, true);
  second.resolve({ trust: 'integrity-checked-untrusted', project: 'retained', evidence: {} });
  assert.equal(await current, true);
  first.resolve({ trust: 'native-produced', project: 'late', evidence: {} });
  assert.equal(await old, false);
  const cancelled = controller.reopen('third'); controller.cancel();
  third.reject(new Error('late error'));
  assert.equal(await cancelled, false);
  assert.equal(controller.export(), 'retained');
  assert.equal(controller.state.busy, false);
});
