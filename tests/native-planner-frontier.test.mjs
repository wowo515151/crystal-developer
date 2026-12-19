import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { generateNativeContracts } from '../scripts/generate-contracts-native.mjs';

const root = path.resolve(fileURLToPath(new URL('../', import.meta.url)));
const generated = generateNativeContracts();
const temp = mkdtempSync(path.join(tmpdir(), 'crystal-native-planner-'));
const validatorPath = path.join(temp, 'validators.mjs');
writeFileSync(validatorPath, generated['packages/contracts/generated/validators.mjs'], { flag: 'wx' });
const graph = new Map();
const hook = registerHooks({
  resolve(specifier, context, next) {
    if (specifier.startsWith('node:')) return next(specifier, context);
    if (!specifier.startsWith('.') && !specifier.startsWith('file:')) throw Error('Foreign import held: ' + specifier);
    const target = path.resolve(fileURLToPath(new URL(specifier, context.parentURL)));
    if (target !== validatorPath && (!target.startsWith(root + path.sep) || target.split(path.sep).includes('node_modules'))) throw Error('Outside owned graph: ' + target);
    return next(specifier, context);
  },
  load(url, context, next) {
    if (url.startsWith('node:')) return next(url, context);
    const target = path.resolve(fileURLToPath(url));
    if (target === validatorPath) assert.equal(sha(readFileSync(target)), sha(generated['packages/contracts/generated/validators.mjs']));
    else {
      if (!target.startsWith(root + path.sep)) throw Error('Outside owned load: ' + target);
      graph.set(path.relative(root, target).replaceAll('\\', '/'), sha(readFileSync(target)));
    }
    return next(url, context);
  },
});
const sha = value => createHash('sha256').update(value).digest('hex');
after(() => {
  hook.deregister(); unlinkSync(validatorPath); rmdirSync(temp);
  if (process.env.CRYSTAL_NATIVE_PLANNER_EVIDENCE === '1') console.log('NATIVE_PLANNER_GRAPH ' + JSON.stringify({
    validatorSHA256: sha(generated['packages/contracts/generated/validators.mjs']), files: Object.fromEntries([...graph].sort(([a], [b]) => a.localeCompare(b))),
  }));
});
const local = file => import(pathToFileURL(path.join(root, file)).href);
const validators = await import(pathToFileURL(validatorPath).href);
const contracts = { validateComposition: validators.validateComposition, validateProvenance: validators.validateProvenance,
  elements: JSON.parse(readFileSync(path.join(root, 'packages/contracts/schemas/v1/Element.schema.json'), 'utf8')).enum };
const [{ planRoutes }, { buildProducerIndex }, { RationalArithmetic }, { evaluateMaterialFlow }, fixtures] = await Promise.all([
  local('packages/planner/src/search.ts'), local('packages/planner/src/index.ts'),
  local('packages/core/src/rational.ts'), local('packages/core/src/material-flow.ts'), local('tests/planner/fixtures.ts'),
]);

test('finite alternatives independently forward-validate with genuine native contracts', async () => {
  const catalogue = fixtures.alternatives(), context = fixtures.context(catalogue), createArithmetic = () => new RationalArithmetic();
  const index = buildProducerIndex(catalogue, contracts, createArithmetic, context);
  let tick = 0;
  const out = (await planRoutes(index, fixtures.request(), { context, createArithmetic, digest: async value => sha(value),
    now: () => tick++, yieldControl: async () => {} })).outcomes[0];
  assert.deepEqual(out.routes.map(route => [...route.producerIds]).sort(), [['from-f'], ['from-g']]);
  assert.equal(out.exploration, 'exhausted_within_scope');
  for (const route of out.routes) {
    const forward = evaluateMaterialFlow(route.scenario, contracts, createArithmetic(), context);
    assert.equal(forward.checks.balance.status, 'pass'); assert.equal(forward.checks.inventory.status, 'pass');
  }
});

