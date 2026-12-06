import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import pin from '../solver-pipeline/sci-form-eht-private/source-pin.json' with { type: 'json' };
import oracle from '../solver-pipeline/sci-form-eht-private/h2-reference.json' with { type: 'json' };
import { assertHostedTrialIdentity, assertStageReceiptIdentity, EXPECTED_UPSTREAM_COMMIT } from './sci-form-eht-private-guards.mjs';
import { compareReference, normalizeResult, parseRequest, REFERENCE_CASES, requestAt, TOLERANCE } from '../solver-pipeline/sci-form-eht-private/site/result-contract.mjs';

const stage = readFileSync(new URL('./stage-sci-form-eht-private.py', import.meta.url), 'utf8');
const workflow = readFileSync(new URL('../.github/workflows/sci-form-eht-private-trial.yml', import.meta.url), 'utf8');
const trial = readFileSync(new URL('./sci-form-eht-private-trial.mjs', import.meta.url), 'utf8');
const worker = readFileSync(new URL('../solver-pipeline/sci-form-eht-private/site/eht-worker.mjs', import.meta.url), 'utf8');
const css = readFileSync(new URL('../solver-pipeline/sci-form-eht-private/site/trial.css', import.meta.url), 'utf8');

const goodIdentity = {
  GITHUB_ACTIONS: 'true', RUNNER_ENVIRONMENT: 'github-hosted', RUNNER_OS: 'Linux',
  GITHUB_EVENT_NAME: 'workflow_dispatch', GITHUB_REPOSITORY: 'wowo515151/crystal-developer',
  GITHUB_REF: 'refs/heads/main', DEFAULT_BRANCH: 'main',
  GITHUB_WORKFLOW_REF: 'wowo515151/crystal-developer/.github/workflows/sci-form-eht-private-trial.yml@refs/heads/main',
  HOSTED_EXECUTION_AUTHORIZED: 'true', GITHUB_SHA: 'a'.repeat(40), EXPECTED_SOURCE_COMMIT: 'a'.repeat(40),
  EXPECTED_UPSTREAM_COMMIT, GITHUB_RUN_ID: '47647499999', GITHUB_RUN_ATTEMPT: '1', BROWSER_CHANNEL: 'chrome',
};

test('exact sci-form pins and independent H2 cases are predeclared', () => {
  assert.equal(pin.npm.integrity, 'sha512-rZat/UoEPY8ft6UtnnJ4Y7CxtAgCnDzMSaKTB3IBpBuaNwV1Whu47IXFHHi/LtFMDjbGf9nBedPQRLXbwmQiOA==');
  assert.equal(pin.commit, EXPECTED_UPSTREAM_COMMIT);
  assert.equal(pin.tree, '16697a21f3939afdc9ea395139d3fc3c328c0772');
  assert.equal(pin.npm.runtimeFiles.length, 4);
  assert.equal(oracle.engineOutputsUsed, false);
  assert.deepEqual(REFERENCE_CASES.map(({ energiesEV, gapEV }) => ({ energiesEV: [...energiesEV], gapEV })), oracle.cases.map(({ energiesEV, gapEV }) => ({ energiesEV, gapEV })));
  assert.deepEqual(TOLERANCE, oracle.tolerances);
});

test('hosted pilot requires exact manual workflow/source and rejects widened identity', () => {
  assert.equal(assertHostedTrialIdentity(goodIdentity), true);
  for (const [key, value] of Object.entries({
    RUNNER_ENVIRONMENT: 'self-hosted', GITHUB_EVENT_NAME: 'push', GITHUB_REPOSITORY: 'elsewhere/repo',
    GITHUB_REF: 'refs/heads/topic', GITHUB_WORKFLOW_REF: 'other.yml@refs/heads/main',
    HOSTED_EXECUTION_AUTHORIZED: 'false', GITHUB_SHA: 'b'.repeat(40), EXPECTED_UPSTREAM_COMMIT: 'c'.repeat(40),
    GITHUB_RUN_ID: '../bad', GITHUB_RUN_ATTEMPT: '0;false', BROWSER_CHANNEL: 'chromium',
  })) assert.throws(() => assertHostedTrialIdentity({ ...goodIdentity, [key]: value }));
});

