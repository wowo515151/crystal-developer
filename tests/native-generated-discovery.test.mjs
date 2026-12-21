import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createHash } from 'node:crypto';
import { generatedDiscoveryMethod, runGeneratedDiscovery, resumeGeneratedDiscovery, createPVGeneratedDiscovery, createThermoelectricGeneratedDiscovery, createNativeGeneratedDiscovery } from '../packages/chains/src/generated-discovery-campaign.ts';
import { declaredCandidateChoices } from '../packages/chains/src/candidate-proposal-service.ts';
import { runDeclaredCandidateProposal } from '../packages/chains/src/candidate-proposal-service.ts';
import { createCandidateRouteBinding, createNativeRouteCostScenario } from '../packages/chains/src/generated-route-cost.ts';
import { buildProducerIndex } from '../packages/planner/src/index.ts';
import { defaultPlannerLimits } from '../packages/planner/src/search.ts';
import { ownedCatalogueContracts } from '../packages/projects/src/owned-project-contracts.ts';
import { RationalArithmetic } from '../packages/core/src/rational.ts';
import { catalogue, producer, lot, spec, context } from './planner/fixtures.ts';
import { species, molarMass } from './material-flow/fixtures.ts';
import { costScenario, quote } from './economics/fixtures.ts';
import { fixture, makeStaticFixture } from './models/fixtures.ts';
import { canonical } from '../packages/imports/src/json.ts';
import { scalarPowerFactor, scalarZT } from '../packages/thermoelectric/src/scalar.ts';
import { handCases, arithmeticTolerance } from './thermoelectric/fixtures.ts';
import { runThermoelectricChecks } from './thermoelectric/cases.ts';
import { runCeramicChecks } from './ceramics/elastic.test.ts';
import ceramicReferences from './ceramics/reference.json' with { type: 'json' };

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

test('native thermoelectric bindings evaluate generated candidates without promoting synthetic predictions', async () => {
  const hash = async text => createHash('sha256').update(text).digest('hex');
  const context = { form: 'synthetic-composition-fixture', measurementMethod: 'synthetic-math-fixture',
    direction: 'longitudinal', tensorConvention: 'named-scalar-no-tensor-multiplication', carrierType: 'n',
    dopingModel: 'fixture:declared-doping', electricalBoundary: 'open-circuit', relaxationTimeModel: 'fixture:declared-tau' };
  const models = [];
  for (const [metric, unit, bounds] of [
    ['seebeck', 'V/K', { min: -10, max: 10 }],
    ['electrical_conductivity', 'S/m', { min: 0, max: 10 }],
    ['kappa_total', 'W/(m*K)', { min: 0, max: 10 }],
  ]) {
    const f = await fixture(hash, (m, r, _c, table) => {
      m.domain.elements = ['K', 'Cl']; table.elements[0].element = 'K';
      m.domain.context = { ...context };
      m.outputs[0].metric = metric; m.outputs[0].unit = unit; m.outputs[0].bounds = bounds;
      r.heldOut.outputs[0].unit = unit;
    });
    models.push({ model: await f.admit(), table: await f.authority.admitTable(f.tableText) });
  }
  const conditions = { temperatureK: 300 };
  const host = createThermoelectricGeneratedDiscovery({ models, conditions, context });
  assert.throws(() => createThermoelectricGeneratedDiscovery({
    models: [{ ...models[0], model: { ...models[0].model } }], conditions, context,
  }), { code: 'MODEL_NOT_ADMITTED' });
  const choice = (await declaredCandidateChoices())[0];
  const selection = { parentId: choice.parentId, policyId: choice.policyId, runId: 'run:te',
    seed: 'seed:te', budget: { maxCandidates: 2, maxTuples: 2, maxSiteVisits: 4 } };
  const request = { method: generatedDiscoveryMethod, id: 'discovery:te', entries: [
    { id: 'te', domain: 'thermoelectric', selection },
    { id: 'duplicate', domain: 'thermoelectric', selection },
    { id: 'ceramic', domain: 'ceramic', selection },
  ] };
  conditions.temperatureK = 999; context.direction = 'changed';
  const abort = new AbortController();
  const partial = await host.run(request, abort.signal, row => { if (row.id === 'te') abort.abort(); });
  const first = partial.evidence.rows[0], decision = first.decisions.find(d => d.outcome === 'assessed');
  assert.ok(decision?.te);
  const result = decision.te.assessment;
  assert.equal(result.temperatureK, 300);
  assert.equal(result.context.direction, 'longitudinal');
  assert.equal(result.inputSHA256, decision.te.inputSHA256);
  assert.equal(result.models.length, 3);
  for (const model of result.models) {
    assert.equal(model.features.status, 'prepared');
    assert.ok(model.predictionSHA256);
    assert.equal(model.outputs[0].reason, 'SYNTHETIC_OR_UNQUALIFIED_MODEL');
    assert.equal(model.outputs[0].value, null);
  }
  assert.equal(result.powerFactor.status, 'unknown');
  assert.equal(result.zt.status, 'unknown');
  assert.equal(result.scientificAdmission, false);
  assert.equal(result.deviceEfficiency, 'not-assessed');
  assert.equal(partial.evidence.accounting.pending, 2);
  const other = createThermoelectricGeneratedDiscovery({ models, conditions, context });
  await assert.rejects(() => other.resume(partial, request), { code: 'NATIVE_HANDLE_REQUIRED' });
  const resumed = await host.resume(partial, request);
  assert.equal(resumed.evidence.rows[0], first);
  assert.ok(resumed.evidence.rows[1].decisions.some(d => d.outcome === 'duplicate'));
  assert.ok(resumed.evidence.rows[2].decisions.some(d => d.reason === 'CANDIDATE_BOUND_CERAMIC_PROPERTY_EVIDENCE_MISSING'));
});

