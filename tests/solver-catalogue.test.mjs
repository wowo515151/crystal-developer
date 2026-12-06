import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { getSolver, publicSolverList } from '../dataviewer/solvers/registry.mjs';

const catalogueText = readFileSync(new URL('../dataviewer/solvers/catalogue.json', import.meta.url), 'utf8');
const catalogue = JSON.parse(catalogueText);

test('published catalogue distinguishes eight runnable local routes from skipped candidates', () => {
  assert.equal(catalogue.schema, 1);
  assert.equal(catalogue.candidates.length, 20);
  const ids = catalogue.candidates.map(candidate => candidate.id);
  assert.equal(new Set(ids).size, 20);
  const implemented = catalogue.candidates.filter(candidate => candidate.implementationStatus === 'implemented');
  assert.deepEqual(publicSolverList().map(entry => entry.id).sort(), implemented.map(candidate => candidate.id).sort(),
    'runnable registry and catalogue must contain the same eight routes');
  assert.deepEqual(implemented.map(candidate => candidate.id), [
    'openchemlib-mmff94', 'lammps-lj-pair', 'qft-rhf-sto3g', 'nmajs-gnm', 'openmm-lj-pair', 'webgpu-q-cpu-h2', 'huckel-pi', 'first-party-gnm',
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
  assert.equal(gnm.primaryLinks.length, 3);
  const gnmRoute = getSolver('first-party-gnm');
  assert.equal(typeof gnmRoute.run, 'function');
  assert.deepEqual(Object.keys(gnmRoute.inputExample).sort(), ['coordinatesAngstrom', 'cutoffAngstrom', 'modeCount', 'name']);
  const webgpu = implemented.find(candidate => candidate.id === 'webgpu-q-cpu-h2');
  assert.ok(webgpu.primaryLinks.some(link => link.url === 'https://webgpu-q.vercel.app/'));
  assert.ok(webgpu.primaryLinks.some(link => link.url === 'https://github.com/abgnydn/webgpu-q'));
  assert.equal(webgpu.history.previousCandidate.id, 'webgpu-q');
  assert.match(webgpu.reason, /general webgpu-q entry was a broader route deferral/u);
  assert.ok(catalogue.scope.includes('Twenty candidate entries or routes'));
  assert.equal(catalogue.candidates.filter(candidate => candidate.implementationStatus === 'research-only').length, 0);
  assert.ok(catalogue.candidates.some(candidate => candidate.implementationStatus === 'skipped'));
  assert.equal(catalogue.candidates.filter(candidate => candidate.implementationStatus === 'skipped').length, 12);
  assert.ok(catalogue.candidates.filter(candidate => candidate.implementationStatus === 'skipped').every(candidate => candidate.execution !== 'local-browser'));
});

test('catalogue references only bounded HTTPS primary links and excludes private project paths', () => {
  for (const candidate of catalogue.candidates) {
    assert.ok(candidate.name && candidate.domain && candidate.reason && candidate.proofStatus);
    assert.ok(Array.isArray(candidate.primaryLinks) && candidate.primaryLinks.length > 0);
    for (const link of candidate.primaryLinks) {
      assert.equal(new URL(link.url).protocol, 'https:');
      assert.ok(link.label);
    }
  }
  assert.doesNotMatch(catalogueText, /management\\|C:\\Users|\.runtime|\.source|file:\/\//iu);
});
