import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';

export const pagesURL = 'https://wowo515151.github.io/crystal-developer/';
export const sha256 = value => createHash('sha256').update(value).digest('hex');
const hash = /^[a-f0-9]{64}$/;
const forbiddenPackages = new Set(['react', 'react-dom', 'scheduler', 'monaco-editor', '3dmol', 'cytoscape', 'chart.js', '@tanstack/react-table']);

export function safePath(value) {
  assert.equal(typeof value, 'string');
  assert.ok(value.length <= 512 && /^[A-Za-z0-9_./@+-]+$/.test(value));
  assert.ok(value.split('/').every(part => part && part !== '.' && part !== '..'));
  return value;
}

export function publicPath(address) {
  assert.equal(typeof address, 'string');
  assert.ok(!/%(?:2e|2f|5c)/i.test(address) && !address.includes('\\'));
  assert.ok(!/\/\.{1,2}(?:\/|[?#]|$)/.test(address));
  const url = new URL(address), base = new URL(pagesURL);
  assert.equal(url.protocol, 'https:'); assert.equal(url.origin, base.origin);
  assert.ok(url.pathname.startsWith(base.pathname));
  assert.equal(url.username + url.password, '');
  // Queries may be browser/Vite cache tags. They cannot select a different payload path.
  const relative = decodeURIComponent(url.pathname.slice(base.pathname.length));
  return safePath(relative === '' || relative.endsWith('/') ? relative + 'index.html' : relative);
}

export function canonical(value) {
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  if (value && typeof value === 'object') return '{' + Object.keys(value).sort().map(key => JSON.stringify(key) + ':' + canonical(value[key])).join(',') + '}';
  return JSON.stringify(value);
}

/** Locate a mismatch without returning a value, arbitrary key or exception body. */
export function differenceMetadata(left, right) {
  const safeFields = new Set(['sourceHash', 'inputHash', 'emittedHash', 'releaseId', 'sdk', 'compiler', 'runtime',
    'version', 'hash', 'manifestSHA256', 'count', 'runId', 'scenarioHash', 'catalogHash', 'renderStatus', 'id']);
  let visited = 0;
  const find = (a, b, path) => {
    assert.ok(++visited <= 100000 && path.length <= 64);
    if (a === b) return undefined;
    const type = value => value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value;
    if (type(a) === type(b) && a !== null && typeof a === 'object') {
      for (const key of [...new Set([...Object.keys(a), ...Object.keys(b)])].sort()) {
        const found = find(a[key], b[key], [...path, key]);
        if (found) return found;
      }
      return undefined;
    }
    const digest = value => sha256(value === undefined ? 'undefined' : canonical(value));
    return { pathSHA256: sha256(JSON.stringify(path)), depth: path.length,
      field: safeFields.has(path.at(-1)) ? path.at(-1) : 'withheld',
      leftType: type(a), rightType: type(b), leftSHA256: digest(a), rightSHA256: digest(b) };
  };
  return find(left, right, []);
}

/** Reconstruct only the unchanged, hash-pinned public R1 literal's plan call.
 * Studies must come from recipe shards already verified against the bound
 * publication manifest and inventory. No expected/observed oracle is used.
 */
export function verifyReferenceRouteInput({ descriptor, saved, studies, referenceSHA256, onCheckpoint = () => {} }) {
  onCheckpoint('source-binding');
  assert.equal(referenceSHA256, 'b21f401ab988a3c2357b275b1736018fb10ea822b6edaa9d0cadbf7b8aaa68e1');
  assert.equal(saved.source.hash, referenceSHA256);
  assert.equal(saved.manifest.coverage.catalogues.length, 1);
  return verifyExactReferencePreimage({ descriptor, saved, studies, catalogue: saved.manifest.coverage.catalogues[0], onCheckpoint });
}

export const viewerTailSHA256 = '4a3d3e45cc19dbf0911e0c9eec426350281197107b70b0c04e8f6e19c73ba316';
export function buildViewerReferenceSource({ referenceSource, tailSource, structureId }) {
  assert.equal(sha256(referenceSource), 'b21f401ab988a3c2357b275b1736018fb10ea822b6edaa9d0cadbf7b8aaa68e1');
  assert.equal(sha256(tailSource), viewerTailSHA256);
  assert.match(structureId, /^jarvis:v11:[a-f0-9]{64}:JVASP-[1-9][0-9]*:structure$/);
  const original = 'export default async function main(ctx: StudyContext): Promise<void> {';
  assert.equal(referenceSource.split(original).length, 2); assert.equal(referenceSource.includes('originalMain'), false);
  assert.equal(tailSource.split('__VERIFIED_REAL_STRUCTURE_ID__').length, 2);
  return referenceSource.replace(original, 'async function originalMain(ctx: StudyContext): Promise<void> {') + '\n'
    + tailSource.replace('__VERIFIED_REAL_STRUCTURE_ID__', JSON.stringify(structureId));
}

/** Exact bounded first-party composite, never a generic alternative source flag. */
export function verifyViewerReferenceRouteInput({ descriptor, saved, studies, referenceSource, tailSource, structureBinding, onCheckpoint = () => {} }) {
  onCheckpoint('composite-source-binding');
  const source = buildViewerReferenceSource({ referenceSource, tailSource, structureId: structureBinding.structureId });
  assert.equal(saved.source.source, source); assert.equal(saved.source.hash, sha256(source));
  assert.match(structureBinding.sourceSnapshotSHA256, hash);
  assert.ok(structureBinding.structureId.startsWith('jarvis:v11:' + structureBinding.sourceSnapshotSHA256 + ':'));
  const coverage = saved.manifest.coverage;
  assert.equal(coverage.catalogues.length, 2);
  const synthetic = coverage.catalogues.filter(entry => entry.coverage.alias === 'tutorial-solid-state@1');
  const real = coverage.catalogues.filter(entry => entry.coverage.alias === 'jarvis-curated@1');
  assert.equal(synthetic.length, 1); assert.equal(real.length, 1);
  assert.equal(real[0].manifestSHA256, structureBinding.pack.manifestSHA256);
  assert.equal(real[0].ref.runId, saved.runId); assert.equal(real[0].ref.version, structureBinding.pack.version);
  assert.ok(saved.manifest.packs.some(pack => canonical(pack) === canonical(structureBinding.pack)));
  return verifyExactReferencePreimage({ descriptor, saved, studies, catalogue: synthetic[0], onCheckpoint });
}

function verifyExactReferencePreimage({ descriptor, saved, studies, catalogue, onCheckpoint }) {
  assert.equal(descriptor.kind, 'routes');
  const route = descriptor.route, graph = descriptor.graph, coverage = saved.manifest.coverage;
  onCheckpoint('coverage-counts', { studies: studies.length, catalogues: coverage.catalogues.length, scenarios: coverage.scenarios.length });
  assert.ok(Array.isArray(studies) && studies.length > 0 && studies.length <= 16);
  assert.equal(coverage.scenarios.length, 1);
  const scenario = coverage.scenarios[0];
  onCheckpoint('catalogue-scenario-binding');
  assert.equal(catalogue.coverage.alias, 'tutorial-solid-state@1');
  assert.equal(scenario.name, 'baseline');
  assert.deepEqual(scenario.inputPath, ['costScenarios', 'baseline']);
  const materials = coverage.collections.filter(ref => ref.rowType === 'material');
  onCheckpoint('material-handles', { materialCollections: materials.length, counts: materials.map(ref => ref.count) });
  // searchMaterials issues matches then unknown; the unchanged literal does
  // one material search and plans from its two matches, never its unknowns.
  assert.equal(materials.length, 2); assert.equal(materials[0].count, 2);
  // The unknown subjects are not plan inputs. Retain their actual native count
  // (and compare their entire ref in the saved manifest), rather than confuse
  // material-search unknowns with the separately computed ranking unknowns.
  assert.ok(Number.isSafeInteger(materials[1].count) && materials[1].count >= 0 && materials[1].count <= 100);
  onCheckpoint('run-handle-binding');
  for (const ref of [catalogue.ref, scenario.ref, ...materials]) assert.equal(ref.runId, saved.runId);
  assert.equal(new Set([catalogue.ref.id, scenario.ref.id, ...materials.map(ref => ref.id)]).size, 4);
  onCheckpoint('route-catalogue-scenario-hashes');
  assert.equal(route.catalogHash, catalogue.ref.hash); assert.equal(route.scenarioHash, scenario.ref.hash);
  const selected = studies.filter(study => study.specimenId === route.specimenId && study.phaseId === route.phaseId
    && study.binding.outputSpecimenId === route.specimenId);
  onCheckpoint('study-binding', { matchingStudies: selected.length });
  assert.equal(selected.length, 1);
  const study = selected[0];
  onCheckpoint('operation-shape', { operations: graph.operations.length });
  assert.ok(Array.isArray(graph.operations) && graph.operations.length === 1);
  onCheckpoint('processing-history');
  assert.deepEqual(graph.operations.map(operation => operation.recipe.id), study.binding.processingHistoryIds);
  assert.equal(study.recipeId, study.binding.processingHistoryIds[0]);
  const links = graph.operations.map(operation => {
    const producers = study.catalogue.producers.filter(producer => route.producerIds.includes(producer.id)
      && canonical(producer.recipe) === canonical(operation.recipe) && canonical(producer.reaction) === canonical(operation.reaction));
    const priced = study.costFlow.operations.filter(candidate => canonical(candidate.recipe) === canonical(operation.recipe)
      && canonical(candidate.reaction) === canonical(operation.reaction));
    onCheckpoint('producer-cost-candidates', { matchingProducers: producers.length, matchingCostOperations: priced.length });
    assert.equal(producers.length, 1); assert.equal(priced.length, 1);
    onCheckpoint('operation-identity-allowlist');
    assert.equal(operation.id, priced[0].id); assert.equal(operation.id, study.binding.stableCostOperationId);
    assert.ok(study.binding.allowedProducerIds.includes(producers[0].id));
    return { operationId: operation.id, producerId: producers[0].id };
  });
  onCheckpoint('selected-producers');
  assert.deepEqual(route.producerIds, links.map(link => link.producerId));
  const preimage = {
    inputSnapshot: saved.input.hash,
    catalogHash: catalogue.ref.hash,
    request: {
      catalog: catalogue.ref, targets: materials[0], scenario: scenario.ref,
      product: { form: 'dense-polycrystalline-pellet', acceptedMassKg: 1 },
      limits: { maxSteps: 4, maxStates: 10000, maxRoutesPerTarget: 3 },
    },
    source: graph,
    context: { equipment: study.context.equipment, molarMasses: study.context.molarMasses ?? [] },
    links,
  };
  const actualHash = sha256(canonical(preimage));
  onCheckpoint('exact-preimage-hash', { reconstructedSHA256: actualHash,
    nativeSHA256: hash.test(route.inputHash) ? route.inputHash : null });
  assert.equal(actualHash, route.inputHash);
  return { preimage, actualHash, studyId: study.id,
    materialCounts: { matches: materials[0].count, unknown: materials[1].count } };
}

/** Only fresh native evaluation/route/cost identities change between independent runs. */
export function normalizeScientificRows(rows) {
  return normalizeScientificPayload(rows, rows).sort((a, b) => a.specimenId.localeCompare(b.specimenId));
}

export function normalizeScientificPayload(value, rows) {
  assert.ok(Array.isArray(rows) && rows.length === 2);
  const ids = new Map(), subjects = new Set();
  for (const row of rows) {
    assert.equal(typeof row.specimenId, 'string'); assert.ok(!subjects.has(row.specimenId)); subjects.add(row.specimenId);
    assert.match(row.id, /^evaluation:/); assert.match(row.routeId, /^route:/); assert.match(row.cost.id, /^cost:/);
    assert.equal(row.cost.routeId, row.routeId);
    for (const [id, role] of [[row.id, 'evaluation'], [row.routeId, 'route'], [row.cost.id, 'cost']]) {
      assert.ok(!ids.has(id)); ids.set(id, 'issued:' + role + ':' + row.specimenId);
    }
  }
  const visit = value => {
    if (typeof value === 'string') return ids.get(value) ?? value;
    if (Array.isArray(value)) return value.map(visit);
    if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, visit(item)]));
    return value;
  };
  return visit(value);
}

