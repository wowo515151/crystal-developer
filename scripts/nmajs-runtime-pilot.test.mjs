import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { bindNmaModules } from '../solver-pipeline/nmajs-runtime/site/engine-contract.mjs';
import { createOwnedTimeout } from '../solver-pipeline/nmajs-runtime/site/owned-timeout.mjs';

const text = path => readFileSync(new URL(path, import.meta.url), 'utf8');
const workflow = text('../.github/workflows/nmajs-runtime-pilot.yml');
const pins = JSON.parse(text('../solver-pipeline/nmajs-runtime/pinned-assets.json'));
const fixtures = JSON.parse(text('../solver-pipeline/nmajs-runtime/analytic-fixtures.json'));
const index = text('../solver-pipeline/nmajs-runtime/site/index.html');
const worker = text('../solver-pipeline/nmajs-runtime/site/nmajs-worker.js');
const ui = text('../solver-pipeline/nmajs-runtime/site/pilot.mjs');
const stager = text('./nmajs-stage-runtime.mjs');
const runner = text('./nmajs-runtime-pilot.mjs');
const builder = text('./nmajs-build-site.mjs');
const packageLock = JSON.parse(text('../package-lock.json'));

test('hosted-only workflow pins the default-branch Chrome execution path and evidence allowlist', () => {
  assert.match(workflow, /workflow_dispatch/u);
  assert.match(workflow, /github\.event\.repository\.default_branch/u);
  assert.match(workflow, /vars\.HOSTED_EXECUTION_AUTHORIZED == 'true'/u);
  assert.match(workflow, /runs-on: ubuntu-24\.04/u);
  assert.match(workflow, /npm ci --ignore-scripts/u);
  assert.match(workflow, /BROWSER_CHANNEL: chrome/u);
  assert.match(workflow, /install --with-deps chrome/u);
  assert.match(workflow, /actions\/checkout@[a-f0-9]{40}/u);
  assert.match(workflow, /actions\/setup-node@[a-f0-9]{40}/u);
  assert.match(workflow, /actions\/upload-artifact@[a-f0-9]{40}/u);
  assert.match(workflow, /dataviewer-evidence\/nmajs-runtime\.json/u);
  assert.match(workflow, /dataviewer-evidence\/nmajs-runtime\.png/u);
  assert.doesNotMatch(workflow, /push:|pull_request:|schedule:|deploy-pages|gh-pages/u);
});