test('shared thermoelectric scalar arithmetic retains original nominal reference cases', () => {
  const close = (value, expected) => assert.ok(value !== null && Math.abs(value - expected) <= arithmeticTolerance * Math.abs(expected));
  for (const row of handCases.slice(0, 3)) {
    const pf = scalarPowerFactor(Number(row.seebeckVPerK), Number(row.sigmaSPerM));
    close(pf, Number(row.powerFactor));
    close(scalarZT(pf, Number(row.temperatureK), Number(row.kappaWPerMK)), Number(row.zt));
  }
  assert.equal(scalarZT(1, 500, 0), null);
  assert.equal(scalarPowerFactor(1e150, 1e150), null);
});

test('existing matched-transport derivation retains its original contract checks', async t => {
  const hash = async text => createHash('sha256').update(text).digest('hex');
  let count = 0;
  await runThermoelectricChecks(async (name, work) => {
    count++;
    await t.test(name, work);
  }, hash);
  assert.equal(count, 23);
});

test('one native host retains both domain bindings across cancellation and resume', async () => {
  const hash = async text => createHash('sha256').update(text).digest('hex');
  const common = { form: 'synthetic-composition-fixture', measurementMethod: 'synthetic-math-fixture' };
  const teContext = { ...common, direction: 'longitudinal', tensorConvention: 'named-scalar-no-tensor-multiplication',
    carrierType: 'n', dopingModel: 'fixture:declared-doping', electricalBoundary: 'open-circuit',
    relaxationTimeModel: 'fixture:declared-tau' };
  const make = async (metric, unit, bounds, context) => {
    const f = await fixture(hash, (m, r, _c, table) => {
      m.domain.elements = ['K', 'Cl']; table.elements[0].element = 'K';
      m.domain.context = { ...context }; m.outputs[0].metric = metric; m.outputs[0].unit = unit;
      m.outputs[0].bounds = bounds; r.heldOut.outputs[0].unit = unit;
    });
    return { model: await f.admit(), table: await f.authority.admitTable(f.tableText) };
  };
  const pv = await make('band_gap_fundamental', 'eV', { min: 0, max: 10 }, common);
  const te = await make('seebeck', 'V/K', { min: -10, max: 10 }, teContext);
  const bindings = { pv: { ...pv, conditions: { temperatureK: 300 }, context: common, request: {
    temperatureK: 300, thicknessM: 5e-7, spectrumSHA256: 'a'.repeat(64), orientation: 'isotropic-polycrystal',
  } }, te: { models: [te], conditions: { temperatureK: 300 }, context: teContext } };
  const host = createNativeGeneratedDiscovery(bindings);
  const choice = (await declaredCandidateChoices())[0];
  const selection = { parentId: choice.parentId, policyId: choice.policyId, runId: 'run:mixed',
    seed: 'seed:mixed', budget: { maxCandidates: 2, maxTuples: 2, maxSiteVisits: 4 } };
  const request = { method: generatedDiscoveryMethod, id: 'discovery:mixed', entries: [
    { id: 'pv', domain: 'photovoltaic', selection }, { id: 'te', domain: 'thermoelectric', selection },
    { id: 'pvAgain', domain: 'photovoltaic', selection }, { id: 'ceramic', domain: 'ceramic', selection },
  ] };
  const abort = new AbortController();
  const partial = await host.run(request, abort.signal, row => { if (row.id === 'te') abort.abort(); });
  assert.ok(partial.evidence.pvBinding && partial.evidence.teBinding);
  assert.equal(partial.evidence.accounting.complete, 2);
  assert.equal(partial.evidence.accounting.pending, 2);
  assert.equal(partial.evidence.rows[0].decisions.find(d => d.pv)?.pv.assessment.outputs.bandgap.reason, 'SYNTHETIC_OR_UNQUALIFIED_MODEL');
  assert.equal(partial.evidence.rows[1].decisions.find(d => d.te)?.te.assessment.models[0].outputs[0].reason, 'SYNTHETIC_OR_UNQUALIFIED_MODEL');
  await assert.rejects(() => createNativeGeneratedDiscovery(bindings).resume(partial, request), { code: 'NATIVE_HANDLE_REQUIRED' });
  const resumed = await host.resume(partial, request);
  assert.equal(resumed.evidence.rows[0], partial.evidence.rows[0]);
  assert.equal(resumed.evidence.rows[1], partial.evidence.rows[1]);
  assert.deepEqual(resumed.evidence.pvBinding, partial.evidence.pvBinding);
  assert.deepEqual(resumed.evidence.teBinding, partial.evidence.teBinding);
  assert.ok(resumed.evidence.rows[2].decisions.some(d => d.outcome === 'duplicate'));
});

