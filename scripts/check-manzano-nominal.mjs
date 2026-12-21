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
const profileBytes = readFileSync('solver-pipeline/hosted-manzano-nominal/runtime-graph.json');
assert.match(process.env.PROFILE_SHA256 ?? '', /^[a-f0-9]{64}$/);
assert.equal(sha(profileBytes), process.env.PROFILE_SHA256);
const profile = JSON.parse(profileBytes);
assert.equal(profile.schema, 1);
const allowed = new Map();
for (const [relative, digest] of Object.entries(profile.files)) {
  assert.match(relative, /^packages\/[A-Za-z0-9_./-]+\.(ts|mjs)$/);
  assert.ok(!relative.split('/').includes('..'));
  assert.match(digest, /^[a-f0-9]{64}$/);
  const file = path.join(root, relative);
  assert.ok(lstatSync(file).isFile() && realpathSync(file) === file);
  assert.equal(sha(readFileSync(file)), digest);
  allowed.set(file, digest);
}
const hook = registerHooks({
  resolve(specifier, context, next) {
    assert.ok(specifier.startsWith('.') || specifier.startsWith('file:'), 'foreign import held');
    const result = next(specifier, context);
    assert.ok(result.url.startsWith('file:') && allowed.has(path.resolve(fileURLToPath(result.url))));
    return result;
  },
  load(url, context, next) {
    assert.ok(url.startsWith('file:'));
    const file = path.resolve(fileURLToPath(url));
    assert.ok(allowed.has(file));
    assert.equal(sha(readFileSync(file)), allowed.get(file));
    return next(url, context);
  },
});
try {
  const { calculateTeBi2Te3OutOfPlaneReference } = await import(pathToFileURL(path.join(root, 'packages/thermoelectric/src/source-reference.ts')).href);
  const result = await calculateTeBi2Te3OutOfPlaneReference();
  assert.equal(result.scope, 'source-reference-only');
  assert.equal(result.scientificAdmission, false);
  assert.equal(result.sourceSnapshot.source.doi, '10.1038/srep19129');
  assert.equal(result.sourceSnapshot.source.license, 'CC BY 4.0');
  assert.equal(result.sourceSnapshot.point.reportedZT.value, 0.104);
  assert.deepEqual(result.curves.map(curve => curve.quantity), ['seebeck', 'conductivity', 'kappa-total']);
  for (const curve of result.curves) {
    assert.equal(curve.context.direction, 'out-of-plane, perpendicular to substrate');
    assert.equal(curve.identity.specimenId, 'source-local:10.1038/srep19129:Bi2Te3:300K:out-of-plane:[110]-film-class');
    assert.equal(curve.samples.length, 1);
    assert.equal(curve.samples[0].temperatureK, 300);
  }
  const zt = result.calculation.zt;
  assert.equal(zt.status, 'known');
  assert.equal(zt.conditional, true);
  assert.equal(result.calculation.scientificAdmission, false);
  const absoluteDifference = Math.abs(zt.value - 0.104);
  assert.ok(Number.isFinite(absoluteDifference) && absoluteDifference <= 0.0005, 'published nominal ZT rounding comparison failed');
  console.log('MANZANO_NOMINAL_REPORT ' + JSON.stringify({ schema: 1, state: 'succeeded',
    sourceCommit: process.env.GITHUB_SHA, runId: process.env.GITHUB_RUN_ID, profileSHA256: process.env.PROFILE_SHA256,
    nominalZT: zt.value, publishedCalculatedZT: 0.104, absoluteDifference, tolerance: 0.0005,
    scope: 'conditional-source-class-nominal-rounding-only', scientificAdmission: false }));
} finally { hook.deregister(); }
