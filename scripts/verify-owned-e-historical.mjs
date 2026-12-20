// GitHub-only qualification of one fixed historical native E adapter.
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { appendFileSync, copyFileSync, cpSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { buildOwnedWorkbench } from './build-owned-workbench.mjs';
import { verifyOwnedWorkbenchBuild } from './verify-owned-workbench-build.mjs';
import { historicalEVersion as historical } from './native-e/versions.mjs';

const check = (ok, code) => { if (!ok) throw Error(code); };
const sha = value => createHash('sha256').update(value).digest('hex');
const expected = process.env.EXPECTED_SHA ?? '', probe = process.env.PROBE_ID ?? '';
check(process.env.GITHUB_ACTIONS === 'true' && process.env.GITHUB_REPOSITORY === 'wowo515151/crystal-developer' &&
  /^[0-9a-f]{40}$/.test(expected) && process.env.GITHUB_SHA === expected &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(probe) &&
  process.env.GITHUB_RUN_ATTEMPT === '1' && process.versions.node === historical.node &&
  process.env.ImageVersion === '20261129.29.1', 'HOST_IDENTITY');
const profilePath = 'solver-pipeline/hosted-owned-e-historical/profile.json';
const profile = JSON.parse(readFileSync(join(process.env.GITHUB_WORKSPACE, profilePath), 'utf8'));
const pins = new Set();
for (const row of [...profile.files, ...profile.assets]) {
  check(!pins.has(row.path) && sha(readFileSync(join(process.env.GITHUB_WORKSPACE, row.path))) === row.sha256, 'SOURCE_PIN_' + row.path);
  pins.add(row.path);
}
const here = dirname(fileURLToPath(import.meta.url));
const historicalRoot = fileURLToPath(new URL('./native-e/versions/f37/workbench/', import.meta.url));
const currentRoot = fileURLToPath(new URL('./native-e/versions/current-test/workbench/', import.meta.url));
function verify(root, manifestSHA, identitySHA) {
  const { manifest, files } = verifyOwnedWorkbenchBuild(root, manifestSHA);
  check(manifest.identityInputs.nodeVersion === process.version && sha(JSON.stringify(manifest.identityInputs)) === identitySHA, 'BUILD_IDENTITY');
  return files + 1; // The manifest itself is emitted outside manifest.files.
}
check(verify(historicalRoot, historical.manifestSHA256, historical.buildSHA256) === 167, 'HISTORICAL_COUNT');
const currentParent = dirname(currentRoot);
mkdirSync(currentParent); // Exclusive test-only output under the staged lane.
const built = buildOwnedWorkbench(currentRoot, process.env.GITHUB_WORKSPACE);
const currentManifest = 'b12df9010386018ac80a27de25b3f0d283525db65473530dccfc2ea00aa06f33';
const currentIdentity = '1972903b84ccdaa8d81dd4312b2cca5a1c8527b3bcd11e365826c867b71b47c3';
check(built.manifestSHA256 === currentManifest && verify(currentRoot, currentManifest, currentIdentity) === 168, 'CURRENT_COUNT');

// Fixture injection supplies authored responses only. All global fetch attempts are denied.
let fetchAttempts = 0;
globalThis.fetch = async () => { fetchAttempts++; throw Error('FETCH_DENIED'); };
const { createOptimadeClient, optimadeProviders } = await import('./native-e/versions/f37/workbench/dataviewer/clients/optimade.mjs');
const { createExternalStructureReference } = await import('./native-e/versions/f37/workbench/packages/data/src/external-periodic-structure.js');
const { createOwnedProjectStore, ownedProjectSchemaPins } = await import('./native-e/versions/f37/workbench/packages/projects/src/owned-project-contracts.js');
const { MemoryProjectBackend } = await import('./native-e/versions/f37/workbench/packages/projects/src/store.js');
const { sha256Text } = await import('./native-e/versions/f37/workbench/packages/chains/src/sha256.js');
const { WorkbenchProjectSession } = await import('./native-e/versions/f37/workbench/apps/headless/src/project-session.js');
const { prepareExternalChainERecord, runChainE, chainEDefinition, exportChainEProject } = await import('./native-e/versions/f37/workbench/packages/chains/src/chain-e.js');
const { saveChainENativeEvidence } = await import('./native-e/versions/f37/workbench/apps/headless/src/chain-e-replay.js');
const { saveRetainedChainEvidence } = await import('./native-e/versions/f37/workbench/apps/headless/src/retained-chain-evidence.js');
const id = 'A'.repeat(20), upload = 'authored-upload-0', projectId = 'project:historical-fixture';
let fixtureCalls = 0;
const fixtureFetch = async (url, init) => {
  const u = new URL(url), body = JSON.parse(init.body);
  check(u.origin === 'https://nomad-lab.eu' && init.method === 'POST' && init.credentials === 'omit' && init.redirect === 'error', 'FIXTURE_SCOPE');
  fixtureCalls++;
  if (u.pathname === '/prod/v1/api/v1/entries/query') {
    check(body.owner === 'public' && body.query.entry_id === id, 'FIXTURE_ENTRY');
    return Response.json({ data: [{ entry_id: id, upload_id: upload, mainfile: 'authored-0',
      results: { material: { chemical_formula_hill: 'ZnO', chemical_formula_reduced: 'ZnO', nsites: 2 } } }] });
  }
  check(u.pathname === '/prod/v1/api/v1/graph/query' && Object.keys(body.entries ?? {}).join() === id, 'FIXTURE_GRAPH');
  const optimade = { chemical_formula_reduced: 'ZnO', chemical_formula_descriptive: 'ZnO', nsites: 2,
    lattice_vectors: [[4,0,0],[0,5,0],[0,0,6]], dimension_types: [1,1,1],
    cartesian_site_positions: [[0,0,0],[1.25,1.5,2]], species_at_sites: ['Zn','O'],
    species: ['Zn','O'].map(name => ({ name, chemical_symbols: [name], concentration: [1] })) };
  return Response.json({ entries: { [id]: { archive: { metadata: { entry_id: id, upload_id: upload, license: 'CC BY 4.0', optimade } } } } });
};
const client = createOptimadeClient(optimadeProviders['optimade-nomad']);
const normalized = await client.loadSelectedNomadEntry(id, 'ZnO', { expectedUploadId: upload, fetchImpl: fixtureFetch });
check(fixtureCalls === 2 && fetchAttempts === 0, 'FIXTURE_CALLS');
const reference = await createExternalStructureReference({ projectId, expectedRevision: 1,
  capturedAt: '2026-12-20T00:00:00.000Z', clientRecord: normalized, hashText: sha256Text });
const services = { hash: sha256Text, timestamp: () => new Date().toISOString() };
const source = '', inputs = {};
const doc = { source: { documentId: 'document:authored-fixture', revision: 1, source, hash: await sha256Text(source) },
  input: { revision: 1, schemaId: 'urn:crystal:v1:JsonRecord', schemaVersion: '1', schemaHash: ownedProjectSchemaPins.JsonRecord,
    inputs, hash: await sha256Text(JSON.stringify(inputs)) }, packs: [], priceOverrides: {}, authoredRecords: [], preferences: {} };
const store = createOwnedProjectStore(new MemoryProjectBackend(), services);
await store.create(projectId, 'Authored historical fixture', doc);
const session = await WorkbenchProjectSession.open(store, projectId, 'Authored historical fixture', doc);
await session.appendAuthoredRecords(1, [reference]);
const baseText = await session.export();
const input = await prepareExternalChainERecord(reference, projectId);
const native = await runChainE(chainEDefinition([1,0,0]), input);
const nativePortable = await exportChainEProject(native);
await saveChainENativeEvidence(session, 2, native, { format: 'owned-workbench-build@1', sha256: historical.buildSHA256 }, () => true);
const original = await session.export();
const envelope = JSON.parse(original), rows = envelope.revisions.at(-1).document.authoredRecords;
const record = rows.find(row => row.kind === 'retained-chain-evidence' && row.owner === 'chain-e');
check(record && envelope.runs.length === 0 && envelope.revisions.every(row => row.document.source.source === ''), 'DATA_ONLY');
const invoke = (args, text, command = join(here, 'native-e/command.mjs')) => spawnSync(process.execPath, [command, ...args],
  { input: text, encoding: 'utf8', timeout: 65000, maxBuffer: 18 * 1024 * 1024 });
function success(child, label) {
  check(child.status === 0 && !child.error, label + '_EXIT_' + child.status + '_' + String(child.stderr ?? '').slice(0, 80));
  return JSON.parse(child.stdout);
}
function reject(child, code) {
  check(child.status !== 0 && String(child.stderr).includes(code), 'EXPECTED_REJECTION_' + code);
}
const inspected = success(invoke(['f37','inspect',record.sha256], original), 'INSPECT');
check(inspected.build.sha256 === historical.buildSHA256 && inspected.trust === 'integrity-checked-untrusted' &&
  inspected.fetchAttempts === 0 && !Object.hasOwn(inspected, 'projectText'), 'INSPECT_BINDING');
const replay = success(invoke(['f37','recalculate',record.sha256], original), 'RECALCULATE');
check(replay.comparison.state === 'exact-binding-match' && isDeepStrictEqual(replay.comparison.old, replay.comparison.next) &&
  replay.save === 'unsaved-memory' && replay.fetchAttempts === 0 && replay.receipts.length === 1, 'REPLAY_BINDING');
const updated = JSON.parse(replay.projectText);
check(updated.revision === envelope.revision + 1 && isDeepStrictEqual(updated.revisions.slice(0, envelope.revisions.length), envelope.revisions), 'ORIGINALS');
const reopened = success(invoke(['f37','inspect',record.sha256], replay.projectText), 'REOPEN');
check(reopened.container.revision === updated.revision && reopened.trust === 'integrity-checked-untrusted' && reopened.fetchAttempts === 0, 'REOPEN_BINDING');
reject(invoke(['unknown','inspect',record.sha256], original), 'USAGE_OR_VERSION');
reject(invoke(['f37','inspect','0'.repeat(64)], original), 'VALIDATION_FAILED');
reject(invoke(['f37','inspect',record.sha256], ' '.repeat(8 * 1024 * 1024 + 1)), 'PROJECT_BYTE_LIMIT');
const altered = JSON.parse(original); altered.revisions[0].document.source.source = 'altered';
reject(invoke(['f37','inspect',record.sha256], JSON.stringify(altered)), 'CHAIN_E_HISTORICAL_REJECTED');
const legacyStore = createOwnedProjectStore(new MemoryProjectBackend(), services);
const legacyImported = await legacyStore.import(baseText, projectId);
const legacySession = await WorkbenchProjectSession.open(legacyStore, projectId, 'Authored historical fixture', legacyImported.project.revisions.at(-1).document);
await saveRetainedChainEvidence(legacySession, 2, 'chain-e', nativePortable);
const legacyText = await legacySession.export();
const legacyRecord = legacySession.document.authoredRecords.find(row => row.kind === 'retained-chain-evidence');
reject(invoke(['f37','inspect',legacyRecord.sha256], legacyText), 'VALIDATION_FAILED');

// A genuine current-build result, produced in its own verified module realm.
const currentContracts = await import('./native-e/versions/current-test/workbench/packages/projects/src/owned-project-contracts.js');
const currentStoreModule = await import('./native-e/versions/current-test/workbench/packages/projects/src/store.js');
const currentSessionModule = await import('./native-e/versions/current-test/workbench/apps/headless/src/project-session.js');
const currentChain = await import('./native-e/versions/current-test/workbench/packages/chains/src/chain-e.js');
const currentReplay = await import('./native-e/versions/current-test/workbench/apps/headless/src/chain-e-replay.js');
const currentStore = currentContracts.createOwnedProjectStore(new currentStoreModule.MemoryProjectBackend(), services);
const currentImported = await currentStore.import(baseText, projectId);
const currentSession = await currentSessionModule.WorkbenchProjectSession.open(currentStore, projectId, 'Authored historical fixture', currentImported.project.revisions.at(-1).document);
const currentInput = await currentChain.prepareExternalChainERecord(reference, projectId);
const currentResult = await currentChain.runChainE(currentChain.chainEDefinition([1,0,0]), currentInput);
await currentReplay.saveChainENativeEvidence(currentSession, 2, currentResult, { format: 'owned-workbench-build@1', sha256: currentIdentity }, () => true);
const currentRecord = currentSession.document.authoredRecords.find(row => row.kind === 'retained-chain-evidence');
const currentText = await currentSession.export();
reject(invoke(['f37','inspect',currentRecord.sha256], currentText), 'VALIDATION_FAILED');
const currentCommand = join(currentRoot, 'apps/headless/commands/chain-e-replay.mjs');
reject(invoke(['inspect',record.sha256], original, currentCommand), 'CHAIN_E_COMMAND_REJECTED');

const temp = mkdtempSync(join(process.env.RUNNER_TEMP, 'owned-e-historical-negative-'));
let negativeCleanup = false;
try {
  const scripts = join(temp, 'scripts'), nativeDir = join(scripts, 'native-e');
  mkdirSync(nativeDir, { recursive: true });
  copyFileSync(join(here, 'verify-owned-workbench-build.mjs'), join(scripts, 'verify-owned-workbench-build.mjs'));
  for (const name of ['command.mjs','versions.mjs']) copyFileSync(join(here, 'native-e', name), join(nativeDir, name));
  const cmd = join(nativeDir, 'command.mjs');
  reject(invoke(['f37','inspect',record.sha256], original, cmd), 'HISTORICAL_BUILD_UNAVAILABLE_OR_INVALID');
  mkdirSync(join(nativeDir, 'versions', 'f37'), { recursive: true });
  cpSync(historicalRoot, join(nativeDir, 'versions', 'f37', 'workbench'), { recursive: true });
  appendFileSync(join(nativeDir, 'versions', 'f37', 'workbench', 'packages/chains/src/chain-e.js'), '\n/* authored tamper */\n');
  reject(invoke(['f37','inspect',record.sha256], original, cmd), 'HISTORICAL_BUILD_UNAVAILABLE_OR_INVALID');
} finally {
  const actual = realpathSync(temp), parent = realpathSync(process.env.RUNNER_TEMP);
  check(dirname(actual) === parent && actual.startsWith(resolve(parent, 'owned-e-historical-negative-')), 'TEMP_CONTAINMENT');
  rmSync(actual, { recursive: true, force: true }); negativeCleanup = true;
}
check(fetchAttempts === 0 && negativeCleanup, 'FETCH_OR_CLEANUP');
console.log('OWNED_E_HISTORICAL_RESULT=' + JSON.stringify({ sourceCommit: expected, probe, runId: process.env.GITHUB_RUN_ID,
  node: process.versions.node, image: process.env.ImageVersion, profileSHA256: sha(readFileSync(join(process.env.GITHUB_WORKSPACE, profilePath))),
  historicalSource: historical.sourceCommit, historicalManifestSHA256: historical.manifestSHA256, historicalBuild: historical.buildSHA256,
  currentManifestSHA256: currentManifest, currentBuild: currentIdentity, fixture: 'authored-public-shaped-ZnO-4A-HKL100',
  sourceProgramTextEmpty: true, originalSHA256: sha(original), updatedSHA256: sha(replay.projectText),
  recordSHA256: record.sha256, comparison: replay.comparison.state, binding: replay.comparison.next,
  originalRevisionsPreserved: true, storage: replay.save, trust: reopened.trust, fixtureCalls,
  fetchPolicy: replay.fetchPolicy, fetchAttempts: [fetchAttempts, inspected.fetchAttempts, replay.fetchAttempts, reopened.fetchAttempts],
  rejections: ['unknown-version','unknown-record','oversized-input','tampered-project','legacy-unpinned','current-197','current-rejects-f37','missing-tree','tampered-tree'], negativeCleanup }));
