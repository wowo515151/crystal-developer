import type { InputSnapshot, JsonRecord, SourceSnapshot } from '../../packages/contracts/generated/dtos.js';
import { MemoryProjectBackend, ProjectStore, ProjectError, type ProjectDocument, type ProjectServices, type ProjectBackend, type ProjectRun } from '../../packages/projects/src/store.ts';
import { assertProjectImportCompatible } from '../../apps/headless/src/project-import-compat.ts';

function assert(value: unknown, message: string): asserts value { if (!value) throw new Error(message); }
async function rejected(work: () => Promise<unknown>, code: ProjectError['code']): Promise<void> { let failure: unknown; try { await work(); } catch (error) { failure = error; } assert(failure instanceof ProjectError && failure.code === code, 'Expected project error ' + code); }
export async function projectFixture(services: ProjectServices): Promise<ProjectDocument> {
  const text = 'const decimal = "123.00000000000000000001";\n';
  const source: SourceSnapshot = { documentId: 'document:project-fixture', revision: 7, source: text, hash: await services.hash(text) };
  const inputs: JsonRecord = { z: '123.00000000000000000001', a: { status: 'unknown', reasons: ['No measured fixture evidence'] } };
  const input: InputSnapshot = { revision: 3, schemaId: 'inputs:project-fixture', schemaVersion: '1', schemaHash: 'a'.repeat(64), inputs, hash: await services.hash(JSON.stringify(inputs)) };
  return { source, input, packs: [{ id: 'fixture:synthetic', version: 'v1-' + 'b'.repeat(64), manifestSHA256: 'b'.repeat(64) }], priceOverrides: { currency: 'CAD', priceDate: '2026-11-30', amount: '0.00000000000000000001', origin: 'user_input' }, authoredRecords: [], preferences: { editor: 'plain' } };
}
export async function projectRunFixture(services: ProjectServices, doc: ProjectDocument): Promise<Omit<ProjectRun, 'hash'>> {
  const emittedJavaScript = 'export default async function main(ctx) {}\n', runId = 'run:project-fixture';
  return { runId, projectRevision: 1, source: doc.source, input: doc.input, packs: doc.packs, state: 'succeeded', emittedJavaScript, artifacts: [],
    manifest: { schema: 1, runId, state: 'succeeded', releaseId: 'synthetic-project-fixture', sourceHash: doc.source.hash, inputHash: doc.input.hash, emittedHash: await services.hash(emittedJavaScript),
      versions: { sdk: 'synthetic-fixture-1', compiler: 'synthetic-fixture-1', runtime: 'synthetic-fixture-1', algorithms: [{ id: 'fixture:algorithm', version: '1' }] }, seed: 1,
      budget: { sourceBytes: 262144, inputBytes: 2097152, rpcBytes: 1048576, guestHeapBytes: 1048576, guestStackBytes: 65536, pendingCalls: 1, logEvents: 10, logBytes: 1024, wallTimeMs: 1000, compileTimeMs: 1000, artifactBytes: 1024, nativeWorkers: 1 },
      packs: doc.packs, models: [{ id: 'fixture:nominal-model', version: '1', sha256: 'c'.repeat(64) }],
      scenarios: [{ id: 'fixture:captured-unknown', inputPath: ['a'], inputHash: await services.hash(JSON.stringify(doc.input.inputs.a)), normalizedHash: null }],
      coverage: { status: 'synthetic_fixture', scientificValidation: 'not-established' }, diagnostics: [], artifacts: [] } };
}
export async function runProjectCases(services: ProjectServices, record: (name: string) => void): Promise<void> {
  const backend = new MemoryProjectBackend(), store = new ProjectStore(backend, services), fixture = await projectFixture(services);
  const original = JSON.stringify(fixture), created = await store.create('project:fixture', 'Exact snapshot fixture', fixture);
  assert(created.unsaved && created.project.revision === 1 && JSON.stringify(fixture) === original, 'Memory state and caller preservation'); record('memory project preserves exact source, key order, decimal strings and unknown values');
  fixture.preferences.editor = 'changed'; assert(created.project.revisions[0].document.preferences.editor === 'plain', 'Caller aliases escaped'); record('project snapshot detached from later caller edits');
  const portable = await store.export('project:fixture'), restored = new ProjectStore(new MemoryProjectBackend(), services);
  const imported = await restored.import(portable, 'project:import'); assert(JSON.stringify(imported.project.revisions[0].document) === original, 'Portable snapshot changed'); record('portable export/import preserves exact immutable input hash and scientific flags');

  const startupDocument = await projectFixture(services);
  startupDocument.input = { ...startupDocument.input, inputs: { costScenarios: { baseline: { amount: 'synthetic' } } } };
  startupDocument.input.hash = await services.hash(JSON.stringify(startupDocument.input.inputs));
  const startupSource = new ProjectStore(new MemoryProjectBackend(), services);
  await startupSource.create('project:startup-source', 'Startup import fixture', startupDocument);
  const startupPortable = await startupSource.export('project:startup-source'), importBackend = new MemoryProjectBackend();
  let importWrites = 0;
  const countedBackend: ProjectBackend = { durability: 'indexeddb', get: id => importBackend.get(id),
    compareAndSwap: async (id, expected, text) => { importWrites++; return importBackend.compareAndSwap(id, expected, text); } };
  const startupStore = new ProjectStore(countedBackend, services), abort = new AbortController();
  let compatibilityRejected = false;
  try { await startupStore.import(startupPortable, 'project:blocked-schema', candidate =>
    assertProjectImportCompatible(candidate, startupDocument.packs, { ...startupDocument.input, schemaHash: 'd'.repeat(64) }, abort.signal)); }
  catch (error) { compatibilityRejected = error instanceof Error && 'code' in error && error.code === 'DEPENDENCY_UNAVAILABLE'; }
  assert(compatibilityRejected && importWrites === 0, 'Incompatible startup project reached storage commit');
  await rejected(() => startupStore.open('project:blocked-schema'), 'NOT_FOUND');
  const packMismatches = [
    [{ ...startupDocument.packs[0], version: 'other-version' }],
    [{ ...startupDocument.packs[0], manifestSHA256: 'd'.repeat(64) }],
  ];
  for (const [index, expectedPacks] of packMismatches.entries()) {
    const id = 'project:blocked-pack-' + index; let packRejected = false;
    try { await startupStore.import(startupPortable, id, candidate =>
      assertProjectImportCompatible(candidate, expectedPacks, startupDocument.input, abort.signal)); }
    catch (error) { packRejected = error instanceof Error && 'code' in error && error.code === 'DEPENDENCY_UNAVAILABLE'; }
    assert(packRejected && Number(importWrites) === 0, 'Mismatched pack version/hash reached storage commit');
    await rejected(() => startupStore.open(id), 'NOT_FOUND');
  }
  const malformedDocument = JSON.parse(JSON.stringify(startupDocument)) as ProjectDocument;
  malformedDocument.input = { ...malformedDocument.input, inputs: { costScenarios: [] } };
  malformedDocument.input.hash = await services.hash(JSON.stringify(malformedDocument.input.inputs));
  const malformedSource = new ProjectStore(new MemoryProjectBackend(), services);
  await malformedSource.create('project:startup-malformed', 'Malformed startup input fixture', malformedDocument);
  let shapeRejected = false;
  try { await startupStore.import(await malformedSource.export('project:startup-malformed'), 'project:blocked-shape', candidate =>
    assertProjectImportCompatible(candidate, startupDocument.packs, startupDocument.input, abort.signal)); }
  catch (error) { shapeRejected = error instanceof Error && 'code' in error && error.code === 'DEPENDENCY_UNAVAILABLE'; }
  assert(shapeRejected && Number(importWrites) === 0, 'Malformed startup input reached storage commit');
  abort.abort(); let cancellationRejected = false;
  try { await startupStore.import(startupPortable, 'project:blocked-cancel', candidate =>
    assertProjectImportCompatible(candidate, startupDocument.packs, startupDocument.input, abort.signal)); }
  catch (error) { cancellationRejected = error instanceof Error && 'code' in error && error.code === 'CANCELLED'; }
  assert(cancellationRejected && Number(importWrites) === 0, 'Aborted startup import wrote to storage');
  record('startup schema/pack/input-shape mismatch and pre-aborted cancellation reject before backend or fallback write');

  const startupAbort = new AbortController();
  const validStartup = await startupStore.import(startupPortable, 'project:startup-valid', candidate =>
    assertProjectImportCompatible(candidate, startupDocument.packs, startupDocument.input, startupAbort.signal));
  assert(validStartup.project.id === 'project:startup-valid' && Number(importWrites) === 1, 'Compatible startup import did not commit exactly once');
  const priorBytes = await importBackend.get('project:startup-valid'); let duplicateRejected = false;
  try { await startupStore.import(startupPortable, 'project:startup-valid', candidate =>
    assertProjectImportCompatible(candidate, startupDocument.packs, startupDocument.input, startupAbort.signal)); }
  catch (error) { duplicateRejected = error instanceof ProjectError && error.code === 'REVISION_CONFLICT'; }
  assert(duplicateRejected && Number(importWrites) === 2 && await importBackend.get('project:startup-valid') === priorBytes,
    'Duplicate startup import replaced prior project bytes');
  const inertStore = new ProjectStore(new MemoryProjectBackend(), services);
  const inertImport = await inertStore.import(startupPortable, 'project:inert-valid');
  assert(inertImport.project.revisions.length === 1 && inertImport.project.runs.length === 0, 'Startup gate changed ordinary inert import behavior');
  record('compatible startup import commits once; duplicate preserves existing record; ungated inert import remains valid');

  await rejected(() => store.save('project:fixture', 0, fixture), 'REVISION_CONFLICT'); assert((await store.open('project:fixture')).project.revision === 1, 'Conflict changed project'); record('stale expected revision cannot overwrite project');
  const second = new ProjectStore(backend, services);
  const concurrent = await Promise.allSettled([store.save('project:fixture', 1, fixture), second.save('project:fixture', 1, fixture)]);
  assert(concurrent.filter(row => row.status === 'fulfilled').length === 1 && (await store.open('project:fixture')).project.revision === 2, 'Concurrent compare-and-swap lost update'); record('two controllers serialize writes through atomic revision compare-and-swap');
  const doc = (await store.open('project:fixture')).project.revisions[0].document;
  const run = await projectRunFixture(services, doc);
  const finished = await store.finalize('project:fixture', 2, run); assert(finished.project.runs.length === 1 && finished.project.revision === 3, 'Run transaction missing'); record('run finalization atomically appends an immutable run bound to its original revision');
  const repeated = await store.finalize('project:fixture', 3, run); assert(repeated.project.revision === 3, 'Idempotent run appended twice');
  await rejected(() => store.finalize('project:fixture', 3, { ...run, state: 'failed' }), 'REVISION_CONFLICT'); record('same run is idempotent and differing run payload cannot replace it');
  await rejected(() => store.finalize('project:fixture', 3, { ...run, runId: 'run:bad-source', source: { ...run.source, source: 'altered' } }), 'DATA_CORRUPT'); record('run source cannot differ from its captured project revision');
  const bad = JSON.parse(portable); bad.revisions[0].document.source.source += 'tampered'; await rejected(() => restored.import(JSON.stringify(bad), 'project:tampered'), 'DATA_CORRUPT'); record('portable source corruption is rejected without altering prior records');
  const before = await backend.get('project:fixture');
  const quota: ProjectBackend = { durability: 'indexeddb', get: id => backend.get(id), compareAndSwap: async () => { throw new Error('QuotaExceededError'); } };
  const limited = new ProjectStore(quota, services), fallback = await limited.save('project:fixture', 3, fixture);
  assert(fallback.unsaved && fallback.durability === 'memory' && Boolean(fallback.warning) && await backend.get('project:fixture') === before, 'Storage failure altered durable project');
  assert(JSON.parse(await limited.export('project:fixture')).revision === 4, 'Unsaved work not exportable'); record('quota failure retains existing stored project and offers explicitly unsaved portable work');
  const future = JSON.parse(portable); future.schema = 2; await rejected(() => restored.import(JSON.stringify(future), 'project:future'), 'VALIDATION_FAILED'); record('unknown project format is rejected without migration deletion');
  await rejected(() => store.create('project:nonfinite', 'Invalid', { ...fixture, priceOverrides: { amount: Infinity } }), 'VALIDATION_FAILED'); record('nonfinite imported or authored values cannot enter project snapshots');
  for (const kind of ['source', 'input', 'runId', 'state', 'packs', 'emission']) {
    const candidate = JSON.parse(JSON.stringify(run)); candidate.runId = 'run:contradiction-' + kind; candidate.manifest.runId = candidate.runId;
    if (kind === 'source') candidate.manifest.sourceHash = 'd'.repeat(64); if (kind === 'input') candidate.manifest.inputHash = 'd'.repeat(64);
    if (kind === 'runId') candidate.manifest.runId = 'run:other'; if (kind === 'state') candidate.manifest.state = 'cancelled';
    if (kind === 'packs') candidate.manifest.packs[0].manifestSHA256 = 'd'.repeat(64); if (kind === 'emission') candidate.emittedJavaScript += '//changed';
    await rejected(() => store.finalize('project:fixture', 3, candidate), 'DATA_CORRUPT');
  }
  assert((await store.open('project:fixture')).project.revision === 3, 'Manifest rejection changed stored revision'); record('manifest run outcome source input pack and actual emission contradictions reject atomically');
  for (const kind of ['missing-versions', 'missing-emittedHash', 'missing-coverage', 'budget', 'model-hash', 'seed']) {
    const candidate = JSON.parse(JSON.stringify(run)); candidate.runId = 'run:malformed-' + kind; candidate.manifest.runId = candidate.runId;
    if (kind === 'missing-versions') delete candidate.manifest.versions; if (kind === 'missing-emittedHash') delete candidate.manifest.emittedHash; if (kind === 'missing-coverage') delete candidate.manifest.coverage;
    if (kind === 'budget') candidate.manifest.budget.wallTimeMs = 0; if (kind === 'model-hash') candidate.manifest.models[0].sha256 = 'not-a-hash'; if (kind === 'seed') candidate.manifest.seed = -1;
    await rejected(() => store.finalize('project:fixture', 3, candidate), 'VALIDATION_FAILED');
  }
  record('required version coverage emission budget model hash and seed manifest fields are validated');
  for (const kind of ['path', 'hash', 'key-order', 'diagnostic']) {
    const candidate = JSON.parse(JSON.stringify(run)); candidate.runId = 'run:scenario-' + kind; candidate.manifest.runId = candidate.runId;
    if (kind === 'path') candidate.manifest.scenarios[0].inputPath = ['absent']; if (kind === 'hash') candidate.manifest.scenarios[0].inputHash = 'd'.repeat(64);
    if (kind === 'key-order') { candidate.manifest.scenarios[0].inputPath = []; candidate.manifest.scenarios[0].inputHash = await services.hash(JSON.stringify({ a: doc.input.inputs.a, z: doc.input.inputs.z })); }
    if (kind === 'diagnostic') candidate.manifest.diagnostics = [{ code: 'FIXTURE_ERROR', severity: 'error', message: 'Synthetic mismatch', sourceRevision: doc.source.revision + 1, evidenceIds: [] }];
    await rejected(() => store.finalize('project:fixture', 3, candidate), 'DATA_CORRUPT');
  }
  record('scenario hashes use exact captured JSON key order and diagnostic source revision cannot drift');
  const manifestPortable = JSON.parse(await store.export('project:fixture')); manifestPortable.runs[0].manifest.sourceHash = 'd'.repeat(64);
  const { hash: _oldHash, ...changedRun } = manifestPortable.runs[0]; manifestPortable.runs[0].hash = await services.hash(JSON.stringify(changedRun));
  await rejected(() => restored.import(JSON.stringify(manifestPortable), 'project:manifest-tampered'), 'DATA_CORRUPT'); record('portable run with recomputed outer checksum still rejects contradictory manifest');
  const failedStore = new ProjectStore(new MemoryProjectBackend(), services); await failedStore.create('project:compile-failed', 'Failed compilation fixture', doc);
  const failed = await projectRunFixture(services, doc); failed.state = 'failed'; failed.manifest.state = 'failed'; failed.emittedJavaScript = null; failed.manifest.emittedHash = null; failed.manifest.versions.runtime = null;
  failed.manifest.diagnostics = [{ code: 'TS_2322', severity: 'error', message: 'Synthetic compile error, not an actual compiler run', sourceRevision: doc.source.revision, evidenceIds: [] }];
  const failedResult = await failedStore.finalize('project:compile-failed', 1, failed); assert(failedResult.project.runs[0].emittedJavaScript === null && failedResult.project.runs[0].manifest.emittedHash === null, 'Failed compilation invented emission');
  const failedCopy = new ProjectStore(new MemoryProjectBackend(), services); const failedImport = await failedCopy.import(await failedStore.export('project:compile-failed'), 'project:failed-import'); assert(failedImport.project.runs[0].manifest.versions.runtime === null, 'Unused runtime version was invented'); record('failed compilation roundtrips explicit null emission and unused runtime version');
  const artifactStore = new ProjectStore(new MemoryProjectBackend(), services); await artifactStore.create('project:artifact', 'Artifact bindings fixture', doc);
  const withArtifact = await projectRunFixture(services, doc); withArtifact.manifest.scenarios[0].normalizedHash = 'e'.repeat(64);
  withArtifact.artifacts = [{ id: 'artifact:fixture', runId: withArtifact.runId, kind: 'json', name: 'synthetic.json', status: 'complete', hash: await services.hash('{}'), bytes: 2, mediaType: 'application/json', provenance: { origin: 'synthetic_fixture', extraction: 'derived', review: 'validated_schema', phaseMatch: 'unresolved', sources: [], methodId: 'fixture:project', methodVersion: '1', inputIds: [], limitations: ['Synthetic store binding only, not a scientific result.'] } }];
  withArtifact.manifest.artifacts = withArtifact.artifacts.map(({ id, hash, bytes, status }) => ({ id, hash, bytes, status }));
  for (const kind of ['hash', 'missing', 'duplicate']) { const candidate = JSON.parse(JSON.stringify(withArtifact)); if (kind === 'hash') candidate.manifest.artifacts[0].hash = 'd'.repeat(64); if (kind === 'missing') candidate.manifest.artifacts = []; if (kind === 'duplicate') candidate.manifest.artifacts.push(candidate.manifest.artifacts[0]); await rejected(() => artifactStore.finalize('project:artifact', 1, candidate), 'DATA_CORRUPT'); }
  const artifactResult = await artifactStore.finalize('project:artifact', 1, withArtifact); assert(artifactResult.project.runs[0].manifest.scenarios[0].inputHash !== artifactResult.project.runs[0].manifest.scenarios[0].normalizedHash, 'Scenario input and normalized hashes collapsed'); record('all actual artifact hashes sizes statuses bind exactly and normalized scenario hash remains separate metadata');
  const oversized = ' '.repeat(8 * 1024 * 1024 + 1), parse = JSON.parse, encoder = globalThis.TextEncoder; let parses = 0, encodes = 0;
  try {
    JSON.parse = (...args: Parameters<typeof JSON.parse>): ReturnType<typeof JSON.parse> => { parses++; return parse(...args); };
    Object.defineProperty(globalThis, 'TextEncoder', { configurable: true, writable: true, value: class { encode(): never { encodes++; throw new Error('Unbounded encoder allocation attempted'); } } });
    const oversizeBackend: ProjectBackend = { durability: 'indexeddb', get: async () => oversized, compareAndSwap: async () => { throw new Error('Unexpected write'); } };
    await rejected(() => new ProjectStore(oversizeBackend, services).open('project:large'), 'RESOURCE_LIMIT');
    await rejected(() => store.import(oversized, 'project:large-import'), 'RESOURCE_LIMIT');
    assert(parses === 0 && encodes === 0, 'Oversized text parsed or encoded before character bound');
  } finally { JSON.parse = parse; Object.defineProperty(globalThis, 'TextEncoder', { configurable: true, writable: true, value: encoder }); }
  record('oversized stored and portable text rejects before parsing or allocating a UTF8 buffer');
  const multibyte = '\u0800'.repeat(3 * 1024 * 1024); await rejected(() => store.import(multibyte, 'project:multibyte'), 'RESOURCE_LIMIT');
  assert(await backend.get('project:fixture') === before, 'Resource rejection changed stored data'); record('UTF8 byte bound rejects multibyte text below character limit and preserves stored data');
}