test('exact upstream assets are bounded and the WASM worker uses the pinned initialization path', () => {
  assert.equal(pins.repository, 'JoaoRodrigues/nmaJS');
  assert.equal(pins.commit, 'cb63218e4b611aec61b421d31e6eb1828567b382');
  assert.equal(pins.tree, 'aa92c20b65ce049e71edea1e73e81b92d4c1ba2e');
  assert.equal(pins.assets.length, 6);
  assert.equal(pins.assets.find(item => item.path === 'src/diag.wasm').bytes, 235_297);
  assert.match(stager, /HOSTED_EXECUTION_AUTHORIZED/u);
  assert.match(stager, /assertHostedEnvironment/u);
  assert.match(stager, /GITHUB_EVENT_NAME/u);
  assert.match(stager, /GITHUB_WORKFLOW_REF/u);
  assert.match(stager, /raw\.githubusercontent\.com/u);
  assert.match(stager, /gitBlobSha1/u);
  assert.match(stager, /MAX_ASSET_BYTES = 250_000/u);
  assert.match(runner, /MAX_VIEWER_BYTES = 8 \* 1024 \* 1024/u);
  assert.match(runner, /relative === 'vendor\/3Dmol-min\.js' \? MAX_VIEWER_BYTES/u);
  assert.match(runner, /viewerManifest\.sha256/u);
  assert.match(builder, /VIEWER_FILE_LIMIT = 8 \* 1024 \* 1024/u);
  assert.equal(packageLock.packages['node_modules/3dmol'].version, '3.0.0');
  assert.equal(packageLock.packages['node_modules/3dmol'].integrity, 'sha512-GP7Q9w3zLe+MQh9M5uHWGpz8sTp23g9G0f+bCMGCchzy5/4TgjRMY7du+XWYYSNzu9YCJ1jUFJZYIM6ja0/c0Q==');
  assert.match(worker, /globalThis\.Module =/u);
  assert.match(worker, /locateFile\(file\)/u);
  assert.match(worker, /runtime\/src\/diag\.wasm/u);
  assert.match(worker, /onRuntimeInitialized/u);
  assert.match(worker, /importScripts\('\.\/runtime\/src\/diag\.js'\)/u);
  assert.match(worker, /await import\('\.\/runtime\/js\/geometry\.js'\)/u);
  assert.match(worker, /await import\('\.\/runtime\/js\/nma\.js'\)/u);
  assert.match(worker, /engine = bindNmaModules\(geometry, nma\)/u);
  assert.match(ui, /catch \{\s*throw new Error\('Input must be a JSON object\.'\);\s*\}/u);
  assert.match(runner, /failureSubcheck: null/u);
  assert.match(runner, /evidence\.failureSubcheck = subcheck/u);
  assert.match(runner, /malformed-json-status/u);
  assert.match(runner, /malformed-json-state/u);
  assert.match(runner, /viewer-canvas-bounds/u);
  assert.match(runner, /canvas\.right <= rect\.viewer\.right \+ 1/u);
  assert.match(text('../solver-pipeline/nmajs-runtime/site/pilot.css'), /#viewer\s*\{[^}]*position:\s*relative[^}]*box-sizing:\s*border-box[^}]*overflow:\s*hidden/u);
});

test('synthetic upstream module surfaces bind geometry and nma exports separately', () => {
  const calls = [];
  const geometry = {
    buildKirchhoff(coords, cutoff) { calls.push(['geometry', coords.length, cutoff]); return [2, new Float32Array([1, -1, -1, 1])]; },
  };
  const nma = {
    diagonalize(matrix, dimension, modes) { calls.push(['nma', matrix.length, dimension, modes]); return [new Float32Array([2]), [Math.SQRT1_2, -Math.SQRT1_2]]; },
  };
  assert.equal(Object.hasOwn(nma, 'buildKirchhoff'), false, 'nma.js does not re-export geometry.js functions');
  const engine = bindNmaModules(geometry, nma);
  const [dimension, matrix] = engine.buildKirchhoff(new Float32Array([0, 0, 0, 1, 0, 0]), 1.1);
  const [eigenvalues, vectors] = engine.diagonalize(matrix, dimension, 1);
  assert.deepEqual(calls, [['geometry', 6, 1.1], ['nma', 4, 2, 1]]);
  assert.deepEqual(Array.from(eigenvalues), [2]);
  assert.deepEqual(vectors, [Math.SQRT1_2, -Math.SQRT1_2]);
  assert.throws(() => bindNmaModules({}, nma), /does not export buildKirchhoff/u);
  assert.throws(() => bindNmaModules(geometry, {}), /does not export diagonalize/u);
});

test('generation-owned timeout fires once and ignores stale callback ownership', () => {
  let next = 0;
  const scheduled = new Map();
  const canceled = [];
  const timeout = createOwnedTimeout((callback, delay) => {
    const id = ++next;
    scheduled.set(id, { callback, delay });
    return id;
  }, id => canceled.push(id));
  const calls = [];
  timeout.start(4, owner => calls.push(owner));
  assert.equal(scheduled.get(1).delay, 30_000);
  assert.equal(timeout.owner(), 4);
  const stale = scheduled.get(1).callback;
  assert.equal(timeout.clear(4), true);
  stale();
  assert.deepEqual(calls, []);
  timeout.start(5, owner => calls.push(owner));
  assert.equal(timeout.clear(4), false, 'a stale generation cannot clear the current run');
  assert.equal(timeout.owner(), 5);
  scheduled.get(2).callback();
  assert.deepEqual(calls, [5]);
  assert.equal(timeout.owner(), null);
  assert.deepEqual(canceled, [1]);
});

test('analytic fixture geometry defines the independent path and triangle graph oracles', () => {
  assert.equal(fixtures.cases.length, 2);
  for (const fixture of fixtures.cases) {
    const n = fixture.coordinatesAngstrom.length;
    const matrix = Array.from({ length: n }, () => Array(n).fill(0));
    const contacts = [];
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
      const distance = Math.hypot(...fixture.coordinatesAngstrom[i].map((v, axis) => v - fixture.coordinatesAngstrom[j][axis]));
      if (distance <= fixtures.cutoffAngstrom) {
        matrix[i][j] = matrix[j][i] = -1;
        matrix[i][i]++; matrix[j][j]++;
        contacts.push([i, j]);
      }
    }
    assert.deepEqual(matrix, fixture.kirchhoffMatrix);
    assert.deepEqual(contacts, fixture.contacts);
  }
  assert.deepEqual(fixtures.cases[0].positiveEigenvalues, [1, 3]);
  assert.deepEqual(fixtures.cases[1].positiveEigenvalues, [3, 3]);
  assert.ok(fixtures.cases.every(fixture => fixture.pseudoinverseDiagonal.every(Number.isFinite)));
});

test('UI labels its coarse scalar scope and reports actual engine eigenvectors and fluctuations', () => {
  assert.match(index, /script-src 'self' 'wasm-unsafe-eval'/u);
  assert.match(index, /worker-src 'self'/u);
  assert.doesNotMatch(index, /'unsafe-inline'|'unsafe-eval'|http-equiv="refresh"/u);
  assert.match(index, /Coarse-grained Cα network normal modes/u);
  assert.match(index, /do not define unique 3D displacement directions/u);
  assert.match(ui, /new Worker\('\.\/nmajs-worker\.js'\)/u);
  assert.match(ui, /worker\?\.terminate\(\)/u);
  assert.match(ui, /workerTimeout\.start\(thisGeneration/u);
  assert.match(ui, /Calculation exceeded the 30 second limit/u);
  assert.match(ui, /setRunning\(false\);\s+status\.textContent = error/u);
  assert.match(ui, /workerTimeout\.clear\(\)/u);
  assert.match(worker, /relativeMeanSquareFluctuations/u);
  assert.match(worker, /eigenvectors: Array\.from\(eigenvectors\)/u);
  assert.match(runner, /eigenvector residual/u);
  assert.match(runner, /pseudoinverseDiagonal/u);
  assert.match(runner, /humanScriptParity/u);
});

test('new first-party pilot modules parse without invoking any staged runtime', () => {
  const files = [
    'nmajs-stage-runtime.mjs', 'nmajs-build-site.mjs', 'nmajs-runtime-pilot.mjs',
    'nmajs-runtime-pilot.test.mjs', '../solver-pipeline/nmajs-runtime/site/pilot.mjs',
    '../solver-pipeline/nmajs-runtime/site/nmajs-worker.js', '../solver-pipeline/nmajs-runtime/site/engine-contract.mjs',
    '../solver-pipeline/nmajs-runtime/site/owned-timeout.mjs',
  ];
  for (const filename of files) {
    const result = spawnSync(process.execPath, ['--check', fileURLToPath(new URL(filename, import.meta.url))], { encoding: 'utf8' });
    assert.equal(result.status, 0, `${filename}: ${result.stderr}`);
  }
});
