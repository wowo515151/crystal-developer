import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { ResearchImportStaging } from '../../apps/headless/src/research-import-staging.ts';

const digest = text => createHash('sha256').update(text, 'utf8').digest('hex');
const inertResult = projectId => ({ projectId, revision: 1, imported: true, executed: false,
  activeProjectUnchanged: true, replayPerformed: false, scientificQualification: 'not-assessed',
  replayBlockers: ['REQUIRES_DEPENDENCIES'], missingDependencyCount: 2, durability: 'memory', unsaved: true, warning: null });
function fixture(overrides = {}) {
  let serial = 0;
  const restored = [];
  // This is an inert callback fixture, not a ProjectStore restore implementation.
  const service = new ResearchImportStaging(overrides.hashText ?? (async text => digest(text)),
    overrides.restore ?? (async (text, projectId, signal) => { restored.push({ text, projectId, signal }); return inertResult(projectId); }),
    overrides.createHandle ?? (() => `native:${++serial}`), overrides.clock ?? (() => 0));
  return { service, restored };
}
function start(service, text, sha256 = digest(text)) {
  return service.stageImport({ format: 'crystal-research-package', version: 1,
    bytes: new TextEncoder().encode(text).length, sha256 });
}
async function write(service, handle, text, chunkSize = 65_536) {
  for (let offset = 0; offset < text.length; offset += chunkSize) {
    service.writeImportChunk({ handle, offsetUTF16: offset, text: text.slice(offset, offset + chunkSize) });
  }
}
async function rejectsCode(promise, code) {
  await assert.rejects(promise, error => error instanceof Error && error.code === code);
}

test('UTF-16 split surrogate counts joined UTF-8 bytes and preserves inert transfer fields', async () => {
  const { service, restored } = fixture(), text = '{"value":"😀"}', boundary = text.indexOf('😀') + 1;
  const staged = start(service, text);
  service.writeImportChunk({ handle: staged.handle, offsetUTF16: 0, text: text.slice(0, boundary) });
  const finalChunk = service.writeImportChunk({ handle: staged.handle, offsetUTF16: boundary, text: text.slice(boundary) });
  assert.equal(finalChunk.receivedBytes, new TextEncoder().encode(text).length);
  const result = await service.importResearchPackage({ handle: staged.handle });
  assert.deepEqual(restored.map(item => item.text), [text]);
  assert.equal(restored[0].signal.aborted, false);
  assert.deepEqual(result, { ...inertResult('native:2'), transferSHA256: digest(text), transferBytes: Buffer.byteLength(text) });
});

test('chunk retries allow only the last identical chunk and reject gaps or conflicts', () => {
  const { service } = fixture(), text = 'abcdefgh'; const staged = start(service, text);
  const first = { handle: staged.handle, offsetUTF16: 0, text: 'abcd' };
  const accepted = service.writeImportChunk(first);
  assert.deepEqual(service.writeImportChunk(first), accepted);
  assert.throws(() => service.writeImportChunk({ ...first, text: 'abce' }), error => error.code === 'REVISION_CONFLICT');
  assert.throws(() => service.writeImportChunk({ handle: staged.handle, offsetUTF16: 5, text: 'fgh' }), error => error.code === 'REVISION_CONFLICT');
  service.close();
});

test('stage and declared-byte capacity are reserved until stage release', () => {
  const { service } = fixture();
  start(service, 'a'.repeat(2 * 1024 * 1024));
  start(service, 'b'.repeat(2 * 1024 * 1024));
  assert.throws(() => service.stageImport({ format: 'crystal-research-package', version: 1, bytes: 1, sha256: digest('x') }),
    error => error.code === 'RESOURCE_LIMIT');
  service.close();
});

test('per-stage byte and chunk limits are enforced', () => {
  const { service } = fixture();
  assert.throws(() => service.stageImport({ format: 'crystal-research-package', version: 1, bytes: 2 * 1024 * 1024 + 1, sha256: digest('x') }),
    error => error.code === 'RESOURCE_LIMIT');
  const staged = start(service, 'x'.repeat(129));
  for (let offset = 0; offset < 128; offset++) service.writeImportChunk({ handle: staged.handle, offsetUTF16: offset, text: 'x' });
  assert.throws(() => service.writeImportChunk({ handle: staged.handle, offsetUTF16: 128, text: 'x' }), error => error.code === 'RESOURCE_LIMIT');
  service.close();
});

