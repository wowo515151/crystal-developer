// Hosted Node 24 example. All model numbers and receipts are authored software
// fixtures. No physical prediction, spectrum or external model is supplied.
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { fixture } from '../../tests/models/fixtures.ts';
import { declaredCandidateChoices } from '../../packages/chains/src/candidate-proposal-service.ts';
import { createNativeGeneratedDiscovery, generatedDiscoveryMethod, readIssuedGeneratedDiscovery,
  saveGeneratedDiscoveryEvidence, exportGeneratedDiscoveryPackage, inspectGeneratedDiscoveryPackage
} from '../../packages/sdk/src/generated-discovery-native.ts';
import { dispatchCandidateAgent } from '../../packages/sdk/src/candidate-proposal-agent.mjs';
import { createOwnedProjectStore, ownedProjectSchemaPins } from '../../packages/projects/src/owned-project-contracts.ts';
import { MemoryProjectBackend } from '../../packages/projects/src/store.ts';
import { WorkbenchProjectSession } from '../../apps/headless/src/project-session.ts';
import { sha256Text } from '../../packages/chains/src/sha256.ts';

export async function runBoundDiscoveryExample(mark = () => {}) {
  mark('BOUND_MODELS');
  const hash = async text => createHash('sha256').update(text).digest('hex');
  const common = { form: 'synthetic-composition-fixture', measurementMethod: 'synthetic-math-fixture' };
  const teContext = { ...common, direction: 'longitudinal', tensorConvention: 'named-scalar-no-tensor-multiplication',
    carrierType: 'n', dopingModel: 'fixture:declared-doping', electricalBoundary: 'open-circuit', relaxationTimeModel: 'fixture:declared-tau' };
  const ceramicContext = { ...common, averaging: 'hill' };
  async function model(metric, unit, bounds, context) {
    const f = await fixture(hash, (manifest, receipt, _coefficients, table) => {
      manifest.domain.elements = ['K', 'Cl']; table.elements[0].element = 'K';
      manifest.domain.context = { ...context }; manifest.outputs[0].metric = metric;
      manifest.outputs[0].unit = unit; manifest.outputs[0].bounds = bounds; receipt.heldOut.outputs[0].unit = unit;
    });
    return { model: await f.admit(), table: await f.authority.admitTable(f.tableText) };
  }
  const pv = await model('band_gap_fundamental', 'eV', { min: 0, max: 10 }, common);
  const te = await model('seebeck', 'V/K', { min: -10, max: 10 }, teContext);
  const ceramic = await model('bulk_modulus', 'Pa', { min: 0.001, max: 10 }, ceramicContext);
  const density = await model('density', 'kg/m3', { min: 0.001, max: 10 }, { ...ceramicContext, averaging: 'not-applicable' });
  const host = createNativeGeneratedDiscovery({
    pv: { ...pv, conditions: { temperatureK: 300 }, context: common, request: {
      temperatureK: 300, thicknessM: 5e-7, spectrumSHA256: 'a'.repeat(64), orientation: 'isotropic-polycrystal' } },
    te: { models: [te], conditions: { temperatureK: 301 }, context: teContext },
    ceramic: { models: [ceramic, { ...density, densityAveraging: 'not-applicable' }],
      conditions: { temperatureK: 302 }, context: ceramicContext },
  });
  mark('BOUND_RUN');
  const choice = (await declaredCandidateChoices())[0];
  const selection = { parentId: choice.parentId, policyId: choice.policyId, runId: 'run:bound-example',
    seed: 'seed:bound-example', budget: { maxCandidates: 2, maxTuples: 2, maxSiteVisits: 4 } };
  const request = { method: generatedDiscoveryMethod, id: 'discovery:bound-example', entries: [
    { id: 'pv', domain: 'photovoltaic', selection }, { id: 'te', domain: 'thermoelectric', selection },
    { id: 'ceramic', domain: 'ceramic', selection }, { id: 'repeat', domain: 'ceramic', selection },
  ] };
  const abort = new AbortController();
  const partial = await host.run(request, abort.signal, row => { if (row.id === 'ceramic') abort.abort(); });
  mark('BOUND_RESUME');
  const resumed = await host.resume(partial, request);
  const before = readIssuedGeneratedDiscovery(partial), after = readIssuedGeneratedDiscovery(resumed);
  mark('BOUND_SAVE');
  const source = '// Authored synthetic bound discovery study; no physical qualification.';
  const document = { source: { documentId: 'document:bound-example', revision: 1, source, hash: await sha256Text(source) },
    input: { revision: 1, schemaId: 'urn:crystal:v1:JsonRecord', schemaVersion: '1',
      schemaHash: ownedProjectSchemaPins.JsonRecord, inputs: {}, hash: await sha256Text('{}') },
    packs: [], priceOverrides: {}, authoredRecords: [], preferences: {} };
  const store = createOwnedProjectStore(new MemoryProjectBackend(), { hash: sha256Text, timestamp: () => new Date().toISOString() });
  const session = await WorkbenchProjectSession.open(store, 'project:bound-example', 'Synthetic bound study', document);
  const first = await saveGeneratedDiscoveryEvidence(session, partial, 'project:bound-example', 1, null, () => true);
  const second = await saveGeneratedDiscoveryEvidence(session, resumed, 'project:bound-example', first.revision, first.recordSHA256, () => true);
  mark('BOUND_INSPECT');
  const text = await exportGeneratedDiscoveryPackage(session, 'project:bound-example', second.revision, () => true);
  const inspection = await inspectGeneratedDiscoveryPackage(text);
  const response = JSON.parse(await dispatchCandidateAgent(JSON.stringify({ protocolVersion: 1,
    requestId: 'request:bound-example', method: 'candidates.discovery.inspect-package', arguments: [text] })));
  return { host, request, partial, before, after, first, second, inspection, response };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { before, after, second, inspection } = await runBoundDiscoveryExample();
  console.log(JSON.stringify({ scope: after.scope, partial: before.accounting, resumed: after.accounting,
    revision: second.revision, inspectionAuthority: inspection.authority }, null, 2));
}
