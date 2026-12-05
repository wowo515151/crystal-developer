import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { exactOccManifest } from './occ-runtime-lock-proposal.mjs';

const manifest = JSON.parse(readFileSync(new URL('../solver-pipeline/occ-runtime/package.json', import.meta.url), 'utf8'));

test('OCC lock proposal manifest matches the reviewed exact isolated pins', () => {
  assert.equal(exactOccManifest(manifest), true);
});

test('OCC lock proposal rejects additional dependencies, scripts, or manifest settings', () => {
  assert.throws(() => exactOccManifest({ ...manifest, dependencies: { ...manifest.dependencies, evil: '1.0.0' } }), /exact pin set/u);
  assert.throws(() => exactOccManifest({ ...manifest, scripts: { ...manifest.scripts, postinstall: 'node bad.js' } }), /exact pin set/u);
});

test('OCC lock workflow emits only the authenticated lock envelope and uses hosted safety gates', () => {
  const workflow = readFileSync(new URL('../.github/workflows/occ-runtime-lock-proposal.yml', import.meta.url), 'utf8');
  assert.match(workflow, /workflow_dispatch:/u);
  assert.match(workflow, /github\.repository == 'wowo515151\/crystal-developer'/u);
  assert.match(workflow, /github\.ref == 'refs\/heads\/main'/u);
  assert.match(workflow, /vars\.HOSTED_EXECUTION_AUTHORIZED == 'true'/u);
  assert.match(workflow, /NPM_CONFIG_IGNORE_SCRIPTS: 'true'/u);
  assert.match(workflow, /NPM_CONFIG_AUDIT: 'false'/u);
  assert.match(workflow, /NPM_CONFIG_FUND: 'false'/u);
  assert.match(workflow, /node scripts\/occ-runtime-lock-proposal\.mjs/u);
  assert.match(workflow, /\$\{\{ runner\.temp \}\}\/occ-gfn2-lock-proposal\//u);
  assert.doesNotMatch(workflow, /contents:\s*write|npm ci|npm run|self-hosted|workflow_run:/u);
});
