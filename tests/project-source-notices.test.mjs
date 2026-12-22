import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { createOwnedProjectStore, ownedProjectSchemaPins } from '../packages/projects/src/owned-project-contracts.ts';
import { MemoryProjectBackend, ProjectError } from '../packages/projects/src/store.ts';
import { ResearchPackageError, sealResearchPackage } from '../packages/projects/src/research-package.ts';
import { createProjectResearchPackage, inspectProjectResearchPackageArtifacts, restoreOwnedProjectResearchPackageInert } from '../apps/headless/src/project-research-package.ts';

const hash = async text => createHash('sha256').update(text).digest('hex');
const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
test('shared workbench consumers bind the current package exporter', async () => {
  const service = 'apps/headless/src/project-research-package.ts';
  const expected = await hash(read(service));
  for (const file of ['apps/headless/src/generated-discovery-source-inventory.json', 'apps/headless/src/ranking-study-source-inventory.json'])
    assert.equal(JSON.parse(read(file)).files[service], expected);
  const pins = read('apps/web/owned-workbench/generated-discovery-source-pins.mjs');
  assert.ok(pins.includes(JSON.stringify(service) + ':' + JSON.stringify(expected)));
  const manifest = JSON.parse(read('scripts/owned-workbench-manifest.json'));
  for (const path of [service, 'apps/web/owned-workbench/generated-discovery-source-pins.mjs']) {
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
