import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

for (const script of ['scripts/build-dataviewer-site.mjs', 'scripts/check-dataviewer.mjs']) {
  test(`${script} stops at the hosted-runner boundary before build or browser code`, () => {
    const env = { ...process.env };
    delete env.GITHUB_ACTIONS;
    delete env.RUNNER_ENVIRONMENT;
    delete env.RUNNER_OS;
    const result = spawnSync(process.execPath, [script], { cwd: root, env, encoding: 'utf8', timeout: 5_000 });
    assert.equal(result.status, 1);
    if (script === 'scripts/build-dataviewer-site.mjs') {
      assert.equal(result.stdout, '::error title=CrystalDeveloper bounded build diagnostic::stage=hosted-preflight;code=HOSTED_PREFLIGHT_FAILED\n');
      assert.equal(result.stderr, '');
    } else {
      assert.match(result.stderr, /dependency execution is restricted to GitHub Actions/);
    }
  });
}
