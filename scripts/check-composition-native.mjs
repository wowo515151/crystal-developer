// Proposed hosted-only runner. Review the workflow and full source profile before use.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import { registerHooks } from 'node:module';
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';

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
assert.match(process.env.PROFILE_SHA256 ?? '', /^[a-f0-9]{64}$/);
const root = realpathSync(process.cwd());
const profileBytes = readFileSync('solver-pipeline/hosted-composition-native/runtime-graph.json');
assert.equal(sha(profileBytes), process.env.PROFILE_SHA256);
const profile = JSON.parse(profileBytes);
assert.equal(profile.schema, 1);
assert.deepEqual(profile.externalRuntimeImports, []);
assert.deepEqual(profile.unparsedImports, []);
const builtins = new Set(Object.values(profile.edges).flat().filter(value => value.startsWith('node:')));
const allowed = new Map();
for (const [relative, digest] of Object.entries(profile.files)) {
  assert.match(relative, /^(packages|tests)\/[A-Za-z0-9_./-]+\.ts$/);
  assert.ok(!relative.split('/').includes('..'));
  assert.match(digest, /^[a-f0-9]{64}$/);
  const file = path.join(root, relative);
  assert.ok(lstatSync(file).isFile() && realpathSync(file) === file);
  assert.equal(sha(readFileSync(file)), digest);
  allowed.set(file, digest);
}
const hook = registerHooks({
  resolve(specifier, context, next) {
    if (specifier.startsWith('node:')) { assert.ok(builtins.has(specifier), 'builtin outside reviewed graph'); return next(specifier, context); }
    assert.ok(specifier.startsWith('.') || specifier.startsWith('file:'), 'foreign import held');
    const result = next(specifier, context);
    assert.ok(result.url.startsWith('file:'), 'non-file module held');
    assert.ok(allowed.has(path.resolve(fileURLToPath(result.url))), 'module outside reviewed profile');
    return result;
  },
  load(url, context, next) {
    if (url.startsWith('node:')) { assert.ok(builtins.has(url), 'builtin outside reviewed graph'); return next(url, context); }
    const file = path.resolve(fileURLToPath(url));
    assert.ok(allowed.has(file), 'load outside reviewed profile');
    assert.equal(sha(readFileSync(file)), allowed.get(file));
    return next(url, context);
  },
});
try {
  const local = file => import(pathToFileURL(path.join(root, file)).href);
  const { ownedCatalogueContracts } = await local('packages/projects/src/owned-project-contracts.ts');
  const { runNativeCompositionChecks } = await local('tests/composition/native-checks.ts');
  const checks = [];
  runNativeCompositionChecks(ownedCatalogueContracts, (name, run) => {
    run(); checks.push(name);
  });
  assert.equal(new Set(checks).size, checks.length);
  assert.deepEqual(checks, ["formula:Ca3(PO4)2","formula:K4[Fe(CN)6]","formula:CuSO4\u00b75H2O","formula:Fe0.125O0.375","formula:Al2(SO4)3\u00b718H2O","formula:K4[ON(SO3)2]2","formula:CuSO4.5H2O","formula:Fe1.5O","formula:H2.5O","formula:H9007199254740993","formula:(OH)0.5","formula:H2O2","unsupported:Fe1-xO","unsupported:Fe1-\u03b4O","unsupported:Fe1-deltaO","unsupported:Xx2","unsupported:NaCL","unsupported:H0","unsupported:H-1","unsupported:NH4+","unsupported:SO4^2-","unsupported:Fe(s)","unsupported:H2O(l)","unsupported:Ca(OH","unsupported:Ca()2","unsupported:K[OH)2","unsupported:H1/2O","unsupported:2H2O","unsupported:H2O\u00b7","unsupported:H2O..5H2O","unsupported:H1e3","unsupported:H.5","unsupported:H01","unsupported:H2 O","unsupported:H\u2082O","unsupported:D2O","unsupported:(H\u00b7O)2","exact-decimals-and-beyond-float","canonical-and-signed-internal-rationals","invalid-positive:0","invalid-positive:-1","invalid-positive:1/0","invalid-positive:01","invalid-positive:1/02","invalid-positive:1.5","invalid-positive:NaN","invalid-positive:Infinity","invalid-positive:1e3","invalid-positive:1 1/2","invalid-positive:0.(3)","invalid-positive:","canonical-numeric-bounds-and-operation-budget","unforgeable-request-local-rational-values","native-budget-override-cannot-raise-private-ceiling","formula-depth-length-and-segment-budgets","authoritative-explicit-composition-and-canonical-amounts","duplicate-and-zero-explicit-entries-denied","known-charge-state-phase-kept-separate","same-composition-does-not-merge-polymorphs","missing-and-malformed-charge-state-not-inferred","water-exact-with-explicit-gas","independent-iron-oxide-carbon-monoxide-totals","exact-decomposition-rational-oxygen","calcium-carbonate-decomposition","ionic-charge-conservation","charge-mismatch-not-hidden-by-element-balance","missing-oxygen-not-supplied-implicitly","beyond-float-conservation-mismatch","positive-tiny-residual-is-not-zero","approximate-and-unknown-basis-cannot-claim-exact","unknown-charge-does-not-default-neutral","invalid-coefficients-and-empty-dimension-denied","wire-getters-cycles-and-nonfinite-rejected-without-access"]);
  console.log('COMPOSITION_NATIVE_REPORT ' + JSON.stringify({ schema: 1, state: 'succeeded',
    sourceCommit: process.env.GITHUB_SHA, runId: process.env.GITHUB_RUN_ID,
    profileSHA256: process.env.PROFILE_SHA256, backend: 'existing-native-ratio',
    contracts: 'owned-native-catalogue', checks, strictTypeCheck: 'not-run',
    fractionApiSmoke: 'not-run', generatedValidators: 'not-run', physicalAdmission: 'none' }));
} finally { hook.deregister(); }
