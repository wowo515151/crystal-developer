import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { pagesURL, sha256, safePath, publicPath, canonical, differenceMetadata, normalizeScientificRows, normalizeScientificPayload,
  verifyModuleInventory, loadedModuleProof, requireNativeR1, safeFailure, verifyPublicationReceipt } from './r1-deployed-proof.mjs';

const digest = 'a'.repeat(64);
const source = { repository: 'wowo515151/crystal-developer', ref: 'refs/heads/main', commit: 'b'.repeat(40), workflowRunId: '12', workflowRunAttempt: '3' };
const release = { releaseId: 'r1-tested', source, capabilityScope: { nativeBuild: { r1Enabled: true } } };
const module = { idSHA256: digest, renderedBytes: 10, path: 'apps/web/headless/main.ts' };
function inventory() {
  return { schema: 2, kind: 'production-release-module-inventory', releaseId: release.releaseId,
    sourceCommit: source.commit, source: { ...source }, chunks: [{ file: 'main.js', codeSHA256: digest,
      modules: [{ ...module }], writtenFiles: [{ path: 'assets/main-actual.js', sha256: digest, bytes: 10 }] }] };
}
function rows(suffix = '') {
  return ['a', 'b'].map((name, i) => ({ id: 'evaluation:' + name + suffix, routeId: 'route:' + name + suffix,
    specimenId: 'specimen:' + name, properties: { zt: { status: 'known', value: i ? 0.81 : 1 },
      conditions: { temperature: { value: 500, unit: 'K' }, form: 'pellet' } },
    cost: { id: 'cost:' + name + suffix, routeId: 'route:' + name + suffix,
      perKgAccepted: { status: 'known', value: i ? '40' : '35' }, proof: { sourceFlowHash: digest } },
    provenance: { inputIds: ['route:' + name + suffix], origin: 'synthetic_fixture' } }));
}

test('public paths reject foreign origins, traversal, encoded separators and query payloads as paths', () => {
  assert.equal(publicPath(pagesURL + 'assets/run.js?v=1'), 'assets/run.js');
  assert.equal(publicPath(pagesURL + '?mode=standalone'), 'index.html');
  assert.equal(publicPath(pagesURL + 'headless/'), 'headless/index.html');
  for (const address of ['http://wowo515151.github.io/crystal-developer/assets/run.js',
    'https://example.org/crystal-developer/a.js', pagesURL + '../private.js',
    pagesURL + 'assets/%2e%2e/private.js', pagesURL + 'assets/a%5cb.js']) assert.throws(() => publicPath(address));
  for (const path of ['a//b', '/root', 'a/../b', 'a?payload', 'x\\y']) assert.throws(() => safePath(path));
});

test('R0 and URL-only enable attempts cannot satisfy the native R1 release proof', () => {
  const inputs = { build: { builds: 1, nativeProfile: { r1Enabled: true, allowLoopbackTestOrigin: false } } };
  const manifest = { profile: 'r1', headless: { status: 'available', renderStatus: 'not_requested' },
    identity: { releaseId: release.releaseId, sourceCommit: source.commit } };
  assert.doesNotThrow(() => requireNativeR1(release, inputs, manifest));
  for (const field of ['r1Enabled', 'allowLoopbackTestOrigin']) {
    const changed = structuredClone(inputs); changed.build.nativeProfile[field] = !changed.build.nativeProfile[field];
    assert.throws(() => requireNativeR1(release, changed, manifest));
  }
  assert.throws(() => requireNativeR1(release, inputs, { ...manifest, profile: 'r0' }));
  assert.throws(() => requireNativeR1({ ...release, capabilityScope: { nativeBuild: { r1Enabled: false } } }, inputs, manifest));
});

test('actual requested path AND code hash must identify a reviewed final module receipt', () => {
  const metadata = verifyModuleInventory(inventory(), release);
  assert.equal(loadedModuleProof(metadata, [{ path: 'assets/main-actual.js', sha256: digest }], { minimal: true }).modules, 1);
  assert.throws(() => loadedModuleProof(metadata, [{ path: 'main.js', sha256: digest }]));
  assert.throws(() => loadedModuleProof(metadata, [{ path: 'assets/main-actual.js', sha256: 'c'.repeat(64) }]));
  const forged = inventory(); forged.source.workflowRunAttempt = '4'; assert.throws(() => verifyModuleInventory(forged, release));
  const moved = inventory(); moved.chunks[0].writtenFiles[0].sha256 = 'c'.repeat(64); assert.throws(() => verifyModuleInventory(moved, release));
});

test('headless module exclusion uses actual receipt modules, including Worker receipts', () => {
  for (const packageName of ['react', 'monaco-editor', '3dmol', 'cytoscape', 'chart.js']) {
    const metadata = inventory(); metadata.chunks[0].modules[0].packageName = packageName;
    assert.throws(() => loadedModuleProof(metadata, [{ path: 'assets/main-actual.js', sha256: digest }], { minimal: true }));
  }
  const metadata = inventory(); metadata.chunks[0].modules[0].path = 'apps/web/src/scientific-views.tsx';
  assert.throws(() => loadedModuleProof(metadata, [{ path: 'assets/main-actual.js', sha256: digest }], { minimal: true }));
});

