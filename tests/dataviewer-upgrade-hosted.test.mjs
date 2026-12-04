import assert from 'node:assert/strict';
import path from 'node:path';
import { readFileSync } from 'node:fs';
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

test('molecular verifier opens the app path, selects source cards directly, and retains its bounded PNGs', () => {
  const verifier = readFileSync(path.join(root, 'scripts/check-nomad-molecular-levels.mjs'), 'utf8');
  const workflow = readFileSync(path.join(root, '.github/workflows/dataviewer-pages.yml'), 'utf8');
  const style = readFileSync(path.join(root, 'dataviewer/style.css'), 'utf8');
  assert.match(verifier, /new URL\('dataviewer\/', target\)/u);
  assert.match(verifier, /selectOption\('electronic'\);\s*await page\.locator\('#source-list \[data-source-id="nomad-molecular-levels"\]'\)\.waitFor/u);
  assert.match(verifier, /\.result-card\[data-source-id="nomad-molecular-levels"\]/u);
  assert.match(verifier, /cases\.length, 12/u);
  assert.match(verifier, /formulaSearchIds\.includes\(item\.entryId\)/u);
  assert.match(verifier, /visibleDetailFormula.*detail-formula/u);
  assert.match(verifier, /retryAfterPresent/u);
  assert.match(verifier, /centerTargetsButton/u);
  assert.match(verifier, /level-window-min.*value === ''/u);
  assert.match(verifier, /molecular-levels-plot-caffeine-reset\.png/u);
  assert.match(style, /\.electronic-actions\{display:grid;grid-template-columns:auto minmax\(0,1fr\)/u);
  assert.match(workflow, /dataviewer-evidence\/molecular-levels-images\/\*\.png/u);
});
