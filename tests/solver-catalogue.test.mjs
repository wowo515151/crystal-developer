import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const catalogueText = readFileSync(new URL('../dataviewer/solvers/catalogue.json', import.meta.url), 'utf8');
const catalogue = JSON.parse(catalogueText);

test('published catalogue distinguishes the single runnable local adapter from research and skipped routes', () => {
  assert.equal(catalogue.schema, 1);
  assert.equal(catalogue.candidates.length, 16);
  const ids = catalogue.candidates.map(candidate => candidate.id);
  assert.equal(new Set(ids).size, 16);
  const implemented = catalogue.candidates.filter(candidate => candidate.implementationStatus === 'implemented');
  assert.deepEqual(implemented.map(candidate => candidate.id), ['openchemlib-mmff94']);
  assert.equal(implemented[0].execution, 'local-browser');
  assert.equal(implemented[0].proofStatus, 'Packaged hosted Chrome pilot passed; the release workflow verifies the published origin.');
  assert.ok(catalogue.candidates.some(candidate => candidate.implementationStatus === 'research-only'));
  assert.ok(catalogue.candidates.some(candidate => candidate.implementationStatus === 'skipped'));
  assert.equal(catalogue.candidates.filter(candidate => candidate.implementationStatus === 'research-only').length, 1);
  assert.equal(catalogue.candidates.filter(candidate => candidate.implementationStatus === 'skipped').length, 14);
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
