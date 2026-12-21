// Hosted Node 24 entry: node --experimental-strip-types scripts/examples/generated-discovery-native.mjs
// This example uses the owned synthetic candidate catalogue without model
// bindings. It demonstrates custody and explicit missing evidence.
import { pathToFileURL } from 'node:url';
import { createNativeGeneratedDiscovery, generatedDiscoveryMethod, readIssuedGeneratedDiscovery,
  saveGeneratedDiscoveryEvidence, exportGeneratedDiscoveryPackage, inspectGeneratedDiscoveryPackage
} from '../../packages/sdk/src/generated-discovery-native.ts';
// The catalogue is fixed by the native host, not supplied by the caller.
import { declaredCandidateChoices } from '../../packages/chains/src/candidate-proposal-service.ts';
import { dispatchCandidateAgent } from '../../packages/sdk/src/candidate-proposal-agent.mjs';
import { createOwnedProjectStore, ownedProjectSchemaPins } from '../../packages/projects/src/owned-project-contracts.ts';
import { MemoryProjectBackend } from '../../packages/projects/src/store.ts';
import { WorkbenchProjectSession } from '../../apps/headless/src/project-session.ts';
import { sha256Text } from '../../packages/chains/src/sha256.ts';

export async function runGeneratedDiscoveryExample(mark = () => {}) {
  mark('CHOICES');
  const choice = (await declaredCandidateChoices())[0];
  const selection = { parentId: choice.parentId, policyId: choice.policyId,
    runId: 'run:example', seed: 'seed:example', budget: { maxCandidates: 2, maxTuples: 2, maxSiteVisits: 4 } };
  const request = { method: generatedDiscoveryMethod, id: 'discovery:example', entries: [
    { id: 'pv', domain: 'photovoltaic', selection },
    { id: 'te', domain: 'thermoelectric', selection },
    { id: 'ceramic', domain: 'ceramic', selection },
    { id: 'repeat', domain: 'ceramic', selection }
  ] };
  const host = createNativeGeneratedDiscovery({});
  const abort = new AbortController();
  mark('CAMPAIGN');
  const partial = await host.run(request, abort.signal, row => { if (row.id === 'te') abort.abort(); });
  mark('RESUME');
  const resumed = await host.resume(partial, request);
  const before = readIssuedGeneratedDiscovery(partial), after = readIssuedGeneratedDiscovery(resumed);
  const source = '// Authored synthetic example; no physical model bindings.';
  const document = { source: { documentId: 'document:example', revision: 1, source, hash: await sha256Text(source) },
    input: { revision: 1, schemaId: 'urn:crystal:v1:JsonRecord', schemaVersion: '1',
      schemaHash: ownedProjectSchemaPins.JsonRecord, inputs: {}, hash: await sha256Text('{}') },
    packs: [], priceOverrides: {}, authoredRecords: [], preferences: {} };
  const store = createOwnedProjectStore(new MemoryProjectBackend(), { hash: sha256Text, timestamp: () => new Date().toISOString() });
  mark('OPEN');
  const project = await WorkbenchProjectSession.open(store, 'project:example', 'Synthetic example', document);
  mark('SAVE_PARTIAL');
  const first = await saveGeneratedDiscoveryEvidence(project, partial, 'project:example', 1, null, () => true);
  mark('SAVE_RESUMED');
  const second = await saveGeneratedDiscoveryEvidence(project, resumed, 'project:example', first.revision, first.recordSHA256, () => true);
  mark('EXPORT');
  const text = await exportGeneratedDiscoveryPackage(project, 'project:example', second.revision, () => true);
  mark('INSPECT');
  const inspection = await inspectGeneratedDiscoveryPackage(text);
  // The serialized agent only inspects inert data. It cannot resume the host.
  mark('AGENT');
  const response = JSON.parse(await dispatchCandidateAgent(JSON.stringify({ protocolVersion: 1,
    requestId: 'request:example', method: 'candidates.discovery.inspect-package', arguments: [text] })));
  return { before, after, first, second, inspection, response };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { before, after, first, second, inspection, response } = await runGeneratedDiscoveryExample();
  console.log(JSON.stringify({ scope: after.scope, partial: before.accounting, resumed: after.accounting,
    project: { firstRevision: first.revision, revision: second.revision, storage: second.accepted },
    inspection: { authority: inspection.authority, executed: inspection.executed, agentOK: response.ok } }, null, 2));
}
