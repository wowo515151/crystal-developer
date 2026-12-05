import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const workflow = readFileSync(new URL('../.github/workflows/solver-browser-pilot.yml', import.meta.url), 'utf8');
const pagesWorkflow = readFileSync(new URL('../.github/workflows/dataviewer-pages.yml', import.meta.url), 'utf8');
const checker = readFileSync(new URL('../scripts/check-browser-solvers.mjs', import.meta.url), 'utf8');
const builder = readFileSync(new URL('../scripts/build-solver-browser-pilot.mjs', import.meta.url), 'utf8');
const siteBuilder = readFileSync(new URL('../scripts/build-dataviewer-site.mjs', import.meta.url), 'utf8');

test('solver pilot is manual, default-branch-only, hosted-authorized and read-only', () => {
  assert.match(workflow, /workflow_dispatch:/u);
  assert.match(workflow, /github\.ref == format\('refs\/heads\/\{0\}', github\.event\.repository\.default_branch\)/u);
  assert.match(workflow, /vars\.HOSTED_EXECUTION_AUTHORIZED == 'true'/u);
  assert.match(workflow, /runs-on: ubuntu-24\.04/u);
  assert.match(workflow, /contents: read/u);
  assert.doesNotMatch(workflow, /contents: write|pages: write|id-token: write|self-hosted|pull_request_target|workflow_run|deploy-pages|upload-pages-artifact/u);
  const actions = [...workflow.matchAll(/uses: ([^\s]+)@([^\s]+)/gu)];
  assert.equal(actions.length, 3);
  for (const [, action, pin] of actions) {
    assert.match(action, /^actions\/[a-z-]+$/u);
    assert.match(pin, /^[a-f0-9]{40}$/u);
  }
});

test('hosted pilot uses the reviewed runtime, disables install hooks and keeps artifacts to JSON/PNG', () => {
  assert.match(workflow, /node-version: '24\.22\.3'/u);
  assert.match(workflow, /npm ci --ignore-scripts --no-audit --no-fund/u);
  assert.match(workflow, /node node_modules\/playwright\/cli\.js install --with-deps chromium/u);
  assert.match(workflow, /BROWSER_CHANNEL: chrome/u);
  assert.match(workflow, /EXPECTED_SOURCE_COMMIT: \$\{\{ github\.sha \}\}/u);
  assert.match(workflow, /dataviewer-evidence\/solver-browser\.json/u);
  assert.match(workflow, /dataviewer-evidence\/solver-browser-images\/\*\.png/u);
  assert.doesNotMatch(workflow, /dataviewer-evidence\/\*|dist\/|package-lock\.json|\.tgz/u);
});

test('pilot builder copies only the solver shell, staged package directory, and pinned 3dmol browser asset', () => {
  assert.match(builder, /dataviewer\/solvers/u);
  assert.match(builder, /node_modules\/3dmol\/build\/3Dmol-min\.js/u);
  assert.match(builder, /version, '3\.0\.0'/u);
  assert.match(builder, /assets\/solvers\/packages\.json/u);
  assert.doesNotMatch(builder, /workbench\.html|node_modules\/openchemlib/u);
  assert.match(builder, /assertHostedEnvironment\(\)/u);
});

test('browser checker accepts a bounded actual-origin URL and checks the independent water geometry reference', () => {
  assert.match(checker, /process\.env\.PAGES_URL/u);
  assert.match(checker, /process\.env\.EXPECTED_SOURCE_COMMIT/u);
  assert.match(checker, /https:\/\/wowo515151\.github\.io/u);
  assert.match(checker, /0\.957/u);
  assert.match(checker, /104\.5/u);
  assert.match(checker, /finalEnergy <= initialEnergy/u);
  assert.match(checker, /openchemlib-water-mmff94\.png/u);
  assert.match(checker, /actual-published-origin-read-only/u);
  assert.match(checker, /no-external-browser-requests/u);
  assert.match(checker, /AbortError/u);
  assert.match(checker, /CrystalSolvers\.run/u);
  assert.match(checker, /research-catalogue-list \.research-candidate/u);
  assert.match(checker, /sceneInk\.sceneInkPixels > 5_000/u);
});

test('normal Pages build and deployed Chrome jobs both retain the bounded solver report and PNG', () => {
  assert.equal((pagesWorkflow.match(/node scripts\/check-browser-solvers\.mjs/gu) || []).length, 2);
  assert.equal((pagesWorkflow.match(/BROWSER_CHANNEL: chrome/gu) || []).length >= 3, true);
  assert.match(pagesWorkflow, /EXPECTED_SOURCE_COMMIT: \$\{\{ github\.sha \}\}/u);
  assert.match(pagesWorkflow, /dataviewer-evidence\/solver-browser\.json/u);
  assert.match(pagesWorkflow, /dataviewer-evidence\/solver-browser-images\/\*\.png/u);
  assert.ok(pagesWorkflow.indexOf('Build the R1 workbench and package the DataViewer portal')
    < pagesWorkflow.indexOf('Verify the packaged OpenChemLib solver in Chrome'));
  assert.ok(pagesWorkflow.indexOf('Verify the published OpenChemLib solver in Chrome')
    < pagesWorkflow.indexOf('Retain actual-origin JSON evidence'));
  assert.match(siteBuilder, /This stored-field library contains acquired source data[\s\S]*?Separate runnable browser adapters/u);
  assert.match(siteBuilder, /solverCatalogue: \{ path: 'dataviewer\/solvers\/catalogue\.json'/u);
});
