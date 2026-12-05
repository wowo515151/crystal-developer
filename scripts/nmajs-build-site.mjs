// Assemble a private browser-test root from first-party UI and already approved pins.
// Nothing in node_modules or the staged upstream runtime is evaluated by this script.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, lstatSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertHostedEnvironment } from './acquisition.mjs';

const site = path.resolve('dist/nmajs-runtime');
const source = path.resolve('solver-pipeline/nmajs-runtime/site');
const viewer = path.resolve('node_modules/3dmol/build/3Dmol-min.js');
const VIEWER_FILE_LIMIT = 8 * 1024 * 1024;
const VIEWER_INTEGRITY = 'sha512-GP7Q9w3zLe+MQh9M5uHWGpz8sTp23g9G0f+bCMGCchzy5/4TgjRMY7du+XWYYSNzu9YCJ1jUFJZYIM6ja0/c0Q==';

function verifyHosted() {
  assertHostedEnvironment(process.env);
  assert.equal(process.env.HOSTED_EXECUTION_AUTHORIZED, 'true');
  assert.equal(process.env.GITHUB_REPOSITORY, 'wowo515151/crystal-developer');
  assert.equal(process.env.GITHUB_EVENT_NAME, 'workflow_dispatch');
  assert.equal(process.env.GITHUB_REF, 'refs/heads/main');
  assert.equal(process.env.GITHUB_WORKFLOW_REF, 'wowo515151/crystal-developer/.github/workflows/nmajs-runtime-pilot.yml@refs/heads/main');
  assert.equal(process.env.EXPECTED_SOURCE_COMMIT, process.env.GITHUB_SHA);
}

function ordinaryFile(filename) {
  const stat = lstatSync(filename);
  assert.ok(stat.isFile() && !stat.isSymbolicLink() && stat.nlink === 1);
}

async function main() {
  verifyHosted();
  assert.ok(lstatSync(site).isDirectory() && !lstatSync(site).isSymbolicLink(), 'runtime stager must create site root first');
  assert.ok(lstatSync(source).isDirectory() && !lstatSync(source).isSymbolicLink());
  const manifest = JSON.parse(readFileSync(path.join(site, 'runtime-stage.json'), 'utf8'));
  assert.equal(manifest.schema, 'crystaldeveloper.nmajs-runtime-stage.v1');
  assert.equal(manifest.sourceCommit, process.env.GITHUB_SHA);
  const pkg = JSON.parse(readFileSync(path.resolve('node_modules/3dmol/package.json'), 'utf8'));
  assert.equal(pkg.name, '3dmol');
  assert.equal(pkg.version, '3.0.0', 'viewer version must match the existing committed lock');
  const lock = JSON.parse(readFileSync(path.resolve('package-lock.json'), 'utf8'));
  const lockEntry = lock.packages?.['node_modules/3dmol'];
  assert.equal(lockEntry?.version, '3.0.0');
  assert.equal(lockEntry?.integrity, VIEWER_INTEGRITY, 'viewer must match the existing committed lock integrity');
  ordinaryFile(viewer);
  const viewerBytes = readFileSync(viewer);
  assert.ok(viewerBytes.length > 0 && viewerBytes.length <= VIEWER_FILE_LIMIT, 'named viewer file exceeds its bounded copy limit');
  for (const name of ['index.html', 'pilot.css', 'pilot.mjs', 'nmajs-worker.js', 'engine-contract.mjs', 'owned-timeout.mjs']) {
    const from = path.join(source, name);
    ordinaryFile(from);
    cpSync(from, path.join(site, name), { errorOnExist: true, force: false });
  }
  const viewerDir = path.join(site, 'vendor');
  assert.ok(!existsSync(viewerDir), 'refusing to overwrite staged viewer directory');
  mkdirSync(viewerDir);
  cpSync(viewer, path.join(viewerDir, '3Dmol-min.js'), { errorOnExist: true, force: false });
  const viewerStage = {
    schema: 'crystaldeveloper.nmajs-viewer-stage.v1',
    package: pkg.name,
    version: pkg.version,
    packageLockIntegrity: lockEntry.integrity,
    file: 'vendor/3Dmol-min.js',
    bytes: viewerBytes.length,
    sha256: createHash('sha256').update(viewerBytes).digest('hex'),
    maxBytes: VIEWER_FILE_LIMIT,
  };
  writeFileSync(path.join(site, 'viewer-stage.json'), JSON.stringify(viewerStage, null, 2) + '\n', { flag: 'wx' });
  console.log(JSON.stringify({ state: 'private-nmajs-site-assembled', sourceCommit: process.env.GITHUB_SHA, viewer: 'existing lock pin 3dmol@3.0.0', viewerBytes: viewerBytes.length, runtimeFiles: manifest.assets.length }));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => { console.error(error); process.exitCode = 1; });
}
