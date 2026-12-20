import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { stageSolverPackages } from './stage-solver-packages.mjs';
import { createFixedCoordinateChainB, inspectFixedCoordinateChainB } from '../packages/chains/src/chain-b.ts';

const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const json = file => JSON.parse(readFileSync(file, 'utf8'));
const profile = json('solver-pipeline/hosted-chain-b/profile.json');
assert.equal(process.env.GITHUB_ACTIONS, 'true');
assert.equal(process.env.RUNNER_ENVIRONMENT, 'github-hosted');
assert.equal(process.env.RUNNER_OS, 'Linux');
assert.equal(process.env.GITHUB_REPOSITORY, 'wowo515151/crystal-developer');
assert.equal(process.env.GITHUB_REF, 'refs/heads/main');
assert.equal(process.env.GITHUB_EVENT_NAME, 'workflow_dispatch');
assert.equal(process.env.GITHUB_WORKFLOW_REF, 'wowo515151/crystal-developer/.github/workflows/hosted-chain-b.yml@refs/heads/main');
assert.equal(process.env.GITHUB_RUN_ATTEMPT, '1');
assert.equal(process.version, 'v24.22.3');
assert.match(process.env.EXPECTED_SHA || '', /^[a-f0-9]{40}$/u);
assert.equal(process.env.GITHUB_SHA, process.env.EXPECTED_SHA);
assert.match(process.env.PROBE_ID || '', /^[a-f0-9-]{36}$/u);
assert.equal(execFileSync('git', ['rev-parse','HEAD'], {encoding:'utf8'}).trim(), process.env.EXPECTED_SHA);
assert.equal(profile.version, 1);
for (const file of profile.files) {
  assert.equal(hash(readFileSync(file.path)), file.sha256, file.path);
  assert.equal(execFileSync('git', ['rev-parse', `HEAD:${file.path}`], {encoding:'utf8'}).trim(), file.gitBlob);
}
const spec = json('solver-pipeline/packages.json').packages.find(p => p.name === 'openchemlib');
assert.equal(spec.version, '9.26.0'); assert.equal(spec.license, 'BSD-3-Clause');
assert.equal(spec.url, 'https://registry.npmjs.org/openchemlib/-/openchemlib-9.26.0.tgz');
assert.equal(spec.integrity, 'sha512-pbB641c9ykhZC8eRjqQzaaYhMOWiyp2RTsZo/fvgw7fie6fvMkgzsSvK+6/ERSOTZzyZ4X8ukhJG/MxI7aGFMA==');
assert.deepEqual(spec.members, {'package/dist/openchemlib.js':'openchemlib.js', 'package/dist/resources.json':'resources.json', 'package/LICENSE':'openchemlib-LICENSE.txt'});
let phase = 'stage', root, cwd = process.cwd(), result;
const observations = [];
try {
  root = mkdtempSync(path.join(process.env.RUNNER_TEMP, 'chain-b-'));
  writeFileSync(path.join(root,'package.json'), '{"type":"module"}\n');
  writeFileSync(path.join(root,'manifest.json'), JSON.stringify({schema:1,packages:[spec]}));
  process.chdir(root);
  const staged = await stageSolverPackages(root, 'manifest.json');
  assert.equal(staged.packages.length, 1);
  const asset = staged.packages[0];
  assert.equal(asset.archiveSHA256, 'e0f1a844efa178e4000ecf22c88006fff55cc19e1ef374ccf8180fbf5bb946f2');
  const expected = {'package/dist/openchemlib.js':'2d7fb693bc4ee83dbc8d3a2fd3cd7edcc0195ac2af3b5daac948b4f99cede4b3',
    'package/dist/resources.json':'d2741130d5a5546aeebebc43eb3dac937881b04755fefe5925e4b228a56bee14',
    'package/LICENSE':'38dc3aed3def8cc4dd15ac879daa4af9b0d71af86fef82611ca1752497c6f464'};
  assert.equal(asset.files.length, 3);
  for (const f of asset.files) { const bytes = readFileSync(path.join(root,f.publishedPath));
    assert.equal(bytes.length,f.bytes); assert.equal(hash(bytes),expected[f.member]); }
  phase = 'execute';
  const resource = pathToFileURL(path.join(root,'assets/solvers/resources.json')).href;
  globalThis.fetch = async url => { assert.equal(String(url),resource); return new Response(readFileSync(path.join(root,'assets/solvers/resources.json'))); };
  const OCL = await import(pathToFileURL(path.join(root,'assets/solvers/openchemlib.js')).href);
  await OCL.Resources.registerFromUrl(resource);
  const host = createFixedCoordinateChainB(OCL, entry => { if (observations.length < 6) observations.push(entry); });
  await assert.rejects(host.execute(['unknown']));
  await assert.rejects(host.execute(['water','water']));
  const run = await host.execute(['water','methanol']);
  result = run;
  assert.deepEqual(run.results.map(r => r.status), ['succeeded','succeeded']);
  const portable = JSON.parse(JSON.stringify(run));
  const inspected = await inspectFixedCoordinateChainB(portable);
  assert.equal(inspected.trust,'integrity-checked-untrusted');
  const tampered = structuredClone(portable); tampered.results[0].artifact.value.evaluatedXYZ[0][0] += 1;
  await assert.rejects(inspectFixedCoordinateChainB(tampered));
  const aborted = new AbortController(); aborted.abort();
  const cancelled = await host.execute(['water'], aborted.signal);
  assert.equal(cancelled.results[0].status,'cancelled');
  result = { run, inspection: inspected.trust, tamperRejected: true, cancelled: cancelled.results[0].status, asset, observations };
  phase = 'cleanup';
  process.chdir(cwd); rmSync(root,{recursive:true}); root = undefined;
  console.log('HOSTED_CHAIN_B_RESULT=' + JSON.stringify({ state:'passed', sourceCommit:process.env.GITHUB_SHA,
    runId:process.env.GITHUB_RUN_ID, probeId:process.env.PROBE_ID, cleanup:'owned-temp-removed', result }));
} catch (error) {
  process.chdir(cwd);
  if (root) { try { rmSync(root,{recursive:true}); } catch {} }
  console.log('HOSTED_CHAIN_B_RESULT=' + JSON.stringify({ state:'unavailable', phase, sourceCommit:process.env.GITHUB_SHA,
    runId:process.env.GITHUB_RUN_ID, probeId:process.env.PROBE_ID, reason:String(error.message).slice(0,300), result, observations }));
  process.exitCode = 1;
}
