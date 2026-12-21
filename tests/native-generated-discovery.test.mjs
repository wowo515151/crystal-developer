import assert from 'node:assert/strict';
import { test } from 'node:test';
import { generatedDiscoveryMethod, runGeneratedDiscovery, resumeGeneratedDiscovery } from '../packages/chains/src/generated-discovery-campaign.ts';
import { declaredCandidateChoices } from '../packages/chains/src/candidate-proposal-service.ts';

test('generated discovery retains requested and generated denominators across cancellation and resume', async t => {
  let network = 0;
  t.mock.method(globalThis, 'fetch', () => { network++; throw Error('Unexpected network'); });
  const choices = await declaredCandidateChoices();
  const selection = { parentId: choices[0].parentId, policyId: choices[0].policyId,
    runId: 'run:discovery', seed: 'seed:discovery', budget: { maxCandidates: 2, maxTuples: 2, maxSiteVisits: 4 } };
  const request = JSON.parse(JSON.stringify({ method: generatedDiscoveryMethod, id: 'discovery:fixture', entries: [
    { id: 'pv', domain: 'photovoltaic', selection },
    { id: 'te', domain: 'thermoelectric', selection: { ...selection, parentId: choices[1].parentId,
      policyId: choices[1].policyId, budget: { maxCandidates: 2, maxTuples: 2, maxSiteVisits: 12 } } },
    { id: 'ceramic', domain: 'ceramic', selection },
    { id: 'duplicate', domain: 'photovoltaic', selection },
    { id: 'limited', domain: 'ceramic', selection: { ...selection, budget: { ...selection.budget, maxSiteVisits: 1 } } },
  ] }));
  const abort = new AbortController();
  const partial = await runGeneratedDiscovery(request, abort.signal, row => { if (row.id === 'pv') abort.abort(); });
  assert.equal(partial.evidence.accounting.requested, 5);
  assert.equal(partial.evidence.accounting.complete, 1);
  assert.equal(partial.evidence.accounting.pending, 4);
  const resumed = await resumeGeneratedDiscovery(partial, request);
  const e = resumed.evidence;
  assert.equal(e.rows[0], partial.evidence.rows[0]);
  assert.equal(e.accounting.complete, 5);
  assert.equal(e.accounting.generated, 4);
  assert.equal(e.accounting.unvisitedTuples, 2);
  assert.deepEqual(e.rows.slice(0, 3).map(r => r.decisions.find(d => d.outcome === 'missing-evidence')?.reason), [
    'CANDIDATE_BOUND_PV_MODEL_AND_FEATURES_MISSING', 'CANDIDATE_BOUND_TRANSPORT_CURVES_MISSING',
    'CANDIDATE_BOUND_CERAMIC_PROPERTY_EVIDENCE_MISSING',
  ]);
  assert.ok(e.rows[3].decisions.some(d => d.outcome === 'duplicate'));
  assert.equal(e.rows[4].reason, 'UNVISITED_site-budget');
  for (const row of e.rows) {
    const a = row.proposal.batch.accounting;
    assert.equal(row.decisions.length + a.unvisitedTuples, row.proposal.batch.traversal.totalTuples);
    for (const c of row.proposal.batch.candidates) {
      assert.equal(c.geometryStatus, 'hypothetical_unrelaxed');
      assert.deepEqual(c.inheritedProperties, []);
    }
  }
  const altered = structuredClone(request); altered.entries[0].selection.seed = 'seed:changed';
  await assert.rejects(() => resumeGeneratedDiscovery(resumed, altered), { code: 'INTEGRITY_MISMATCH' });
  await assert.rejects(() => resumeGeneratedDiscovery(structuredClone(resumed), request), { code: 'NATIVE_HANDLE_REQUIRED' });
  assert.equal(network, 0);
});
