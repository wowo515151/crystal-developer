import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import test from 'node:test';

for (const script of ['orbital-pipeline/prepare.py','orbital-pipeline/generate.py']) {
  test(`${script} refuses dependency acquisition/import outside the hosted boundary`, () => {
    const env = { ...process.env };
    for (const name of ['GITHUB_ACTIONS','RUNNER_ENVIRONMENT','RUNNER_OS']) delete env[name];
    const result = spawnSync('python',[script],{env,encoding:'utf8',timeout:5000,windowsHide:true});
    assert.equal(result.status,1);
    assert.match(result.stderr,/requires the approved hosted runner: GITHUB_ACTIONS/);
    assert.doesNotMatch(result.stderr,/No module named|ModuleNotFoundError/);
  });
}
