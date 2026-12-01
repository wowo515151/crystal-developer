import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { withReviewedModelLibraries } from '../../library-pipeline/probe-model-libraries.mjs';

const synthetic = Array.from({ length: 32 }, (_, i) => {
  const x = Array(26).fill(0);
  x[i % 26] = 1;
  x[(i + 3) % 26] = (i % 5) / 4;
  return x;
});
const target = synthetic.map((x, i) => 3 * x[0] - 2 * x[1] + Math.floor(i / 4));
const sourceFiles = ['library-pipeline/formation-policy.json', 'library-pipeline/formation-training.mjs',
  'tests/library-models/formation-option-contract.mjs', 'tests/library-models/formation-mock.test.mjs',
  '.github/workflows/formation-option-contract.yml', 'docs/n-chalcogen-formation-library.md'];
const sourceHashes = Object.fromEntries(sourceFiles.map(file => [file,
  createHash('sha256').update(readFileSync(file)).digest('hex')]));

function maxTreeDepth(value) {
  const branchDepth = (node, depth = 0) => {
    if (!node || typeof node !== 'object' || Array.isArray(node)) return depth;
    const children = [node.left, node.right].filter(child => child && typeof child === 'object');
    return children.length === 2 ? Math.max(depth + 1, ...children.map(child => branchDepth(child, depth + 1))) : depth;
  };
  const scan = node => {
    if (!node || typeof node !== 'object') return 0;
    const own = !Array.isArray(node) && node.left && node.right ? branchDepth(node) : 0;
    return Math.max(own, ...Object.values(node).map(scan), 0);
  };
  return scan(value);
}
function exactContains(value, needle) {
  if (JSON.stringify(value) === JSON.stringify(needle)) return true;
  if (Array.isArray(value)) return value.some(item => exactContains(item, needle));
  if (value && typeof value === 'object') return Object.values(value).some(item => exactContains(item, needle));
  return false;
}
function valuesForKey(value, key, found = []) {
  if (Array.isArray(value)) for (const item of value) valuesForKey(item, key, found);
  else if (value && typeof value === 'object') for (const [name, item] of Object.entries(value)) {
    if (name === key) found.push(item);
    valuesForKey(item, key, found);
  }
  return found;
}

await withReviewedModelLibraries(async context => {
  const requireFromLock = createRequire(path.join(context.dependencyDirectory, 'package.json'));
  const { RandomForestRegression } = requireFromLock('ml-random-forest');
  const MLR = requireFromLock('ml-regression-multivariate-linear');
  assert.equal(typeof RandomForestRegression, 'function');
  assert.equal(typeof MLR, 'function');

  const linear = new MLR(synthetic.slice(0, 12), target.slice(0, 12).map(value => [value]), { intercept: true, statistics: false });
  for (const row of synthetic.slice(12, 16)) {
    const prediction = linear.predict(row);
    assert.ok(Array.isArray(prediction) && prediction.length === 1 && Number.isFinite(prediction[0]));
  }
  assert.equal(typeof linear.toJSON, 'function', 'MLR must expose a data-only serialization API');
  const linearText = JSON.stringify(linear.toJSON());
  assert.ok(linearText.length <= 1024 * 1024);
  const linearJSON = JSON.parse(linearText);
  const linearSerialization = { bytes: Buffer.byteLength(linearText),
    exactTrainingFeatureMatrixRetained: exactContains(linearJSON, synthetic.slice(0, 12)),
    exactTrainingTargetMatrixRetained: exactContains(linearJSON, target.slice(0, 12).map(value => [value])) };

  const depths = [];
  for (const nEstimators of [64, 128]) for (const maxDepth of [4, 8]) {
    const options = { seed: 3, maxFeatures: 26, replacement: false, nEstimators,
      treeOptions: { maxDepth, minNumSamples: 2 } };
    const model = new RandomForestRegression(options);
    model.train(synthetic, target);
    const json = model.toJSON();
    const text = JSON.stringify(json);
    assert.ok(text.length <= 1024 * 1024);
    const serialized = JSON.parse(text);
    assert.ok(valuesForKey(serialized, 'maxFeatures').includes(26), 'integer maxFeatures=26 must be retained in serialized options');
    const depth = maxTreeDepth(serialized);
    assert.ok(depth > 0, 'serialized tree structure must be recognizable');
    assert.ok(depth <= maxDepth, `treeOptions.maxDepth=${maxDepth} must bound serialized depth`);
    const preds = model.predict(synthetic.slice(0, 4));
    assert.ok(Array.isArray(preds) && preds.length === 4 && preds.every(Number.isFinite));
    depths.push({ maxDepth, nEstimators, observedMaxTreeDepth: depth, bytes: Buffer.byteLength(text),
      exactTrainingFeatureMatrixRetained: exactContains(serialized, synthetic),
      exactTrainingTargetVectorRetained: exactContains(serialized, target) });
  }

  const constrained = new RandomForestRegression({ seed: 3, maxFeatures: 26, replacement: false, nEstimators: 64,
    treeOptions: { maxDepth: 8, minNumSamples: synthetic.length + 1 } });
  constrained.train(synthetic, target);
  assert.ok(maxTreeDepth(JSON.parse(JSON.stringify(constrained.toJSON()))) === 0,
    'treeOptions.minNumSamples above the synthetic row count must prevent splitting');
  const report = { schema: 1, kind: 'synthetic-formation-tree-option-contract',
    state: 'passed', data: 'invented-only', featureCount: 26, rows: synthetic.length,
    options: { seed: 3, maxFeatures: 26, replacement: false, nEstimators: [64, 128], treeOptions: { maxDepth: [4, 8], minNumSamples: 2 } },
    identity: { sourceRepository: process.env.GITHUB_REPOSITORY ?? null, sourceCommit: process.env.GITHUB_SHA ?? null,
      sourceRef: process.env.GITHUB_REF ?? null, workflowRunId: process.env.GITHUB_RUN_ID ?? null,
      workflowRunAttempt: process.env.GITHUB_RUN_ATTEMPT ?? null },
    sourceHashes, linearSerialization, serialization: depths,
    limitations: ['Synthetic software API check only; no real target values, training, accuracy, qualification or admission.'] };
  mkdirSync('formation-option-contract', { recursive: true });
  writeFileSync('formation-option-contract/report.json', JSON.stringify(report, null, 2) + '\n', { flag: 'w' });
  process.stdout.write(JSON.stringify(report));
});
