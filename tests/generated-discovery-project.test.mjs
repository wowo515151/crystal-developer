import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createHash } from 'node:crypto';
import { createNativeGeneratedDiscovery, generatedDiscoveryMethod, readIssuedGeneratedDiscovery } from '../packages/chains/src/generated-discovery-campaign.ts';
import { fixture } from './models/fixtures.ts';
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

test('three-family synthetic native bindings survive project custody without authority', async () => {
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
  const resumed = await host.resume(partial, request);
  assert.ok(partial.evidence.pvBinding && partial.evidence.teBinding && partial.evidence.ceramicBinding);
  assert.equal(partial.evidence.accounting.pending, 1);
  assert.equal(resumed.evidence.rows[0], partial.evidence.rows[0]);
  for (const key of ['pvBinding','teBinding','ceramicBinding']) assert.deepEqual(resumed.evidence[key], partial.evidence[key]);
  assert.equal(resumed.evidence.rows[0].decisions.find(d => d.pv).pv.assessment.outputs.bandgap.reason, 'SYNTHETIC_OR_UNQUALIFIED_MODEL');
  assert.equal(resumed.evidence.rows[1].decisions.find(d => d.te).te.assessment.models[0].outputs[0].reason, 'SYNTHETIC_OR_UNQUALIFIED_MODEL');
  assert.equal(resumed.evidence.rows[2].decisions.find(d => d.ceramic).ceramic.assessment.models[0].outputs[0].reason, 'SYNTHETIC_OR_UNQUALIFIED_MODEL');
  const source = { documentId: 'document:bound', revision: 1, source: '// authored fixture', hash: await hash('// authored fixture') };
  const document = { source, input: { revision: 1, schemaId: 'urn:crystal:v1:JsonRecord', schemaVersion: '1',
    schemaHash: ownedProjectSchemaPins.JsonRecord, inputs: {}, hash: await hash('{}') },
    packs: [], priceOverrides: {}, authoredRecords: [], preferences: {} };
  const store = createOwnedProjectStore(new MemoryProjectBackend(), { hash, timestamp: () => new Date().toISOString() });
  const session = await WorkbenchProjectSession.open(store, 'project:bound', 'Bound synthetic', document);
  const first = await saveGeneratedDiscoveryEvidence(session, partial, 'project:bound', 1, null, () => true);
  const second = await saveGeneratedDiscoveryEvidence(session, resumed, 'project:bound', first.revision, first.recordSHA256, () => true);
  const reopened = await WorkbenchProjectSession.open(store, 'project:bound', 'Bound synthetic', document);
  const text = await exportGeneratedDiscoveryPackage(reopened, 'project:bound', second.revision, () => true);
  const inspected = await inspectGeneratedDiscoveryPackage(text);
  assert.equal(inspected.authority, 'none');
  const records = inspected.evidence.entries.map(e => { assert.equal(e.status, 'integrity-checked-untrusted'); return e.record; });
  assert.equal(records[1].parent.sha256, records[0].sha256);
  for (const key of ['pvBinding','teBinding','ceramicBinding']) {
    assert.deepEqual(records[0].evidence[key], partial.evidence[key]);
    assert.deepEqual(records[1].evidence[key], resumed.evidence[key]);
  }
  const tampered = structuredClone(records);
  tampered[1].evidence.teBinding.contextSHA256 = '0'.repeat(64);
  assert.equal((await inspectGeneratedDiscoveryEvidence(tampered)).entries[1].status, 'invalid');
  assert.throws(() => readIssuedGeneratedDiscovery(records[1].evidence));
  await assert.rejects(() => host.resume(records[0].evidence, request), { code: 'NATIVE_HANDLE_REQUIRED' });
  await assert.rejects(() => saveGeneratedDiscoveryEvidence(reopened, structuredClone(resumed), 'project:bound', second.revision, null, () => true));
});