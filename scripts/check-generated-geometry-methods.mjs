import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { acquirePubChemIdentityCapture } from '../packages/chains/src/pubchem-identity-data.ts';
import { retainPubChemMMFF94VersionedStudy } from '../packages/sdk/src/pubchem-mmff94-replay.mjs';
import { assessGeneratedGeometryMethods, runGeneratedGeometryMethod } from '../packages/sdk/src/pubchem-generated-geometry-methods.ts';
import { stageSolverPackages } from './stage-solver-packages.mjs';

assert.equal(process.env.GITHUB_ACTIONS, 'true');
assert.equal(process.env.RUNNER_ENVIRONMENT, 'github-hosted');
assert.equal(process.env.GITHUB_REPOSITORY, 'wowo515151/crystal-developer');
assert.equal(process.env.GITHUB_EVENT_NAME, 'workflow_dispatch');
assert.equal(process.env.GITHUB_REF, 'refs/heads/main');
assert.equal(process.env.GITHUB_RUN_ATTEMPT, '1');
assert.match(process.env.EXPECTED_SHA ?? '', /^[a-f0-9]{40}$/);
assert.equal(process.env.GITHUB_SHA, process.env.EXPECTED_SHA);
assert.equal(process.version, 'v24.22.3');
const spec = JSON.parse(readFileSync('solver-pipeline/packages.json', 'utf8')).packages.find(p => p.name === 'openchemlib');
assert.equal(spec.version, '9.26.0'); assert.equal(spec.license, 'BSD-3-Clause');
assert.equal(spec.url, 'https://registry.npmjs.org/openchemlib/-/openchemlib-9.26.0.tgz');
assert.equal(spec.integrity, 'sha512-pbB641c9ykhZC8eRjqQzaaYhMOWiyp2RTsZo/fvgw7fie6fvMkgzsSvK+6/ERSOTZzyZ4X8ukhJG/MxI7aGFMA==');
assert.deepEqual(spec.members, { 'package/dist/openchemlib.js': 'openchemlib.js',
  'package/dist/resources.json': 'resources.json', 'package/LICENSE': 'openchemlib-LICENSE.txt' });
const temp = mkdtempSync(join(process.env.RUNNER_TEMP, 'generated-geometry-'));
const phase = name => console.error('GEOMETRY_PHASE_' + name);
try {
  phase('STAGING');
  const manifest = join(temp, 'manifest.json');
  writeFileSync(manifest, JSON.stringify({ schema: 1, packages: [spec] }));
  assert.equal((await stageSolverPackages(process.cwd(), manifest)).packages.length, 1);
  phase('CAPTURE');
  const capture = await acquirePubChemIdentityCapture(['8857'], { signal: AbortSignal.timeout(90000) });
  phase('STUDY');
  const baseline = await retainPubChemMMFF94VersionedStudy(capture, '8857');
  // Select all positive modes for three sites to avoid splitting a degenerate group.
  const indices = [0, 1, 2], params = { cutoffAngstrom: 5, modeCount: 2 };
  phase('ELIGIBILITY');
  const assessment = await assessGeneratedGeometryMethods(baseline.study, indices, params);
  assert.equal(assessment.executed, false);
  assert.equal(assessment.methods[1].eligible, true);
  const excluded = await assessGeneratedGeometryMethods(baseline.study, indices, { cutoffAngstrom: -1, modeCount: 1 });
  assert.equal(excluded.methods[0].eligible, true);
  assert.equal(excluded.methods[1].eligible, false);
  phase('EXCLUSION');
  await assert.rejects(() => runGeneratedGeometryMethod(baseline.study, 'relative-gnm@1', indices,
    { cutoffAngstrom: -1, modeCount: 1 }));
  phase('EXECUTION');
  const run = await runGeneratedGeometryMethod(baseline.study, 'relative-gnm@1', indices, params);
  phase('ASSERTION');
  assert.ok(run.result.outputs.every(n => n.status === 'succeeded'));
  assert.equal(run.prepared.studySHA256, baseline.study.sha256);
  console.log('GENERATED_GEOMETRY_METHODS=' + JSON.stringify({ source: process.env.EXPECTED_SHA, cid: '8857',
    study: baseline.study.sha256, geometry: assessment.geometrySHA256, indices, methods: assessment.methods,
    excludedReason: excluded.methods[1].reason, result: 'succeeded', trust: run.trust,
    scientificQualification: false, rawProviderBodiesPublished: false }));
} finally { rmSync(temp, { recursive: true, force: true }); }
