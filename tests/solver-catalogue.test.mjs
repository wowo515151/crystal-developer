import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const catalogueText = readFileSync(new URL('../dataviewer/solvers/catalogue.json', import.meta.url), 'utf8');
const catalogue = JSON.parse(catalogueText);

test('published catalogue distinguishes seven runnable local adapters from skipped routes', () => {
  assert.equal(catalogue.schema, 1);
  assert.equal(catalogue.candidates.length, 20);
  const ids = catalogue.candidates.map(candidate => candidate.id);
  assert.equal(new Set(ids).size, 20);
  const implemented = catalogue.candidates.filter(candidate => candidate.implementationStatus === 'implemented');
  assert.deepEqual(implemented.map(candidate => candidate.id), [
    'openchemlib-mmff94', 'lammps-lj-pair', 'qft-rhf-sto3g', 'nmajs-gnm', 'openmm-lj-pair', 'webgpu-q-cpu-h2', 'huckel-pi',
  ]);
  assert.ok(implemented.every(candidate => candidate.execution.startsWith('local-browser')));
  assert.equal(implemented[0].proofStatus, 'Packaged hosted Chrome pilot passed; the release workflow verifies the published origin.');
  assert.match(implemented.find(candidate => candidate.id === 'lammps-lj-pair').proofStatus, /private hosted Chrome run passed analytic two-site energy/iu);
  assert.match(implemented.find(candidate => candidate.id === 'qft-rhf-sto3g').proofStatus, /pinned hosted Chrome RHF\/STO-3G H2 case matched/u);
  const huckel = implemented.find(candidate => candidate.id === 'huckel-pi');
  assert.match(huckel.proofStatus, /First-party closed-shell implementation with frozen cycle and path analytical fixtures/u);
  assert.match(huckel.reason, /first-party closed-shell π-only Hückel model/u);
  assert.match(huckel.reason, /not ab initio, SCF/u);
  assert.ok(catalogue.scope.includes('Twenty candidate entries or routes'));
  assert.equal(catalogue.candidates.filter(candidate => candidate.implementationStatus === 'research-only').length, 0);
  assert.ok(catalogue.candidates.some(candidate => candidate.implementationStatus === 'skipped'));
  assert.equal(catalogue.candidates.filter(candidate => candidate.implementationStatus === 'skipped').length, 13);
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
