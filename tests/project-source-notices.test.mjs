import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { appendFileSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { createOwnedProjectStore, ownedProjectSchemaPins } from '../packages/projects/src/owned-project-contracts.ts';
import { MemoryProjectBackend, ProjectError } from '../packages/projects/src/store.ts';
import { ResearchPackageError, sealResearchPackage } from '../packages/projects/src/research-package.ts';
import { createProjectResearchPackage, inspectProjectResearchPackageArtifacts, restoreOwnedProjectResearchPackageInert } from '../apps/headless/src/project-research-package.ts';
import { projectRunFixture } from './projects/cases.ts';
import { canonical } from '../packages/imports/src/json.ts';
import { ArtifactStore, MemoryArtifactBackend } from '../packages/artifacts/src/store.ts';
import { WorkbenchProjectSession } from '../apps/headless/src/project-session.ts';
import { retainProjectResultReport } from '../apps/headless/src/project-result-report.ts';
import { createNativeValidators } from '../packages/contracts/src/native-schema-runtime.mjs';
import { admitSchema } from '../scripts/generate-contracts-native.mjs';
import { ResultExportError } from '../apps/headless/src/result-export.ts';

const hash = async text => createHash('sha256').update(text).digest('hex');
const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');

test('native result producer is explicitly retained, exported and restored inertly', async () => {
  let phase = 'REPORT_FIXTURE';
  try {
  const services = { hash, timestamp: () => '2026-12-22T00:00:00.000Z' };
  const sourceText = '// authored report fixture', inputs = { a: { status: 'unknown' } };
  const document = { source: { documentId: 'document:report', revision: 1, source: sourceText, hash: await hash(sourceText) },
    input: { revision: 1, schemaId: 'urn:crystal:v1:JsonRecord', schemaVersion: '1', schemaHash: ownedProjectSchemaPins.JsonRecord,
      inputs, hash: await hash(JSON.stringify(inputs)) }, packs: [], priceOverrides: {}, authoredRecords: [], preferences: {} };
  const store = createOwnedProjectStore(new MemoryProjectBackend(), services);
  await store.create('project:report', 'Synthetic report', document);
  const run = await projectRunFixture(services, document);
  const provenance = { origin: 'synthetic_fixture', extraction: 'derived', review: 'validated_schema', phaseMatch: 'unresolved',
    sources: [], methodId: 'fixture:report', methodVersion: '1', inputIds: [], limitations: ['Authored synthetic evidence.'] };
  const schemaNames = ['ArtifactSummary', 'CollectionRef', 'Hash', 'Identifier', 'InlineTable', 'JsonRecord', 'JsonValue',
    'OutputTableArguments', 'Provenance', 'SourceRef', 'SourceSnapshot', 'TableData'];
  const schemas = schemaNames.map(name => JSON.parse(read('packages/contracts/schemas/v1/' + name + '.schema.json')));
  const byId = new Map(schemas.map(schema => [schema.$id, schema]));
  for (const schema of schemas) admitSchema(schema, byId, true);
  const allowed = new Set(); let artifactId = 0;
  const artifacts = new ArtifactStore({ projectId: 'project:report', backend: new MemoryArtifactBackend(),
    validators: createNativeValidators(schemas), authorizeSelection: item => allowed.has(item.summary.id),
    id: () => 'artifact:report:' + artifactId++ });
  const native = artifacts.openRun({ runId: run.runId, source: document.source, provenance });
  await native.outputTable({ name: 'synthetic-table', data: native.createCollection([{ id: 'row:one', value: '1.000' }]) });
  run.artifacts = await native.finish('succeeded');
  for (const item of run.artifacts) allowed.add(item.id);
  run.manifest.artifacts = run.artifacts.map(({ id, hash, bytes, status }) => ({ id, hash, bytes, status }));
  await store.finalize('project:report', 1, run);
  const session = await WorkbenchProjectSession.open(store, 'project:report', 'Synthetic report', document);
  const hooks = { store: artifacts, hash, identity: { releaseId: 'fixture:report', sourceCommit: 'e'.repeat(40),
    sdkVersion: 'fixture-sdk', runtimeVersion: 'fixture-runtime' } };
  const revision = session.state.project.revision;
  phase = 'REPORT_AUTHORITY';
  await assert.rejects(() => retainProjectResultReport(session, revision + 1, run.runId, hooks), e => e.code === 'REVISION_CONFLICT');
  const abort = new AbortController(); abort.abort();
  await assert.rejects(() => retainProjectResultReport(session, revision, run.runId, { ...hooks, signal: abort.signal }));
  assert.equal(session.state.project.revision, revision);
  phase = 'REPORT_RETAIN';
  const saved = await retainProjectResultReport(session, revision, run.runId, hooks);
  phase = 'REPORT_COMMITTED';
  assert.equal(saved.projectId, 'project:report');
  assert.equal(saved.accepted, 'unsaved-memory');
  phase = 'REPORT_EXPORT';
  const sealed = await createProjectResearchPackage(store, 'project:report', {
    packageId: 'research:report', createdAt: services.timestamp(), producer: { id: 'fixture:producer', version: '1' }
  }, hash);
  phase = 'REPORT_INSPECT';
  const inspected = await inspectProjectResearchPackageArtifacts(sealed.text, store.services, hash);
  assert.equal(inspected.inventories.reportInventory, 'history-consistent');
  const reports = JSON.parse(inspected.manifest.entries.find(item => item.id === 'entry:result-reports').data);
  assert.equal(reports.length, 1); assert.equal(reports[0].bindingSHA256, saved.bindingSHA256);
  assert.equal(JSON.parse(reports[0].report.text).run.originalRunHash, session.state.project.runs[0].hash);
  const target = createOwnedProjectStore(new MemoryProjectBackend(), services);
  phase = 'REPORT_RESTORE';
  const restored = await restoreOwnedProjectResearchPackageInert(target, sealed.text, {
    newProjectId: 'project:report-copy', packs: [], input: document.input, signal: new AbortController().signal
  }, hash);
  assert.equal(restored.executed, false); assert.equal(restored.replayPerformed, false);
  assert.deepEqual(restored.state.project.revisions.at(-1).document.authoredRecords[0], reports[0]);
  phase = 'REPORT_FORGERY';
  const forged = structuredClone(reports[0]);
  forged.report.text = forged.report.text.replace('1.000', '2.000');
  const { bindingSHA256: ignored, ...body } = forged;
  forged.bindingSHA256 = await hash(canonical(body));
  await session.appendAuthoredRecords(session.state.project.revision, [forged]);
  await assert.rejects(() => createProjectResearchPackage(store, 'project:report', {
    packageId: 'research:forged', createdAt: services.timestamp(), producer: { id: 'fixture:producer', version: '1' }
  }, hash), e => e instanceof ResearchPackageError && e.code === 'INTEGRITY_MISMATCH');
  } catch (error) {
    if (phase === 'REPORT_RETAIN') {
      const boundaries = ['REPORT_BINDING','REPORT_TEXT','REPORT_SHAPE','REPORT_SNAPSHOT','REPORT_ARTIFACT'];
      phase = boundaries.includes(error?.reportBoundary) ? error.reportBoundary
        : error instanceof ResultExportError ? 'REPORT_PRODUCER'
        : error instanceof ProjectError ? 'REPORT_CAS' : 'REPORT_RETAIN_UNKNOWN';
    }
    if (process.env.GITHUB_OUTPUT && ['REPORT_FIXTURE','REPORT_AUTHORITY','REPORT_RETAIN','REPORT_EXPORT',
      'REPORT_INSPECT','REPORT_RESTORE','REPORT_FORGERY','REPORT_COMMITTED','REPORT_BINDING','REPORT_TEXT',
      'REPORT_SHAPE','REPORT_SNAPSHOT','REPORT_ARTIFACT','REPORT_PRODUCER','REPORT_CAS','REPORT_RETAIN_UNKNOWN'].includes(phase))
      appendFileSync(process.env.GITHUB_OUTPUT, 'report_phase=' + phase + '\n');
    throw error;
  }
});

test('export inventories bind retained route/cost evidence and native model declarations', async () => {
  const services = { hash, timestamp: () => '2026-12-22T00:00:00.000Z' };
  const sourceText = '// authored inventory fixture', inputs = { a: { status: 'unknown' } };
  const document = { source: { documentId: 'document:inventory', revision: 1, source: sourceText, hash: await hash(sourceText) },
    input: { revision: 1, schemaId: 'urn:crystal:v1:JsonRecord', schemaVersion: '1', schemaHash: ownedProjectSchemaPins.JsonRecord,
      inputs, hash: await hash(JSON.stringify(inputs)) }, packs: [], priceOverrides: {}, authoredRecords: [], preferences: {} };
  const store = createOwnedProjectStore(new MemoryProjectBackend(), services);
  await store.create('project:inventory', 'Synthetic inventory fixture', document);
  const run = await projectRunFixture(services, document), provenance = {
    origin: 'synthetic_fixture', extraction: 'derived', review: 'validated_schema', phaseMatch: 'unresolved',
    sources: [], methodId: 'fixture:inventory', methodVersion: '1', inputIds: [], limitations: ['Authored synthetic evidence.'] };
  const payloads = [];
  for (const kind of ['route', 'cost']) {
    const value = { kind, status: 'unknown' }, payload = { format: 'json', kind, value, rowType: kind, source: document.source, provenance };
    const summary = { id: 'artifact:' + kind, runId: run.runId, kind, name: kind + '.json', status: 'complete',
      hash: await hash(canonical(payload)), bytes: new TextEncoder().encode(canonical(value)).length,
      mediaType: 'application/json', provenance };
    run.artifacts.push(summary);
    run.manifest.artifacts.push({ id: summary.id, hash: summary.hash, bytes: summary.bytes, status: summary.status });
    payloads.push({ artifactId: summary.id, status: 'retained', summary, source: document.source,
      format: 'json', kind, rowType: kind, provenance, value, durability: 'memory' });
  }
  await store.finalize('project:inventory', 1, run);
  const sealed = await createProjectResearchPackage(store, 'project:inventory', {
    packageId: 'research:inventory', createdAt: services.timestamp(), producer: { id: 'fixture:producer', version: '1' }
  }, hash, async () => ({ runId: run.runId, events: { status: 'unavailable', reason: 'not-retained' }, artifacts: payloads }));
  const opened = await inspectProjectResearchPackageArtifacts(sealed.text, store.services, hash);
  assert.deepEqual(opened.inventories, { artifactIndex: 'history-consistent', dependencyDeclarations: 'history-consistent',
    rightsDisclosure: 'manifest-consistent', reportInventory: 'history-consistent' });
  const rights = opened.manifest.entries.find(item => item.id === 'entry:dependency-rights').data;
  assert.equal(rights.basis, 'exporter-disclosure-only');
  assert.deepEqual(rights.dependencies.map(item => [item.kind, item.rightsStatus, item.sourceDeclaredSHA256]),
    [['model', 'unresolved', ['c'.repeat(64)]]]);
  assert.deepEqual(opened.artifacts.retained.map(item => item.kind), ['route', 'cost']);
  const draft = (changed, omit = false) => ({
    packageId: sealed.manifest.packageId, createdAt: sealed.manifest.createdAt, producer: sealed.manifest.producer,
    completeness: { requestedState: 'incomplete', dependencyInventory: 'unknown', reasons: [] },
    replayCompatibility: { state: 'requires-dependencies' },
    entries: sealed.manifest.entries.filter(item => !omit || item.id !== changed).map(item => {
      const base = { id: item.id, kind: item.kind, path: item.path, required: item.required,
        ...(item.kind === 'dependency' ? { dependencyKind: item.dependencyKind } : {}) };
      if (item.availability === 'included') {
        let data = item.data;
        if (!omit && item.id === changed) {
          const value = typeof data === 'string' ? JSON.parse(data) : structuredClone(data);
          if (changed === 'entry:artifact-index') value[0].artifacts[0].kind = 'cost';
          else if (changed === 'entry:dependency-declarations') value.models[0].sha256 = 'e'.repeat(64);
          else value.dependencies[0].rightsStatus = 'approved';
          data = typeof data === 'string' ? JSON.stringify(value) : value;
        }
        return { ...base, availability: 'included', data };
      }
      return { ...base, availability: 'unavailable', unavailableReason: item.unavailableReason };
    }),
    dependencies: sealed.manifest.dependencies.map(item => ({ kind: item.kind, id: item.id, version: item.version,
      availability: 'unavailable', unavailableReason: item.unavailableReason }))
  });
  const target = createOwnedProjectStore(new MemoryProjectBackend(), services);
  for (const id of ['entry:artifact-index', 'entry:dependency-declarations', 'entry:dependency-rights']) {
    const forged = await sealResearchPackage(draft(id), hash);
    await assert.rejects(inspectProjectResearchPackageArtifacts(forged.text, store.services, hash),
      error => error instanceof ResearchPackageError && error.code === 'INTEGRITY_MISMATCH');
    await assert.rejects(restoreOwnedProjectResearchPackageInert(target, forged.text, {
      newProjectId: 'project:inventory-forged', packs: [], input: document.input, signal: new AbortController().signal
    }, hash), error => error instanceof ResearchPackageError && error.code === 'INTEGRITY_MISMATCH');
    await assert.rejects(target.open('project:inventory-forged'), error => error instanceof ProjectError && error.code === 'NOT_FOUND');
    const legacy = await sealResearchPackage(draft(id, true), hash);
    const checked = await inspectProjectResearchPackageArtifacts(legacy.text, store.services, hash);
    const key = id === 'entry:artifact-index' ? 'artifactIndex' : id === 'entry:dependency-declarations' ? 'dependencyDeclarations' : 'rightsDisclosure';
    assert.equal(checked.inventories[key], 'legacy-unavailable');
  }
});
test('shared workbench consumers bind the current package exporter', async () => {
  const service = 'apps/headless/src/project-research-package.ts';
  const expected = await hash(read(service));
  for (const file of ['apps/headless/src/generated-discovery-source-inventory.json', 'apps/headless/src/ranking-study-source-inventory.json'])
    assert.equal(JSON.parse(read(file)).files[service], expected);
  const pins = read('apps/web/owned-workbench/generated-discovery-source-pins.mjs');
  assert.ok(pins.includes(JSON.stringify(service) + ':' + JSON.stringify(expected)));
  const manifest = JSON.parse(read('scripts/owned-workbench-manifest.json'));
  const reportGraph = ['apps/headless/src/project-result-report.ts', 'apps/headless/src/result-export.ts',
    'packages/artifacts/src/store.ts', 'packages/exports/src/csv.ts'];
  for (const path of reportGraph) {
    for (const file of ['apps/headless/src/generated-discovery-source-inventory.json', 'apps/headless/src/ranking-study-source-inventory.json'])
      assert.equal(JSON.parse(read(file)).files[path], await hash(read(path)));
    assert.ok(pins.includes(JSON.stringify(path) + ':' + JSON.stringify(await hash(read(path)))));
  }
  for (const path of [service, 'apps/web/owned-workbench/generated-discovery-source-pins.mjs', ...reportGraph]) {
    const member = manifest.modules.find(item => item.path === path);
    assert.ok(member); assert.equal(member.sha256, await hash(read(path)));
  }
});
test('pinned synthetic source notices remain unresolved through inert export and restore', async () => {
  const directory = new URL('../apps/web/public/data-packs/packs/synthetic_v1-1220224a2421b2b5497d5d02812d8cdd4f235893a213514749d78d51ecff180b/', import.meta.url);
  const manifest = readFileSync(new URL('manifest.json', directory), 'utf8'), pack = JSON.parse(manifest);
  const bundle = { format: 'crystal-native-synthetic-pack/v1', manifest,
    shards: pack.shards.map(({ path }) => ({ path, text: readFileSync(new URL(path, directory), 'utf8') })) };
  const sourceText = '// authored notice fixture', inputs = {};
  const document = { source: { documentId: 'document:notice', revision: 1, source: sourceText, hash: await hash(sourceText) },
    input: { revision: 1, schemaId: 'urn:crystal:v1:JsonRecord', schemaVersion: '1', schemaHash: ownedProjectSchemaPins.JsonRecord,
      inputs, hash: await hash(JSON.stringify(inputs)) },
    packs: [{ id: pack.id, version: pack.version, manifestSHA256: await hash(manifest) }], priceOverrides: {}, authoredRecords: [], preferences: {} };
  const services = { hash, timestamp: () => '2026-12-22T00:00:00.000Z' };
  const source = createOwnedProjectStore(new MemoryProjectBackend(), services);
  await source.create('project:notice-source', 'Synthetic notice fixture', document);
  const sealed = await createProjectResearchPackage(source, 'project:notice-source', {
    packageId: 'research:notice-fixture', createdAt: services.timestamp(), producer: { id: 'fixture:producer', version: '1' }
  }, hash, undefined, [bundle]);
  const inspected = await inspectProjectResearchPackageArtifacts(sealed.text, source.services, hash);
  const notice = inspected.manifest.entries.find(item => item.id === 'entry:synthetic-source-notices');
  assert.deepEqual(notice.data, { basis: 'source-declaration-only', pack: { id: pack.id, version: pack.version },
    sources: pack.sources.map(({ id, version, sha256, license, licenseURL, attribution }) => ({ id, version, sha256, license, licenseURL, attribution })) });
  for (const source of pack.sources) assert.ok(inspected.manifest.dependencies.some(item => item.kind === 'license'
    && item.id === source.id && item.version === source.version && item.availability === 'unavailable'
    && item.rightsStatus === 'unresolved' && item.unavailableReason === 'rights-unresolved'));
  const target = createOwnedProjectStore(new MemoryProjectBackend(), services), signal = new AbortController().signal;
  const options = { newProjectId: 'project:notice-copy', packs: document.packs, input: document.input, signal };
  const restored = await restoreOwnedProjectResearchPackageInert(target, sealed.text, options, hash);
  assert.equal(restored.executed, false); assert.equal(restored.replayPerformed, false);
  assert.equal(restored.missingDependencies.filter(item => item.kind === 'license').length, pack.sources.length);
  const altered = JSON.parse(sealed.text);
  altered.entries.find(item => item.id === notice.id).data.sources[0].attribution = 'altered';
  const draft = { packageId: altered.packageId, createdAt: altered.createdAt, producer: altered.producer,
    completeness: { requestedState: 'incomplete', dependencyInventory: 'unknown', reasons: altered.completeness.reasons },
    replayCompatibility: { state: 'requires-dependencies' },
    entries: altered.entries.map(item => item.availability === 'included'
      ? { id: item.id, kind: item.kind, path: item.path, required: item.required, availability: 'included', data: item.data,
          ...(item.dependencyKind ? { dependencyKind: item.dependencyKind } : {}) }
      : { id: item.id, kind: item.kind, path: item.path, required: item.required, availability: 'unavailable', unavailableReason: item.unavailableReason }),
    dependencies: altered.dependencies.map(item => item.availability === 'included'
      ? { kind: item.kind, id: item.id, version: item.version, availability: 'included', entryId: item.entryId }
      : { kind: item.kind, id: item.id, version: item.version, availability: 'unavailable', unavailableReason: item.unavailableReason,
          ...(item.kind === 'license' ? { rightsStatus: 'unresolved' } : {}) }) };
  const forged = await sealResearchPackage(draft, hash);
  await assert.rejects(restoreOwnedProjectResearchPackageInert(target, forged.text, { ...options, newProjectId: 'project:notice-forged' }, hash),
    error => error instanceof ResearchPackageError && error.code === 'INTEGRITY_MISMATCH');
  await assert.rejects(target.open('project:notice-forged'), error => error instanceof ProjectError && error.code === 'NOT_FOUND');
});
