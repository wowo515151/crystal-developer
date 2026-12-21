import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { ArtifactStore, MemoryArtifactBackend } from '../../packages/artifacts/src/store.ts';
import { createNativeValidators } from '../../packages/contracts/src/native-schema-runtime.mjs';
import { artifactSource, artifactProvenance } from './fixtures.ts';

const schemas = readdirSync('packages/contracts/schemas/v1').sort().map(name =>
  JSON.parse(readFileSync('packages/contracts/schemas/v1/' + name, 'utf8')));
assert.equal(schemas.length, 249);
const store = new ArtifactStore({ projectId: 'project:chunks', backend: new MemoryArtifactBackend(),
  validators: createNativeValidators(schemas), authorizeSelection: () => true });
const run = store.openRun({ runId: 'run:chunks', source: artifactSource, provenance: artifactProvenance });
const a = await run.outputJson({ name: 'first', value: 'first-🙂-sentinel' });
const b = await run.outputJson({ name: 'second', value: 'second-sentinel' });
await run.finish('succeeded');
const first = await store.select(a.id), second = await store.select(b.id);
const stringify = JSON.stringify;
let firstEncodings = 0, secondEncodings = 0;
try {
  JSON.stringify = function (value, ...args) {
    if (value === 'first-🙂-sentinel') firstEncodings++;
    if (value === 'second-sentinel') secondEncodings++;
    return stringify.call(this, value, ...args);
  };
  const one = store.readChunk(first, { offset: 0, limit: 8 });
  const two = store.readChunk(first, { offset: one.nextOffset, limit: 65536 });
  assert.equal(one.text + two.text, '"first-🙂-sentinel"');
  assert.equal(firstEncodings, 1);
  assert.equal(store.readChunk(second, { offset: 0, limit: 65536 }).text, '"second-sentinel"');
  assert.equal(secondEncodings, 1);
  assert.equal(store.readChunk(first, { offset: 0, limit: 65536 }).text, '"first-🙂-sentinel"');
  assert.equal(firstEncodings, 2);
  assert.throws(() => store.readChunk({ ...first }, { offset: 0, limit: 1 }), e => e.code === 'HANDLE_INVALID');
  assert.throws(() => store.readChunk(first, { offset: 8, limit: 1 }), e => e.code === 'VALIDATION_FAILED');
} finally { JSON.stringify = stringify; }
