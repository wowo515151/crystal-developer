import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { preflightHostedDispatch } from './preflight-hosted-dispatch.mjs';
import { verifyHostedConsumerInputs, verifyHostedWorkflowBinding } from './verify-indexed-source-profile.mjs';

const sha = bytes => createHash('sha256').update(bytes).digest('hex');

test('abbreviated dispatch SHA is rejected before reading a profile', () => {
  assert.throws(() => preflightHostedDispatch(process.cwd(), {
    profile:'solver-pipeline/hosted-test/profile.json', workflow:'.github/workflows/test.yml', expectedSHA:'4b706a3b'
  }), /Full HEAD SHA mismatch/);
});

test('stale runner and profile guards are rejected', () => {
  const runner = Buffer.from('first-party runner text');
  const entries = [{path:'scripts/runner.mjs', sha256:sha(runner)}];
  assert.throws(() => verifyHostedConsumerInputs(entries, () => runner,
    {runner:'scripts/runner.mjs', runnerSHA256:'0'.repeat(64)}), /Hosted runner SHA-256 mismatch/);
  const workflow = Buffer.from("profile='solver-pipeline/hosted-test/profile.json'\n" +
    '[[ "$(sha256sum "$profile" | cut -d \' \' -f 1)" == \'' + '0'.repeat(64) + "' ]]\n");
  assert.throws(() => verifyHostedWorkflowBinding(workflow, 'solver-pipeline/hosted-test/profile.json', '1'.repeat(64)),
    /Hosted workflow profile SHA-256 mismatch/);
});

test('workbench browser workers must be included in the inventory', () => {
  const manifest = Buffer.from(JSON.stringify({version:1, modules:[], assets:[],
    entry:{path:'apps/web/owned-workbench/entry.mjs'}, html:{path:'apps/web/owned-workbench/index.html'},
    style:{path:'apps/web/owned-workbench/workbench.css'},
    browserWorkers:[{path:'dataviewer/solvers/adapters/gpujs-matmul-worker.js',sha256:'0'.repeat(64)}]}));
  const entries = [{path:'scripts/owned-workbench-manifest.json', sha256:sha(manifest)}];
  assert.throws(() => verifyHostedConsumerInputs(entries, () => manifest, {workbench:true}), /Missing hosted consumer input: dataviewer/);
});
