import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import path from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(fileURLToPath(new URL('../', import.meta.url)));
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const graph = new Map();
const owned = relative => /^(packages\/|tests\/models\/|tests\/models-rbf\/)/.test(relative)
  || relative === 'apps/web/src/tutorial.ts';
const hook = registerHooks({
  resolve(specifier, context, next) {
    if (specifier.startsWith('node:')) return next(specifier, context);
    if (!specifier.startsWith('.') && !specifier.startsWith('file:')) throw Error('Foreign import held: ' + specifier);
    const url = new URL(specifier, context.parentURL);
    const target = path.resolve(fileURLToPath(url));
    const relative = path.relative(root, target).replaceAll('\\', '/');
    if (!owned(relative) || relative.split('/').includes('node_modules'))
      throw Error('Outside owned graph: ' + relative);
    return next(specifier, context);
  },
  load(url, context, next) {
    if (url.startsWith('node:')) return next(url, context);
    const target = path.resolve(fileURLToPath(url));
    const relative = path.relative(root, target).replaceAll('\\', '/');
    if (!owned(relative)) throw Error('Outside owned load: ' + relative);
    graph.set(relative, sha(readFileSync(target)));
    return next(url, context);
  },
});
after(() => {
  hook.deregister();
  if (process.env.CRYSTAL_NATIVE_RBF_EVIDENCE === '1')
    console.log('NATIVE_RBF_ACCUMULATION_GRAPH ' + JSON.stringify(Object.fromEntries([...graph].sort(([a], [b]) => a.localeCompare(b)))));
});
const local = file => import(pathToFileURL(path.join(root, file)).href);
const hash = async text => sha(text);

// Integer multiples of 2^-1074 represent each finite binary64 value exactly.
// This oracle sums the already-rounded products, not the real-valued Gaussian.
function binary64Units(value) {
  assert.ok(Number.isFinite(value));
  const bytes = new DataView(new ArrayBuffer(8)); bytes.setFloat64(0, value);
  const bits = bytes.getBigUint64(0), exponent = Number((bits >> 52n) & 2047n);
  const fraction = bits & ((1n << 52n) - 1n);
  const magnitude = exponent === 0 ? fraction : ((1n << 52n) | fraction) << BigInt(exponent - 1);
  return bits >> 63n ? -magnitude : magnitude;
}
function exactTerms(model, basis) {
  return [model.affine.intercept, ...basis.map((v, i) => model.affine.weights[i] * ((v - model.affine.means[i]) / model.affine.scales[i]))]
    .reduce((sum, term) => sum + binary64Units(term), 0n);
}

test('cancellation retains small finite binary64 terms in raw and standardized evaluation', async () => {
  const [{ evaluateRbf, evaluateStandardizedRbf }, { numericalModel }] = await Promise.all([
    local('packages/models/src/rbf.ts'), local('tests/models-rbf/fixtures.ts'),
  ]);
  const m = numericalModel();
  m.kernel.centres = [[0, 0], [1e-20, 0], [2e-20, 0]];
  m.training.requestedLandmarks = 3;
  m.affine = { means: [0, 0, 0], scales: [1, 1, 1], weights: [1e100, 1, -1e100], intercept: 1 };
  for (const weights of [[1e100, 1, -1e100], [-1e100, 1e100, 1], [1, -1e100, 1e100]]) {
    m.affine.weights = weights;
    for (const result of [evaluateRbf(m, [2, 300]), evaluateStandardizedRbf(m, [0, 0])]) {
      assert.equal(result.status, 'evaluated');
      assert.deepEqual(result.basis, [1, 1, 1]);
      assert.equal(binary64Units(result.value), exactTerms(m, result.basis));
      assert.equal(result.value, 2);
      assert.equal(result.scientificAdmission, false); assert.equal(result.nativeAdmission, false);
    }
  }
});

test('native synthetic authority preserves the corrected rounded-product sum and output binding', async () => {
  const [{ nativeFixture }, { prepareHypotheticalFeatures, featuresData }, { evaluateStandardizedRbf },
    { evaluateModel }, { candidate }, { ownedCatalogueContracts }, { RationalArithmetic }] = await Promise.all([
    local('tests/models-rbf/fixtures.ts'), local('packages/models/src/features.ts'), local('packages/models/src/rbf.ts'),
    local('packages/models/src/coefficients.ts'), local('tests/models/fixtures.ts'),
    local('packages/projects/src/owned-project-contracts.ts'), local('packages/core/src/rational.ts'),
  ]);
  const f = await nativeFixture(hash, 1, (_manifest, c) => {
    c.model.kernel.centres = [[0, 0], [1e-20, 0]];
    c.model.affine = { means: [0, 0], scales: [1, 1], weights: [1e100, -1e100], intercept: 10 };
  });
  const model = await f.admit(), table = await f.authority.admitTable(f.tableText);
  const vector = await prepareHypotheticalFeatures(model, candidate(), {
    contracts: ownedCatalogueContracts, arithmetic: new RationalArithmetic(),
  }, table);
  assert.equal(vector.status, 'prepared');
  const numerical = evaluateStandardizedRbf(f.coefficients.model, featuresData(model, vector).values);
  assert.equal(numerical.status, 'evaluated');
  assert.equal(numerical.basis[0], numerical.basis[1]);
  assert.equal(binary64Units(numerical.value), exactTerms(f.coefficients.model, numerical.basis));
  const [result] = await evaluateModel(model, [vector]);
  assert.equal(result.status, 'predicted'); assert.equal(result.scope, 'synthetic-fixture');
  assert.equal(result.outputs[0].value, 10);
  assert.equal(result.deployment.sourceModelSHA256, f.coefficients.sourceModelSHA256);
});

test('existing numerical and native RBF pure checks retain their established contracts', async () => {
  const [{ runRbfChecks }, { runNativeRbfPureChecks }] = await Promise.all([
    local('tests/models/rbf.test.ts'), local('tests/models-rbf/deployment.test.ts'),
  ]);
  const names = [];
  const observe = async (name, work) => { await work(); names.push(name); };
  await runRbfChecks(observe);
  await runNativeRbfPureChecks(hash, observe);
  assert.ok(names.length >= 20);
  console.log('RBF_EXISTING_PURE_GROUPS ' + names.length);
});
