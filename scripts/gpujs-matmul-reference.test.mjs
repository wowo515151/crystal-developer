import assert from 'node:assert/strict';
import { checkGpuJsMatmulReference } from '../dataviewer/solvers/adapters/gpujs-matmul-host.mjs';

// First-party reference checks only. This test does not load a GPU runtime.
const a = [[1.5,-2,3],[4,0.25,-1],[-2,5,0.5]];
const b = [[2,1,-1],[0,4,2],[3,-2,1]];
const expected = [[12,-12.5,-2.5],[5,7,-4.5],[-2.5,17,12.5]];
assert.equal(checkGpuJsMatmulReference(a,b,expected), 0);
const altered = expected.map(row => row.slice()); altered[0][0] += 0.01;
assert.throws(() => checkGpuJsMatmulReference(a,b,altered), /GPUJS_REFERENCE/);
assert.throws(() => checkGpuJsMatmulReference(a,b,[[NaN]]));
assert.throws(() => checkGpuJsMatmulReference([[1]],[[1]],[[1]]), /GPUJS_REFERENCE/);
const near = expected.map(row => row.slice()); near[0][0] += 1e-6;
assert.ok(checkGpuJsMatmulReference(a,b,near) > 0);
