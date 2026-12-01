import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { pagesURL, sha256, safePath, publicPath, canonical, differenceMetadata, verifyReferenceRouteInput, normalizeScientificRows, normalizeScientificPayload,
  verifyModuleInventory, loadedModuleProof, requireNativeR1, safeFailure, verifyPublicationReceipt,
  buildViewerReferenceSource, verifyViewerReferenceRouteInput, viewerTailSHA256 } from './r1-deployed-proof.mjs';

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

function referenceRouteCase(suffix = 'a') {
  const runId = 'run:' + suffix, referenceSHA256 = 'b21f401ab988a3c2357b275b1736018fb10ea822b6edaa9d0cadbf7b8aaa68e1';
  const catalog = { id: 'catalog:' + suffix, runId, version: '1', hash: digest };
  const scenario = { id: 'scenario:' + suffix, runId, version: '1', hash: 'c'.repeat(64), currency: 'CAD', productSpecId: 'product:hand' };
  const matches = { id: 'collection:matches:' + suffix, runId, rowType: 'material', count: 2 };
  const unknown = { id: 'collection:unknown:' + suffix, runId, rowType: 'material', count: 4 };
  const recipe = { id: 'recipe:hand', steps: [{ id: 'step:hand', activeLaborSeconds: { status: 'known', value: 2 } }] };
  const graph = { id: 'flow:hand', operations: [{ id: 'operation:hand', recipe }], targets: [{ id: 'target:hand', accepted: '1' }] };
  const context = { equipment: { status: 'known', value: [{ classId: 'equipment:hand' }] }, molarMasses: [{ id: 'mass:hand', value: '0.1', unit: 'kg/mol' }] };
  const study = { id: 'study:hand', specimenId: 'specimen:hand', phaseId: 'phase:hand', recipeId: recipe.id,
    binding: { outputSpecimenId: 'specimen:hand', processingHistoryIds: [recipe.id], allowedProducerIds: ['producer:hand'], stableCostOperationId: 'operation:hand' },
    catalogue: { producers: [{ id: 'producer:hand', recipe }] }, context,
    costFlow: { operations: [{ id: 'operation:hand', recipe }] } };
  const saved = { runId, source: { hash: referenceSHA256 }, input: { hash: 'd'.repeat(64) }, manifest: { coverage: {
    catalogues: [{ ref: catalog, coverage: { alias: 'tutorial-solid-state@1' } }],
    scenarios: [{ name: 'baseline', ref: scenario, inputPath: ['costScenarios', 'baseline'] }], collections: [matches, unknown],
  } } };
  // Independent expected preimage spells out the native hash definition. It is
  // not obtained from the function under test or from a claimed status flag.
  const expected = { inputSnapshot: 'd'.repeat(64), catalogHash: digest,
    request: { catalog, targets: matches, scenario,
      product: { form: 'dense-polycrystalline-pellet', acceptedMassKg: 1 },
      limits: { maxSteps: 4, maxStates: 10000, maxRoutesPerTarget: 3 } },
    source: graph, context, links: [{ operationId: 'operation:hand', producerId: 'producer:hand' }] };
  const descriptor = { kind: 'routes', graph, route: { id: 'route:' + suffix, specimenId: 'specimen:hand', phaseId: 'phase:hand',
    producerIds: ['producer:hand'], catalogHash: digest, scenarioHash: 'c'.repeat(64), inputHash: sha256(canonical(expected)) } };
  return { descriptor, saved, studies: [study], referenceSHA256, expected };
}

function viewerRouteCase() {
  const value = referenceRouteCase('viewer'), referenceSource = readFileSync('tests/contracts/r1-reference.ts', 'utf8').replaceAll('\r\n', '\n'), tailSource = readFileSync('tests/r1-deployed/viewer-tail.ts', 'utf8').replaceAll('\r\n', '\n');
  const structureBinding = { structureId: 'jarvis:v11:' + 'f'.repeat(64) + ':JVASP-1002:structure', sourceSnapshotSHA256: 'f'.repeat(64),
    pack: { id: 'crystal:real:curated-v1', version: 'v1:fixture', manifestSHA256: 'e'.repeat(64) } };
  const source = buildViewerReferenceSource({ referenceSource, tailSource, structureId: structureBinding.structureId });
  value.saved.source = { source, hash: sha256(source) };
  value.saved.manifest.packs = [structureBinding.pack];
  value.saved.manifest.coverage.catalogues.push({ ref: { id: 'catalog:real', runId: value.saved.runId, version: structureBinding.pack.version, hash: '9'.repeat(64) },
    manifestSHA256: structureBinding.pack.manifestSHA256, coverage: { alias: 'jarvis-curated@1' } });
  return { ...value, referenceSource, tailSource, structureBinding };
}