export function verifyModuleInventory(metadata, release) {
  assert.equal(metadata.schema, 2); assert.equal(metadata.kind, 'production-release-module-inventory');
  assert.equal(metadata.releaseId, release.releaseId); assert.equal(metadata.sourceCommit, release.source.commit);
  for (const key of ['repository', 'ref', 'commit', 'workflowRunId', 'workflowRunAttempt']) assert.equal(metadata.source[key], release.source[key]);
  assert.ok(Array.isArray(metadata.chunks) && metadata.chunks.length > 0 && metadata.chunks.length <= 5000);
  for (const chunk of metadata.chunks) {
    assert.match(chunk.codeSHA256, hash);
    assert.ok(Array.isArray(chunk.modules) && chunk.modules.length <= 50000);
    assert.ok(Array.isArray(chunk.writtenFiles) && chunk.writtenFiles.length > 0);
    for (const file of chunk.writtenFiles) { safePath(file.path); assert.equal(file.sha256, chunk.codeSHA256); }
    for (const item of chunk.modules) {
      assert.match(item.idSHA256, hash);
      if (item.path !== undefined) {
        assert.ok(/^[A-Za-z0-9_./@+% -]{1,512}$/.test(item.path));
        assert.ok(item.path.split('/').every(part => part && part !== '.' && part !== '..'));
      }
      if (item.packageName !== undefined) assert.ok(/^(?:@[A-Za-z0-9_.-]+\/)?[A-Za-z0-9_.-]+$/.test(item.packageName));
    }
  }
  return metadata;
}