test('wrong full-text digest consumes complete stage without invoking restore', async () => {
  let calls = 0;
  const { service } = fixture({ restore: async () => { calls++; return inertResult('native:2'); } });
  const text = 'safe inert JSON', staged = start(service, text, digest('different'));
  service.writeImportChunk({ handle: staged.handle, offsetUTF16: 0, text });
  await rejectsCode(service.importResearchPackage({ handle: staged.handle }), 'VALIDATION_FAILED');
  assert.equal(calls, 0);
  await rejectsCode(service.importResearchPackage({ handle: staged.handle }), 'HANDLE_INVALID');
});

test('incomplete final request leaves open stage available for remaining chunks', async () => {
  const { service } = fixture(), text = 'package text', staged = start(service, text);
  service.writeImportChunk({ handle: staged.handle, offsetUTF16: 0, text: 'package ' });
  await rejectsCode(service.importResearchPackage({ handle: staged.handle }), 'VALIDATION_FAILED');
  service.writeImportChunk({ handle: staged.handle, offsetUTF16: 8, text: 'text' });
  assert.equal((await service.importResearchPackage({ handle: staged.handle })).executed, false);
});

test('lazy TTL expires open stages and invalidates their handles', () => {
  let now = 0;
  const { service } = fixture({ clock: () => now }), staged = start(service, 'x');
  now = 600_000;
  assert.throws(() => service.writeImportChunk({ handle: staged.handle, offsetUTF16: 0, text: 'x' }), error => error.code === 'HANDLE_INVALID');
});

test('close during digest aborts signal and prevents restore callback', async () => {
  let releaseHash, entered;
  const reachedHash = new Promise(resolve => { entered = resolve; });
  const { service, restored } = fixture({ hashText: text => { entered(); return new Promise(resolve => { releaseHash = () => resolve(digest(text)); }); } });
  const text = 'close safely', staged = start(service, text);
  service.writeImportChunk({ handle: staged.handle, offsetUTF16: 0, text });
  const pending = service.importResearchPackage({ handle: staged.handle });
  await reachedHash;
  service.close(); releaseHash();
  await rejectsCode(pending, 'CANCELLED');
  assert.equal(restored.length, 0);
});

test('close during restore aborts the live adapter signal', async () => {
  let releaseRestore, entered, observedSignal;
  const reachedRestore = new Promise(resolve => { entered = resolve; });
  const { service } = fixture({ restore: (_text, projectId, signal) => {
    observedSignal = signal; entered();
    return new Promise((resolve, reject) => {
      releaseRestore = () => resolve(inertResult(projectId));
      signal.addEventListener('abort', () => reject(Object.assign(new Error('cancelled'), { code: 'CANCELLED' })), { once: true });
    });
  } });
  const text = 'restore cancellation', staged = start(service, text);
  service.writeImportChunk({ handle: staged.handle, offsetUTF16: 0, text });
  const pending = service.importResearchPackage({ handle: staged.handle });
  await reachedRestore; service.close();
  assert.equal(observedSignal.aborted, true);
  await rejectsCode(pending, 'CANCELLED');
  if (releaseRestore) releaseRestore();
});

test('finalizing stage continues to occupy capacity until async validation releases it', async () => {
  let releaseHash, entered;
  const reachedHash = new Promise(resolve => { entered = resolve; });
  const { service } = fixture({ hashText: text => { entered(); return new Promise(resolve => { releaseHash = () => resolve(digest(text)); }); } });
  const text = 'x'.repeat(65_536), staged = start(service, text);
  start(service, 'y');
  await write(service, staged.handle, text);
  const pending = service.importResearchPackage({ handle: staged.handle });
  await reachedHash;
  assert.throws(() => service.stageImport({ format: 'crystal-research-package', version: 1, bytes: 1, sha256: digest('y') }),
    error => error.code === 'RESOURCE_LIMIT');
  releaseHash(); await pending;
  assert.equal(service.stageImport({ format: 'crystal-research-package', version: 1, bytes: 1, sha256: digest('z') }).receivedBytes, 0);
});

test('accessor and executable request properties are rejected without invocation', () => {
  const { service } = fixture(); let called = false;
  const request = { format: 'crystal-research-package', version: 1, bytes: 1, sha256: digest('x') };
  Object.defineProperty(request, 'bytes', { enumerable: true, get() { called = true; return 1; } });
  assert.throws(() => service.stageImport(request), error => error.code === 'VALIDATION_FAILED');
  assert.equal(called, false);
  const valid = start(service, 'x');
  assert.throws(() => service.writeImportChunk({ handle: valid.handle, offsetUTF16: 0, text: () => 'x' }),
    error => error.code === 'VALIDATION_FAILED');
  service.close();
});

