import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { checkFixedOrbitalRetrieval } from './check-workbench-fixed-asset-retrieval.mjs';

const read = p => readFileSync(new URL(p, import.meta.url), 'utf8');
const builder = read('./build-owned-workbench.mjs');
const workflow = read('../.github/workflows/retained-plane-workbench.yml');
test('fixed orbital inputs are explicitly retrieved', () => {
  assert.equal(checkFixedOrbitalRetrieval(builder, workflow).fixedOrbitalInputs, 2);
});
test('an omitted fixed asset is detected without running the builder', () => {
  const path = checkFixedOrbitalRetrieval(builder, workflow).paths[1];
  assert.throws(() => checkFixedOrbitalRetrieval(builder, workflow.replace("'/" + path + "'", "'/omitted'")), /Missing fixed sparse input/);
});
test('unrecognized builder or workflow forms require review', () => {
  assert.throws(() => checkFixedOrbitalRetrieval(builder.replace('const orbitalRoot', 'const changedRoot'), workflow), /Unsupported/);
  assert.throws(() => checkFixedOrbitalRetrieval(builder, workflow.replace('paths=(', 'other=(')), /Unsupported/);
});