test('rejected producers cannot introduce or overwrite indexed material states', async () => {
  const catalogue = fixtures.alternatives(), rejected = catalogue.producers[1];
  catalogue.scope.allowedProducerIds = ['from-f']; catalogue.scope.allowedPurchaseIds = ['offer:0'];
  rejected.recipe.states.find(state => state.speciesId === fixtures.t.speciesId).evidence.status = 'assumption';
  const context = fixtures.context(catalogue), createArithmetic = () => new RationalArithmetic();
  const index = buildProducerIndex(catalogue, contracts, createArithmetic, context);
  assert.ok(index.diagnostics.some(d => d.code === 'PRODUCER_DISALLOWED' && d.recordId === 'from-g'));
  assert.ok(!index.states.some(state => state.species.speciesId === fixtures.g.speciesId));
  const target = index.states.find(state => state.species.speciesId === fixtures.t.speciesId);
  assert.equal(target.state.id, 'from-f:out:0'); assert.equal(target.state.evidence.status, 'supported-model');
  assert.deepEqual(index.producersFor(target.key).map(p => p.id), ['from-f']);
  let tick = 0;
  const services = { context, createArithmetic, digest: async value => sha(value), now: () => tick++, yieldControl: async () => {} };
  const result = await planRoutes(index, { ...fixtures.request(), targets: [{ id: 'target:g', spec: fixtures.spec(fixtures.g) }] }, services);
  assert.equal(result.outcomes[0].state, 'no_route_in_scope');
  assert.ok(result.outcomes[0].reasons.some(reason => reason.code === 'NO_MATCHING_STATE_IN_SCOPE'));
  const independent = structuredClone(catalogue); independent.scope.allowedPurchaseIds.push('offer:1');
  const withPurchase = buildProducerIndex(independent, contracts, createArithmetic, context);
  const g = withPurchase.states.find(state => state.species.speciesId === fixtures.g.speciesId);
  assert.ok(g); assert.deepEqual(withPurchase.purchasesFor(g.key).map(p => p.id), ['offer:1']);
  assert.equal(withPurchase.producersFor(g.key).length, 0);
  const inventoryResult = await planRoutes(index, { ...fixtures.request(), unknownPolicy: 'keep',
    targets: [{ id: 'target:g', spec: fixtures.spec(fixtures.g) }],
    inventory: [fixtures.lot(fixtures.g, '2', 'stock', 'owned:g')] }, services);
  const conditional = inventoryResult.outcomes[0].conditionalRoutes[0];
  assert.ok(conditional); assert.deepEqual(conditional.producerIds, []);
  assert.equal(conditional.forward.targets[0].allocated.value, '1');
});

test('route limit retains earlier discarded frontier and distinguishes exhausted search', async () => {
  const run = async (catalogue, limits) => {
    const context = fixtures.context(catalogue), createArithmetic = () => new RationalArithmetic();
    const index = buildProducerIndex(catalogue, contracts, createArithmetic, context);
    const request = fixtures.request(); Object.assign(request.limits, limits);
    let tick = 0;
    return (await planRoutes(index, request, { context, createArithmetic, digest: async value => sha(value),
      now: () => tick++, yieldControl: async () => {} })).outcomes[0];
  };
  const truncated = await run(fixtures.alternatives(), { maxFrontier: 1, maxRoutes: 1 });
  assert.equal(truncated.routes.length, 1);
  assert.ok(truncated.reasons.some(reason => reason.code === 'FRONTIER_LIMIT'));
  assert.equal(truncated.exploration, 'truncated'); assert.equal(truncated.stop, 'FRONTIER_LIMIT');
  const all = fixtures.alternatives(); all.scope.allowedProducerIds = ['from-f'];
  const exhausted = await run(all, { maxFrontier: 8, maxRoutes: 1 });
  assert.equal(exhausted.routes.length, 1);
  assert.equal(exhausted.exploration, 'exhausted_within_scope'); assert.equal(exhausted.stop, 'EXHAUSTED');
  const limited = await run(fixtures.alternatives(), { maxFrontier: 8, maxRoutes: 1 });
  assert.equal(limited.routes.length, 1);
  assert.equal(limited.exploration, 'truncated'); assert.equal(limited.stop, 'ROUTE_LIMIT');
  if (process.env.CRYSTAL_NATIVE_PLANNER_EVIDENCE === '1') console.log('NATIVE_FRONTIER_EVIDENCE ' + JSON.stringify({
    truncated: { state: truncated.state, exploration: truncated.exploration, stop: truncated.stop, reasons: truncated.reasons },
    exhausted: { state: exhausted.state, exploration: exhausted.exploration, stop: exhausted.stop },
    limited: { state: limited.state, exploration: limited.exploration, stop: limited.stop },
  }));
});

test('a depth-limited target remains partial alongside an independently found target', async () => {
  const catalogue = fixtures.diamond(), context = fixtures.context(catalogue), createArithmetic = () => new RationalArithmetic();
  const index = buildProducerIndex(catalogue, contracts, createArithmetic, context);
  const request = fixtures.request();
  request.targets = [{ id: 'target:easy', spec: fixtures.spec(fixtures.intermediate) }, { id: 'target:deep', spec: fixtures.spec(fixtures.t) }];
  request.limits.maxDepth = 1;
  let tick = 0;
  const result = await planRoutes(index, request, { context, createArithmetic, digest: async value => sha(value),
    now: () => tick++, yieldControl: async () => {} });
  assert.equal(result.outcomes[0].state, 'found');
  assert.equal(result.outcomes[1].state, 'limited');
  assert.equal(result.outcomes[1].exploration, 'truncated');
  assert.equal(result.outcomes[1].stop, 'DEPTH_LIMIT');
  if (process.env.CRYSTAL_NATIVE_PLANNER_EVIDENCE === '1') console.log('NATIVE_TARGET_EVIDENCE ' + JSON.stringify(
    result.outcomes.map(({ targetId, state, exploration, stop }) => ({ targetId, state, exploration, stop }))));
});
