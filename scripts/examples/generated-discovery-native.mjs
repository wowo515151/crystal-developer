// Hosted Node 24 entry: node --experimental-strip-types scripts/examples/generated-discovery-native.mjs
// This example uses the owned synthetic candidate catalogue without model
// bindings. It demonstrates custody and explicit missing evidence.
import { pathToFileURL } from 'node:url';
import { createNativeGeneratedDiscovery, generatedDiscoveryMethod, readIssuedGeneratedDiscovery,
  saveGeneratedDiscoveryEvidence, exportGeneratedDiscoveryPackage, inspectGeneratedDiscoveryPackage
} from '../../packages/sdk/src/generated-discovery-native.ts';
import { declaredCandidateChoices } from '../../packages/sdk/src/candidate-proposals.ts';
import { dispatchCandidateAgent } from '../../packages/sdk/src/candidate-proposal-agent.mjs';
import { createOwnedProjectStore, ownedProjectSchemaPins } from '../../packages/projects/src/owned-project-contracts.ts';
import { MemoryProjectBackend } from '../../packages/projects/src/store.ts';
import { WorkbenchProjectSession } from '../../apps/headless/src/project-session.ts';
import { sha256Text } from '../../packages/chains/src/sha256.ts';

export async function runGeneratedDiscoveryExample() {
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
  const partial = await host.run(request, abort.signal, row => { if (row.id === 'te') abort.abort(); });
  const resumed = await host.resume(partial, request);
  const before = readIssuedGeneratedDiscovery(partial), after = readIssuedGeneratedDiscovery(resumed);
  const source = '// Authored synthetic example; no physical model bindings.';
  const document = { source: { documentId: 'document:example', revision: 1, source, hash: await sha256Text(source) },
    input: { revision: 1, schemaId: 'urn:crystal:v1:JsonRecord', schemaVersion: '1',
      schemaHash: ownedProjectSchemaPins.JsonRecord, inputs: {}, hash: await sha256Text('{}') },
    packs: [], priceOverrides: {}, authoredRecords: [], preferences: {} };
  const store = createOwnedProjectStore(new MemoryProjectBackend(), { hash: sha256Text, timestamp: () => new Date().toISOString() });
  const project = await WorkbenchProjectSession.open(store, 'project:example', 'Synthetic example', document);
  const first = await saveGeneratedDiscoveryEvidence(project, partial, 'project:example', 1, null, () => true);
  const second = await saveGeneratedDiscoveryEvidence(project, resumed, 'project:example', first.revision, first.recordSHA256, () => true);
  const text = await exportGeneratedDiscoveryPackage(project, 'project:example', second.revision, () => true);
  const inspection = await inspectGeneratedDiscoveryPackage(text);
  // The serialized agent only inspects inert data. It cannot resume the host.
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