/** A filename by itself cannot prove which modules a requested chunk contains. */
export function loadedModuleProof(metadata, loaded, { minimal = false } = {}) {
  assert.ok(Array.isArray(loaded) && loaded.length > 0 && loaded.length <= 5000);
  const packages = new Set(), moduleIDs = new Set();
  for (const file of loaded) {
    safePath(file.path); assert.match(file.sha256, hash);
    const chunks = metadata.chunks.filter(chunk => chunk.codeSHA256 === file.sha256
      && chunk.writtenFiles.some(written => written.path === file.path && written.sha256 === file.sha256));
    assert.ok(chunks.length > 0);
    for (const item of chunks.flatMap(chunk => chunk.modules)) {
      moduleIDs.add(item.idSHA256);
      if (item.packageName) packages.add(item.packageName);
      if (minimal) {
        assert.ok(!forbiddenPackages.has(item.packageName));
        assert.ok(!item.path || !/apps\/web\/src\/(?:main|scientific-views|scientific-table|crystal-view|automation-console)\.tsx$/.test(item.path));
      }
    }
  }
  return { chunks: loaded.length, modules: moduleIDs.size, packages: [...packages].sort() };
}

export function requireNativeR1(release, inputs, manifest) {
  assert.equal(inputs.build.builds, 1);
  assert.equal(inputs.build.nativeProfile.r1Enabled, true);
  assert.equal(inputs.build.nativeProfile.allowLoopbackTestOrigin, false);
  assert.equal(release.capabilityScope.nativeBuild.r1Enabled, true);
  assert.equal(manifest.profile, 'r1'); assert.equal(manifest.headless.status, 'available');
  assert.equal(manifest.headless.renderStatus, 'not_requested');
  assert.equal(manifest.identity.releaseId, release.releaseId);
  assert.equal(manifest.identity.sourceCommit, release.source.commit);
}