test('existing ceramic elastic and equilibrium contracts retain their reference checks', async t => {
  const hash = async text => createHash('sha256').update(text).digest('hex');
  await runCeramicChecks(hash, ceramicReferences, async (name, work) => { await t.test(name, work); });
});

test('three-family native host evaluates distinct synthetic bindings without physical admission', async () => {
  const hash = async text => createHash('sha256').update(text).digest('hex');
  const common = { form: 'synthetic-composition-fixture', measurementMethod: 'synthetic-math-fixture' };
  const teContext = { ...common, direction: 'longitudinal', tensorConvention: 'named-scalar-no-tensor-multiplication',
    carrierType: 'n', dopingModel: 'fixture:declared-doping', electricalBoundary: 'open-circuit', relaxationTimeModel: 'fixture:declared-tau' };
  const ceramicContext = { ...common, averaging: 'hill' };
  const make = async (metric, unit, bounds, context) => {
    const f = await fixture(hash, (m, r, _c, table) => {
      m.domain.elements = ['K', 'Cl']; table.elements[0].element = 'K';
      m.domain.context = { ...context }; m.outputs[0].metric = metric; m.outputs[0].unit = unit;
      m.outputs[0].bounds = bounds; r.heldOut.outputs[0].unit = unit;
    });
    return { model: await f.admit(), table: await f.authority.admitTable(f.tableText) };
  };
  const pv = await make('band_gap_fundamental', 'eV', { min: 0, max: 10 }, common);
  const te = await make('seebeck', 'V/K', { min: -10, max: 10 }, teContext);
  const ceramic = await make('bulk_modulus', 'Pa', { min: 0.001, max: 10 }, ceramicContext);
  const density = await make('density', 'kg/m3', { min: 0.001, max: 10 }, { ...ceramicContext, averaging: 'not-applicable' });
  const bindings = {
    pv: { ...pv, conditions: { temperatureK: 300 }, context: common, request: {
      temperatureK: 300, thicknessM: 5e-7, spectrumSHA256: 'a'.repeat(64), orientation: 'isotropic-polycrystal' } },
    te: { models: [te], conditions: { temperatureK: 301 }, context: teContext },
    ceramic: { models: [ceramic, { ...density, densityAveraging: 'not-applicable' }], conditions: { temperatureK: 302 }, context: ceramicContext },
  };
  const host = createNativeGeneratedDiscovery(bindings), choice = (await declaredCandidateChoices())[0];
  const selection = { parentId: choice.parentId, policyId: choice.policyId, runId: 'run:three',
    seed: 'seed:three', budget: { maxCandidates: 2, maxTuples: 2, maxSiteVisits: 4 } };
  const request = { method: generatedDiscoveryMethod, id: 'discovery:three', entries: [
    { id: 'pv', domain: 'photovoltaic', selection }, { id: 'te', domain: 'thermoelectric', selection },
    { id: 'ceramic', domain: 'ceramic', selection }, { id: 'again', domain: 'ceramic', selection },
  ] };
  const abort = new AbortController();
  const partial = await host.run(request, abort.signal, row => { if (row.id === 'ceramic') abort.abort(); });
  const rows = partial.evidence.rows;
  assert.equal(rows[0].decisions.find(d => d.pv).pv.assessment.outputs.bandgap.reason, 'SYNTHETIC_OR_UNQUALIFIED_MODEL');
  assert.equal(rows[1].decisions.find(d => d.te).te.assessment.models[0].outputs[0].reason, 'SYNTHETIC_OR_UNQUALIFIED_MODEL');
  const c = rows[2].decisions.find(d => d.ceramic).ceramic.assessment;
  assert.equal(c.models[0].outputs[0].reason, 'SYNTHETIC_OR_UNQUALIFIED_MODEL');
  assert.deepEqual(c.models[0].outputs[0].context.thermodynamic, { kind: 'temperature-dependent', temperatureK: 302 });
  assert.equal(c.models[1].features.status, 'prepared');
  assert.equal(c.models[1].densityAveraging, 'not-applicable');
  assert.notEqual(c.models[0].effectiveInputSHA256, c.models[1].effectiveInputSHA256);
  assert.equal(c.elasticity.values.youngModulus.status, 'unknown');
  assert.equal(c.scientificAdmission, false);
  assert.ok(partial.evidence.pvBinding && partial.evidence.teBinding && partial.evidence.ceramicBinding);
  await assert.rejects(() => createNativeGeneratedDiscovery(bindings).resume(partial, request), { code: 'NATIVE_HANDLE_REQUIRED' });
  const resumed = await host.resume(partial, request);
  for (let i = 0; i < 3; i++) assert.equal(resumed.evidence.rows[i], rows[i]);
  assert.ok(resumed.evidence.rows[3].decisions.some(d => d.outcome === 'duplicate'));
});

