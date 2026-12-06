import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { assertHostedTrialIdentity, EXPECTED_PROJECT_REPOSITORY, EXPECTED_UPSTREAM_COMMIT } from './webgpu-q-runtime-guards.mjs';
import { ANGSTROM_TO_BOHR, ELECTRONIC_ENERGY_PROVENANCE, expectedNuclearRepulsionEh, normalizeHFResult } from '../solver-pipeline/webgpu-q-runtime/site/result-contract.mjs';
import { requestAtDistance, parseRequest } from '../solver-pipeline/webgpu-q-runtime/site/input.mjs';

const trialSource = readFileSync(new URL('./webgpu-q-runtime-trial.mjs', import.meta.url), 'utf8');
const pageSource = readFileSync(new URL('../solver-pipeline/webgpu-q-runtime/site/index.html', import.meta.url), 'utf8');

const identity = {
  GITHUB_ACTIONS: 'true',
  RUNNER_ENVIRONMENT: 'github-hosted',
  GITHUB_EVENT_NAME: 'workflow_dispatch',
  GITHUB_REPOSITORY: EXPECTED_PROJECT_REPOSITORY,
  GITHUB_REF: 'refs/heads/main',
  DEFAULT_BRANCH: 'main',
  HOSTED_EXECUTION_AUTHORIZED: 'true',
  GITHUB_SHA: '1'.repeat(40),
  EXPECTED_SOURCE_COMMIT: '1'.repeat(40),
  EXPECTED_UPSTREAM_COMMIT,
  BROWSER_CHANNEL: 'chrome'
};

assert.equal(assertHostedTrialIdentity(identity), true);
for (const [key, value] of Object.entries({
  RUNNER_ENVIRONMENT: 'self-hosted',
  GITHUB_EVENT_NAME: 'push',
  GITHUB_REPOSITORY: 'elsewhere/project',
  GITHUB_REF: 'refs/heads/topic',
  HOSTED_EXECUTION_AUTHORIZED: 'false',
  GITHUB_SHA: '2'.repeat(40),
  EXPECTED_UPSTREAM_COMMIT: '2'.repeat(40),
  BROWSER_CHANNEL: 'chromium'
})) {
  assert.throws(() => assertHostedTrialIdentity({ ...identity, [key]: value }));
}

assert.equal(ANGSTROM_TO_BOHR, 1 / 0.529177210903);
assert.ok(Math.abs(expectedNuclearRepulsionEh(0.735) - 0.71996899442585027) < 1e-15);
const normalized = normalizeHFResult({ energy: -1.0, electronicEnergy: -1.72, converged: true, iter: 5 }, 0.72);
assert.equal(normalized.energyEhTotal, -1.0);
assert.equal(normalized.electronicEnergyEh, -1.72);
assert.equal(normalized.electronicEnergyProvenance, ELECTRONIC_ENERGY_PROVENANCE);
assert.equal(normalized.iterations, 5);
assert.equal(normalized.converged, true);

for (const distance of [0.735, 0.8]) {
  const parsed = parseRequest(requestAtDistance(distance));
  assert.ok(Math.abs(parsed.distanceAngstrom - distance) < 1e-12);
  assert.deepEqual(parsed.atoms.map(atom => atom.pos), [[-distance / 2, 0, 0], [distance / 2, 0, 0]]);
}
assert.match(trialSource, /failurePhase,/u);
assert.match(trialSource, /checkCode,/u);
assert.match(trialSource, /viewerLayout: lastViewerLayout/u);
assert.match(trialSource, /cspViolations = await page\.evaluate/u);
assert.match(trialSource, /h2-0735-failure\.png/u);
assert.match(trialSource, /image\.length <= 8 \* 1024 \* 1024/u);
assert.match(pageSource, /#viewer \{[^}]*border: 0; outline: 1px solid/u, 'viewer decoration must not enlarge the measured border box');
process.stdout.write('webgpu-q first-party identity/unit/result fixtures passed\n');
