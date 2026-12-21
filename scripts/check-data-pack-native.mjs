// Hosted-only native loader qualification. No network or dependency installation.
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
const bytes = readFileSync('solver-pipeline/hosted-data-pack-native/runtime-graph.json');
assert.match(process.env.PROFILE_SHA256 ?? '', /^[a-f0-9]{64}$/);
assert.equal(sha(bytes), process.env.PROFILE_SHA256);
const profile = JSON.parse(bytes);
assert.equal(profile.schema, 1);
assert.deepEqual(profile.externalRuntimeImports, []);
assert.deepEqual(profile.unparsedImports, []);
const builtins = new Set(Object.values(profile.edges).flat().filter(value => value.startsWith('node:')));
const allowed = new Map();
for (const [relative, digest] of Object.entries(profile.files)) {
  assert.match(relative, /^(?:packages|tests|recipe-pipeline|literature-pipeline|reference-pipeline|apps\/web\/public\/data-packs)\/[A-Za-z0-9_./-]+\.(?:ts|mjs|json)$/);
  assert.ok(!relative.split('/').includes('..'));
  assert.match(digest, /^[a-f0-9]{64}$/);
  const file = path.join(root, relative);
  assert.ok(lstatSync(file).isFile() && realpathSync(file) === file);
  assert.equal(sha(readFileSync(file)), digest);
  allowed.set(file, digest);
}
// This is the existing native source allowlist guard, with normal resolution only.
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
    assert.ok(allowed.has(file)); assert.equal(sha(readFileSync(file)), allowed.get(file));
    return next(url, context);
  },
});
try {
  const local = file => import(pathToFileURL(path.join(root, file)).href);
  const { runPackCases } = await local('tests/data-packs/cases.mjs');
  const { createDataQueryFixture } = await local('tests/data-query/cases.mjs');
  const { CatalogueRegistry, catalogueSnapshot } = await local('packages/data/src/catalogue.ts');
  const { ownedCatalogueContracts, ownedProjectSchemaPins, createOwnedProjectStore } = await local('packages/projects/src/owned-project-contracts.ts');
  const { validateNativeMaterialRow } = await local('packages/data/src/native-material-row.ts');
  const { RationalArithmetic } = await local('packages/core/src/rational.ts');
  const { FinancialArithmetic } = await local('packages/economics/src/decimal.ts');
  const { MemoryProjectBackend } = await local('packages/projects/src/store.ts');
  const validators = { ...ownedCatalogueContracts, validateMaterialRow: validateNativeMaterialRow };
  const arithmetic = () => new RationalArithmetic();
  const cases = [], checks = [];
  await runPackCases(row => { assert.equal(row.state, 'passed'); cases.push(row.name); });
  assert.deepEqual(cases, profile.cases);
  const check = async (name, fn) => { await fn(); checks.push(name); };
  const make = modify => createDataQueryFixture(validators, arithmetic, modify);
  const open = f => f.registry.open('tutorial-solid-state@1');
  await check('native-authored-identity-kinds', async () => {
    const s = catalogueSnapshot(await open(make()));
    assert.equal(s.coverage.state, 'complete-needed-kinds');
    assert.deepEqual(['compositions','phases','structures','specimens','properties'].map(k => s.tables[k].size), [1,1,1,2,2]);
  });
  await check('resealed-source-claim-rolls-back-whole-shard', async () => {
    const f = make(records => { records.specimens[1].provenance.sources[0].snapshotHash = 'f'.repeat(64); });
    const s = catalogueSnapshot(await open(f));
    assert.equal(s.coverage.state, 'partial'); assert.equal(s.tables.specimens.size, 0);
    assert.ok(s.coverage.missingShards.some(x => x.id === 'shard:specimens' && x.reason === 'DATA_CORRUPT'));
  });
  await check('missing-and-corrupt-resource-remain-partial', async () => {
    for (const mode of ['missing','corrupt']) {
      const f = make(), url = f.pointer.baseURL + 'properties.json';
      if (mode === 'missing') f.requests.delete(url); else f.requests.set(url, new TextEncoder().encode('[]'));
      const s = catalogueSnapshot(await open(f));
      assert.equal(s.coverage.state, 'partial'); assert.equal(s.tables.properties.size, 0);
      assert.ok(s.coverage.missingShards.some(x => x.id === 'shard:properties' &&
        x.reason === (mode === 'missing' ? 'COVERAGE_UNAVAILABLE' : 'DATA_CORRUPT')));
    }
  });
  await check('budget-and-cancel-are-not-complete', async () => {
    const f = make();
    const limited = catalogueSnapshot(await f.registry.open('tutorial-solid-state@1', {
      budget: { maxRecords: 1, maxShards: 64, maxBytes: 16777216, maxMilliseconds: 5000 } }));
    assert.equal(limited.coverage.state, 'limited');
    const abort = new AbortController(); abort.abort();
    await assert.rejects(() => f.registry.open('tutorial-solid-state@1', { signal: abort.signal }), e => e.code === 'CANCELLED');
  });
  const folder = 'synthetic_v1-1220224a2421b2b5497d5d02812d8cdd4f235893a213514749d78d51ecff180b';
  const baseURL = 'https://catalogue.invalid/crystal-developer/data-packs/packs/' + folder + '/';
  const pointer = { baseURL, manifestPath: 'manifest.json', id: 'crystal:synthetic:curated-v1',
    version: 'v1-1220224a2421b2b5497d5d02812d8cdd4f235893a213514749d78d51ecff180b',
    manifestSHA256: '64dc0a10df82b2471a6eb12a56d08e7b1e8dca402094294ae7ed312d5dc1d1ec' };
  const manifestPath = 'apps/web/public/data-packs/packs/' + folder + '/';
  const manifestBytes = readFileSync(manifestPath + 'manifest.json');
  assert.equal(sha(manifestBytes), pointer.manifestSHA256);
  const manifest = JSON.parse(manifestBytes), resources = new Map([[baseURL + 'manifest.json', manifestBytes]]);
  for (const shard of manifest.shards) {
    const file = manifestPath + shard.path;
    assert.ok(allowed.has(path.resolve(root, file)));
    const data = readFileSync(file); assert.equal(sha(data), shard.sha256);
    resources.set(baseURL + shard.path, data);
  }
  const cache = new Map(), calls = [];
  const registry = new CatalogueRegistry('https://catalogue.invalid', { 'tutorial-solid-state@1': pointer }, {
    sha256: async b => sha(b), hashText: async t => sha(t), now: () => performance.now(),
    yieldControl: async () => {}, createArithmetic: arithmetic, createMoney: () => new FinancialArithmetic(),
    cache: { get: async k => cache.get(k)?.slice(), put: async (k,b) => { cache.set(k,b.slice()); }, remove: async k => { cache.delete(k); } },
    fetch: async (url, bound) => {
      calls.push(url); const data = resources.get(url);
      if (!data) return { status: 404, url, bytes: new Uint8Array() };
      assert.ok(data.length <= bound); return { status: 200, url, bytes: new Uint8Array(data) };
    },
  }, validators);
  await check('pinned-synthetic-pack-all-present-kinds', async () => {
    const s = catalogueSnapshot(await registry.open('tutorial-solid-state@1'));
    assert.equal(s.coverage.state, 'complete-needed-kinds'); assert.equal(s.coverage.records, 30);
    assert.deepEqual(['compositions','phases','structures','specimens','properties','recipes','index'].map(k => s.tables[k].size), [7,7,0,2,8,4,2]);
  });
  await check('cache-eviction-preserves-owned-project-and-source', async () => {
    const store = createOwnedProjectStore(new MemoryProjectBackend(), { hash: async t => sha(t), timestamp: () => new Date().toISOString() });
    const source = { documentId: 'document:pack-custody', revision: 1, source: '// authored cache fixture', hash: sha('// authored cache fixture') };
    const doc = { source, input: { revision: 1, schemaId: 'urn:crystal:v1:JsonRecord', schemaVersion: '1',
      schemaHash: ownedProjectSchemaPins.JsonRecord, inputs: {}, hash: sha('{}') },
      packs: [{ id: pointer.id, version: pointer.version, manifestSHA256: pointer.manifestSHA256 }],
      priceOverrides: {}, authoredRecords: [], preferences: {} };
    await store.create('project:pack-custody', 'Pack cache fixture', doc);
    const before = await store.export('project:pack-custody'), fetchCount = calls.length;
    await registry.open('tutorial-solid-state@1'); assert.equal(calls.length, fetchCount);
    cache.clear(); await registry.open('tutorial-solid-state@1');
    assert.ok(calls.length > fetchCount); assert.equal(await store.export('project:pack-custody'), before);
  });
  console.log('DATA_PACK_NATIVE_REPORT ' + JSON.stringify({ schema: 1, state: 'succeeded',
    sourceCommit: process.env.GITHUB_SHA, runId: process.env.GITHUB_RUN_ID, profileSHA256: process.env.PROFILE_SHA256,
    cases, checks, scope: 'Native no-install, synthetic resources and injected cache/transport faults only.',
    browser: 'not-run', actualQuota: 'not-run', generatedCompiler: 'not-run', realData: 'not-admitted' }));
} finally { hook.deregister(); }
