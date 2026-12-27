import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash } from 'node:crypto';
import { canonical } from '../packages/imports/src/json.ts';
import { runCheckpointedStudy } from '../packages/chains/src/study-checkpoint.mjs';
import { inspectBoundStudySettlement } from '../packages/sdk/src/chain-invalidation-native.mjs';
import { createOwnedProjectStore, ownedProjectSchemaPins } from '../packages/projects/src/owned-project-contracts.ts';
import { MemoryProjectBackend } from '../packages/projects/src/store.ts';
import { WorkbenchProjectSession } from '../apps/headless/src/project-session.ts';
import { saveStudyAttempt, exportStudyAttemptPackage, inspectStudyAttemptPackage }
  from '../apps/headless/src/study-attempt-project.mjs';
import { loadInspectedBandStudy } from '../examples/inspected-band-study.mjs';

const hash = value => createHash('sha256').update(value).digest('hex');
const digest = value => hash(canonical(value));
const projectId = 'project:inspected-band-study';
const owner = attemptId => ({ studyId: 'InspectedBands', attemptId,
  sourceSHA256: hash('fabricated fixture inventory'), methodSHA256: hash('SDK reader contract'),
  runtimeSHA256: hash(process.version), environmentSHA256: hash('local inert test'),
  permissionsSHA256: hash('fixture-only; no physical or redistribution claim') });
const definition = { id: 'InspectedBandStudy', schemaVersion: 2, nodes: [
  { id: 'Projection', operator: 'MaterialsProjectBandInspection@1', parameters: {}, bindings: [{ port: 'request', input: 'projection' }] },
  { id: 'Energy', operator: 'MaterialsProjectBandInspection@1', parameters: {}, bindings: [{ port: 'request', input: 'energy' }] },
  { id: 'Pair', operator: 'Pair@1', parameters: {}, bindings: [
    { port: 'projection', node: 'Projection', output: 'result' },
    { port: 'energy', node: 'Energy', output: 'result' }
  ] }
], outputs: ['Projection', 'Energy', 'Pair'], limits: { maxNodes: 3, concurrency: 2,
  timeoutMs: 3000, runTimeoutMs: 12000, maxArtifactBytes: 32768, maxTotalArtifactBytes: 65536, maxArtifactDepth: 20 } };

const planFor = inputs => ({ definition, order: definition.nodes.map(node => node.id), inputs,
  definitionSHA256: digest(definition), inputsSHA256: digest(inputs) });
async function openSession() {
  const source = '', inputs = {};
  const store = createOwnedProjectStore(new MemoryProjectBackend(), { hash: async text => hash(text),
    timestamp: () => new Date().toISOString() });
  return WorkbenchProjectSession.open(store, projectId, 'Synthetic band inspection', {
    source: { documentId: 'document:inspected-bands', revision: 1, source, hash: hash(source) },
    input: { revision: 1, schemaId: 'urn:crystal:v1:JsonRecord', schemaVersion: '1',
      schemaHash: ownedProjectSchemaPins.JsonRecord, inputs, hash: digest(inputs) },
    packs: [], priceOverrides: {}, authoredRecords: [], preferences: {}
  });
}