test('scientific normalization preserves physical context, exact money, proof hashes and evidence', () => {
  const first = rows(), second = rows('-fresh').reverse();
  assert.equal(canonical(normalizeScientificRows(first)), canonical(normalizeScientificRows(second)));
  for (const mutate of [value => { value[0].properties.conditions.temperature.value = 600; },
    value => { value[0].cost.perKgAccepted.value = '35.00000000000000000001'; },
    value => { value[0].cost.proof.sourceFlowHash = 'f'.repeat(64); },
    value => { value[0].provenance.origin = 'experimental'; }]) {
    const changed = structuredClone(first); mutate(changed);
    assert.notEqual(canonical(normalizeScientificRows(first)), canonical(normalizeScientificRows(changed)));
  }
  const duplicated = rows(); duplicated[1].id = duplicated[0].id; assert.throws(() => normalizeScientificRows(duplicated));
  const route = { kind: 'routes', routeId: 'route:a', graph: { pressure: { minimum: 2, maximum: 3, unit: 'Pa' } } };
  const freshRoute = { ...route, routeId: 'route:a-fresh' };
  assert.equal(canonical(normalizeScientificPayload(route, first)), canonical(normalizeScientificPayload(freshRoute, rows('-fresh'))));
  freshRoute.graph = { pressure: { minimum: 2, maximum: 4, unit: 'Pa' } };
  assert.notEqual(canonical(normalizeScientificPayload(route, first)), canonical(normalizeScientificPayload(freshRoute, rows('-fresh'))));
});

test('safe failure never includes exception messages, operands, code bodies or stack', () => {
  const error = Object.assign(new Error('SECRET SOURCE BODY'), { code: 'ERR_ASSERTION', actual: { emitted: 'SECRET' }, stack: 'SECRET STACK' });
  assert.deepEqual(safeFailure(error, 'scientific-comparison'), { phase: 'scientific-comparison', code: 'ERR_ASSERTION' });
  assert.equal(JSON.stringify(safeFailure(error, 'bad source text!')).includes('SECRET'), false);
  assert.deepEqual(safeFailure({ code: 'unsafe code body' }, 'read'), { phase: 'read', code: 'UNCLASSIFIED' });
});

test('comparison diagnostics expose only a bounded field allowlist and hashes of the path/values', () => {
  const a = { route: { inputHash: 'a'.repeat(64) } }, b = { route: { inputHash: 'b'.repeat(64) } };
  const result = differenceMetadata(a, b);
  assert.equal(result.field, 'inputHash'); assert.equal(result.depth, 2);
  assert.equal(result.pathSHA256, sha256(JSON.stringify(['route', 'inputHash'])));
  assert.equal(result.leftSHA256, sha256(JSON.stringify(a.route.inputHash)));
  assert.equal(differenceMetadata(a, structuredClone(a)), undefined);
  const withheld = differenceMetadata({ SECRET_KEY_BODY: 'SECRET_VALUE_BODY' }, { SECRET_KEY_BODY: 'different' });
  assert.equal(withheld.field, 'withheld'); assert.equal(JSON.stringify(withheld).includes('SECRET'), false);
  assert.equal(differenceMetadata({}, { extra: 1 }).leftType, 'undefined');
});

test('retry receipt binds verifier identity, original build attempt, artifact and enabled profile', () => {
  const current = { sourceRepository: source.repository, sourceRef: source.ref, sourceCommit: 'd'.repeat(40), workflowRunId: '99', workflowRunAttempt: '1' };
  const target = { sourceCommit: source.commit, runId: '12', attempt: '3', pagesArtifactId: '456',
    releaseId: release.releaseId, releaseSHA256: digest, inventorySHA256: digest, lockSHA256: digest,
    r1Enabled: true, evidenceArtifactId: '789', evidenceArchiveSHA256: digest };
  const env = { EXPECTED_SOURCE_COMMIT: target.sourceCommit, EXPECTED_WORKFLOW_RUN_ID: '12', EXPECTED_WORKFLOW_RUN_ATTEMPT: '3',
    EXPECTED_PAGES_ARTIFACT_ID: '456', EXPECTED_RELEASE_ID: release.releaseId,
    EXPECTED_RELEASE_SHA256: digest, EXPECTED_INVENTORY_SHA256: digest, EXPECTED_LOCK_SHA256: digest };
  const bytes = Buffer.from(JSON.stringify({ ...current, state: 'succeeded', target })); env.VERIFIED_PUBLICATION_RECEIPT_SHA256 = sha256(bytes);
  assert.equal(verifyPublicationReceipt(bytes, env, current).r1Enabled, true);
  assert.throws(() => verifyPublicationReceipt(bytes, { ...env, EXPECTED_WORKFLOW_RUN_ATTEMPT: '4' }, current));
  assert.throws(() => verifyPublicationReceipt(bytes, env, { ...current, workflowRunId: '100' }));
  const disabled = Buffer.from(JSON.stringify({ ...current, state: 'succeeded', target: { ...target, r1Enabled: false } }));
  assert.throws(() => verifyPublicationReceipt(disabled, { ...env, VERIFIED_PUBLICATION_RECEIPT_SHA256: sha256(disabled) }, current));
});

test('single retained user record is bounded canonical inert structure data', () => {
  const bytes = readFileSync('tests/r1-deployed/quarantine-structure.json'); assert.ok(bytes.length < 4096);
  const fixture = JSON.parse(bytes); assert.equal(fixture.kind, 'structure'); assert.equal(fixture.record.kind, 'structure');
  assert.equal(fixture.record.provenance.origin, 'synthetic_fixture'); assert.equal(fixture.id, fixture.record.id);
  assert.equal(fixture.record.sites.length, 2);
});
