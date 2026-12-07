import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { getSolver, publicSolverList } from '../dataviewer/solvers/registry.mjs';

const catalogueText = readFileSync(new URL('../dataviewer/solvers/catalogue.json', import.meta.url), 'utf8');
const catalogue = JSON.parse(catalogueText);
const solverIndexHtml = readFileSync(new URL('../dataviewer/solvers/index.html', import.meta.url), 'utf8');

test('published catalogue distinguishes eleven integrated routes, deferred candidates, and archived history', () => {
  assert.equal(catalogue.schema, 1);
  assert.equal(catalogue.candidates.length, 20);
  const ids = catalogue.candidates.map(candidate => candidate.id);
  assert.equal(new Set(ids).size, 20);
  const implemented = catalogue.candidates.filter(candidate => candidate.implementationStatus === 'implemented');
  assert.deepEqual(publicSolverList().map(entry => entry.id).sort(), implemented.map(candidate => candidate.id).sort(),
    'runnable registry and catalogue must contain the same eleven integrated routes');
  assert.deepEqual(implemented.map(candidate => candidate.id), [
    'openchemlib-mmff94', 'lammps-lj-pair', 'qft-rhf-sto3g', 'nmajs-gnm', 'openmm-lj-pair', 'webgpu-q-cpu-h2', 'huckel-pi', 'first-party-gnm', 'first-party-anm', 'first-party-distance-geometry', 'first-party-proper-superposition',
  ]);
  assert.ok(implemented.every(candidate => candidate.execution.startsWith('local-browser')));
  assert.equal(implemented[0].proofStatus, 'Packaged hosted Chrome pilot passed; the release workflow verifies the published origin.');
  assert.match(implemented.find(candidate => candidate.id === 'lammps-lj-pair').proofStatus, /private hosted Chrome run passed analytic two-site energy/iu);
  assert.match(implemented.find(candidate => candidate.id === 'qft-rhf-sto3g').proofStatus, /pinned hosted Chrome RHF\/STO-3G H2 case matched/u);
  const huckel = implemented.find(candidate => candidate.id === 'huckel-pi');
  assert.match(huckel.proofStatus, /First-party closed-shell implementation with frozen cycle and path analytical fixtures/u);
  assert.match(huckel.reason, /first-party closed-shell π-only Hückel model/u);
  assert.match(huckel.reason, /not ab initio, SCF/u);
  const gnm = implemented.find(candidate => candidate.id === 'first-party-gnm');
  assert.match(gnm.reason, /separate original first-party graph technique/u);
  assert.match(gnm.reason, /not an nmaJS modification or fallback/u);
  assert.match(gnm.reason, /relative, uncalibrated graph fluctuations/u);
  assert.match(gnm.reason, /six external engines and five original first-party techniques/u);
  assert.equal(gnm.primaryLinks.length, 3);
  const gnmRoute = getSolver('first-party-gnm');
  assert.equal(typeof gnmRoute.run, 'function');
  assert.deepEqual(Object.keys(gnmRoute.inputExample).sort(), ['coordinatesAngstrom', 'cutoffAngstrom', 'modeCount', 'name']);
  const anm = implemented.find(candidate => candidate.id === 'first-party-anm');
  assert.match(anm.reason, /separate original first-party ANM technique/u);
  assert.match(anm.reason, /six external engines and five original first-party techniques/iu);
  assert.match(anm.proofStatus, /normal hosted Chrome release checks the frozen analytical tetrahedron spectrum and relative fluctuation traces/u);
  assert.equal(anm.primaryLinks.length, 3);
  const anmRoute = getSolver('first-party-anm');
  assert.equal(typeof anmRoute.run, 'function');
  assert.deepEqual(Object.keys(anmRoute.inputExample).sort(), ['coordinatesAngstrom', 'cutoffAngstrom', 'modeCount', 'name', 'springScale']);
  const distance = implemented.find(candidate => candidate.id === 'first-party-distance-geometry');
  assert.match(distance.reason, /original first-party classical multidimensional scaling technique/u);
  assert.match(distance.reason, /no atom identity, chemical bonds, energy, missing distances, chirality/u);
  const distanceRoute = getSolver('first-party-distance-geometry');
  assert.equal(typeof distanceRoute.run, 'function');
  assert.deepEqual(Object.keys(distanceRoute.inputExample).sort(), ['name', 'siteLabels', 'squaredDistancesAngstrom2']);
  const superposition = implemented.find(candidate => candidate.id === 'first-party-proper-superposition');
  assert.match(superposition.proofStatus, /frozen exact analytic references.*Chrome verification remains required/u);
  assert.match(superposition.reason, /fixed scale 1/u);
  assert.match(superposition.reason, /does not infer atom matching, bonds, molecular energy/u);
  assert.ok(superposition.primaryLinks.some(link => link.url === 'https://doi.org/10.1364/JOSAA.4.000629'));
  const superpositionRoute = getSolver('first-party-proper-superposition');
  assert.equal(typeof superpositionRoute.run, 'function');
  assert.deepEqual(Object.keys(superpositionRoute.inputExample).sort(), ['name', 'siteLabels', 'sourceCoordinatesAngstrom', 'targetCoordinatesAngstrom']);
  assert.equal(superpositionRoute.curatedExamples.length, 4);
  assert.match(superposition.proofStatus, /Chrome verification remains required before this route is accepted/u);
  assert.doesNotMatch(superposition.proofStatus, /Chrome (?:pilot|verification) passed/u);
  const webgpu = implemented.find(candidate => candidate.id === 'webgpu-q-cpu-h2');
  assert.ok(webgpu.primaryLinks.some(link => link.url === 'https://webgpu-q.vercel.app/'));
  assert.ok(webgpu.primaryLinks.some(link => link.url === 'https://github.com/abgnydn/webgpu-q'));
  assert.equal(webgpu.history.previousCandidate.id, 'webgpu-q');
  assert.match(webgpu.reason, /general webgpu-q entry was a broader route deferral/u);
  assert.ok(catalogue.scope.includes('Twenty current candidate entries or routes'));
  assert.ok(catalogue.scope.includes('not twenty distinct external libraries'));
  assert.equal(catalogue.archivedCandidates.length, 3);
  const archivedAlphaFold = catalogue.archivedCandidates[0];
  assert.equal(archivedAlphaFold.id, 'alphafold3-server');
  assert.equal(archivedAlphaFold.archivedAtUTC.slice(0, 10), '2026-12-06');
  assert.match(archivedAlphaFold.archivedReason, /no verified automation or authorized integration path/u);
  assert.match(archivedAlphaFold.reason, /Strict output-use conditions and the absence of a supported public client API/u);
  assert.match(archivedAlphaFold.proofStatus, /Official remote-service documentation only/u);
  assert.ok(archivedAlphaFold.primaryLinks.some(link => link.url.includes('alphafold-server-your-gateway-to-alphafold-3')));
  assert.equal(catalogue.candidates.some(candidate => candidate.id === 'alphafold3-server'), false);
  const archivedTera = catalogue.archivedCandidates.find(candidate => candidate.id === 'terachem-cloud-tws');
  assert.ok(archivedTera);
  assert.equal(archivedTera.name, 'TeraChem Cloud via TWS');
  assert.equal(archivedTera.reason, 'The commercial remote GPU interface has no established public API/CORS contract; terms and user-input handling need review.');
  assert.deepEqual(archivedTera.primaryLinks, [{ label: 'TWS guide', url: 'https://tws.dev.mtzlab.com/guide.html' }]);
  assert.match(archivedTera.archivedReason, /reprioritization/u);
  assert.equal(catalogue.candidates.some(candidate => candidate.id === 'terachem-cloud-tws'), false);
  const archivedGamess = catalogue.archivedCandidates.find(candidate => candidate.id === 'chemcompute-gamess');
  assert.ok(archivedGamess);
  assert.equal(archivedGamess.name, 'GAMESS via ChemCompute');
  assert.ok(archivedGamess.primaryLinks.some(link => link.url === 'https://chemcompute.org/gamess'));
  assert.match(archivedGamess.archivedReason, /No supported automation API or project authorization/u);
  assert.match(archivedGamess.archivedAtUTC, /^2026-12-07T00:13:37Z$/u);
  assert.equal(catalogue.candidates.some(candidate => candidate.id === 'chemcompute-gamess'), false);
  assert.ok(solverIndexHtml.indexOf('<details id="archived-research-candidates">')
    > solverIndexHtml.indexOf('</details>', solverIndexHtml.indexOf('<details id="research-catalogue-details">')),
  'archived history should be displayed outside the current candidate list');
  assert.match(solverIndexHtml, /id="archived-research-candidate-list"/u);
  assert.match(readFileSync(new URL('../dataviewer/solvers/app.mjs', import.meta.url), 'utf8'), /archivedCandidates\.map\(candidate =>/u);
  assert.equal(catalogue.archivedCandidates.filter(candidate => candidate.implementationStatus === 'skipped').length, 3,
    'archive retains the full original candidate record separately');
  assert.equal(catalogue.candidates.filter(candidate => candidate.implementationStatus === 'research-only').length, 0);
  assert.ok(catalogue.candidates.some(candidate => candidate.implementationStatus === 'skipped'));
  assert.equal(catalogue.candidates.filter(candidate => candidate.implementationStatus === 'skipped').length, 9);
  assert.deepEqual(catalogue.candidates.filter(candidate => candidate.implementationStatus === 'skipped').map(candidate => candidate.id), [
    'iqcp', 'gansu-lite', 'occ-gfn2-xtb', 'chemcompute-psi4', 'chemcompute-pyscf',
    'mace-simpleatom', 'gromacs-visual-dynamics', 'alphafold2-gnps-browser', 'jsmol-jmol-mmff94',
  ], 'all prior current scientific deferrals remain present');
  assert.ok(catalogue.candidates.filter(candidate => candidate.implementationStatus === 'skipped').every(candidate => candidate.execution !== 'local-browser'));
});

test('catalogue references only bounded HTTPS primary links and excludes private project paths', () => {
  for (const candidate of [...catalogue.candidates, ...catalogue.archivedCandidates]) {
    assert.ok(candidate.name && candidate.domain && candidate.reason && candidate.proofStatus);
    assert.ok(Array.isArray(candidate.primaryLinks) && candidate.primaryLinks.length > 0);
    for (const link of candidate.primaryLinks) {
      assert.equal(new URL(link.url).protocol, 'https:');
      assert.ok(link.label);
    }
  }
  assert.doesNotMatch(catalogueText, /management\\|C:\\Users|\.runtime|\.source|file:\/\//iu);
});
