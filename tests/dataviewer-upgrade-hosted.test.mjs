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

test('published molecular verification is read-only and bound to the current deployed source', () => {
  const workflow = readFileSync(path.join(root, '.github/workflows/dataviewer-molecular-levels-verification.yml'), 'utf8');
  assert.match(workflow, /EXPECTED_SOURCE_COMMIT: 5259c30292c9a0a45b7bebff4ff3e5d33b4bd1e8/u);
  assert.match(workflow, /PAGES_URL: https:\/\/wowo515151\.github\.io\/crystal-developer\//u);
  assert.match(workflow, /Verify molecular electronic source cases in the exact published UI/u);
  assert.match(workflow, /permissions:\s+contents: read/u);
  assert.doesNotMatch(workflow, /deploy-pages|pages: write|id-token: write/u);
  assert.match(workflow, /dataviewer-published-molecular-levels-evidence/u);
  assert.match(workflow, /dataviewer-published-molecular-levels-images/u);
  assert.match(workflow, /Optional comma-separated labels from the verified finite matrix \(empty runs all 12\)/u);
  assert.match(workflow, /MOLECULAR_CASES: \$\{\{ inputs\.cases \}\}/u);
});

test('candidate reset smoke is hosted-only and overlays only the published viewer stylesheet', () => {
  const verifier = path.join(root, 'scripts/check-molecular-level-reset-candidate.mjs');
  const env = { ...process.env };
  delete env.GITHUB_ACTIONS;
  delete env.RUNNER_ENVIRONMENT;
  delete env.RUNNER_OS;
  const guard = spawnSync(process.execPath, [verifier], { cwd: root, env, encoding: 'utf8', timeout: 5_000 });
  assert.equal(guard.status, 1);
  assert.match(guard.stderr, /dependency execution is restricted to GitHub Actions/u);
  assert.doesNotMatch(guard.stderr, /ERR_MODULE_NOT_FOUND.*playwright/u);
  const source = readFileSync(verifier, 'utf8');
  const workflow = readFileSync(path.join(root, '.github/workflows/dataviewer-molecular-reset-candidate.yml'), 'utf8');
  assert.match(source, /EXPECTED_BASELINE_COMMIT/u);
  assert.match(source, /requestUrl\.origin === candidateCssUrl\.origin\s+&& requestUrl\.pathname === candidateCssUrl\.pathname/u);
  assert.match(source, /route\.fulfill\(\{ path: candidateCssPath/u);
  assert.match(source, /C8H10N4O2/u);
  assert.match(source, /centerTargetsButton/u);
  assert.match(source, /molecularClippedLevels === 0/u);
  assert.match(workflow, /EXPECTED_BASELINE_COMMIT: a42ef2177952483fb363ad111420347b67bf3539/u);
  assert.match(workflow, /permissions:\s+contents: read/u);
  assert.doesNotMatch(workflow, /deploy-pages|pages: write/u);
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
  assert.doesNotMatch(verifier, /state\.electronic\.sourceKpointCount/u,
    'k-point count belongs to rendered molecularPlot metrics, not the base record state');
  assert.doesNotMatch(verifier, /initialElectronicState\.molecularPlot/u,
    'mode-switch rendering is verified through visible plot pixels rather than a stale cached testing hook');
  assert.match(verifier, /exported\.electronic\.sourceKpointCount/u);
  assert.match(verifier, /waitForFunction\(\(\) => Boolean\(window\.__dataViewer\?\.getState\(\)\)[\s\S]*?selectOption\('electronic'\);\s*await page\.locator\('#source-list \[data-source-id="nomad-molecular-levels"\]'\)\.waitFor/u,
    'recovery reload must select the Electronic data type before waiting for its source control');
  assert.match(verifier, /retryAfterPresent/u);
  assert.match(verifier, /centerTargetsButton/u);
  assert.match(verifier, /level-window-min.*value === ''/u);
  assert.match(verifier, /requestedCaseLabels/u);
  assert.match(verifier, /channelPointCounts/u);
  assert.match(verifier, /molecular-levels-plot-caffeine-reset\.png/u);
  assert.match(style, /\.electronic-actions\{display:grid;grid-template-columns:auto minmax\(0,1fr\)/u);
  assert.ok(style.lastIndexOf('.electronic-actions{display:grid;') > style.lastIndexOf('.electronic-actions{display:flex;'),
    'molecular control grid must follow the legacy flex layout');
  assert.ok(style.lastIndexOf('@media(max-width:720px){.electronic-actions{grid-template-columns')
    > style.lastIndexOf('@media(max-width:720px){.workspace{display:flex'),
  'mobile molecular control grid must follow the legacy mobile flex layout');
  assert.match(workflow, /dataviewer-evidence\/molecular-levels-images\/\*\.png/u);
});
