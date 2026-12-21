import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createHash } from 'node:crypto';
import { createNativeGeneratedDiscovery, generatedDiscoveryMethod, readIssuedGeneratedDiscovery } from '../packages/chains/src/generated-discovery-campaign.ts';
import { declaredCandidateChoices } from '../packages/chains/src/candidate-proposal-service.ts';
import { createOwnedProjectStore, ownedProjectSchemaPins } from '../packages/projects/src/owned-project-contracts.ts';
import { MemoryProjectBackend } from '../packages/projects/src/store.ts';
import { WorkbenchProjectSession } from '../apps/headless/src/project-session.ts';
import { saveGeneratedDiscoveryEvidence, exportGeneratedDiscoveryPackage, inspectGeneratedDiscoveryPackage, inspectGeneratedDiscoveryEvidence } from '../apps/headless/src/generated-discovery-project.ts';

const hash = async text => createHash('sha256').update(text).digest('hex');
test('native generated campaign project custody stays inert across export and reopen', async () => {
  const choices = await declaredCandidateChoices();
  const selection = { parentId: choices[0].parentId, policyId: choices[0].policyId,
    runId: 'run:discovery', seed: 'seed:discovery', budget: { maxCandidates: 2, maxTuples: 2, maxSiteVisits: 4 } };
  const request = { method: generatedDiscoveryMethod, id: 'discovery:project', entries: [
    { id: 'pv', domain: 'photovoltaic', selection },
    { id: 'te', domain: 'thermoelectric', selection: { ...selection, parentId: choices[1].parentId, policyId: choices[1].policyId } },
    { id: 'ceramic', domain: 'ceramic', selection }
  ] };
  const host = createNativeGeneratedDiscovery({});
  const abort = new AbortController();
  const partial = await host.run(request, abort.signal, row => { if (row.id === 'pv') abort.abort(); });
  const resumed = await host.resume(partial, request);
  assert.equal(readIssuedGeneratedDiscovery(partial).accounting.pending, 2);
  assert.equal(readIssuedGeneratedDiscovery(resumed).accounting.complete, 3);
  assert.throws(() => readIssuedGeneratedDiscovery(structuredClone(resumed)));
  await assert.rejects(host.resume(structuredClone(partial), request));
  const source = { documentId: 'document:discovery', revision: 1, source: '// authored fixture', hash: await hash('// authored fixture') };
  const document = { source, input: { revision: 1, schemaId: 'urn:crystal:v1:JsonRecord', schemaVersion: '1',
    schemaHash: ownedProjectSchemaPins.JsonRecord, inputs: {}, hash: await hash('{}') },
    packs: [], priceOverrides: {}, authoredRecords: [], preferences: {} };
  const store = createOwnedProjectStore(new MemoryProjectBackend(), { hash, timestamp: () => new Date().toISOString() });
  const session = await WorkbenchProjectSession.open(store, 'project:discovery', 'Discovery', document);
  const first = await saveGeneratedDiscoveryEvidence(session, partial, 'project:discovery', 1, null, () => true);
  assert.equal(first.accepted, 'unsaved-memory');
  assert.equal(first.readback, 'verified-untrusted');
  await assert.rejects(saveGeneratedDiscoveryEvidence(session, structuredClone(resumed), 'project:discovery', first.revision, null, () => true));
  await assert.rejects(saveGeneratedDiscoveryEvidence(session, resumed, 'project:discovery', 1, null, () => true));
  const second = await saveGeneratedDiscoveryEvidence(session, resumed, 'project:discovery', first.revision, first.recordSHA256, () => true);
  const reopened = await WorkbenchProjectSession.open(store, 'project:discovery', 'Discovery', document);
  const inspection = await inspectGeneratedDiscoveryEvidence(reopened.document.authoredRecords);
  assert.equal(inspection.entries.length, 2);
  assert.equal(inspection.entries[1].record.parent.sha256, first.recordSHA256);
  const text = await exportGeneratedDiscoveryPackage(reopened, 'project:discovery', second.revision, () => true);
  const portable = await inspectGeneratedDiscoveryPackage(text);
  assert.equal(portable.authority, 'none');
  assert.equal(portable.executed, false);
  assert.equal(portable.evidence.entries.length, 2);
  const tampered = structuredClone(reopened.document.authoredRecords);
  tampered[0].evidence.scope = 'qualified';
  assert.equal((await inspectGeneratedDiscoveryEvidence(tampered)).entries[0].status, 'invalid');
  await assert.rejects(host.resume(portable.evidence.entries[1].record.evidence, request));
  await assert.rejects(saveGeneratedDiscoveryEvidence(reopened, resumed, 'project:discovery', second.revision, null, () => false));
});
