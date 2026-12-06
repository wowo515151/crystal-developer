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

test('current solver browser checker covers all nine admitted numeric and PNG checks', () => {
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
  assert.match(checker, /first-party-gnm-cube\.png/u);
  assert.match(checker, /first-party-gnm-cube-human-script-export-and-contained-labeled-3d-match-analytic-reference/u);
  assert.match(checker, /first-party-gnm-changed-cutoff-matches-24-contact-spectrum-and-fluctuation-reference/u);
  assert.match(checker, /first-party-gnm-disconnected-graph-rejects-and-clears-result-export-and-viewer/u);
  assert.match(checker, /first-party-gnm-partial-degenerate-mode-selection-rejects-without-stale-result/u);
  assert.match(checker, /first-party-gnm-cancel-and-clear-abort-worker-and-remove-result-and-geometry/u);
  assert.match(checker, /first-party-gnm-prior-1crn-regression-matches-contact-set-full-spectrum-invariants-and-frozen-fluctuations/u);
  assert.match(checker, /first-party-anm-tetrahedron\.png/u);
  assert.match(checker, /first-party-anm-tetrahedron-human-script-export-and-contained-labeled-3d-match-frozen-reference/u);
  assert.match(checker, /ANM license notice must resolve to the project MIT license/u);
  assert.match(checker, /first-party-anm-gamma2-matches-double-spectrum-and-half-fluctuation-reference/u);
  assert.match(checker, /first-party-anm-disconnected-planar-extra-mode-and-partial-degeneracy-reject-without-stale-output/u);
  assert.match(checker, /first-party-anm-cancel-and-clear-remove-worker-result-and-geometry/u);
  assert.match(checker, /published-research-directory-separates-nine-runnable-routes-from-11-current-deferred-candidates/u);
  assert.match(checker, /candidateCount: 20, implementedCount: 9, researchOnlyCount: 0, skippedCount: 11/u);
  assert.match(checker, /archivedCandidateCount: 1/u);
  assert.match(checker, /adapterRouteCount: 9/u);
  assert.match(checker, /729f70f4059ad2b1a4f65917de302507404dd018f25e62931ef8215d38a1354a/u);
  assert.match(checker, /c34df0b43d1f9933d20e1e3ed1cf677e3aa99425e1eb02c90cfe7d85de2bb413/u);
  assert.match(checker, /7b733a200d93f72a1d8caac544d7d885e82762cac697bf3cfe39ea681865114d/u);
  assert.match(checker, /7eb7010c75245975a308371a6315303c15c95428a4ddfb1b8f5ddd3f7a5483ac/u);
  assert.match(checker, /first-party-huckel-license-resolves-to-exact-project-license-bytes/u);
  assert.match(siteBuilder, /assert\.deepEqual\(readFileSync\(path\.join\(dist, 'LICENSE'\)\), projectLicenseBytes/u);
  assert.match(siteBuilder, /publishedPath: 'LICENSE'[\s\S]*?exactCopy: true/u);
  assert.match(siteBuilder, /firstPartyGnmVerificationFixtures/u);
  assert.match(siteBuilder, /firstPartyAnmVerificationFixture/u);
  assert.match(siteBuilder, /91c84fb9700f0a151305a8c60eda1948cacd6145d5351fd3ff9297d397cbf4f1/u);
  assert.match(siteBuilder, /first-party-gnm-1crn-reference\.json/u);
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
  assert.match(pagesWorkflow, /tests\/huckel-pi\.test\.mjs tests\/first-party-symmetric-eigen\.test\.mjs tests\/first-party-gnm\.test\.mjs tests\/first-party-anm\.test\.mjs/u);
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
