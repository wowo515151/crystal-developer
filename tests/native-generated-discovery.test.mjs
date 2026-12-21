import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createHash } from 'node:crypto';
import { generatedDiscoveryMethod, runGeneratedDiscovery, resumeGeneratedDiscovery, createPVGeneratedDiscovery } from '../packages/chains/src/generated-discovery-campaign.ts';
import { declaredCandidateChoices } from '../packages/chains/src/candidate-proposal-service.ts';
import { fixture } from './models/fixtures.ts';
import { canonical } from '../packages/imports/src/json.ts';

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

test('native PV binding prepares actual generated candidates without granting scientific qualification', async () => {
  const hash = async text => createHash('sha256').update(text).digest('hex');
  const f = await fixture(hash, (m, r, _c, table) => {
    m.domain.elements = ['K', 'Cl'];
    table.elements[0].element = 'K';
    m.outputs[0].metric = 'band_gap_fundamental'; m.outputs[0].unit = 'eV';
    m.outputs[0].bounds = { min: 0, max: 10 }; r.heldOut.outputs[0].unit = 'eV';
  });
  const model = await f.admit(), table = await f.authority.admitTable(f.tableText);
  const conditions = { temperatureK: 300 }, context = {
    form: 'synthetic-composition-fixture', measurementMethod: 'synthetic-math-fixture',
  };
  const binding = { model, table, conditions, context, request: {
    temperatureK: 300, thicknessM: 5e-7, spectrumSHA256: 'a'.repeat(64), orientation: 'isotropic-polycrystal',
  } };
  assert.throws(() => createPVGeneratedDiscovery({ ...binding, model: { ...model } }), { code: 'MODEL_NOT_ADMITTED' });
  const host = createPVGeneratedDiscovery(binding);
  const choice = (await declaredCandidateChoices())[0];
  const selection = { parentId: choice.parentId, policyId: choice.policyId, runId: 'run:pv', seed: 'seed:pv',
    budget: { maxCandidates: 2, maxTuples: 2, maxSiteVisits: 4 } };
  const request = { method: generatedDiscoveryMethod, id: 'discovery:pv', entries: [
    { id: 'pv', domain: 'photovoltaic', selection }, { id: 'te', domain: 'thermoelectric', selection },
  ] };
  // Host options are captured, not read from mutable caller state during run/resume.
  conditions.temperatureK = 999; context.form = 'changed'; binding.request.temperatureK = 999;
  const abort = new AbortController();
  const partial = await host.run(request, abort.signal, row => { if (row.id === 'pv') abort.abort(); });
  const row = partial.evidence.rows[0], decision = row.decisions.find(d => d.outcome === 'assessed');
  assert.ok(decision?.pv);
  assert.equal(decision.pv.features.status, 'prepared');
  assert.equal(decision.pv.assessment.status, 'abstain');
  assert.equal(decision.pv.assessment.outputs.bandgap.reason, 'SYNTHETIC_OR_UNQUALIFIED_MODEL');
  assert.equal(decision.pv.assessment.inputSHA256, decision.pv.inputSHA256);
  assert.equal(decision.pv.candidateId, decision.candidateId);
  assert.equal(decision.pv.modelSHA256, model.sha256);
  const candidate = row.proposal.batch.candidates.find(c => c.id === decision.candidateId);
  assert.equal(decision.pv.geometrySHA256, await hash(canonical(candidate.structure)));
  assert.equal(decision.pv.inputSHA256, await hash(canonical({
    composition: candidate.composition, phase: candidate.phase, structure: candidate.structure,
    conditions: { temperatureK: 300 },
    context: { form: 'synthetic-composition-fixture', measurementMethod: 'synthetic-math-fixture' },
  })));
  assert.equal(partial.evidence.accounting.pending, 1);
  const other = createPVGeneratedDiscovery({ ...binding, conditions: { temperatureK: 301 } });
  await assert.rejects(() => other.resume(partial, request), { code: 'NATIVE_HANDLE_REQUIRED' });
  await assert.rejects(() => resumeGeneratedDiscovery(partial, request), { code: 'NATIVE_HANDLE_REQUIRED' });
  const resumed = await host.resume(partial, request);
  assert.equal(resumed.evidence.rows[0], row);
  assert.equal(resumed.evidence.rows[1].decisions.find(d => d.outcome === 'missing-evidence').reason,
    'CANDIDATE_BOUND_TRANSPORT_CURVES_MISSING');
});

test('a real PV assessor rejection retains the candidate and does not erase later or resumed entries', async () => {
  const hash = async text => createHash('sha256').update(text).digest('hex');
  const f = await fixture(hash, (m, r, _c, table) => {
    m.domain.elements = ['K', 'Cl']; table.elements[0].element = 'K';
    m.outputs[0].metric = 'band_gap_fundamental'; m.outputs[0].unit = 'eV';
    m.outputs[0].bounds = { min: 0, max: 10 }; r.heldOut.outputs[0].unit = 'eV';
  });
  const model = await f.admit(), table = await f.authority.admitTable(f.tableText);
  const host = createPVGeneratedDiscovery({ model, table,
    conditions: { temperatureK: 300 },
    context: { form: 'synthetic-composition-fixture', measurementMethod: 'synthetic-math-fixture' },
    request: { temperatureK: 300, thicknessM: 5e-7, spectrumSHA256: 'invalid', orientation: 'isotropic-polycrystal' },
  });
  const choice = (await declaredCandidateChoices())[0];
  const selection = { parentId: choice.parentId, policyId: choice.policyId, runId: 'run:failure',
    seed: 'seed:failure', budget: { maxCandidates: 2, maxTuples: 2, maxSiteVisits: 4 } };
  const request = { method: generatedDiscoveryMethod, id: 'discovery:failure', entries: [
    { id: 'pv', domain: 'photovoltaic', selection },
    { id: 'te', domain: 'thermoelectric', selection },
    { id: 'duplicate', domain: 'photovoltaic', selection },
  ] };
  const abort = new AbortController();
  const partial = await host.run(request, abort.signal, row => { if (row.id === 'pv') abort.abort(); });
  const first = partial.evidence.rows[0], failed = first.decisions.find(d => d.outcome === 'assessment-failed');
  assert.ok(failed?.candidateId);
  assert.equal(failed.reason, 'NATIVE_PV_ASSESSMENT_FAILED');
  assert.equal(failed.pv, undefined);
  assert.ok(first.proposal.batch.candidates.some(c => c.id === failed.candidateId));
  assert.equal(first.decisions.length + first.proposal.batch.accounting.unvisitedTuples,
    first.proposal.batch.traversal.totalTuples);
  assert.equal(partial.evidence.accounting.pending, 2);
  const resumed = await host.resume(partial, request);
  assert.equal(resumed.evidence.rows[0], first);
  assert.equal(resumed.evidence.accounting.complete, 3);
  assert.ok(resumed.evidence.rows[1].decisions.some(d => d.reason === 'CANDIDATE_BOUND_TRANSPORT_CURVES_MISSING'));
  assert.ok(resumed.evidence.rows[2].decisions.some(d => d.outcome === 'duplicate'));
});
