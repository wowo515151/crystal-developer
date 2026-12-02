import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('data acquisition refuses workstation execution before network or output writes', () => {
  const report = path.join(root, 'electronic-evidence/report.json');
  const before = existsSync(report) ? readFileSync(report) : null;
  const env = { ...process.env };
  for (const key of ['GITHUB_ACTIONS','RUNNER_ENVIRONMENT','RUNNER_OS','HOSTED_EXECUTION_AUTHORIZED']) delete env[key];
  const result = spawnSync('python', ['-I','-B',path.join(root,'electronic-pipeline/acquire.py')], {cwd:root,env,encoding:'utf8',timeout:5000});
  assert.equal(result.status, 2);
  assert.match(result.stderr, /Refused before network/u);
  assert.deepEqual(existsSync(report) ? readFileSync(report) : null, before, 'an unauthorized run must not create or overwrite acquisition output');
});

test('active Pages release acquires data without installing or invoking quantum solvers', () => {
  const workflow = readFileSync(path.join(root,'.github/workflows/dataviewer-pages.yml'),'utf8');
  assert.match(workflow, /electronic-pipeline\/acquire\.py/u);
  assert.doesNotMatch(workflow, /orbital-pipeline\/(?:prepare|generate)\.py|\.orbital-python|\bpip\s+install/u);
  const acquisition = readFileSync(path.join(root,'electronic-pipeline/acquire.py'),'utf8');
  assert.doesNotMatch(acquisition, /^\s*(?:import|from)\s+(?:pyscf|numpy|scipy|subprocess)\b/mu);
});
