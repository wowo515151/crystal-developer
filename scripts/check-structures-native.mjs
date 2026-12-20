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
const profileBytes = readFileSync('solver-pipeline/hosted-structures-native/runtime-graph.json');
assert.equal(sha(profileBytes), process.env.PROFILE_SHA256);
const profile = JSON.parse(profileBytes);
assert.equal(profile.schema, 1);
assert.deepEqual(profile.externalRuntimeImports, []);
assert.deepEqual(profile.unparsedImports, []);
const builtins = new Set(Object.values(profile.edges).flat().filter(value => value.startsWith('node:')));
const allowed = new Map();
for (const [relative, digest] of Object.entries(profile.files)) {
  assert.ok(/^(packages|tests)\/[A-Za-z0-9_./-]+\.ts$/.test(relative) || relative === 'tests/structures/reference-fixture.json');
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
  const { runStructureChecks } = await local('tests/structures/cases.ts');
  const checks = [];
  const results = runStructureChecks(ownedCatalogueContracts, name => checks.push(name));
  assert.equal(results.length, checks.length);
  assert.equal(new Set(checks).size, checks.length);
  assert.deepEqual(checks, ["orthogonal-unit-and-half-coordinate-independent-fixture","skew-row-basis-hand-fraction-oracle","rotated-right-handed-cell-and-unwrapped-translations","singular-left-handed-and-nearly-collinear-cells-rejected","finite-scale-coordinate-and-unit-profile-bounds","strict-dtos-deep-frozen-without-freezing-or-mutating-input","wire-accessors-cycles-classes-and-sparse-arrays-rejected","partial-and-mixed-occupancy-preserved-with-unsupported-diagnostic","duplicate-site-species-and-invalid-occupancy-rejected","occupancy-tolerance-is-declared-without-rounding","phase-and-specimen-fields-remain-distinct-and-preserved","same-formula-polymorph-identities-do-not-merge","identity-graph-cross-kind-duplicates-and-missing-links-rejected","supercell-counts-volume-occupancy-and-hand-image-oracle","supercell-cartesian-image-equivalence-every-site","generated-identity-history-symmetry-and-nonexperimental-status","history-chain-preserved-and-input-serialization-not-frozen","positive-diagonal-shape-and-nonperiodic-restrictions","preallocation-repeat-site-and-numeric-overflow-bounds","new-id-prefix-and-explicit-history-boundary"]);
  console.log('STRUCTURES_NATIVE_REPORT ' + JSON.stringify({ schema: 1, state: 'succeeded',
    sourceCommit: process.env.GITHUB_SHA, runId: process.env.GITHUB_RUN_ID,
    profileSHA256: process.env.PROFILE_SHA256, backend: 'existing-native-structure-core',
    contracts: 'owned-native-catalogue', checks, strictTypeCheck: 'not-run',
    generatedValidators: 'not-run', physicalAdmission: 'none' }));
} finally { hook.deregister(); }