test('native static ceramic context has no invented temperature', async () => {
  const hash = async text => createHash('sha256').update(text).digest('hex');
  const context = { form: 'synthetic-composition-fixture', measurementMethod: 'synthetic-math-fixture', averaging: 'hill',
    thermodynamicTreatment: 'static-electronic-calculation-no-temperature-model' };
  const f = await fixture(hash, (m, _r, c, table) => {
    m.domain.elements = ['K', 'Cl']; table.elements[0].element = 'K'; m.domain.context = { ...context };
    m.outputs[0].metric = 'bulk_modulus'; m.outputs[0].unit = 'Pa'; m.outputs[0].bounds = { min: 0.001, max: 10 };
    _r.heldOut.outputs[0].unit = 'Pa'; makeStaticFixture(m, c);
  });
  const model = await f.admit(), table = await f.authority.admitTable(f.tableText);
  const host = createNativeGeneratedDiscovery({ ceramic: { models: [{ model, table }], conditions: {}, context } });
  const choice = (await declaredCandidateChoices())[0];
  const selection = { parentId: choice.parentId, policyId: choice.policyId, runId: 'run:static',
    seed: 'seed:static', budget: { maxCandidates: 2, maxTuples: 2, maxSiteVisits: 4 } };
  const result = await host.run({ method: generatedDiscoveryMethod, id: 'discovery:static',
    entries: [{ id: 'ceramic', domain: 'ceramic', selection }] });
  const output = result.evidence.rows[0].decisions.find(d => d.ceramic).ceramic.assessment.models[0].outputs[0];
  assert.equal(output.reason, 'SYNTHETIC_OR_UNQUALIFIED_MODEL');
  assert.deepEqual(output.context.thermodynamic, { kind: 'static-electronic-calculation-no-temperature-model' });
});

