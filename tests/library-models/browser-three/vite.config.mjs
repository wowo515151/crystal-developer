import assert from 'node:assert/strict';
import { realpathSync } from 'node:fs';
import path from 'node:path';

const workspace = realpathSync(process.cwd());
const runnerTemp = realpathSync(process.env.RUNNER_TEMP ?? '');
const dependencyDirectory = realpathSync(process.env.MODEL_LIBRARY_DEPENDENCY_DIRECTORY ?? '');
assert.ok(dependencyDirectory.startsWith(runnerTemp + path.sep), 'candidate dependencies must stay in RUNNER_TEMP');
const root = path.join(workspace, 'tests/library-models/browser-three');
const output = path.join(path.dirname(dependencyDirectory), 'dist-model-library-browser');
assert.ok(output.startsWith(runnerTemp + path.sep));

export default {
  root,
  base: '/crystal-developer/',
  resolve: {
    alias: [
      { find: /^ml-random-forest$/, replacement: path.join(dependencyDirectory, 'ml-random-forest') },
      { find: /^ml-regression-multivariate-linear$/, replacement: path.join(dependencyDirectory, 'ml-regression-multivariate-linear') }
    ]
  },
  build: {
    outDir: output,
    emptyOutDir: true,
    target: 'es2022'
  }
};
