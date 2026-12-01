import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import {
  MemoryResearchPackageArchiveBackend, ResearchPackageArchive, ResearchPackageArchiveError
} from '../../apps/headless/src/import-package-archive.ts';
import { sealResearchPackage } from '../../packages/projects/src/research-package.ts';

const sha256 = async text => createHash('sha256').update(text, 'utf8').digest('hex');
const anchor = async value => sha256(value);

function packageDraft(packageId = 'archive:fixture-v1', source = 'synthetic source snapshot 🧪') {
  return {
    packageId, createdAt: '2026-12-01T00:00:00.000Z', producer: { id: 'workbench-fixture', version: '1' },
    completeness: { requestedState: 'incomplete', dependencyInventory: 'unknown', reasons: ['FIXTURE_ONLY'] },
    replayCompatibility: { state: 'not-assessed' },
    entries: [
      { id: 'source:1', kind: 'source', path: 'source/current.json.txt', required: true, availability: 'included', data: source },
      { id: 'inputs:1', kind: 'inputs', path: 'inputs/current.json.txt', required: true, availability: 'included', data: { value: '0.125' } },
      { id: 'events:1', kind: 'events', path: 'events/session.json', required: true, availability: 'unavailable', unavailableReason: 'not-retained' }
    ],
    dependencies: []
  };
}

async function packageText(packageId, source) { return (await sealResearchPackage(packageDraft(packageId, source), sha256)).text; }
function createArchive(backend = new MemoryResearchPackageArchiveBackend(), hash = sha256) {
  return { backend, archive: new ResearchPackageArchive(backend, hash) };
}
async function savedFixture({ projectId = 'project-1', packageId = 'archive:fixture-v1', source } = {}) {
  const text = await packageText(packageId, source);
  const { backend, archive } = createArchive();
  const revisionHash = await anchor('revision-one');
  assert.equal(await archive.saveImported({ projectId, revisionHash, text }), true);
  return { archive, backend, projectId, packageId, revisionHash, text };
}
async function rejectsCode(promise, code) {
  await assert.rejects(promise, error => error instanceof ResearchPackageArchiveError && error.code === code);
}

test('stores exact valid raw package text and reads bounded inert chunks', async () => {
  const fixture = await savedFixture({ packageId: 'archive:fixture/v1', source: 'rows αβ 🧪' });
  const first = await fixture.archive.readChunk({ activeProjectId: fixture.projectId, revisionHashes: [fixture.revisionHash],
    offsetUTF16: 0, limitUTF16: 65_536 });
  assert.equal(first.projectId, fixture.projectId);
  assert.equal(first.packageId, fixture.packageId);
  assert.equal(first.sha256, await sha256(fixture.text));
  assert.equal(first.bytes, new TextEncoder().encode(fixture.text).length);
  assert.equal(first.trust, 'inert-user-data');
  let reconstructed = first.text, offset = first.nextOffsetUTF16;
  while (!first.complete && offset < first.totalUTF16) {
    const page = await fixture.archive.readChunk({ activeProjectId: fixture.projectId, revisionHashes: [fixture.revisionHash],
      offsetUTF16: offset, limitUTF16: 65_536, expectedSHA256: first.sha256 });
    reconstructed += page.text; offset = page.nextOffsetUTF16;
    assert.ok(page.text.length <= 65_536);
  }
  assert.equal(reconstructed, fixture.text);
  assert.equal(offset, fixture.text.length);
});

test('captures request values before asynchronous hashing and freezes the archived identity', async () => {
  const text = await packageText('archive:async-v1');
  let startedResolve, releaseResolve, first = true;
  const started = new Promise(resolve => { startedResolve = resolve; });
  const gate = new Promise(resolve => { releaseResolve = resolve; });
  const delayedHash = async value => { if (first) { first = false; startedResolve(); await gate; } return sha256(value); };
  const { archive } = createArchive(new MemoryResearchPackageArchiveBackend(), delayedHash);
  const request = { projectId: 'project-async', revisionHash: await anchor('rev-async'), text };
  const pending = archive.saveImported(request);
  await started;
  request.projectId = 'project-mutated'; request.text = await packageText('archive:mutated-v1');
  releaseResolve();
  assert.equal(await pending, true);
  const result = await archive.readChunk({ activeProjectId: 'project-async', revisionHashes: [request.revisionHash], offsetUTF16: 0, limitUTF16: 65_536 });
  assert.equal(result.packageId, 'archive:async-v1');
  assert.equal(result.sha256, await sha256(text));
});