test('independent viewer composite proves exact original/tail/structure construction before identical native preimage checks', () => {
  const value = viewerRouteCase(); assert.equal(sha256(value.tailSource), viewerTailSHA256);
  const proof = verifyViewerReferenceRouteInput(value); assert.deepEqual(proof.preimage, value.expected);
  assert.equal(proof.actualHash, value.descriptor.route.inputHash);
  assert.throws(() => verifyReferenceRouteInput(value));
  for (const mutate of [
    value => { value.referenceSource += '\n'; }, value => { value.tailSource += '\n// altered'; },
    value => { value.structureBinding.structureId += '";fake()'; },
    value => { value.saved.source.source += '\n'; value.saved.source.hash = sha256(value.saved.source.source); },
    value => { value.saved.manifest.coverage.catalogues[1].manifestSHA256 = '0'.repeat(64); },
    value => { value.saved.manifest.coverage.catalogues[1].ref.runId = 'run:foreign'; },
    value => { value.saved.manifest.packs = []; }, value => { value.descriptor.route.inputHash = '0'.repeat(64); },
  ]) { const changed = viewerRouteCase(); mutate(changed); assert.throws(() => verifyViewerReferenceRouteInput(changed)); }
});

test('run-bound route hash verifies the complete actual preimage before semantic comparison', () => {
  const a = referenceRouteCase('a'), b = referenceRouteCase('b');
  const checkpoints = [];
  const first = verifyReferenceRouteInput({ ...a, onCheckpoint: (name, metadata) => checkpoints.push({ name, metadata }) });
  const second = verifyReferenceRouteInput(b);
  assert.deepEqual(first.preimage, a.expected); assert.deepEqual(second.preimage, b.expected);
  assert.equal(first.actualHash, a.descriptor.route.inputHash);
  assert.notEqual(first.actualHash, second.actualHash);
  assert.deepEqual(first.preimage.context, second.preimage.context);
  assert.deepEqual(first.preimage.source, second.preimage.source);
  assert.deepEqual(first.preimage.links, second.preimage.links);
  assert.deepEqual(first.materialCounts, { matches: 2, unknown: 4 });
  assert.deepEqual(first.preimage.request.targets, a.saved.manifest.coverage.collections[0]);
  assert.equal(first.preimage.request.targets.count, 2);
  assert.equal(checkpoints.at(-1).name, 'exact-preimage-hash');
  assert.equal(checkpoints.at(-1).metadata.nativeSHA256, first.actualHash);
  assert.equal(JSON.stringify(checkpoints).includes('equipment:hand'), false);
});

test('route proof rejects forged raw hash, changed physical inputs, foreign handles and ambiguous source links', () => {
  for (const mutate of [
    value => { value.descriptor.route.inputHash = 'f'.repeat(64); },
    value => { value.descriptor.graph.targets[0].accepted = '2'; },
    value => { value.studies[0].context.equipment.value[0].classId = 'equipment:other'; },
    value => { value.studies[0].context.molarMasses[0].value = '0.2'; },
    value => { value.saved.manifest.coverage.catalogues[0].ref.runId = 'run:foreign'; },
    value => { value.saved.manifest.coverage.collections[0].id = 'collection:tampered'; },
    value => { value.saved.manifest.coverage.collections[1].count = -1; },
    value => { value.saved.manifest.coverage.collections[1].count = 0.5; },
    value => { value.saved.manifest.coverage.collections[1].count = 101; },
    value => { value.saved.manifest.coverage.collections.push({ ...value.saved.manifest.coverage.collections[0] }); },
    value => { value.studies[0].catalogue.producers.push({ ...value.studies[0].catalogue.producers[0] }); },
    value => { value.studies[0].binding.allowedProducerIds = ['producer:other']; },
    value => { value.studies[0].binding.processingHistoryIds = ['recipe:other']; },
    value => { value.saved.source.hash = 'e'.repeat(64); },
    value => { value.referenceSHA256 = 'e'.repeat(64); },
  ]) {
    const value = structuredClone(referenceRouteCase()); mutate(value);
    assert.throws(() => verifyReferenceRouteInput(value));
  }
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
