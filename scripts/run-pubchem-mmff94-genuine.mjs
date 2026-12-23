// Hosted only. Stage exactly the previously reviewed OCL package for one genuine CID.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { stageSolverPackages } from './stage-solver-packages.mjs';

assert.equal(process.env.GITHUB_ACTIONS, 'true');
assert.equal(process.env.RUNNER_ENVIRONMENT, 'github-hosted');
assert.equal(process.env.RUNNER_OS, 'Linux');
assert.equal(process.env.GITHUB_REPOSITORY, 'wowo515151/crystal-developer');
assert.equal(process.env.GITHUB_EVENT_NAME, 'workflow_dispatch');
assert.equal(process.env.GITHUB_REF, 'refs/heads/main');
assert.equal(process.env.GITHUB_WORKFLOW_REF,
  'wowo515151/crystal-developer/.github/workflows/' +
  (process.argv.includes('--breadth') ? 'pubchem-mmff94-breadth.yml' : process.argv.includes('--workbench') ? 'pubchem-mmff94-workbench.yml' : process.argv.includes('--agent') ? 'pubchem-mmff94-agent.yml' : process.argv.includes('--sdk-parity') ? 'pubchem-mmff94-sdk.yml' :
    process.argv.includes('--cohort') ? 'pubchem-mmff94-cohort.yml' : 'pubchem-mmff94-genuine.yml') + '@refs/heads/main');
assert.equal(process.env.GITHUB_RUN_ATTEMPT, '1');
assert.match(process.env.EXPECTED_SHA || '', /^[0-9a-f]{40}$/);
assert.equal(process.env.GITHUB_SHA, process.env.EXPECTED_SHA);
assert.equal(process.version, 'v24.22.3');
const spec = JSON.parse(readFileSync('solver-pipeline/packages.json', 'utf8')).packages.find(p => p.name === 'openchemlib');
assert.equal(spec.version, '9.26.0');
assert.equal(spec.license, 'BSD-3-Clause');
assert.equal(spec.url, 'https://registry.npmjs.org/openchemlib/-/openchemlib-9.26.0.tgz');
assert.equal(spec.integrity, 'sha512-pbB641c9ykhZC8eRjqQzaaYhMOWiyp2RTsZo/fvgw7fie6fvMkgzsSvK+6/ERSOTZzyZ4X8ukhJG/MxI7aGFMA==');
assert.deepEqual(spec.members, { 'package/dist/openchemlib.js': 'openchemlib.js',
  'package/dist/resources.json': 'resources.json', 'package/LICENSE': 'openchemlib-LICENSE.txt' });
const temp = mkdtempSync(join(process.env.RUNNER_TEMP, 'ocl-mmff94-manifest-'));
try {
  const manifest = join(temp, 'manifest.json');
  writeFileSync(manifest, JSON.stringify({ schema: 1, packages: [spec] }));
  const staged = await stageSolverPackages(process.cwd(), manifest);
  assert.equal(staged.packages.length, 1);
  if (process.argv.includes('--workbench')) await import('./check-pubchem-mmff94-workbench.mjs');
  else if (process.argv.includes('--agent')) await import('./check-pubchem-mmff94-agent.mjs');
  else {
    process.argv.push('--genuine-record');
    await import('./check-pubchem-mmff94-browser.mjs');
  }
} finally { rmSync(temp, { recursive: true, force: true }); }