test('uses put-if-absent and never overwrites the first archive for a project', async () => {
  const { archive, projectId, revisionHash, text } = await savedFixture();
  const other = await packageText('archive:other-v1');
  assert.equal(await archive.saveImported({ projectId, revisionHash: await anchor('revision-two'), text: other }), false);
  const result = await archive.readChunk({ activeProjectId: projectId, revisionHashes: [revisionHash], offsetUTF16: 0, limitUTF16: 65_536 });
  assert.equal(result.text, text);
});

test('rejects a package larger than the per-package UTF-8 quota', async () => {
  const { archive } = createArchive();
  await rejectsCode(archive.saveImported({ projectId: 'project-large', revisionHash: await anchor('r'), text: 'x'.repeat(2 * 1024 * 1024 + 1) }), 'RESOURCE_LIMIT');
});

test('enforces the immutable archive record-count quota without eviction', async () => {
  const text = await packageText('archive:count-v1');
  const { archive } = createArchive();
  for (let index = 0; index < 32; index++) {
    assert.equal(await archive.saveImported({ projectId: `project-${index}`, revisionHash: await anchor(`revision-${index}`), text }), true);
  }
  await rejectsCode(archive.saveImported({ projectId: 'project-32', revisionHash: await anchor('revision-32'), text }), 'RESOURCE_LIMIT');
  assert.equal(await archive.readChunk({ activeProjectId: 'project-0', revisionHashes: [await anchor('revision-0')], offsetUTF16: 0, limitUTF16: 1 }).then(x => x.projectId), 'project-0');
});

test('enforces the aggregate raw-byte quota independently of the record-count limit', async () => {
  const text = await packageText('archive:byte-v1', 'x'.repeat(1_900_000));
  assert.ok(new TextEncoder().encode(text).length > (16 * 1024 * 1024) / 9);
  const { archive } = createArchive();
  for (let index = 0; index < 8; index++) {
    assert.equal(await archive.saveImported({ projectId: `large-${index}`, revisionHash: await anchor(`large-rev-${index}`), text }), true);
  }
  await rejectsCode(archive.saveImported({ projectId: 'large-8', revisionHash: await anchor('large-rev-8'), text }), 'RESOURCE_LIMIT');
});

test('rejects corrupted stored raw text and mutated metadata', async () => {
  const records = new Map();
  const backend = {
    durability: 'memory',
    async get(projectId) { return records.get(projectId); },
    async putIfAbsent(record) { if (records.has(record.projectId)) return false; records.set(record.projectId, record); return true; },
    async close() {}
  };
  const { archive } = createArchive(backend);
  const text = await packageText('archive:tamper-v1'), revisionHash = await anchor('tamper-rev');
  assert.equal(await archive.saveImported({ projectId: 'tamper-project', revisionHash, text }), true);
  records.set('tamper-project', { ...records.get('tamper-project'), text: records.get('tamper-project').text + ' ' });
  await rejectsCode(archive.readChunk({ activeProjectId: 'tamper-project', revisionHashes: [revisionHash], offsetUTF16: 0, limitUTF16: 20 }), 'INTEGRITY_MISMATCH');
});

test('binds reads to the active project revision and optional stable raw SHA', async () => {
  const fixture = await savedFixture();
  await rejectsCode(fixture.archive.readChunk({ activeProjectId: 'another-project', revisionHashes: [fixture.revisionHash], offsetUTF16: 0, limitUTF16: 10 }), 'UNAVAILABLE');
  await rejectsCode(fixture.archive.readChunk({ activeProjectId: fixture.projectId, revisionHashes: [await anchor('other-revision')], offsetUTF16: 0, limitUTF16: 10 }), 'VALIDATION_FAILED');
  await rejectsCode(fixture.archive.readChunk({ activeProjectId: fixture.projectId, revisionHashes: [fixture.revisionHash], offsetUTF16: 0, limitUTF16: 10,
    expectedSHA256: '0'.repeat(64) }), 'REVISION_CONFLICT');
});

test('never splits a UTF-16 surrogate pair across chunk boundaries', async () => {
  const fixture = await savedFixture({ source: 'a'.repeat(65_535) + '🧪' + 'z'.repeat(10) });
  const first = await fixture.archive.readChunk({ activeProjectId: fixture.projectId, revisionHashes: [fixture.revisionHash], offsetUTF16: 0, limitUTF16: 65_536 });
  assert.ok(first.text.length <= 65_536);
  assert.equal(first.text.charCodeAt(first.text.length - 1) >= 0xd800 && first.text.charCodeAt(first.text.length - 1) <= 0xdbff, false);
  const second = await fixture.archive.readChunk({ activeProjectId: fixture.projectId, revisionHashes: [fixture.revisionHash], offsetUTF16: first.nextOffsetUTF16, limitUTF16: 32 });
  assert.equal(fixture.text.slice(first.nextOffsetUTF16, second.nextOffsetUTF16), second.text);
});
