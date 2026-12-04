import assert from 'node:assert/strict';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('orbital browser verifier blocks before importing browser dependencies off-host', () => {
  const verifier = path.join(root, 'scripts/check-dataviewer-upgrade.mjs');
  const env = { ...process.env };
  delete env.GITHUB_ACTIONS;
  delete env.RUNNER_ENVIRONMENT;
  delete env.RUNNER_OS;
  const result = spawnSync(process.execPath, [verifier], { cwd: root, env, encoding: 'utf8', timeout: 5_000 });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /dependency execution is restricted to GitHub Actions/u);
  assert.doesNotMatch(result.stderr, /ERR_MODULE_NOT_FOUND.*playwright/u);
});

test('molecular-level browser verifier blocks before importing browser dependencies off-host', () => {
  const verifier = path.join(root, 'scripts/check-nomad-molecular-levels.mjs');
  const env = { ...process.env };
  delete env.GITHUB_ACTIONS;
  delete env.RUNNER_ENVIRONMENT;
  delete env.RUNNER_OS;
  const result = spawnSync(process.execPath, [verifier], { cwd: root, env, encoding: 'utf8', timeout: 5_000 });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /dependency execution is restricted to GitHub Actions/u);
  assert.doesNotMatch(result.stderr, /ERR_MODULE_NOT_FOUND.*playwright/u);
});