/** Never project exception messages, assertion operands, stack/frame, source or bodies. */
export function safeFailure(error, phase) {
  const code = error && typeof error === 'object' && typeof error.code === 'string'
    && /^[A-Z][A-Z0-9_]{0,63}$/.test(error.code) ? error.code : 'UNCLASSIFIED';
  return { phase: typeof phase === 'string' && /^[a-z0-9-]{1,80}$/.test(phase) ? phase : 'unknown', code };
}

export function verifyPublicationReceipt(bytes, env, current) {
  assert.ok(bytes.length > 0 && bytes.length <= 4 * 1024 * 1024);
  assert.equal(sha256(bytes), env.VERIFIED_PUBLICATION_RECEIPT_SHA256);
  const receipt = JSON.parse(bytes);
  assert.equal(receipt.state, 'succeeded');
  for (const key of ['sourceRepository', 'sourceCommit', 'sourceRef', 'workflowRunId', 'workflowRunAttempt']) assert.equal(receipt[key], current[key]);
  for (const [key, name] of [['sourceCommit', 'EXPECTED_SOURCE_COMMIT'], ['runId', 'EXPECTED_WORKFLOW_RUN_ID'],
    ['attempt', 'EXPECTED_WORKFLOW_RUN_ATTEMPT'], ['pagesArtifactId', 'EXPECTED_PAGES_ARTIFACT_ID'],
    ['releaseId', 'EXPECTED_RELEASE_ID'], ['releaseSHA256', 'EXPECTED_RELEASE_SHA256'],
    ['inventorySHA256', 'EXPECTED_INVENTORY_SHA256'], ['lockSHA256', 'EXPECTED_LOCK_SHA256']]) assert.equal(receipt.target[key], env[name]);
  assert.equal(receipt.target.r1Enabled, true);
  return { runId: receipt.target.runId, attempt: receipt.target.attempt, sourceCommit: receipt.target.sourceCommit,
    evidenceArtifactId: receipt.target.evidenceArtifactId, evidenceArchiveSHA256: receipt.target.evidenceArchiveSHA256,
    receiptSHA256: sha256(bytes), r1Enabled: true };
}
