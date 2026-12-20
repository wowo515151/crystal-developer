// Hosted-only functional qualification of the original native property/process cases.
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
const root = realpathSync(process.cwd());
const bytes = readFileSync('solver-pipeline/hosted-property-process-native/runtime-graph.json');
assert.match(process.env.PROFILE_SHA256 ?? '', /^[a-f0-9]{64}$/);
assert.equal(sha(bytes), process.env.PROFILE_SHA256);
const profile = JSON.parse(bytes);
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
    if (specifier.startsWith('node:')) { assert.ok(builtins.has(specifier)); return next(specifier, context); }
    assert.ok(specifier.startsWith('.') || specifier.startsWith('file:'), 'foreign import held');
    const result = next(specifier, context);
    assert.ok(result.url.startsWith('file:') && allowed.has(path.resolve(fileURLToPath(result.url))));
    return result;
  },
  load(url, context, next) {
    if (url.startsWith('node:')) { assert.ok(builtins.has(url)); return next(url, context); }
    const file = path.resolve(fileURLToPath(url));
    assert.ok(allowed.has(file));
    assert.equal(sha(readFileSync(file)), allowed.get(file));
    return next(url, context);
  },
});
try {
  const local = file => import(pathToFileURL(path.join(root, file)).href);
  const { ownedCatalogueContracts: contracts } = await local('packages/projects/src/owned-project-contracts.ts');
  const { RationalArithmetic } = await local('packages/core/src/rational.ts');
  const { validateReaction } = await local('packages/core/src/reaction.ts');
  const { runPropertyCases } = await local('tests/properties/cases.ts');
  const { runProcessCases } = await local('tests/process/cases.ts');
  const properties = [], processCases = [];
  let recomputations = 0;
  const processContracts = { validateProvenance: contracts.validateProvenance,
    validateReaction: record => { recomputations++; return validateReaction(record, contracts, new RationalArithmetic()); } };
  runPropertyCases(contracts, row => properties.push(row.name));
  runProcessCases(processContracts, row => processCases.push(row.name));
  for (const [rows, expected] of [[properties, profile.propertyCases], [processCases, profile.processCases]]) {
    assert.deepEqual(rows, expected);
    assert.equal(new Set(rows).size, rows.length);
    assert.ok(rows.every(name => /^[A-Za-z0-9 -]{1,180}$/.test(name)));
  }
  assert.ok(recomputations > 20);
  console.log('PROPERTY_PROCESS_NATIVE_REPORT ' + JSON.stringify({ schema: 1, state: 'succeeded',
    sourceCommit: process.env.GITHUB_SHA, runId: process.env.GITHUB_RUN_ID, profileSHA256: process.env.PROFILE_SHA256,
    properties, processCases, recomputations, backend: 'existing-native-ratio', contracts: 'owned-native-catalogue',
    strictTypeCheck: 'not-run', physicalAdmission: 'none' }));
} finally { hook.deregister(); }
