import { ArtifactStore, canonicalJson } from '../../../packages/artifacts/src/store.ts';
import { IndexedDbArtifactBackend } from '../../../packages/artifacts/src/indexeddb.ts';
import { createNativeValidators } from '../../../packages/contracts/src/native-schema-runtime.mjs';

const check = (condition, code) => { if (!condition) throw Error(code); };
const sha = async text => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)))]
  .map(x => x.toString(16).padStart(2, '0')).join('');
const denied = async (work, code) => {
  try { await work(); } catch (error) { check(error?.code === code, 'WRONG_DENIAL'); return; }
  throw Error('MISSING_DENIAL');
};
async function run() {
  let stage = 'schemas', firstBackend, secondBackend;
  try {
    const response = await fetch('/__artifact_schemas');
    check(response.ok, 'SCHEMA_RESPONSE');
    const schemas = await response.json();
    check(schemas.length === 249, 'SCHEMA_COUNT');
    const validators = createNativeValidators(schemas);
    const sourceText = 'Synthetic retained source for artifact identity.\n';
    const source = { documentId: 'document:artifact-proof', revision: 1, source: sourceText, hash: await sha(sourceText) };
    const provenance = { origin: 'synthetic_fixture', extraction: 'derived', review: 'unreviewed', phaseMatch: 'unresolved',
      sources: [], methodId: 'method:artifact-proof', methodVersion: '1', inputIds: [],
      limitations: ['Synthetic storage and ownership fixture.'] };
    const rows = [{ id: 'ordinary:data', exact: '-35.0000000000000000000000001',
      condition: { value: 700, unit: 'K' }, unknown: { status: 'unknown' } }];
    const name = 'crystal-artifact-identity-' + crypto.randomUUID();
    stage = 'write';
    firstBackend = new IndexedDbArtifactBackend(name);
    const first = new ArtifactStore({ projectId: 'project:artifact-proof', backend: firstBackend, validators, authorizeSelection: () => false });
    const original = first.openRun({ runId: 'run:origin', source, provenance });
    const ref = original.createCollection(rows);
    const pending = await original.outputTable({ name: 'Synthetic identity table', data: ref });
    const completed = (await original.finish('succeeded'))[0];
    check(pending.status === 'partial' && completed.status === 'complete' && pending.hash === completed.hash, 'FINALIZATION');
    await firstBackend.close(); firstBackend = undefined;

    stage = 'reopen';
    secondBackend = new IndexedDbArtifactBackend(name);
    let authorizations = 0;
    const reopened = new ArtifactStore({ projectId: 'project:artifact-proof', backend: secondBackend, validators,
      authorizeSelection: metadata => {
        authorizations++;
        return metadata.summary.id === completed.id && metadata.summary.runId === 'run:origin'
          && metadata.summary.hash === completed.hash && canonicalJson(metadata.source) === canonicalJson(source)
          && canonicalJson(metadata.summary.provenance) === canonicalJson(provenance);
      } });
    const key = reopened.key(completed.id), storedText = await secondBackend.get(key);
    check(typeof storedText === 'string', 'STORED_MISSING');
    const stored = JSON.parse(storedText), digest = await sha(JSON.stringify(stored.payload));
    check(digest === completed.hash && await sha(stored.payload.source.source) === source.hash, 'INDEPENDENT_HASH');
    const noOwner = new ArtifactStore({ projectId: 'project:artifact-proof', backend: secondBackend, validators, authorizeSelection: () => false });
    await denied(() => noOwner.select(completed.id), 'HANDLE_INVALID');
    const other = new ArtifactStore({ projectId: 'project:other', backend: secondBackend, validators, authorizeSelection: () => true });
    await denied(() => other.select(completed.id), 'ARTIFACT_NOT_FOUND');
    const selection = await reopened.select(completed.id), metadata = reopened.inspect(selection);
    check(authorizations === 1 && metadata.durability === 'indexeddb' && metadata.summary.hash === digest, 'OWNER_SELECTION');
    await denied(() => other.inspect(selection), 'HANDLE_INVALID');
    await denied(() => reopened.inspect({ ...selection }), 'HANDLE_INVALID');
    await denied(() => reopened.read(completed.id, { offset: 0, limit: 1 }), 'HANDLE_INVALID');

    stage = 'rebind';
    const next = reopened.openRun({ runId: 'run:consumer', source: { ...source, revision: 2 }, provenance });
    await denied(() => next.rebind({ ...selection }), 'HANDLE_INVALID');
    await denied(() => next.page(ref, { offset: 0, limit: 1 }), 'HANDLE_INVALID');
    const rebound = next.rebind(selection), binding = next.binding(rebound);
    check(rebound.id !== ref.id && rebound.runId === 'run:consumer' && binding.hash === digest
      && canonicalJson(binding.source) === canonicalJson(source) && canonicalJson(binding.provenance) === canonicalJson(provenance)
      && canonicalJson(next.page(rebound, { offset: 0, limit: 1 }).rows) === canonicalJson(rows), 'REBOUND_BINDING');

    stage = 'tamper';
    for (const mutate of [
      value => { value.payload.source.revision++; },
      value => { value.payload.provenance.methodVersion = '2'; value.summary.provenance.methodVersion = '2'; },
      value => { value.payload.value[0].exact = '-36'; }
    ]) {
      const changed = JSON.parse(storedText); mutate(changed);
      await secondBackend.put([{ key, text: JSON.stringify(changed) }]);
      await denied(() => reopened.select(completed.id), 'VALIDATION_FAILED');
    }
    await secondBackend.put([{ key, text: storedText }]);
    check((await reopened.inspect(await reopened.select(completed.id))).summary.hash === digest, 'RESTORE');
    await next.finish('succeeded');
    await denied(() => next.page(rebound, { offset: 0, limit: 1 }), 'CANCELLED');
    return { ok: true, durability: metadata.durability, authorizations, artifactSHA256: digest, sourceSHA256: source.hash,
      ownerRebound: true, staleDenied: true, copiedDenied: true, foreignDenied: true, tamperCases: 3, restored: true };
  } catch { return { ok: false, stage }; }
  finally { await firstBackend?.close(); await secondBackend?.close(); }
}
const nonce = new URL(location.href).searchParams.get('nonce');
const result = await run();
await fetch('/__artifact_result', { method: 'POST', headers: { 'content-type': 'application/json', 'x-fixture-nonce': nonce },
  body: JSON.stringify(result) });