test('restore result cannot weaken inert import claims', async () => {
  const { service } = fixture({ restore: async (_text, projectId) => ({ ...inertResult(projectId), executed: true }) });
  const text = 'inert payload', staged = start(service, text);
  service.writeImportChunk({ handle: staged.handle, offsetUTF16: 0, text });
  await rejectsCode(service.importResearchPackage({ handle: staged.handle }), 'VALIDATION_FAILED');

  for (const durability of [['memory'], { kind: 'memory' }]) {
    const invalid = fixture({ restore: async (_text, projectId) => ({ ...inertResult(projectId), durability }) });
    const stagedInvalid = start(invalid.service, text);
    invalid.service.writeImportChunk({ handle: stagedInvalid.handle, offsetUTF16: 0, text });
    await rejectsCode(invalid.service.importResearchPackage({ handle: stagedInvalid.handle }), 'VALIDATION_FAILED');
  }
});

test('a committed restore is reported even if the session closes before its response', async () => {
  const committed = new Map();
  let entered, finish, observedSignal;
  const reachedCommit = new Promise(resolve => { entered = resolve; });
  const { service } = fixture({ restore: async (text, projectId, signal) => {
    // The native store's compare-and-swap can finish while close aborts the signal.
    // This callback models the committed result, not a precommit cancellation.
    observedSignal = signal;
    committed.set(projectId, text);
    entered();
    await new Promise(resolve => { finish = resolve; });
    return inertResult(projectId);
  } });
  const text = 'already committed', staged = start(service, text);
  service.writeImportChunk({ handle: staged.handle, offsetUTF16: 0, text });
  const pending = service.importResearchPackage({ handle: staged.handle, newProjectId: 'project:committed' });
  await reachedCommit;
  service.close();
  assert.equal(observedSignal.aborted, true);
  finish();
  const result = await pending;
  assert.equal(committed.get(result.projectId), text);
  assert.equal(result.imported, true);
  assert.equal(result.executed, false);
  assert.equal(result.replayPerformed, false);
  assert.equal(result.transferSHA256, digest(text));
});

test('a lost acknowledgement after close leaves the commit uncertain and prevents retry',async()=>{
  const stored=new Map();
  const { service }=fixture({restore:async (text,projectId,signal)=>{
    stored.set(projectId,text);
    service.close();
    assert.equal(signal.aborted,true);
    throw Object.assign(Error('private host failure'),{code:'STORAGE_UNAVAILABLE'});
  }});
  const text='inert receipt',staged=start(service,text);
  await write(service,staged.handle,text);
  await assert.rejects(service.importResearchPackage({handle:staged.handle,newProjectId:'project:lost'}),error=>
    error.code==='DEPENDENCY_UNAVAILABLE' && !error.message.includes('private host failure'));
  assert.equal(stored.get('project:lost'),text);
  await rejectsCode(service.importResearchPackage({handle:staged.handle}),'CANCELLED');
  assert.equal(stored.size,1);
});

test('closing the adapter cannot disguise a conflict or a non-specific storage failure as a rollback',async()=>{
  for(const [failure,expected] of [[{code:'REVISION_CONFLICT'},'REVISION_CONFLICT'],
    [{code:'RESOURCE_LIMIT'},'RESOURCE_LIMIT'],[Error('lost reply'),'DEPENDENCY_UNAVAILABLE'],
    [{code:'CANCELLED'},'CANCELLED']]){
    const {service}=fixture({restore:async()=>{
      service.close();
      throw failure;
    }});
    const text='opaque',staged=start(service,text);
    await write(service,staged.handle,text);
    await rejectsCode(service.importResearchPackage({handle:staged.handle}),expected);
  }
});

test('close while allocating the destination stops before the restore callback',async()=>{
  let calls=0;
  const {service,restored}=fixture({createHandle:()=>{
    if(++calls===2)service.close();
    return 'queue:'+calls;
  }});
  const text='candidate',staged=start(service,text);
  await write(service,staged.handle,text);
  await rejectsCode(service.importResearchPackage({handle:staged.handle}),'CANCELLED');
  assert.equal(restored.length,0);
});
