import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import { registerHooks } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const sha = value => createHash('sha256').update(value).digest('hex');
assert.equal(process.env.GITHUB_ACTIONS, 'true');
assert.equal(process.env.RUNNER_ENVIRONMENT, 'github-hosted');
assert.equal(process.env.RUNNER_OS, 'Linux');
assert.equal(process.env.GITHUB_REPOSITORY, 'wowo515151/crystal-developer');
assert.match(process.env.EXPECTED_SHA ?? '', /^[a-f0-9]{40}$/);
assert.equal(process.env.GITHUB_SHA, process.env.EXPECTED_SHA);
assert.equal(process.env.GITHUB_RUN_ATTEMPT, '1');
assert.equal(process.version, 'v24.22.3');
assert.ok(!process.env.NODE_OPTIONS && !process.env.NODE_PATH);
const root = realpathSync(process.cwd());
const bytes = readFileSync('solver-pipeline/hosted-declared-detector-chain/runtime-graph.json');
assert.equal(sha(bytes), process.env.PROFILE_SHA256);
const profile = JSON.parse(bytes), allowed = new Map();
for (const [relative, digest] of Object.entries(profile.files)) {
  assert.match(relative, /^(packages|tests)\/[A-Za-z0-9_./-]+\.ts$/);
  assert.ok(!relative.split('/').includes('..'));
  const file = path.join(root, relative);
  assert.ok(lstatSync(file).isFile() && realpathSync(file) === file);
  assert.equal(sha(readFileSync(file)), digest);
  allowed.set(file, digest);
}
const hook = registerHooks({
  resolve(specifier, context, next) {
    assert.ok(specifier.startsWith('.') || specifier.startsWith('file:'));
    const result = next(specifier, context);
    assert.ok(result.url.startsWith('file:') && allowed.has(path.resolve(fileURLToPath(result.url))));
    return result;
  },
  load(url, context, next) {
    const file = path.resolve(fileURLToPath(url));
    assert.ok(allowed.has(file)); assert.equal(sha(readFileSync(file)), allowed.get(file));
    return next(url, context);
  },
});
try {
  const local = file => import(pathToFileURL(path.join(root, file)).href);
  const { runDeclaredDetectorChain, declaredDetectorOperator } = await local('packages/chains/src/chain-declared-detector.ts');
  const { readIssuedDeclaredDetectorStudy } = await local('packages/detectors/src/declared-study.ts');
  const { normalizeSpectrum } = await local('packages/spectra/src/series.ts');
  const { eqeInput, scenario, measured, point } = await local('tests/detectors/fixtures.ts');
  const spectrum=eqeInput(), device=scenario(normalizeSpectrum(spectrum));
  const request={schemaVersion:1,spectrum,scenario:device,point,
    illumination:{kind:'total-power',value:1e-6,unit:'W',coupling:'incident-on-active-area'},noise:measured(device)};
  const run=await runDeclaredDetectorChain(request), node=run.outputs[0];
  assert.equal(node.status,'succeeded');
  const study=readIssuedDeclaredDetectorStudy(node.artifact.value);
  assert.equal(study.result.scientificAdmission,false);
  assert.equal(study.result.sourceAssociation,'caller-declared-not-verified');
  assert.equal(study.result.response.status,'known');
  const expected=0.3226217574939684656427602892228383779;
  assert.ok(Math.abs(study.result.response.value-expected)<=expected*2e-12);
  assert.equal(node.receipt.outputPort,declaredDetectorOperator.output);
  assert.equal(node.receipt.inputsSHA256,run.inputsSHA256);
  assert.equal(node.receipt.scientificAdmission,false);
  assert.throws(()=>readIssuedDeclaredDetectorStudy(structuredClone(study)));
  const unknown=await runDeclaredDetectorChain({...request,illumination:null,noise:null});
  assert.equal(unknown.outputs[0].artifact.value.result.current.status,'unknown');
  assert.equal(unknown.outputs[0].artifact.value.result.noise.status,'unknown');
  const invalid=await runDeclaredDetectorChain({...request,schemaVersion:2});
  assert.equal(invalid.outputs[0].status,'failed');
  const stop=new AbortController(); stop.abort();
  const cancelled=await runDeclaredDetectorChain(request,stop.signal);
  assert.equal(cancelled.outputs[0].status,'cancelled');
  console.log('DECLARED_DETECTOR_CHAIN_REPORT '+JSON.stringify({schema:1,state:'succeeded',
    sourceCommit:process.env.GITHUB_SHA,runId:process.env.GITHUB_RUN_ID,profileSHA256:process.env.PROFILE_SHA256,
    cases:['native-study','unverified-port','oracle','issued-not-serialized','unknowns','invalid','cancelled'],
    scientificAdmission:false,strictTypeCheck:'not-run'}));
} finally { hook.deregister(); }
