import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');
const stage = read('../scripts/qft-numeric-trial-stage.py');
const runner = read('../scripts/qft-numeric-trial.mjs');
const page = read('../scripts/qft-numeric-trial-page/index.html');
const app = read('../scripts/qft-numeric-trial-page/trial.mjs');
const worker = read('../scripts/qft-numeric-trial-page/qft-worker.js');
const workflow = read('../.github/workflows/qft-numeric-trial.yml');
const rootLock = JSON.parse(read('../package-lock.json'));

test('trial keeps source retrieval pinned and hosted-only', () => {
  assert.match(stage, /def hosted_gate\(\)/u);
  assert.match(stage, /GITHUB_WORKFLOW_REF.*qft-numeric-trial\.yml/u);
  assert.match(stage, /verified_blob\(inspector, indexed/u);
  assert.match(stage, /CORE_ALLOWLIST/u);
  assert.match(stage, /self\.App = self\.App \|\| \{\};\\nimportScripts\(/u);
  assert.match(stage, /LICENSE_SHA256/u);
  assert.doesNotMatch(stage, /subprocess|\beval\s*\(/u);
});

test('page and worker accept only bounded structured neutral H2 input', () => {
  for (const source of [app, worker]) {
    assert.match(source, /xyzText/u);
    assert.match(source, /STO-3G/u);
    assert.match(source, /multiplicity !== 1/u);
    assert.match(source, /distance < 0\.5 \|\| distance > 1\.5/u);
    assert.doesNotMatch(source, /\beval\s*\(|new Function|import\s*\(/u);
  }
  assert.match(worker, /App\?\.engine/u);
  assert.match(worker, /engine\.compute\(request\.xyzText, request\.charge, request\.multiplicity, request\.basis/u);
  assert.match(app, /const workerRequest = \{ xyzText: request\.xyzText, charge: request\.charge, multiplicity: request\.multiplicity, basis: request\.basis \}/u);
  assert.match(app, /message\.message/u);
  assert.match(app, /message\.phase/u);
  assert.match(app, /worker-start-or-runtime/u);
  assert.match(page, /script-src 'self' 'wasm-unsafe-eval'/u);
  assert.doesNotMatch(page, /script-src[^;]*'unsafe-eval'/u);
  assert.doesNotMatch(page, /script-src[^;]*'unsafe-inline'/u);
  assert.doesNotMatch(page, /<script[^>]*>\s*[^<]/u);
});

test('numeric evidence is bounded and artifacts exclude acquired scripts', () => {
  assert.match(runner, /MAX_JSON = 48 \* 1024/u);
  assert.match(runner, /MAX_PNG = 8 \* 1024 \* 1024/u);
  assert.match(runner, /Number\.isFinite\(item\.value\)/u);
  assert.match(runner, /completed-needs-result-field-review/u);
  assert.match(workflow, /GH_API_TOKEN: \$\{\{ github\.token \}\}/u);
  assert.equal(rootLock.packages['node_modules/3dmol'].version, '3.0.0');
  assert.equal(rootLock.packages['node_modules/3dmol'].integrity, 'sha512-GP7Q9w3zLe+MQh9M5uHWGpz8sTp23g9G0f+bCMGCchzy5/4TgjRMY7du+XWYYSNzu9YCJ1jUFJZYIM6ja0/c0Q==');
  assert.match(runner, /'build', '3Dmol-min\.js'/u);
  assert.match(runner, /'LICENSE'/u);
  assert.match(runner, /safeFile\(relative\)/u);
  assert.match(read('../scripts/qft-numeric-trial-page/index.html'), /src="\.\/assets\/dataviewer-3dmol\.js"/u);
  assert.match(workflow, /contents: read/u);
  assert.match(workflow, /\.runtime\/qft-numeric-trial\/evidence\/qft-numeric-trial\.json/u);
  assert.match(workflow, /\.runtime\/qft-numeric-trial\/evidence\/qft-h2-sto3g\.png/u);
  assert.doesNotMatch(workflow, /qft\/\*\*|\.source\/scripts\/qft-numeric-trial-page|LICENSE/u);
});

test('workflow is manually gated, lock-pinned and uses existing Chrome', () => {
  assert.match(workflow, /workflow_dispatch/u);
  assert.match(workflow, /github\.repository == 'wowo515151\/crystal-developer'/u);
  assert.match(workflow, /github\.ref == format\('refs\/heads\/\{0\}', github\.event\.repository\.default_branch\)/u);
  assert.match(workflow, /HOSTED_EXECUTION_AUTHORIZED/u);
  assert.match(workflow, /actions\/checkout@[a-f0-9]{40}/u);
  assert.match(workflow, /actions\/setup-node@[a-f0-9]{40}/u);
  assert.match(workflow, /npm ci --ignore-scripts/u);
  assert.match(workflow, /NPM_CONFIG_REGISTRY: https:\/\/registry\.npmjs\.org\//u);
  assert.match(workflow, /tests\/qft-numeric-trial-integration\.test\.mjs/u);
  assert.match(workflow, /BROWSER_CHANNEL: chrome/u);
  assert.match(workflow, /install --with-deps chrome/u);
  assert.match(workflow, /actions\/upload-artifact@[a-f0-9]{40}/u);
  assert.doesNotMatch(workflow, /unsafe-eval|unsafe-inline|--disable-web-security|push:|pull_request:|schedule:/u);
});
