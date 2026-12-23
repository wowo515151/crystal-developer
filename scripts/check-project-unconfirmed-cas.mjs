import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { MemoryProjectBackend } from '../packages/projects/src/store.ts';
import { createOwnedProjectStore, ownedProjectSchemaPins } from '../packages/projects/src/owned-project-contracts.ts';

// Hosted first-party fault injection. The backing map simulates durable acknowledgements.
assert.equal(process.env.GITHUB_ACTIONS, 'true');
assert.equal(process.env.RUNNER_ENVIRONMENT, 'github-hosted');
assert.equal(process.env.GITHUB_REPOSITORY, 'wowo515151/crystal-developer');
assert.equal(process.env.GITHUB_EVENT_NAME, 'workflow_dispatch');
assert.equal(process.env.GITHUB_REF, 'refs/heads/main');
assert.equal(process.env.GITHUB_RUN_ATTEMPT, '1');
assert.match(process.env.EXPECTED_SHA ?? '', /^[a-f0-9]{40}$/);
assert.equal(process.env.GITHUB_SHA, process.env.EXPECTED_SHA);
assert.equal(process.version, 'v24.22.3');
const hash = async s => createHash('sha256').update(s).digest('hex');
const services = { hash, timestamp: () => '2026-12-23T12:00:00.000Z' };
const inputs = {};
const doc = { source: { documentId: 'document:test', revision: 1, source: '', hash: await hash('') },
  input: { revision: 1, schemaId: 'urn:crystal:v1:JsonRecord', schemaVersion: '1',
    schemaHash: ownedProjectSchemaPins.JsonRecord, inputs, hash: await hash(JSON.stringify(inputs)) },
  packs: [], priceOverrides: {}, authoredRecords: [], preferences: {} };
const cases = [];
for (const mode of ['committed', 'precommit', 'successor', 'conflict', 'corrupt', 'unreadable']) {
  const raw = new MemoryProjectBackend();
  let fault = false, phase = false;
  const backend = { durability: 'indexeddb',
    async get(id) {
      if (phase && mode === 'corrupt') return '{';
      if (phase && mode === 'unreadable') throw Error('Injected read failure');
      return raw.get(id);
    },
    async compareAndSwap(id, expected, text) {
      if (!fault) return raw.compareAndSwap(id, expected, text);
      fault = false;
      if (mode === 'committed' || mode === 'successor') {
        assert.equal(await raw.compareAndSwap(id, expected, text), true);
        if (mode === 'successor') {
          const peer = createOwnedProjectStore(raw, services);
          await peer.save(id, expected + 1, { ...doc, preferences: { owner: 'peer' } });
        }
      }
      if (mode === 'conflict') return false;
      phase = true;
      throw Error('Injected acknowledgement failure');
    } };
  const store = createOwnedProjectStore(backend, services), id = 'project:cas-' + mode;
  await store.create(id, 'CAS fixture', doc);
  fault = true;
  const save = () => store.save(id, 1, { ...doc, preferences: { owner: 'caller' } });
  if (['successor', 'conflict', 'corrupt'].includes(mode)) {
    const code = mode === 'corrupt' ? 'DATA_CORRUPT' : 'REVISION_CONFLICT';
    await assert.rejects(save, error => error.code === code);
    const persisted = JSON.parse(await raw.get(id));
    assert.equal(persisted.revision, mode === 'successor' ? 3 : 1);
    if (mode === 'successor') assert.equal(persisted.revisions.at(-1).document.preferences.owner, 'peer');
  } else {
    const result = await save();
    assert.equal(result.durability, mode === 'committed' ? 'indexeddb' : 'memory');
    assert.equal(result.unsaved, mode !== 'committed');
    assert.equal(result.project.revision, 2);
    assert.equal(JSON.parse(await raw.get(id)).revision, mode === 'committed' ? 2 : 1);
    phase = false;
    assert.equal((await store.open(id)).project.revision, 2);
  }
  cases.push(mode);
}
console.log('PROJECT_UNCONFIRMED_CAS=' + JSON.stringify({ source: process.env.EXPECTED_SHA, cases,
  scope: 'first-party synthetic backend fault injection', browser: false, solver: false }));