test('two inspected branches survive scoped edit, trusted recovery, rights denial and inert project readback', async () => {
  const study = await loadInspectedBandStudy();
  const initialInputs = { projection: study.requests.projection, energy: study.requests.energy };
  const privateLabel = 'RAW_FIXTURE_INPUT_MUST_NOT_ENTER_PROJECT_METADATA';
  const session = await openSession();
  await session.save({ ...session.document, preferences: { privateLabel } });
  const oldRevision = session.state.project.revision;
  await session.save({ ...session.document, preferences: {} });
  assert.equal(session.state.project.revision, oldRevision + 1);

  const calls = [];
  const makeHost = (authorize = () => true) => {
    let held = null;
    return {
      authorize,
      async invoke(node, _parents, signal, ports) {
        calls.push(node.id);
        if (node.id === 'Pair') {
          const projected = _parents.projection.artifact.value;
          const energy = _parents.energy.artifact.value;
          return { value: {
            projectedInspectionSHA256: projected.inspectionSHA256,
            energyInspectionSHA256: energy.inspectionSHA256,
            projected: { energyEV: projected.energyEV, kFractional: projected.kFractional,
              rawValue: projected.projection.rawValue, sourcePosition: projected.sourcePosition },
            energyOnly: { energyEV: energy.energyEV, kFractional: energy.kFractional,
              projectionGap: energy.projectionGap, sourcePosition: energy.sourcePosition },
            energyAgreement: projected.energyEV === energy.energyEV,
            sourceVerified: projected.sourceVerified && energy.sourceVerified,
            rightsVerified: projected.rightsVerified && energy.rightsVerified,
            scope: 'Synthetic supplied-value comparison only; no physical qualification.'
          }, receipt: { fixtureOnly: true } };
        }
        const value = await study.projectInput(ports.request, signal);
        return { value, receipt: { sourceAuthenticity: false, rightsVerified: false } };
      },
      publish(text, pin, previous) {
        assert.equal(previous, held ? held.custody.checkpointSHA256 : null);
        held = { text, custody: structuredClone(pin) };
        return true;
      },
      readCustody: () => held
    };
  };
  const firstPlan = planFor(initialInputs);
  const originalHost = makeHost();
  const original = await runCheckpointedStudy(firstPlan, owner('Original'), originalHost);
  assert.deepEqual(original.dispatched, ['Projection', 'Energy', 'Pair'], JSON.stringify(original.settlement.results));
  assert.equal(original.settlement.record.cancelled, false);
  assert.equal(original.settlement.outputs[0].artifact.value.energyEV, 2);
  assert.equal(original.settlement.outputs[0].artifact.value.projection.rawValue, 2.2);
  assert.equal(original.settlement.outputs[1].artifact.value.projectionGap, 'NO_SITE_PROJECTIONS_IN_SLICE');
  assert.equal(original.settlement.outputs[1].artifact.value.energyEV, 2);
  assert.equal(original.settlement.results.find(row => row.id === 'Pair').status, 'succeeded', JSON.stringify(original.settlement.results));
  const originalPair = original.settlement.outputs.find(row => row.id === 'Pair').artifact.value;
  assert.equal(originalPair.projected.rawValue, 2.2);
  assert.equal(originalPair.energyAgreement, true);
  assert.equal(originalPair.sourceVerified, false);
  assert.equal(originalPair.rightsVerified, false);

  // Change one fabricated projected source value and its independent pins.
  // The energy sibling retains its exact request and artifact.
  const editedProjection = structuredClone(initialInputs.projection);
  const editedData = JSON.parse(editedProjection.sourceText);
  editedData.projections['1'][1][2][1][2] = 2.25;
  editedData.sourceSHA256 = hash('fabricated source edited at site-3/px to 2.25');
  editedProjection.sourceText = JSON.stringify(editedData);
  editedProjection.expected.exportSHA256 = hash(editedProjection.sourceText);
  editedProjection.expected.sourceSHA256 = editedData.sourceSHA256;
  editedProjection.expected.sourceChecks[0].rawValue = 2.25;
  const editedInputs = { projection: editedProjection, energy: initialInputs.energy };
  const editedPlan = planFor(editedInputs);
  const prior = structuredClone(originalHost.readCustody());
  const deniedHost = makeHost(({ action, node }) => !(action === 'reuse' && node.id === 'Energy'));
  const deniedReuse = await runCheckpointedStudy(editedPlan, owner('DeniedReuse'), {
    ...deniedHost,
    authenticateInputRebind: () => ({ owner: owner('Original'), preflight: firstPlan })
  }, prior);
  assert.equal(deniedReuse.settlement.results.find(row => row.id === 'Projection').status, 'succeeded');
  assert.equal(deniedReuse.settlement.results.find(row => row.id === 'Projection').artifact.value.projection.rawValue, 2.25);
  assert.equal(deniedReuse.settlement.results.find(row => row.id === 'Energy').status, 'failed');
  assert.equal(deniedReuse.settlement.results.find(row => row.id === 'Energy').artifact, undefined);
  assert.equal(deniedReuse.settlement.results.find(row => row.id === 'Pair').status, 'skipped');
  assert.equal(deniedReuse.settlement.outputs.find(row => row.id === 'Projection').artifact.value.projection.rawValue, 2.25);
  assert.equal(deniedReuse.settlement.outputs.find(row => row.id === 'Energy').artifact, undefined);
  assert.equal(deniedReuse.settlement.outputs.find(row => row.id === 'Pair').artifact, undefined);

  const recoveredHost = makeHost();
  const trustedHost = { ...recoveredHost,
    authenticateInputRebind: () => ({ owner: owner('Original'), preflight: firstPlan }) };
  const recovered = await runCheckpointedStudy(editedPlan, owner('Recovered'), trustedHost, prior);
  assert.deepEqual(recovered.reused, ['Energy']);
  assert.deepEqual(recovered.dispatched, ['Projection', 'Pair']);
  assert.deepEqual(recovered.inputRevision.invalidated.map(row => row.nodeId), ['Projection', 'Pair']);
  const clean = await runCheckpointedStudy(editedPlan, owner('Clean'), makeHost());
  assert.deepEqual(recovered.settlement.outputs, clean.settlement.outputs);
  assert.deepEqual(recovered.settlement.results, clean.settlement.results);
  assert.deepEqual(recovered.settlement.outputs[1], original.settlement.outputs[1]);
  assert.equal(recovered.settlement.outputs[0].artifact.value.projection.rawValue, 2.25);
  const recoveredPair = recovered.settlement.outputs.find(row => row.id === 'Pair').artifact.value;
  assert.equal(recoveredPair.projected.rawValue, 2.25);
  assert.equal(recoveredPair.energyOnly.projectionGap, 'NO_SITE_PROJECTIONS_IN_SLICE');
  assert.equal(recoveredPair.energyAgreement, true);
  assert.equal(recoveredPair.sourceVerified, false);
  assert.equal(recoveredPair.rightsVerified, false);
  assert.notEqual(recoveredPair.projectedInspectionSHA256, originalPair.projectedInspectionSHA256);
  assert.equal(recoveredPair.energyInspectionSHA256, originalPair.energyInspectionSHA256);

  // A trailing newline changes only exact bytes and the export digest; the
  // parsed projection and source/method/rights pins remain identical.
  const digestOnlyProjection = structuredClone(editedProjection);
  digestOnlyProjection.sourceText += '\n';
  digestOnlyProjection.expected.exportSHA256 = hash(digestOnlyProjection.sourceText);
  const digestOnlyPlan = planFor({ projection: digestOnlyProjection, energy: initialInputs.energy });
  const digestOnlyRecovered = await runCheckpointedStudy(digestOnlyPlan, owner('DigestOnly'), {
    ...makeHost(),
    authenticateInputRebind: () => ({ owner: owner('Recovered'), preflight: editedPlan })
  }, structuredClone(recoveredHost.readCustody()));
  const digestOnlyClean = await runCheckpointedStudy(digestOnlyPlan, owner('DigestClean'), makeHost());
  assert.deepEqual(digestOnlyRecovered.settlement.outputs, digestOnlyClean.settlement.outputs);
  assert.equal(digestOnlyRecovered.settlement.outputs[0].artifact.value.projection.rawValue, 2.25);
  assert.notEqual(digestOnlyRecovered.settlement.outputs[0].artifact.value.exportSHA256,
    recovered.settlement.outputs[0].artifact.value.exportSHA256);

  const native = run => ({ expectedBinding: { ...owner(run === recovered ? 'Recovered' : 'Clean'),
    definitionSHA256: editedPlan.definitionSHA256, inputsSHA256: editedPlan.inputsSHA256 },
    expectedNodeIds: editedPlan.order, record: run.settlement.record,
    recordedSHA256: run.settlement.settlementSHA256 });
  const receipt = native(recovered);
  const inspected = await inspectBoundStudySettlement(receipt);
  assert.equal(inspected.cancelled, false);
  const saved = await saveStudyAttempt(session, receipt, projectId, session.state.project.revision, () => true);
  assert.equal(saved.readback, 'verified-untrusted');
  assert.equal(saved.publicationAllowed, true);

  const decisions = [];
  const packaged = await exportStudyAttemptPackage(session, projectId, session.state.project.revision, () => true, decision => {
    decisions.push(decision);
    return Object.isFrozen(decision) && decision.scope === 'whole-project' &&
      (decision.action === 'prepare' ? decision.packageSHA256 === null :
        decision.action === 'release' && /^[a-f0-9]{64}$/.test(decision.packageSHA256));
  });
  assert.deepEqual(decisions.map(row => [row.action, row.scope]), [
    ['prepare', 'whole-project'], ['release', 'whole-project']
  ]);
  assert.equal(decisions[1].packageSHA256, packaged.packageSHA256);
  const packageBody = JSON.parse(packaged.text);
  const { integrity, ...unsignedPackage } = packageBody;
  assert.equal(integrity.sha256, hash(canonical(unsignedPackage)));
  assert.equal(packaged.text.includes(privateLabel), true, 'the whole-project archive includes prior private project revisions');
  assert.equal(packaged.text.includes(initialInputs.projection.sourceText), false);
  assert.equal(packaged.text.includes(initialInputs.energy.sourceText), false);
  assert.equal(packaged.text.includes('native-private-lineage'), false);
  const callsBeforeInertRead = [...calls];
  const reopened = await inspectStudyAttemptPackage(packaged.text);
  assert.deepEqual(calls, callsBeforeInertRead);
  assert.deepEqual(reopened.evidence, packaged.evidence);
  assert.equal(reopened.authority, 'none');
  assert.equal(reopened.executed, false);
  assert.equal(reopened.evidence.resumeAllowed, false);
  const denied = [];
  await assert.rejects(exportStudyAttemptPackage(session, projectId, session.state.project.revision,
    () => true, decision => { denied.push(decision); return decision.action === 'prepare'; }),
  { code: 'PERMISSION_DENIED' });
  assert.deepEqual(denied.map(row => [row.action, row.scope, row.packageSHA256 === null]), [
    ['prepare', 'whole-project', true], ['release', 'whole-project', false]
  ]);

  // Custody pins are supplied by the host and must not be inferred from an archive.
  const forged = { ...prior, custody: { ...prior.custody, checkpointSHA256: hash('forged') } };
  await assert.rejects(runCheckpointedStudy(editedPlan, owner('Rejected'), trustedHost, forged),
    { code: 'STALE_CHECKPOINT' });
  assert.ok(calls.includes('Projection') && calls.includes('Energy'));
});
