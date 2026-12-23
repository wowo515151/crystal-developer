import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { comparePrebuild, prebuildSteps } from './check-pages-prebuild-parity.mjs';

const workflow = name => readFileSync(new URL(`../.github/workflows/${name}`, import.meta.url), 'utf8');
const normal = prebuildSteps(workflow('dataviewer-pages.yml'), 'build-and-test', 'Provision pinned Chromium on the hosted runner');
const verify = prebuildSteps(workflow('dataviewer-public-full-verify.yml'), 'verify', 'Stage exact reviewed hosted runtimes');

test('the reviewed prebuild commands and order match', () => {
  assert.equal(comparePrebuild(normal, verify).matched, 10);
});
test('a missing held phase check and changed command are detected', () => {
  const missing = verify.filter(step => !step.name.includes('phase-sum'));
  assert.throws(() => comparePrebuild(normal, missing), /count differs/);
  const changed = verify.map(step => step.name.includes('phase-sum') ? { ...step, commands: 'node --test other.test.mjs' } : step);
  assert.throws(() => comparePrebuild(normal, changed), /mismatch/);
});
test('an additional verify step cannot silently expand its declared scope', () => {
  const changed = verify.map(step => step.name === 'Check public projection source contracts' ? { ...step, commands: 'node other.mjs' } : step);
  assert.throws(() => comparePrebuild(normal, changed), /outside/);
});
