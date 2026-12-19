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
  if (process.env.CRYSTAL_NATIVE_PROCESS_EVIDENCE === '1') console.log('NATIVE_PROCESS_GRAPH ' + JSON.stringify(Object.fromEntries([...graph].sort(([a], [b]) => a.localeCompare(b)))));
});
const local = file => import(pathToFileURL(path.join(root, file)).href);
const [{ assessRecipeProduct }, { validateReaction }, { RationalArithmetic }, { ownedReactionContracts }, fixtures] = await Promise.all([
  local('packages/core/src/process.ts'), local('packages/core/src/reaction.ts'), local('packages/core/src/rational.ts'),
  local('packages/projects/src/owned-project-contracts.ts'), local('tests/process/fixtures.ts'),
]);
const contracts = { ...ownedReactionContracts, validateReaction: value => validateReaction(value, ownedReactionContracts, new RationalArithmetic()) };
const assess = (recipe, spec) => assessRecipeProduct(recipe, spec, recipe.outputs[0], fixtures.processContext(), contracts);
function crystalConversion() {
  const recipe = fixtures.processRecipe(), spec = fixtures.productSpec();
  recipe.states[0].form = fixtures.known('single-crystal');
  recipe.states[2].form = fixtures.known('single-crystal');
  spec.form = fixtures.known('single-crystal');
  return { recipe, spec };
}

test('a different crystal species cannot confer growth evidence on conversion', () => {
  const { recipe, spec } = crystalConversion(), result = assess(recipe, spec);
  assert.equal(result.checks.reaction.status, 'pass');
  assert.equal(result.checks.form.status, 'fail');
  assert.ok(result.checks.form.reasons.some(reason => reason.code === 'GROWTH_STEP_MISSING'));
  assert.equal(recipe.states[0].form.value, 'single-crystal');
});

test('cutting preserves only an identified same-species same-phase crystal', () => {
  const { recipe, spec } = crystalConversion(), step = recipe.steps[0];
  recipe.states[2].speciesId = recipe.states[0].speciesId;
  recipe.states[2].identity = fixtures.clone(recipe.states[0].identity);
  spec.target = { compositionId: 'composition:fixture:hydrogen', phaseId: 'phase:hydrogen', phaseMatchPolicy: 'exact' };
  recipe.inputs = ['state:hydrogen']; step.inputs = [step.inputs[0]]; step.operation = 'cutting'; delete step.reactionId;
  assert.equal(assess(recipe, spec).checks.form.status, 'pass');
  recipe.states[2].identity.value.phaseId = 'phase:other'; spec.target.phaseId = 'phase:other';
  const changed = assess(recipe, spec);
  assert.equal(changed.checks.form.status, 'fail');
  assert.ok(changed.checks.form.reasons.some(reason => reason.code === 'GROWTH_STEP_MISSING'));
  recipe.states[0].identity = fixtures.unknown;
  assert.equal(assess(recipe, spec).checks.form.status, 'unknown');
  recipe.states[0].identity = fixtures.known({ compositionId: 'composition:fixture:hydrogen' });
  recipe.states[2].identity = fixtures.known({ compositionId: 'composition:fixture:hydrogen' });
  assert.equal(assess(recipe, spec).checks.form.status, 'unknown', 'Two absent phases are not an exact match');
  recipe.states[2].identity = fixtures.known({ compositionId: 'composition:fixture:hydrogen', phaseId: 'phase:hydrogen' });
  recipe.states[0].identity = fixtures.clone(recipe.states[2].identity);
  recipe.states[0].evidence = fixtures.unknown;
  assert.equal(assess(recipe, spec).checks.form.status, 'unknown', 'Unverified source identity cannot preserve crystal form');
  recipe.states[0].evidence = fixtures.clone(fixtures.processEvidence);
  delete recipe.states[0].speciesId;
  assert.equal(assess(recipe, spec).checks.form.status, 'unknown', 'Missing species identity cannot preserve crystal form');
});

test('explicit growth remains conditional on declared compatibility', () => {
  const { recipe, spec } = crystalConversion(); recipe.steps[0].operation = 'growth';
  assert.equal(assess(recipe, spec).checks.form.status, 'pass');
  recipe.steps[0].compatibility.status = 'assumed'; recipe.steps[0].compatibility.evidence.status = 'assumption';
  const result = assess(recipe, spec);
  assert.equal(result.checks.form.status, 'unknown');
  assert.ok(result.checks.form.reasons.some(reason => reason.code === 'GROWTH_COMPATIBILITY_UNKNOWN'));
  if (process.env.CRYSTAL_NATIVE_PROCESS_EVIDENCE === '1') console.log('NATIVE_CRYSTAL_EVIDENCE ' + JSON.stringify({
    assumedGrowth: result.checks.form, limitations: result.limitations,
  }));
});
