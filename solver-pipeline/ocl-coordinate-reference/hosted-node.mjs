import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { stageSolverPackages } from '../../scripts/stage-solver-packages.mjs';

// This is a trusted Node host for the maintained worker, not a browser or Worker implementation.
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const json = file => JSON.parse(readFileSync(file, 'utf8'));
const source = process.cwd();
const profile = json('solver-pipeline/ocl-coordinate-reference/hosted-node-profile.json');
const expectedFiles = [
  'scripts/stage-solver-packages.mjs', 'scripts/acquisition.mjs', 'scripts/bootstrap-policy.mjs',
  'scripts/build-diagnostic.mjs', 'solver-pipeline/packages.json',
  'solver-pipeline/ocl-coordinate-reference/worker.mjs', 'solver-pipeline/ocl-coordinate-reference/protocol.json',
];
assert.equal(process.env.GITHUB_ACTIONS, 'true');
assert.equal(process.env.RUNNER_ENVIRONMENT, 'github-hosted');
assert.equal(process.env.RUNNER_OS, 'Linux');
assert.equal(process.env.GITHUB_REPOSITORY, 'wowo515151/crystal-developer');
assert.equal(process.env.GITHUB_EVENT_NAME, 'workflow_dispatch');
assert.equal(process.env.GITHUB_REF, 'refs/heads/main');
assert.equal(process.env.GITHUB_WORKFLOW_REF, 'wowo515151/crystal-developer/.github/workflows/hosted-ocl-coordinate.yml@refs/heads/main');
assert.equal(process.env.GITHUB_RUN_ATTEMPT, '1');
assert.equal(process.version, 'v24.22.3');
assert.match(process.env.EXPECTED_SHA || '', /^[0-9a-f]{40}$/u);
assert.equal(process.env.GITHUB_SHA, process.env.EXPECTED_SHA);
assert.match(process.env.PROBE_ID || '', /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u);
assert.equal(execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(), process.env.EXPECTED_SHA);
assert.equal(profile.version, 1);
assert.deepEqual(profile.files.map(file => file.path), expectedFiles);
for (const file of profile.files) {
  assert.equal(hash(readFileSync(file.path)), file.sha256, `source hash: ${file.path}`);
  assert.match(file.gitBlob, /^[0-9a-f]{40}$/u);
  assert.equal(execFileSync('git', ['rev-parse', `HEAD:${file.path}`], { encoding: 'utf8' }).trim(), file.gitBlob);
}
const specification = json('solver-pipeline/packages.json').packages.find(item => item.name === 'openchemlib');
assert.equal(specification.version, '9.26.0');
assert.equal(specification.license, 'BSD-3-Clause');
assert.equal(specification.url, 'https://registry.npmjs.org/openchemlib/-/openchemlib-9.26.0.tgz');
assert.equal(specification.integrity, 'sha512-pbB641c9ykhZC8eRjqQzaaYhMOWiyp2RTsZo/fvgw7fie6fvMkgzsSvK+6/ERSOTZzyZ4X8ukhJG/MxI7aGFMA==');
assert.deepEqual(specification.members, {
  'package/dist/openchemlib.js': 'openchemlib.js',
  'package/dist/resources.json': 'resources.json',
  'package/LICENSE': 'openchemlib-LICENSE.txt',
});
const protocol = json('solver-pipeline/ocl-coordinate-reference/protocol.json');
assert.deepEqual(protocol.sampling.stepsAngstrom, [1e-5, 2e-5]);
assert.deepEqual(protocol.fixedCases.map(item => item.id), ['water-reference-a', 'water-reference-b']);
assert.equal(protocol.predeclaredChecks.coordinateReadbackToleranceAngstrom, 1e-12);
assert.equal(protocol.predeclaredChecks.maximumGradientComponentDifferenceBetweenSteps, 1e-4);
assert.equal(protocol.predeclaredChecks.maximumRigidTranslationOrRotationEnergyDifference, 1e-8);
assert.equal(protocol.predeclaredChecks.minimumAbsoluteEnergyDifferenceBetweenCases, 1e-4);

let phase = 'stage';
try {
  const root = mkdtempSync(path.join(process.env.RUNNER_TEMP, 'ocl-fixed-'));
  const worker = 'solver-pipeline/ocl-coordinate-reference/worker.mjs';
  mkdirSync(path.join(root, path.dirname(worker)), { recursive: true });
  copyFileSync(path.join(source, worker), path.join(root, worker));
  writeFileSync(path.join(root, 'package.json'), '{"type":"module"}\n');
  writeFileSync(path.join(root, 'ocl-manifest.json'), JSON.stringify({ schema: 1, packages: [specification] }));
  process.chdir(root);
  const staged = await stageSolverPackages(root, 'ocl-manifest.json');
  assert.equal(staged.packages.length, 1);
  const asset = staged.packages[0];
  assert.equal(asset.integrity, specification.integrity);
  for (const file of asset.files) {
    const bytes = readFileSync(path.join(root, file.publishedPath));
    assert.equal(bytes.length, file.bytes);
    assert.equal(hash(bytes), file.sha256);
  }
  phase = 'worker';
  const resourceURL = pathToFileURL(path.join(root, 'assets/solvers/resources.json')).href;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async url => {
    assert.equal(String(url), resourceURL, 'only the staged resource is available');
    return new Response(readFileSync(path.join(root, 'assets/solvers/resources.json')));
  };
  let handler, reply;
  globalThis.self = globalThis;
  globalThis.addEventListener = (type, callback) => {
    assert.equal(type, 'message');
    assert.equal(handler, undefined);
    handler = callback;
  };
  globalThis.postMessage = message => { assert.equal(reply, undefined); reply = message; };
  await import(pathToFileURL(path.join(root, worker)).href);
  assert.equal(typeof handler, 'function');
  await handler({ data: { type: 'run-fixed-probe' } });
  globalThis.fetch = originalFetch;
  assert.equal(reply?.ok, true, `worker: ${reply?.error || 'no-response'}`);
  const result = reply.result;
  assert.equal(result.engine.version, specification.version);
  assert.equal(result.cases.length, 2);
  assert.deepEqual(result.cases.map(item => item.id), protocol.fixedCases.map(item => item.id));
  assert.equal(result.checks.allPredeclaredChecksPass, true);
  console.log('HOSTED_OCL_RESULT=' + JSON.stringify({ schema: 1, state: 'passed', sourceCommit: process.env.GITHUB_SHA,
    runId: process.env.GITHUB_RUN_ID, probeId: process.env.PROBE_ID, node: process.version,
    host: 'trusted-node-message-and-local-resource-adapter', asset, result }));
} catch (error) {
  console.log('HOSTED_OCL_RESULT=' + JSON.stringify({ schema: 1, state: 'failed', phase,
    sourceCommit: process.env.GITHUB_SHA, runId: process.env.GITHUB_RUN_ID, probeId: process.env.PROBE_ID,
    error: error instanceof Error ? String(error.message).slice(0, 160) : 'unknown' }));
  process.exitCode = 1;
}
