import { createNativeGeneratedDiscovery, generatedDiscoveryMethod, readIssuedGeneratedDiscovery } from '/packages/chains/src/generated-discovery-campaign.js';
import { declaredCandidateChoices } from '/packages/chains/src/candidate-proposal-service.js';
import { fixture } from '/tests/models/fixtures.js';
import { createOwnedProjectStore, ownedProjectSchemaPins } from '/packages/projects/src/owned-project-contracts.js';
import { NativeIndexedDbProjectBackend } from '/packages/projects/src/native-indexeddb.js';
import { WorkbenchProjectSession } from '/apps/headless/src/project-session.js';
import { saveGeneratedDiscoveryEvidence, exportGeneratedDiscoveryPackage, inspectGeneratedDiscoveryPackage,
  inspectGeneratedDiscoveryEvidence } from '/apps/web/owned-workbench/generated-discovery-project.js';
import { sha256Text } from '/packages/chains/src/sha256.js';

const check = (value, code) => { if (!value) throw Object.assign(Error(), { fixtureCode: code }); };
const rejects = async action => { try { await action(); return false; } catch { return true; } };
const nonce = new URL(location.href).searchParams.get('nonce');
const name = 'crystal-discovery-test-' + nonce;
let backend, phase = 'BIND', report;
try {
  const common = { form: 'synthetic-composition-fixture', measurementMethod: 'synthetic-math-fixture' };
  const teContext = { ...common, direction: 'longitudinal', tensorConvention: 'named-scalar-no-tensor-multiplication',
    carrierType: 'n', dopingModel: 'fixture:declared-doping', electricalBoundary: 'open-circuit', relaxationTimeModel: 'fixture:declared-tau' };
  const ceramicContext = { ...common, averaging: 'hill' };
  const make = async (metric, unit, bounds, context) => {
    const f = await fixture(sha256Text, (m, r, _c, table) => {
      m.domain.elements = ['K', 'Cl']; table.elements[0].element = 'K'; m.domain.context = { ...context };
      m.outputs[0].metric = metric; m.outputs[0].unit = unit; m.outputs[0].bounds = bounds; r.heldOut.outputs[0].unit = unit;
    });
    return { model: await f.admit(), table: await f.authority.admitTable(f.tableText) };
  };
  phase = 'BIND_PV';
  const pv = await make('band_gap_fundamental', 'eV', { min: 0, max: 10 }, common);
  phase = 'BIND_TE';
  const te = await make('seebeck', 'V/K', { min: -10, max: 10 }, teContext);
  phase = 'BIND_CERAMIC';
  const ceramic = await make('bulk_modulus', 'Pa', { min: 0.001, max: 10 }, ceramicContext);
  phase = 'BIND_DENSITY';
  const density = await make('density', 'kg/m3', { min: 0.001, max: 10 }, { ...ceramicContext, averaging: 'not-applicable' });
  phase = 'BIND_HOST';
  const host = createNativeGeneratedDiscovery({
    pv: { ...pv, conditions: { temperatureK: 300 }, context: common, request: {
      temperatureK: 300, thicknessM: 5e-7, spectrumSHA256: 'a'.repeat(64), orientation: 'isotropic-polycrystal' } },
    te: { models: [te], conditions: { temperatureK: 301 }, context: teContext },
    ceramic: { models: [ceramic, { ...density, densityAveraging: 'not-applicable' }], conditions: { temperatureK: 302 }, context: ceramicContext }
  });
  phase = 'CHOICES';
  const choice = (await declaredCandidateChoices())[0];
  const selection = { parentId: choice.parentId, policyId: choice.policyId, runId: 'run:browser-three',
    seed: 'seed:browser-three', budget: { maxCandidates: 2, maxTuples: 2, maxSiteVisits: 4 } };
  const request = { method: generatedDiscoveryMethod, id: 'discovery:browser-three', entries: [
    { id: 'pv', domain: 'photovoltaic', selection }, { id: 'te', domain: 'thermoelectric', selection },
    { id: 'ceramic', domain: 'ceramic', selection }, { id: 'again', domain: 'ceramic', selection }
  ] };
  phase = 'ISSUE';
  const abort = new AbortController();
  phase = 'RUN';
  const partial = await host.run(request, abort.signal, row => { if (row.id === 'ceramic') abort.abort(); });
  phase = 'RESUME';
  const resumed = await host.resume(partial, request);
  const p = readIssuedGeneratedDiscovery(partial), r = readIssuedGeneratedDiscovery(resumed);
  check(p.accounting.pending === 1 && r.accounting.complete === 4, 'ACCOUNTING');
  for (const key of ['pvBinding','teBinding','ceramicBinding']) {
    check(p[key] && JSON.stringify(p[key]) === JSON.stringify(r[key]), 'CONTEXT');
  }
  check(r.rows[0].decisions.find(d => d.pv).pv.assessment.outputs.bandgap.reason === 'SYNTHETIC_OR_UNQUALIFIED_MODEL' &&
    r.rows[1].decisions.find(d => d.te).te.assessment.models[0].outputs[0].reason === 'SYNTHETIC_OR_UNQUALIFIED_MODEL' &&
    r.rows[2].decisions.find(d => d.ceramic).ceramic.assessment.models[0].outputs[0].reason === 'SYNTHETIC_OR_UNQUALIFIED_MODEL', 'SYNTHETIC');
  const source = { documentId: 'document:browser-bound', revision: 1, source: '// authored fixture', hash: await sha256Text('// authored fixture') };
  const document = { source, input: { revision: 1, schemaId: 'urn:crystal:v1:JsonRecord', schemaVersion: '1',
    schemaHash: ownedProjectSchemaPins.JsonRecord, inputs: {}, hash: await sha256Text('{}') },
    packs: [], priceOverrides: {}, authoredRecords: [], preferences: {} };
  const openStore = b => createOwnedProjectStore(b, { hash: sha256Text, timestamp: () => new Date().toISOString() });
  phase = 'OPEN';
  backend = new NativeIndexedDbProjectBackend(name);
  const session = await WorkbenchProjectSession.open(openStore(backend), 'project:browser-bound', 'Synthetic bound', document);
  phase = 'SAVE_FIRST';
  const first = await saveGeneratedDiscoveryEvidence(session, partial, 'project:browser-bound', 1, null, () => true);
  check(first.accepted === 'durable' && first.readback === 'verified-untrusted', 'FIRST_SAVE');
  phase = 'SAVE_GUARDS';
  check(await rejects(() => saveGeneratedDiscoveryEvidence(session, structuredClone(resumed), 'project:browser-bound', first.revision, null, () => true)), 'FORGED');
  check(await rejects(() => saveGeneratedDiscoveryEvidence(session, resumed, 'project:browser-bound', 1, null, () => true)), 'STALE');
  check(await rejects(() => saveGeneratedDiscoveryEvidence(session, resumed, 'project:browser-bound', first.revision, null, () => false)), 'SELECTION');
  phase = 'SAVE_SECOND';
  const second = await saveGeneratedDiscoveryEvidence(session, resumed, 'project:browser-bound', first.revision, first.recordSHA256, () => true);
  check(second.accepted === 'durable' && second.readback === 'verified-untrusted', 'SECOND_SAVE');
  phase = 'REOPEN';
  await backend.close();
  backend = new NativeIndexedDbProjectBackend(name);
  const reopened = await WorkbenchProjectSession.open(openStore(backend), 'project:browser-bound', 'Synthetic bound', document);
  check(reopened.state.project.revision === second.revision && reopened.state.durability === 'indexeddb', 'DURABLE_REOPEN');
  phase = 'INSPECT';
  const inspected = await inspectGeneratedDiscoveryEvidence(reopened.document.authoredRecords);
  check(inspected.entries.length === 2 && inspected.entries.every(e => e.status === 'integrity-checked-untrusted'), 'RECORDS');
  const [a,b] = inspected.entries.map(e => e.record);
  check(a.sha256 === first.recordSHA256 && b.sha256 === second.recordSHA256 && b.parent.sha256 === a.sha256, 'PARENT');
  check(b.dependencies.source.runtime.id === 'browser' && b.dependencies.source.runtime.binaryIdentity === 'unavailable' &&
    b.dependencies.source.runtime.build.format === 'owned-workbench-build@1' && /^[a-f0-9]{64}$/.test(b.dependencies.source.runtime.build.sha256), 'IDENTITY');
  for (const key of ['pvBinding','teBinding','ceramicBinding']) {
    check(JSON.stringify(a.evidence[key]) === JSON.stringify(p[key]) && JSON.stringify(b.evidence[key]) === JSON.stringify(r[key]), 'RETAINED_CONTEXT');
  }
  phase = 'PORTABLE';
  const text = await exportGeneratedDiscoveryPackage(reopened, 'project:browser-bound', second.revision, () => true);
  check(await rejects(() => exportGeneratedDiscoveryPackage(reopened, 'project:browser-bound', second.revision, () => false)), 'EXPORT_SELECTION');
  const portable = await inspectGeneratedDiscoveryPackage(text);
  check(portable.authority === 'none' && !portable.executed && !portable.imported &&
    portable.evidence.entries[1].record.sha256 === second.recordSHA256, 'PORTABLE');
  const tampered = structuredClone([a,b]); tampered[1].evidence.teBinding.contextSHA256 = '0'.repeat(64);
  check((await inspectGeneratedDiscoveryEvidence(tampered)).entries[1].status === 'invalid', 'TAMPER');
  check(await rejects(() => host.resume(portable.evidence.entries[0].record.evidence, request)) &&
    await rejects(() => saveGeneratedDiscoveryEvidence(reopened, structuredClone(resumed), 'project:browser-bound', second.revision, null, () => true)), 'INERT');
  report = { ok: true, durable: true, reopened: true, bindings: 3, parent: true, inert: true,
    recordSHA256: second.recordSHA256, packageSHA256: await sha256Text(text), scientificAdmission: false };
} catch (error) {
  const dom = ['AbortError','ConstraintError','DataCloneError','DataError','InvalidStateError','NotFoundError',
    'QuotaExceededError','SecurityError','TransactionInactiveError','UnknownError','VersionError'];
  const assertions = ['ACCOUNTING','CONTEXT','SYNTHETIC','FIRST_SAVE','FORGED','STALE','SELECTION','SECOND_SAVE',
    'DURABLE_REOPEN','RECORDS','PARENT','IDENTITY','RETAINED_CONTEXT','EXPORT_SELECTION','PORTABLE','TAMPER','INERT'];
  const code = assertions.includes(error?.fixtureCode) ? error.fixtureCode :
    dom.includes(error?.name) ? error.name : 'UNCLASSIFIED';
  report = { ok: false, phase, code };
}
finally { if (backend) await backend.close(); }
await fetch('/__discovery_durability_result', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Fixture-Nonce': nonce },
  body: JSON.stringify(report) });