test('native candidate route binding runs finite planning, flow and cost without promoting the recipe', async () => {
  const hash = value => createHash('sha256').update(canonical(value)).digest('hex');
  const choice = (await declaredCandidateChoices())[0];
  const selection = { parentId: choice.parentId, policyId: choice.policyId, runId: 'run:route', seed: 'seed:route',
    budget: { maxCandidates: 2, maxTuples: 2, maxSiteVisits: 4 } };
  const proposal = await runDeclaredCandidateProposal(selection);
  const candidate = proposal.batch.candidates[0];
  assert.ok(candidate);
  // Authored nominal phase-conversion catalogue, not a demonstrated synthesis route.
  const target = { ...species('route-target', { H: '1' }), composition: candidate.composition, phaseId: candidate.phase.id };
  const feed = { ...species('route-feed', { H: '1' }), composition: candidate.composition };
  const p = producer('route-convert', [{ species: feed, coefficient: '1' }], [{ species: target, coefficient: '1' }]);
  const stock = lot(feed, '10');
  const cat = catalogue([feed, target], [p], [stock]);
  const ctx = context(cat); ctx.molarMasses = [molarMass(feed, '0.001'), molarMass(target, '0.001')];
  const index = buildProducerIndex(cat, ownedCatalogueContracts, () => new RationalArithmetic(), ctx);
  const cost = costScenario(); cost.acceptedTargetIds = ['target:route'];
  cost.stockPrices = [{ ...cost.stockPrices[0], stockId: stock.id, speciesId: feed.speciesId,
    compositionId: feed.composition.id, formulaBasis: feed.composition.basis, quantityBasis: stock.offered.basis,
    replacement: quote('2'), purchase: quote('2'), minimumOrder: '1' }];
  cost.categories = cost.categories.map(c => ({ category: c.category, status: 'not-applicable',
    evidence: { kind: 'user-assumption', reference: 'fixture:route', rationale: 'Authored conditional nominal test only' } }));
  delete cost.operatingModels;
  const issuedCost = createNativeRouteCostScenario(cost);
  const mapping = { compositionSHA256: hash(candidate.composition), phaseSHA256: hash(candidate.phase),
    structureSHA256: hash(candidate.structure), speciesId: target.speciesId, targetId: 'target:route', spec: spec(target) };
  const options = { index, cost: issuedCost, targets: [mapping], inventory: [], limits: { ...defaultPlannerLimits } };
  await assert.rejects(() => createCandidateRouteBinding({ ...options, cost: { ...issuedCost } }), { code: 'NATIVE_ROUTE_BINDING_REQUIRED' });
  const route = await createCandidateRouteBinding(options);
  const host = createNativeGeneratedDiscovery({ route });
  const request = { method: generatedDiscoveryMethod, id: 'discovery:route', entries: [
    { id: 'pv', domain: 'photovoltaic', selection }, { id: 'repeat', domain: 'photovoltaic', selection },
  ] };
  mapping.spec.target.phaseId = 'phase:changed'; cost.stockPrices[0].replacement = { status: 'unknown', reasons: ['changed'] };
  const abort = new AbortController();
  const partial = await host.run(request, abort.signal, row => { if (row.id === 'pv') abort.abort(); });
  const decision = partial.evidence.rows[0].decisions.find(d => d.route?.status === 'evaluated');
  assert.ok(decision, JSON.stringify(partial.evidence.rows[0].decisions.map(d => d.route?.status ?? d.route?.reason)));
  assert.equal(decision.route.candidateId, candidate.id);
  assert.equal(decision.route.plan.outcomes[0].state, 'found');
  assert.ok(decision.route.routes.length > 0);
  assert.equal(decision.route.routes[0].flow.checks.nominalMass.status, 'pass');
  assert.equal(decision.route.routes[0].cost.scenarioId, cost.id);
  assert.equal(decision.route.routes[0].cost.materials[0].consumedValue, '2');
  assert.equal(partial.evidence.accounting.pending, 1);
  await assert.rejects(() => createNativeGeneratedDiscovery({ route }).resume(partial, request), { code: 'NATIVE_HANDLE_REQUIRED' });
  const resumed = await host.resume(partial, request);
  assert.equal(resumed.evidence.rows[0], partial.evidence.rows[0]);
  assert.ok(resumed.evidence.rows[1].decisions.some(d => d.outcome === 'duplicate' && !d.route));
  const mismatch = await createCandidateRouteBinding({ ...options, targets: [{ ...mapping, speciesId: feed.speciesId }] });
  const bad = await createNativeGeneratedDiscovery({ route: mismatch }).run(request);
  assert.ok(bad.evidence.rows[0].decisions.some(d => d.route?.reason === 'CANDIDATE_TARGET_IDENTITY_MISMATCH'));
  assert.ok(bad.evidence.rows[0].decisions.some(d => d.route?.reason === 'CANDIDATE_TARGET_MAPPING_MISSING'));
});
