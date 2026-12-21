import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createNativeGeneratedDiscovery, generatedDiscoveryMethod, readIssuedGeneratedDiscovery } from '../packages/sdk/src/generated-discovery-native.ts';
import { fixture } from './models/fixtures.ts';
import { declaredCandidateChoices } from '../packages/chains/src/candidate-proposal-service.ts';
import { createOwnedProjectStore, ownedProjectSchemaPins } from '../packages/projects/src/owned-project-contracts.ts';
import { MemoryProjectBackend } from '../packages/projects/src/store.ts';
import { WorkbenchProjectSession } from '../apps/headless/src/project-session.ts';
import { saveGeneratedDiscoveryEvidence, exportGeneratedDiscoveryPackage, inspectGeneratedDiscoveryPackage, inspectGeneratedDiscoveryEvidence } from '../packages/sdk/src/generated-discovery-native.ts';

const hash = async text => createHash('sha256').update(text).digest('hex');
export async function exerciseGeneratedDiscoveryRestore(mark) {
  mark('FIXTURE');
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

  mark('CAMPAIGN');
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
  mark('SAVE_EXPORT');
  const source = { documentId: 'document:bound', revision: 1, source: '// authored fixture', hash: await hash('// authored fixture') };
  const inputs = {};
  const document = { source, input: { revision: 1, schemaId: 'urn:crystal:v1:JsonRecord', schemaVersion: '1',
    schemaHash: ownedProjectSchemaPins.JsonRecord, inputs, hash: await hash(JSON.stringify(inputs)) },
    packs: [], priceOverrides: {}, authoredRecords: [], preferences: {} };
  const store = createOwnedProjectStore(new MemoryProjectBackend(), { hash, timestamp: () => new Date().toISOString() });
  const session = await WorkbenchProjectSession.open(store, 'project:bound', 'Bound synthetic', document);
  const first = await saveGeneratedDiscoveryEvidence(session, partial, 'project:bound', 1, null, () => true);
  const second = await saveGeneratedDiscoveryEvidence(session, resumed, 'project:bound', first.revision, first.recordSHA256, () => true);
  const reopened = await WorkbenchProjectSession.open(store, 'project:bound', 'Bound synthetic', document);
  const text = await exportGeneratedDiscoveryPackage(reopened, 'project:bound', second.revision, () => true);
  mark('INSPECT');
  const inspected = await inspectGeneratedDiscoveryPackage(text);
  assert.equal(inspected.authority, 'none');
  const records = inspected.evidence.entries.map(e => { assert.equal(e.status, 'integrity-checked-untrusted'); return e.record; });
  const disclosure = inspected.dependencyDisclosure;
  assert.equal(disclosure.status, 'integrity-checked-untrusted');
  assert.equal(disclosure.authority, 'none');
  assert.equal(disclosure.value.externalBodies, 'not-embedded');
  assert.equal(disclosure.value.modelVersions, 'unavailable');
  assert.equal(disclosure.value.bodySizes, 'unavailable');
  assert.equal(disclosure.value.rights, 'unresolved');
  for (let i = 0; i < records.length; i++) {
    const d = disclosure.value.records[i], e = records[i].evidence;
    assert.equal(d.recordSHA256, records[i].sha256);
    assert.equal(d.sourceInventorySHA256, records[i].dependencies.source.sha256);
    for (const key of ['pvBinding','teBinding','ceramicBinding']) assert.deepEqual(d[key], e[key]);
  }
  // A valid package seal cannot make a fabricated disclosure agree with the
  // independently verified native project history.
  const { sealResearchPackage } = await import('../packages/projects/src/research-package.ts');
  const manifest = JSON.parse(text);
  assert.equal(manifest.dependencies.length, 0);
  const reseal = async entries => sealResearchPackage({
    packageId: manifest.packageId, createdAt: manifest.createdAt, producer: manifest.producer,
    completeness: { requestedState: manifest.completeness.requestedState,
      dependencyInventory: manifest.completeness.dependencyInventory, reasons: manifest.completeness.reasons },
    replayCompatibility: { state: 'requires-dependencies' },
    entries: entries.map(e => {
      const base = { id: e.id, kind: e.kind, path: e.path, required: e.required,
        ...(e.dependencyKind ? { dependencyKind: e.dependencyKind } : {}) };
      if (e.availability === 'included') return { ...base, availability: 'included', data: e.data };
      if (e.availability === 'reference-only') return { ...base, availability: 'reference-only', reference: e.reference };
      return { ...base, availability: 'unavailable', unavailableReason: e.unavailableReason };
    }), dependencies: []
  }, hash);
  const forgedEntries = structuredClone(manifest.entries);
  forgedEntries.find(e => e.id === 'entry:generated-discovery-disclosure').data.records[0].pvBinding.modelSHA256 = '0'.repeat(64);
  const forgedPackage = await reseal(forgedEntries);
  await assert.rejects(() => inspectGeneratedDiscoveryPackage(forgedPackage.text));
  const legacy = await reseal(manifest.entries.filter(e => e.id !== 'entry:generated-discovery-disclosure'));
  assert.equal((await inspectGeneratedDiscoveryPackage(legacy.text)).dependencyDisclosure.status, 'not-recorded');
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

  mark('AGENT');
  const { dispatchCandidateAgent } = await import('../packages/sdk/src/candidate-proposal-agent.mjs');
  const call = async (method, arg, signal) => JSON.parse(await dispatchCandidateAgent(JSON.stringify({
    protocolVersion: 1, requestId: 'test:discovery', method, arguments: [arg],
  }), signal));
  const direct = await inspectGeneratedDiscoveryEvidence(records.slice(0, 1));
  const response = await call('candidates.discovery.inspect', records.slice(0, 1));
  assert.equal(response.ok, true);
  assert.deepEqual(response.value, direct);
  assert.equal(response.value.authority, 'none');
  assert.equal(response.value.executed, false);
  const packageResponse = await call('candidates.discovery.inspect-package', text);
  assert.equal(packageResponse.ok, true);
  assert.deepEqual(packageResponse.value, inspected);
  const forged = structuredClone(records[0]);
  forged.evidence.scope = 'qualified';
  const invalid = await call('candidates.discovery.inspect', [forged]);
  assert.equal(invalid.ok, true);
  assert.equal(invalid.value.entries[0].status, 'invalid');
  assert.equal((await call('candidates.discovery.inspect-package', '{')).ok, false);
  assert.equal((await call('candidates.discovery.inspect', { records: [] })).ok, false);
  assert.equal((await call('candidates.discovery.inspect-package', 'x'.repeat(4200001))).error.code, 'RESOURCE_LIMIT');
  const cancelled = new AbortController();
  const pending = call('candidates.discovery.inspect', records, cancelled.signal);
  cancelled.abort();
  assert.equal((await pending).error.code, 'CANCELLED');

  mark('RESTORE');
  const { restoreGeneratedDiscoveryPackageInert } = await import('../packages/sdk/src/generated-discovery-restore.ts');
  const options = { newProjectId: 'project:restored', packs: [], input: document.input, signal: new AbortController().signal };
  const { restoreProjectResearchPackageInert } = await import('../apps/headless/src/project-research-package.ts');
  await assert.rejects(() => restoreProjectResearchPackageInert(store, text,
    { ...options, newProjectId: 'project:r1' }, hash, null), { code: 'DEPENDENCY_UNAVAILABLE' });
  await assert.rejects(() => store.open('project:r1'));
  const restored = await restoreGeneratedDiscoveryPackageInert(store, text, options);
  await assert.rejects(() => restoreGeneratedDiscoveryPackageInert(store, text, options), { code: 'REVISION_CONFLICT' });
  await assert.rejects(() => restoreGeneratedDiscoveryPackageInert(store, text, {
    ...options, newProjectId: 'project:schema', input: { ...document.input, schemaHash: '0'.repeat(64) }
  }), { code: 'DEPENDENCY_UNAVAILABLE' });
  await assert.rejects(() => store.open('project:schema'));
  await assert.rejects(() => restoreGeneratedDiscoveryPackageInert(store, text, {
    ...options, newProjectId: 'project:packs', packs: [{ id: 'pack:missing', version: '1', manifestSHA256: '0'.repeat(64) }]
  }), { code: 'DEPENDENCY_UNAVAILABLE' });
  await assert.rejects(() => store.open('project:packs'));
  assert.equal(restored.state.project.id, 'project:restored');
  assert.equal(restored.originalProjectId, 'project:bound');
  assert.equal(restored.importedInert, true);
  assert.equal(restored.executed, false);
  assert.equal(restored.replayPerformed, false);
  assert.equal(restored.scientificQualification, 'not-assessed');
  assert.equal(restored.replayReadiness.status, 'blocked');
  assert.deepEqual(restored.evidence.entries, inspected.evidence.entries);
  assert.throws(() => readIssuedGeneratedDiscovery(restored.evidence.entries[1].record.evidence));
  await assert.rejects(() => host.resume(restored.evidence.entries[1].record.evidence, request));
  await assert.rejects(() => saveGeneratedDiscoveryEvidence(reopened, restored.evidence.entries[1].record.evidence, 'project:bound', second.revision, null, () => true));
  mark('REJECT');
  const bad = JSON.parse(text);
  bad.entries[0].path = '../escape.json';
  await assert.rejects(() => restoreGeneratedDiscoveryPackageInert(store, JSON.stringify(bad), { ...options, newProjectId: 'project:bad' }));
  await assert.rejects(() => store.open('project:bad'));
  await assert.rejects(() => restoreGeneratedDiscoveryPackageInert(store, 'x'.repeat(8388609), { ...options, newProjectId: 'project:large' }));
  await assert.rejects(() => store.open('project:large'));
  const cancelledRestore = new AbortController(); cancelledRestore.abort();
  await assert.rejects(() => restoreGeneratedDiscoveryPackageInert(store, text, { ...options, newProjectId: 'project:cancel', signal: cancelledRestore.signal }));
  await assert.rejects(() => store.open('project:cancel'));
}