test('stage receipt is bound to this project commit and workflow attempt', () => {
  const receipt = { repository: goodIdentity.GITHUB_REPOSITORY, projectCommit: goodIdentity.GITHUB_SHA, runId: goodIdentity.GITHUB_RUN_ID, runAttempt: goodIdentity.GITHUB_RUN_ATTEMPT };
  assert.equal(assertStageReceiptIdentity(receipt, goodIdentity), true);
  for (const [key, value] of Object.entries({ repository: 'other/repo', projectCommit: 'b'.repeat(40), runId: '47647500000', runAttempt: '2' })) {
    assert.throws(() => assertStageReceiptIdentity({ ...receipt, [key]: value }, goodIdentity));
  }
  assert.throws(() => assertStageReceiptIdentity({ ...receipt, unrelated: 'extra' }, goodIdentity));
});

test('input contract accepts only bounded horizontal numeric H2 and predeclared K values', () => {
  assert.deepEqual(parseRequest(requestAt(0.735, 1.75)), {
    elementsJson: '[1,1]', coordsFlatJson: '[0,0,0,0.735,0,0]', coordinates: [0, 0, 0, 0.735, 0, 0], distanceAngstrom: 0.735, k: 1.75, api: 'eht_calculate',
  });
  for (const bad of [
    { ...requestAt(0.735), elementsJson: '["H","H"]' },
    { ...requestAt(0.735), coordsFlatJson: '[0,0,0,0.7,0.1,0]' },
    { ...requestAt(0.735), coordsFlatJson: '[0,0,0,0.7,0,0,1]' },
    { ...requestAt(0.735), coordsFlatJson: '[0,0,0,NaN,0,0]' },
    { ...requestAt(0.735), k: 1.5 },
    { ...requestAt(0.735), api: 'compute_dft' },
    { ...requestAt(0.735), extra: true },
  ]) assert.throws(() => parseRequest(bad));
});

test('engine-shaped JSON is normalized and compared only against the fixed EHT oracle', () => {
  const output = JSON.stringify({ energies: [-17.580175452989646, 4.526852875693782], gap: 22.107028328683427, homo_energy: -17.580175452989646, lumo_energy: 4.526852875693782, n_electrons: 2 });
  const value = normalizeResult(output, requestAt(0.735, 1.75));
  assert.equal(compareReference(value, REFERENCE_CASES[0]).pass, true);
  assert.throws(() => normalizeResult(JSON.stringify({ total_energy: -1.1 }), requestAt(0.735)));
  assert.throws(() => normalizeResult('{bad', requestAt(0.735)));
});

test('workflow and runner stay hosted-only, hook-free, same-origin and metadata-only', () => {
  assert.match(workflow, /workflow_dispatch:/u);
  assert.match(workflow, /runs-on: ubuntu-24\.04/u);
  assert.match(workflow, /npm ci --ignore-scripts/u);
  assert.match(workflow, /persist-credentials: false/u);
  assert.match(workflow, /HOSTED_EXECUTION_AUTHORIZED/u);
  assert.match(workflow, /GITHUB_WORKFLOW_REF/u);
  assert.match(workflow, /\.json[\s\S]*\.png/u);
  assert.match(stage, /NoRedirect/u);
  assert.match(stage, /npm_sri_mismatch/u);
  assert.match(stage, /sourceExecutionDuringStaging": False/u);
  assert.match(stage, /subprocess\.run\([\s\S]{0,200}rev-parse/u);
  assert.ok(stage.indexOf('hosted_identity_rejected') < stage.indexOf('subprocess.run('));
  assert.match(trial, /worker-src 'self'/u);
  assert.match(trial, /assertStageReceiptIdentity\(stageMeta\.project, process\.env\)/u);
  assert.match(css, /#viewer\s*\{\s*position:\s*relative/u);
  assert.match(trial, /externalRequestCount/u);
  assert.match(trial, /cspViolations/u);
  assert.match(worker, /await initialize\(\)/u);
  assert.match(worker, /eht_calculate|solve_eht/u);
});
