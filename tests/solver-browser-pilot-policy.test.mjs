import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const workflow = readFileSync(new URL('../.github/workflows/solver-browser-pilot.yml', import.meta.url), 'utf8');
const pagesWorkflow = readFileSync(new URL('../.github/workflows/dataviewer-pages.yml', import.meta.url), 'utf8');
const checker = readFileSync(new URL('../scripts/check-browser-solvers.mjs', import.meta.url), 'utf8');
const siteBuilder = readFileSync(new URL('../scripts/build-dataviewer-site.mjs', import.meta.url), 'utf8');
const solverApp = readFileSync(new URL('../dataviewer/solvers/app.mjs', import.meta.url), 'utf8');

test('retired OCL-only pilot is disabled after registry expansion', () => {
  assert.match(workflow, /workflow_dispatch:/u);
  assert.match(workflow, /if: false/u);
  assert.match(workflow, /QFT and its pinned runtime is acquired[\s\S]*?dataviewer-pages\.yml/u);
  assert.match(workflow, /Retired private molecular solver pilot/u);
});

test('current solver browser checker covers all seven admitted numeric and PNG checks', () => {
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
  assert.match(checker, /qft-rhf-sto3g-h2\.png/u);
  assert.match(checker, /qft-h2-rhf-sto3g-matches-independent-energy-reference-and-separated-xyz/u);
  assert.match(checker, /independent H2 RHF\/STO-3G energy reference/u);
  assert.match(checker, /scf/i);
  assert.match(checker, /water-mmff94-numeric-and-independent-geometry-reference/u);
  assert.match(checker, /nmajs-path-and-triangle-match-independent-graph-spectrum-fluctuation-and-contact-references/u);
  assert.match(checker, /nmajs-gnm-path\.png/u);
  assert.match(checker, /openmm-lj-energy-force-units-script-parity-and-changed-separation/u);
  assert.match(checker, /openmm-lj-pair\.png/u);
  assert.match(checker, /lammps-analytic-pair-minimum-float32-transport-changed-input-and-human-script-parity/u);
  assert.match(checker, /lammps-lj-pair\.png/u);
  assert.match(checker, /webgpu-q-cpu-h2-reference-decomposition-script-parity-changed-geometry-and-scope-error/u);
  assert.match(checker, /webgpu-q-cpu-h2\.png/u);
  assert.match(checker, /openchemlib-water-mmff94\.png/u);
  assert.match(checker, /published-nmajs-manifest-and-exact-runtime-files/u);
  assert.match(checker, /published-openmm-manifest-and-exact-runtime-files/u);
  assert.match(checker, /published-webgpu-q-manifest-binds-cpu-bundle/u);
  assert.match(checker, /huckel-pi-benzene\.png/u);
  assert.match(checker, /huckel-benzene-human-and-script-match-frozen-spectrum-populations-bond-orders-and-graph/u);
  assert.match(checker, /huckel-open-c6-chain-matches-full-frozen-spectrum-populations-and-caller-edge-order/u);
  assert.match(checker, /huckel-square-c4-partial-frontier-degeneracy-is-rejected-without-stale-or-exportable-results/u);
  assert.match(checker, /huckel-cancellation-and-clear-remove-worker-results-and-geometry/u);
  assert.match(checker, /candidateCount: 20, implementedCount: 7, researchOnlyCount: 0, skippedCount: 13/u);
  assert.match(checker, /adapterRouteCount: 7/u);
  assert.match(checker, /7eb7010c75245975a308371a6315303c15c95428a4ddfb1b8f5ddd3f7a5483ac/u);
  assert.match(checker, /first-party-huckel-license-resolves-to-exact-project-license-bytes/u);
  assert.match(siteBuilder, /assert\.deepEqual\(readFileSync\(path\.join\(dist, 'LICENSE'\)\), projectLicenseBytes/u);
  assert.match(siteBuilder, /publishedPath: 'LICENSE'[\s\S]*?exactCopy: true/u);
  assert.match(solverApp, /entry\.licenseUrl === '\.\.\/\.\.\/LICENSE'/u);
});

test('normal Pages build and deployed Chrome jobs both retain the bounded solver report and PNG', () => {
  assert.equal((pagesWorkflow.match(/node scripts\/check-browser-solvers\.mjs/gu) || []).length, 2);
  assert.equal((pagesWorkflow.match(/BROWSER_CHANNEL: chrome/gu) || []).length >= 3, true);
  assert.match(pagesWorkflow, /EXPECTED_SOURCE_COMMIT: \$\{\{ github\.sha \}\}/u);
  assert.match(pagesWorkflow, /dataviewer-evidence\/solver-browser\.json/u);
  assert.match(pagesWorkflow, /dataviewer-evidence\/solver-browser-images\/\*\.png/u);
  assert.match(pagesWorkflow, /stage-qft-rhf-runtime\.py/u);
  assert.match(pagesWorkflow, /stage-public-solver-runtimes\.mjs/u);
  assert.match(pagesWorkflow, /tests\/solver-second-pass\.test\.mjs/u);
  assert.match(pagesWorkflow, /tests\/huckel-pi\.test\.mjs tests\/first-party-symmetric-eigen\.test\.mjs/u);
  assert.match(pagesWorkflow, /dataviewer-evidence\/solver-runtime-stage\.json/u);
  assert.match(siteBuilder, /publishQftRHFSTO3GRuntime/u);
  assert.ok(pagesWorkflow.indexOf('Build the R1 workbench and package the DataViewer portal')
    < pagesWorkflow.indexOf('Verify packaged browser molecular solvers in Chrome'));
  assert.ok(pagesWorkflow.indexOf('Stage exact pinned secondary browser solver runtimes on the hosted runner')
    < pagesWorkflow.indexOf('Build the R1 workbench and package the DataViewer portal'));
  assert.ok(pagesWorkflow.indexOf('Verify published browser molecular solvers in Chrome')
    < pagesWorkflow.indexOf('Retain actual-origin JSON evidence'));
  assert.match(siteBuilder, /This stored-field library contains acquired source data[\s\S]*?Separate runnable browser adapters/u);
  assert.match(siteBuilder, /solverCatalogue: \{ path: 'dataviewer\/solvers\/catalogue\.json'/u);
});
