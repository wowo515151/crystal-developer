import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import path from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(fileURLToPath(new URL('../', import.meta.url)));
const graph = new Map();
const sha = value => createHash('sha256').update(value).digest('hex');
const hook = registerHooks({
  resolve(specifier, context, next) {
    if (specifier.startsWith('node:')) return next(specifier, context);
    if (!specifier.startsWith('.') && !specifier.startsWith('file:')) throw Error('Foreign import held: ' + specifier);
    const target = path.resolve(fileURLToPath(new URL(specifier, context.parentURL)));
    if (!target.startsWith(root + path.sep) || target.split(path.sep).includes('node_modules')) throw Error('Outside owned graph: ' + target);
    return next(specifier, context);
  },
  load(url, context, next) {
    if (url.startsWith('node:')) return next(url, context);
    const target = path.resolve(fileURLToPath(url));
    if (!target.startsWith(root + path.sep)) throw Error('Outside owned load: ' + target);
    graph.set(path.relative(root, target).replaceAll('\\', '/'), sha(readFileSync(target)));
    return next(url, context);
  },
});
after(() => {
  hook.deregister();
  if (process.env.CRYSTAL_NATIVE_FLOW_EVIDENCE === '1') console.log('NATIVE_FLOW_GRAPH ' + JSON.stringify(Object.fromEntries([...graph].sort(([a], [b]) => a.localeCompare(b)))));
});
const local = file => import(pathToFileURL(path.join(root, file)).href);
const [{ evaluateMaterialFlow }, { RationalArithmetic }, { ownedReactionContracts }, f] = await Promise.all([
  local('packages/core/src/material-flow.ts'), local('packages/core/src/rational.ts'),
  local('packages/projects/src/owned-project-contracts.ts'), local('tests/material-flow/fixtures.ts'),
]);
const clone = value => JSON.parse(JSON.stringify(value));
const run = scenario => evaluateMaterialFlow(scenario, ownedReactionContracts, new RationalArithmetic(), f.massContext(scenario.operations));
const stream = (result, id) => {
  const found = result.streams.find(stream => stream.id === id); assert.ok(found, id); return found.amount?.value ?? null;
};
const charge = result => [0, 1].map(i => stream(result, 'make:charged:make:in:' + i));
const unreacted = result => [0, 1].map(i => stream(result, 'make:unreacted:make:in:' + i));
const partial = () => { const s = clone(f.scenario()); s.operations[0].recipe.steps[0].fractions.conversion = f.fraction('0.5'); return s; };

test('unknown later AND input cannot create order-dependent actual streams', () => {
  const s = partial(); s.stocks[1].state.purity = { status: 'unknown', reasons: ['Unassayed oxygen'] };
  const reversed = clone(s); reversed.operations[0].recipe.steps[0].inputs.reverse(); reversed.operations[0].recipe.inputs.reverse();
  const first = run(s), second = run(reversed);
  for (const result of [first, second]) {
    assert.deepEqual(charge(result), [null, null]); assert.deepEqual(unreacted(result), [null, null]);
    assert.equal(stream(result, 'make:lot:water:formed'), null); assert.equal(result.targets[0].allocated, null);
    assert.equal(result.massBalances[0].chargedKg, null); assert.equal(result.massBalances[0].accountedKg, null);
    assert.equal(result.checks.inventory.status, 'unknown');
    assert.equal(result.lots.find(l => l.id === 'stock:h2').withdrawn.value, '2');
    assert.equal(result.lots.find(l => l.id === 'stock:o2').withdrawn.value, '1');
  }
  if (process.env.CRYSTAL_NATIVE_FLOW_EVIDENCE === '1') console.log('NATIVE_FLOW_EVIDENCE ' + JSON.stringify({
    case: 'unknown-AND-input', charges: charge(first), unreacted: unreacted(first),
    reversedCharges: charge(second), reserved: first.lots.slice(0, 2).map(l => l.withdrawn), inventory: first.checks.inventory.status,
  }));
});

test('known insufficient supply fails and known zero conversion remains distinct', () => {
  const insufficient = partial(); insufficient.stocks[1].offered.value = '0.5';
  const failed = run(insufficient);
  assert.equal(failed.checks.inventory.status, 'fail'); assert.deepEqual(charge(failed), [null, null]);
  assert.equal(stream(failed, 'make:lot:water:formed'), null);
  const zero = partial(); zero.operations[0].recipe.steps[0].fractions.conversion = f.fraction('0');
  const noConversion = run(zero);
  assert.deepEqual(charge(noConversion), ['2', '1']); assert.deepEqual(unreacted(noConversion), ['2', '1']);
  assert.equal(stream(noConversion, 'make:lot:water:formed'), '0');
});

test('fully supplied partial conversion has known charge, residue and product', () => {
  const result = run(partial());
  assert.deepEqual(charge(result), ['2', '1']);
  assert.deepEqual(unreacted(result), ['1', '1/2']);
  assert.equal(stream(result, 'make:lot:water:formed'), '1');
});

test('unknown loss retains established charge and downstream shared demand remains unresolved', () => {
  const s = partial(); s.operations[0].unknownLosses = ['Unspecified process loss'];
  const loss = run(s); assert.deepEqual(charge(loss), ['2', '1']); assert.deepEqual(unreacted(loss), [null, null]);
  assert.equal(stream(loss, 'make:lot:water:formed'), null);
  const a = clone(f.operation('finish-a', [f.water], [f.water])), b = clone(f.operation('finish-b', [f.water], [f.water]));
  a.feeds[0].lotId = b.feeds[0].lotId = 'make:lot:water';
  s.operations = [b, s.operations[0], a];
  s.targets = [f.target('target:a', f.water, 'finish-a:lot:water', 1), f.target('target:b', f.water, 'finish-b:lot:water', 1)];
  const result = run(s);
  assert.deepEqual(result.targets.map(t => t.allocated), [null, null]);
  assert.equal(stream(result, 'finish-a:charged:finish-a:in:0'), null);
  assert.equal(stream(result, 'finish-b:charged:finish-b:in:0'), null);
  assert.equal(result.checks.inventory.status, 'unknown');
  assert.equal(result.lots.find(l => l.id === 'make:lot:water').available, null);
});

test('incompatible feed state cannot yield a known product', () => {
  const s = partial(); s.stocks[1].state.form = { status: 'known', value: 'single-crystal' };
  const result = run(s);
  assert.equal(result.checks.productQuality.status, 'fail');
  assert.deepEqual(charge(result), [null, null]); assert.equal(stream(result, 'make:lot:water:formed'), null);
});
