// Hosted Node 24 example. The bounds are authored search limits, not physical constraints.
import { pathToFileURL } from 'node:url';
import { createNativeGeneratedDiscovery, generatedDiscoveryMethod, readIssuedGeneratedDiscovery,
  saveGeneratedDiscoveryEvidence, exportGeneratedDiscoveryPackage, inspectGeneratedDiscoveryPackage
} from '../../packages/sdk/src/generated-discovery-native.ts';
import { declaredCandidateChoices, runDeclaredCandidateScreen } from '../../packages/chains/src/candidate-proposal-service.ts';
import { dispatchCandidateAgent } from '../../packages/sdk/src/candidate-proposal-agent.mjs';
import { createOwnedProjectStore, ownedProjectSchemaPins } from '../../packages/projects/src/owned-project-contracts.ts';
import { MemoryProjectBackend } from '../../packages/projects/src/store.ts';
import { WorkbenchProjectSession } from '../../apps/headless/src/project-session.ts';
import { sha256Text } from '../../packages/chains/src/sha256.ts';

export async function runNegativeDiscoveryExample(mark = () => {}) {
  mark('SELECTION');
  const choice = (await declaredCandidateChoices())[0];
  const selection = { parentId: choice.parentId, policyId: choice.policyId,
    runId: 'run:negative', seed: 'seed:negative', budget: { maxCandidates: 2, maxTuples: 2, maxSiteVisits: 4 } };
  const limited = { ...selection, budget: { ...selection.budget, maxSiteVisits: 1 } };
  const rejected = { ...selection, policyId: 'policy:unavailable' };
  const request = { method: generatedDiscoveryMethod, id: 'discovery:negative', entries: [
    { id: 'limited', domain: 'photovoltaic', selection: limited },
    { id: 'rejected', domain: 'photovoltaic', selection: rejected },
    { id: 'first', domain: 'photovoltaic', selection },
    { id: 'duplicate', domain: 'photovoltaic', selection },
    { id: 'later', domain: 'ceramic', selection },
  ] };
  const host = createNativeGeneratedDiscovery({});
  const abort = new AbortController();
  mark('CAMPAIGN');
  const partial = await host.run(request, abort.signal, row => { if (row.id === 'duplicate') abort.abort(); });
  mark('RESUME');
  const resumed = await host.resume(partial, request);
  const before = readIssuedGeneratedDiscovery(partial), after = readIssuedGeneratedDiscovery(resumed);
  // A controlled first-party hash failure at proposal planning distinguishes
  // software failure from a completed bounded search with no candidates.
  mark('FAULT');
  const faultRequest = { method: generatedDiscoveryMethod, id: 'discovery:fault-control',
    entries: [{ id: 'fault-control', domain: 'photovoltaic', selection }] };
  const subtle = globalThis.crypto.subtle, original = subtle.digest;
  const own = Object.getOwnPropertyDescriptor(subtle, 'digest');
  let injected = 0, fault;
  try {
    Object.defineProperty(subtle, 'digest', { configurable: true, writable: true, value: async function (...args) {
      const text = new TextDecoder().decode(args[1]);
      if (text.includes('"id":"candidate-source-selection"') && text.includes('"operator":"candidate-substitution@1"')) {
        injected++; throw new Error('Authored proposal-planning fault');
      }
      return Reflect.apply(original, subtle, args);
    } });
    fault = await host.run(faultRequest);
  } finally {
    if (own) Object.defineProperty(subtle, 'digest', own); else delete subtle.digest;
  }
  const recovered = await host.run(faultRequest);
  const faultEvidence = readIssuedGeneratedDiscovery(fault);
  const recoveryEvidence = readIssuedGeneratedDiscovery(recovered);
  mark('SCREEN');
  const screen = await runDeclaredCandidateScreen(selection);
  const call = async (method, argument, signal) => JSON.parse(await dispatchCandidateAgent(JSON.stringify({
    protocolVersion: 1, requestId: 'request:negative', method, arguments: [argument],
  }), signal));
  mark('AGENT');
  const agentScreen = await call('candidates.screen', selection);
  const agentRejected = await call('candidates.screen', rejected);
  const cancelled = new AbortController(); cancelled.abort();
  const agentCancelled = await call('candidates.screen', selection, cancelled.signal);
  mark('SAVE');
  const source = '// Authored negative discovery workflow; no physical model bindings.';
  const document = { source: { documentId: 'document:negative', revision: 1, source, hash: await sha256Text(source) },
    input: { revision: 1, schemaId: 'urn:crystal:v1:JsonRecord', schemaVersion: '1',
      schemaHash: ownedProjectSchemaPins.JsonRecord, inputs: {}, hash: await sha256Text('{}') },
    packs: [], priceOverrides: {}, authoredRecords: [], preferences: {} };
  const store = createOwnedProjectStore(new MemoryProjectBackend(), { hash: sha256Text, timestamp: () => new Date().toISOString() });
  const session = await WorkbenchProjectSession.open(store, 'project:negative', 'Negative discovery', document);
  const first = await saveGeneratedDiscoveryEvidence(session, partial, 'project:negative', 1, null, () => true);
  const second = await saveGeneratedDiscoveryEvidence(session, resumed, 'project:negative', first.revision, first.recordSHA256, () => true);
  mark('INSPECT');
  const text = await exportGeneratedDiscoveryPackage(session, 'project:negative', second.revision, () => true);
  const inspection = await inspectGeneratedDiscoveryPackage(text);
  const agentPackage = await call('candidates.discovery.inspect-package', text);
  return { host, request, partial, resumed, before, after, faultEvidence, recoveryEvidence, injected, screen, agentScreen, agentRejected, agentCancelled,
    first, second, inspection, agentPackage };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { before, after, inspection } = await runNegativeDiscoveryExample();
  console.log(JSON.stringify({ partial: before.accounting, resumed: after.accounting,
    outcomes: after.rows.map(row => ({ id: row.id, status: row.status, reason: row.reason })),
    authority: inspection.authority }, null, 2));
}
