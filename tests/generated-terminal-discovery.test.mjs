import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createNativeGeneratedDiscovery, generatedDiscoveryMethod, readIssuedGeneratedDiscovery } from '../packages/chains/src/generated-discovery-campaign.ts';
import { declaredCandidateChoices, runIssuedDeclaredCandidateTerminal } from '../packages/chains/src/candidate-proposal-service.ts';
import { planGeneratedDiscoveryEvidence, inspectGeneratedDiscoveryEvidence } from '../apps/headless/src/generated-discovery-project.ts';

test('issued generated terminal hypotheses retain bounded lineage and inert project evidence', async () => {
  const choices = await declaredCandidateChoices();
  const selection = { parentId: choices[0].parentId, policyId: choices[0].policyId,
    runId: 'run:terminal-campaign', seed: 'seed:terminal-campaign',
    budget: { maxCandidates: 2, maxTuples: 2, maxSiteVisits: 4 } };
  const terminal = { templateId: 'demo:terminal-template', requiredForm: 'powder',
    budget: { maxAttempts: 2, maxHypotheses: 2, maxSiteVisits: 4, maxBalanceOperations: 20000, maxRouteCalls: 1, maxRouteTargets: 2 } };
  const host = createNativeGeneratedDiscovery({ terminal });
  const request = { method: generatedDiscoveryMethod, id: 'discovery:terminal', entries: [
    { id: 'first', domain: 'photovoltaic', selection },
    { id: 'duplicate', domain: 'photovoltaic', selection },
    { id: 'outside', domain: 'ceramic', selection: { ...selection, parentId: choices[1].parentId, policyId: choices[1].policyId,
      budget: { ...selection.budget, maxSiteVisits: 12 } } },
    { id: 'later', domain: 'thermoelectric', selection },
  ] };
  const abort = new AbortController();
  const partial = await host.run(request, abort.signal, row => { if (row.id === 'outside') abort.abort(); });
  const resumed = await host.resume(partial, request);
  const before = readIssuedGeneratedDiscovery(partial), after = readIssuedGeneratedDiscovery(resumed);
  assert.equal(before.accounting.pending, 1);
  assert.equal(after.accounting.complete, 4);
  assert.equal(after.rows[0], before.rows[0]);
  assert.deepEqual(after.terminalBinding, before.terminalBinding);
  const first = after.rows[0], evaluated = first.terminal;
  assert.equal(evaluated.status, 'evaluated');
  const result = evaluated.result.terminal;
  assert.equal(result.accounting.retained, 1);
  const hypothesis = result.hypotheses[0], candidate = first.proposal.batch.candidates[0];
  assert.equal(hypothesis.candidateId, candidate.id);
  assert.equal(hypothesis.reaction.products[0].species.composition.id, candidate.composition.id);
  assert.equal(hypothesis.reaction.products[0].species.speciesId, hypothesis.phaseBinding.finalSpeciesId);
  assert.equal(hypothesis.reaction.products[0].species.phaseId, candidate.phase.id);
  assert.equal(hypothesis.phaseBinding.transferStepIds.length, 1);
  assert.equal(hypothesis.recipe.states.find(state => state.id === hypothesis.processAssessment.outputStateId).identity.value.phaseId, candidate.phase.id);
  assert.ok(hypothesis.conservation.residuals.every(value => value === '0'));
  assert.equal(hypothesis.classification, 'incomplete');
  assert.equal(hypothesis.unresolved.completeCandidateRoute, 'not-established');
  assert.equal(hypothesis.templatePackKind, 'synthetic-fixture');
  assert.equal(after.rows[1].terminal.status, 'not-run');
  assert.ok(after.rows[1].decisions.some(d => d.outcome === 'duplicate'));
  assert.equal(after.rows[2].terminal.status, 'evaluated');
  assert.equal(after.rows[2].terminal.result.terminal.accounting.outsideDomain, 1);
  assert.equal(after.rows[3].terminal.status, 'evaluated');
  await assert.rejects(runIssuedDeclaredCandidateTerminal(structuredClone(first.proposal), terminal, [candidate.id]));
  await assert.rejects(runIssuedDeclaredCandidateTerminal(JSON.parse(JSON.stringify(first.proposal)), terminal, [candidate.id]));
  await assert.rejects(host.resume(structuredClone(partial), request));
  await assert.rejects(createNativeGeneratedDiscovery({ terminal }).resume(partial, request));
  const record = await planGeneratedDiscoveryEvidence([], 'project:terminal', 1, resumed);
  const inspection = await inspectGeneratedDiscoveryEvidence([record]);
  assert.equal(inspection.authority, 'none');
  assert.equal(inspection.executed, false);
  assert.equal(inspection.entries[0].status, 'integrity-checked-untrusted');
  assert.deepEqual(inspection.entries[0].record.evidence.terminalBinding, after.terminalBinding);
  await assert.rejects(host.resume(inspection.entries[0].record.evidence, request));
});
