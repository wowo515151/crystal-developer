import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const script = readFileSync(new URL('../scripts/probe-nomad-graph-metadata.mjs', import.meta.url), 'utf8');
const workflow = readFileSync(new URL('../.github/workflows/nomad-graph-metadata-diagnostic.yml', import.meta.url), 'utf8');

test('Graph diagnostic is exact-entry metadata only with bounded strict transport', () => {
  assert.match(script, /1EJK0UuAd17kH1qdaTkAR_ISH9nc/u);
  assert.match(script, /https:\/\/nomad-lab\.eu\/prod\/v1\/api\/v1\/graph\/query/u);
  assert.match(script, /metadata:\s*\{\s*entry_id:\s*plain,\s*upload_id:\s*plain,\s*mainfile:\s*plain/u);
  assert.match(script, /timeoutMs = 20_000/u);
  assert.match(script, /maxResponseBytes = 64 \* 1024/u);
  assert.match(script, /redirect:\s*'manual'/u);
  assert.match(script, /authorizationHeaderSent:\s*false/u);
  assert.match(script, /credentialsUsed:\s*false/u);
  assert.match(script, /assertHostedEnvironment\(\)/u);
  assert.match(script, /NODE_TLS_REJECT_UNAUTHORIZED/u);
  assert.doesNotMatch(script, /Authorization\s*:/u);
  assert.doesNotMatch(script, /band_structure|dos_electronic|run\s*:/u);
});

test('workflow is manually dispatched, hosted, guarded, and stores only bounded JSON evidence', () => {
  assert.match(workflow, /workflow_dispatch/u);
  assert.match(workflow, /vars\.HOSTED_EXECUTION_AUTHORIZED == 'true'/u);
  assert.match(workflow, /runs-on: ubuntu-24\.04/u);
  assert.match(workflow, /persist-credentials: false/u);
  assert.match(workflow, /nomad-graph-metadata-diagnostic\.json/u);
  assert.doesNotMatch(workflow, /setup-node|npm ci|curl\s|wget\s/u);
});
