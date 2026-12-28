import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { canonical } from '../packages/imports/src/json.ts';
import { runCheckpointedStudy } from '../packages/chains/src/study-checkpoint.mjs';
import { inspectBoundStudySettlement } from '../packages/sdk/src/chain-invalidation-native.mjs';
import { createOwnedProjectStore, ownedProjectSchemaPins } from '../packages/projects/src/owned-project-contracts.ts';
import { MemoryProjectBackend } from '../packages/projects/src/store.ts';
import { guardedStudySlot } from '../packages/projects/src/study-receipt-sqlite.mjs';
import { WorkbenchProjectSession } from '../apps/headless/src/project-session.ts';
import { saveStudyAttempt, inspectStudyAttemptRecords, exportStudyAttemptPackage, inspectStudyAttemptPackage }
  from '../apps/headless/src/study-attempt-project.mjs';
import { createInspectedBandStudy, explainInspectedBandProjectionChange, loadInspectedBandStudy, planInspectedBandEdits }
  from '../examples/inspected-band-study.mjs';
import { planMultiChainInvalidation as browserPlan } from '../packages/sdk/src/chain-invalidation-browser.mjs';
import { dispatchChainInvalidationAgent } from '../packages/sdk/src/chain-invalidation-agent.mjs';

const hash = value => createHash('sha256').update(value).digest('hex');
const digest = value => hash(canonical(value));
const projectId = 'project:inspected-band-study';
const owner = attemptId => ({ studyId: 'InspectedBands', attemptId,
  sourceSHA256: hash('fabricated fixture inventory'), methodSHA256: hash('SDK reader contract'),
  runtimeSHA256: hash(process.version), environmentSHA256: hash('local inert test'),
  permissionsSHA256: hash('fixture-only; no physical or redistribution claim') });
const definition = (await loadInspectedBandStudy()).plan.definition;

const planFor = (inputs, graph = definition) => ({ definition: graph, order: graph.nodes.map(node => node.id), inputs,
  definitionSHA256: digest(graph), inputsSHA256: digest(inputs) });

test('an edited checkpoint is rejected before dispatch while a projection-only edit reuses its energy sibling', async () => {
  const study = await loadInspectedBandStudy();
  const inputs = { projection: study.requests.projection, energy: study.requests.energy };
  const priorPlan = planFor(inputs);
  const calls = [];
  const makeHost = () => {
    let held = null;
    return {
      authorize: () => true,
      async invoke(node, parents, signal, ports) {
        calls.push(node.id);
        return study.invoke(node, parents, signal, ports);
      },
      publish(text, custody, previous) {
        assert.equal(previous, held?.custody.checkpointSHA256 ?? null);
        held = { text, custody: structuredClone(custody) };
        return true;
      },
      readCustody: () => held
    };
  };
  const sourceHost = makeHost();
  await runCheckpointedStudy(priorPlan, owner('CheckpointOriginal'), sourceHost);
  const prior = structuredClone(sourceHost.readCustody());

  const alteredRecord = JSON.parse(prior.text);
  alteredRecord.completed[0].receipt = { fixtureOnly: true, altered: true };
  let lookupCount = 0;
  calls.length = 0;
  const rejectedHost = { ...makeHost(), authenticateInputRebind() { lookupCount++; return null; } };
  await assert.rejects(runCheckpointedStudy(priorPlan, owner('CheckpointAltered'), rejectedHost, {
    text: canonical(alteredRecord), custody: prior.custody
  }), { code: 'STALE_CHECKPOINT' });
  assert.deepEqual(calls, [], 'a receipt edit inside the pinned checkpoint cannot reach any operator');
  assert.equal(lookupCount, 0, 'a stale checkpoint cannot enter the selective-rebind path');
  assert.equal(rejectedHost.readCustody(), null, 'a rejected checkpoint cannot publish a replacement');

  const editedProjection = structuredClone(inputs.projection);
  const source = JSON.parse(editedProjection.sourceText);
  source.projections['1'][1][2][1][2] = 2.25;
  source.sourceSHA256 = hash('projection-only checkpoint fixture edit');
  editedProjection.sourceText = JSON.stringify(source);
  editedProjection.expected.exportSHA256 = hash(editedProjection.sourceText);
  editedProjection.expected.sourceSHA256 = source.sourceSHA256;
  editedProjection.expected.sourceChecks[0].rawValue = 2.25;
  const changedInputs = { projection: editedProjection, energy: inputs.energy };
  assert.equal(canonical(changedInputs.energy), canonical(inputs.energy));
  assert.equal(editedProjection.expected.structureSHA256, inputs.projection.expected.structureSHA256);
  const changedPlan = planFor(changedInputs);
  const selectiveHost = makeHost();
  selectiveHost.authenticateInputRebind = () => ({ owner: owner('CheckpointOriginal'), preflight: priorPlan });
  const selective = await runCheckpointedStudy(changedPlan, owner('ProjectionOnly'), selectiveHost, prior);
  const clean = await runCheckpointedStudy(changedPlan, owner('ProjectionOnlyClean'), makeHost());
  assert.deepEqual(selective.reused, ['Energy']);
  assert.deepEqual(selective.dispatched, ['Projection', 'Pair']);
  assert.deepEqual(selective.settlement.outputs, clean.settlement.outputs);
  assert.deepEqual(selective.settlement.results, clean.settlement.results);
  assert.deepEqual(selective.settlement.outputs.find(row => row.id === 'Energy'),
    (await runCheckpointedStudy(priorPlan, owner('EnergyOriginal'), makeHost())).settlement.outputs
      .find(row => row.id === 'Energy'));
});

test('study operator distinguishes disagreement at one occurrence from an incompatible energy reference', async () => {
  const study = await loadInspectedBandStudy();
  const { projection, energy } = study.requests;
  const local = await study.projectInput(projection);
  const compare = async (edit) => {
    const request = structuredClone(energy);
    const data = JSON.parse(request.sourceText);
    edit(data, request.expected);
    request.sourceText = JSON.stringify(data);
    request.expected.exportSHA256 = hash(request.sourceText);
    const reading = await study.projectInput(request);
    const pair = await study.invoke(definition.nodes[2], {
      projection: { artifact: { value: local } }, energy: { artifact: { value: reading } }
    });
    assert.equal(pair.value.sourceVerified, false);
    assert.equal(pair.value.rightsVerified, false);
    return pair.value;
  };
  const conflict = await compare((data, expected) => {
    data.bands['1'][1][2] = expected.sourcePoint.energyEV = 2.125;
  });
  assert.equal(conflict.energyAgreement, false);
  assert.equal(conflict.reason, 'SAME_SUPPLIED_POINT');
  const shifted = await compare((data, expected) => {
    data.energyZero = expected.sourcePoint.energyZero = 'other-energy-zero';
  });
  assert.equal(shifted.energyAgreement, null);
  assert.equal(shifted.reason, 'DIFFERENT_ENERGY_REFERENCE');
  assert.equal(shifted.energy.energyZero, 'other-energy-zero');
  const moved = await compare((data, expected) => {
    data.kpoints[2] = expected.sourcePoint.kFractional = [0.25,0,0];
  });
  assert.equal(moved.energyAgreement, null);
  assert.equal(moved.reason, 'DIFFERENT_SAMPLING');
  const phase = await compare((data, expected) => {
    data.structureSHA256 = expected.structureSHA256 = hash('another ordered structure');
  });
  assert.equal(phase.energyAgreement, null);
  assert.equal(phase.reason, 'DIFFERENT_CALCULATION');
  const unpinned = await compare((_data, expected) => { delete expected.sourcePoint; });
  assert.equal(unpinned.energyAgreement, null);
  assert.equal(unpinned.reason, 'MISSING_SOURCE_POINT');
});

test('caller selection groups build a bounded typed plan and reject stale saved selection replay', async () => {
  const fixture = await loadInspectedBandStudy();
  const group = request => ({ selection: { expected: request.expected, selection: request.selection },
    sliceText: request.sourceText });
  const groupProjection = structuredClone(group(fixture.requests.projection));
  const study = createInspectedBandStudy({ projection: groupProjection,
    energy: group(fixture.requests.energy) });
  assert.deepEqual(study.plan.order, ['Projection', 'Energy', 'Pair']);
  assert.deepEqual(study.plan.inputs, study.requests);
  groupProjection.selection.selection.siteId = 'site-1';
  assert.equal(study.requests.projection.selection.siteId, 'site-3');
  assert.ok(Object.isFrozen(study.plan.definition.nodes[0]));
  assert.ok(Object.isFrozen(study.requests.projection.expected.sourcePoint));
  assert.equal(study.plan.inputsSHA256, digest(study.plan.inputs));
  const projection = await study.projectInput(study.requests.projection);
  const energy = await study.projectInput(study.requests.energy);
  assert.equal(projection.projection.rawValue, 2.2);
  assert.equal(energy.projection, null);
  assert.equal(energy.projectionGap, 'NO_SITE_PROJECTIONS_IN_SLICE');

  const saved = structuredClone(study.requests.projection);
  saved.expected.inspectionSHA256 = projection.inspectionSHA256;
  assert.equal((await study.projectInput(saved)).inspectionSHA256, projection.inspectionSHA256);
  saved.selection = { ...saved.selection, siteId: 'site-2', orbital: 's' };
  await assert.rejects(study.projectInput(saved), { code: 'STALE_SELECTION' });
  assert.equal(fixture.requests.projection.expected.inspectionSHA256, undefined,
    'the original request is not silently rewritten with a newly inspected digest');
});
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
        return study.invoke(node, _parents, signal, ports);
      },
      publish(text, pin, previous) {
        assert.equal(previous, held ? held.custody.checkpointSHA256 : null);
        held = { text, custody: structuredClone(pin) };
        return true;
      },
      readCustody: () => held
    };
  };
  const firstPlan = study.plan;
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
  assert.equal(originalPair.reason, 'SAME_SUPPLIED_POINT');
  assert.equal(originalPair.sourceVerified, false);
  assert.equal(originalPair.rightsVerified, false);

  // Binding follows the saved port even when the projected and energy-only exports trade places.
  const reversed = { projection: initialInputs.energy, energy: initialInputs.projection };
  const swapPlan = planFor(reversed);
  const swap = await runCheckpointedStudy(swapPlan, owner('Swapped'), {
    ...makeHost(), authenticateInputRebind: () => ({ owner: owner('Original'), preflight: firstPlan })
  }, structuredClone(originalHost.readCustody()));
  assert.deepEqual(swap.reused, []);
  assert.deepEqual(swap.dispatched, ['Projection', 'Energy', 'Pair']);
  assert.deepEqual(swap.settlement.outputs, (await runCheckpointedStudy(swapPlan, owner('SwappedClean'), makeHost())).settlement.outputs);
  const swappedPair = swap.settlement.outputs.find(row => row.id === 'Pair').artifact.value;
  assert.equal(swappedPair.projected.rawValue,null);
  assert.equal(swappedPair.projected.projectionGap,'NO_SITE_PROJECTIONS_IN_SLICE');
  assert.equal(swappedPair.energy.rawValue,2.2);
  assert.equal(swappedPair.energyAgreement,true);

  const wrongTask = structuredClone(initialInputs.energy);
  wrongTask.expected.taskId = 'mp-123456';
  const partial = await runCheckpointedStudy(planFor({ ...initialInputs, energy: wrongTask }),
    owner('WrongTask'), makeHost());
  assert.deepEqual(partial.settlement.results.map(row=>row.status), ['succeeded','failed','skipped']);
  assert.deepEqual(partial.settlement.outputs[0], original.settlement.outputs[0]);
  assert.equal(partial.settlement.outputs.find(row=>row.id==='Pair').artifact,undefined);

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
  assert.equal(recoveredPair.energy.projectionGap, 'NO_SITE_PROJECTIONS_IN_SLICE');
  assert.equal(recoveredPair.energyAgreement, null);
  assert.equal(recoveredPair.reason, 'DIFFERENT_CALCULATION');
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
  const agentInspection = JSON.parse(await dispatchChainInvalidationAgent(JSON.stringify({ protocolVersion: 1,
    requestId: 'projection-reuse-readback', method: 'studies.inspectBoundStudySettlement', arguments: [receipt] })));
  assert.equal(agentInspection.ok, true);
  assert.deepEqual(agentInspection.value, inspected,
    'the serialized agent sees the same integrity-checked result produced by selective reuse');
  const saved = await saveStudyAttempt(session, receipt, projectId, session.state.project.revision, () => true, recovered);
  assert.equal(saved.readback, 'verified-untrusted');
  assert.equal(saved.publicationAllowed, true);
  const savedRows = await inspectStudyAttemptRecords(session.document.authoredRecords);
  const savedEntry = savedRows.entries.find(row => row.status === 'integrity-checked-untrusted');
  assert.deepEqual(savedEntry.reuseObservation, { status: 'observed', schema: 'typed-study-reuse-observation@1',
    reused: ['Energy'], dispatched: ['Projection', 'Pair'], inputRevision: {
      previousAttemptId: recovered.inputRevision.previousCustody.attemptId,
      previousInputsSHA256: recovered.inputRevision.previousInputsSHA256,
      currentInputsSHA256: recovered.inputRevision.currentInputsSHA256,
      changedInputs: recovered.inputRevision.changedInputs,
      invalidated: recovered.inputRevision.invalidated, eligible: recovered.inputRevision.eligible
    } });
  assert.equal(savedRows.authority, 'none');
  assert.equal(savedRows.executed, false);
  assert.equal(savedRows.resumeAllowed, false);
  const historyAgent = JSON.parse(await dispatchChainInvalidationAgent(JSON.stringify({ protocolVersion: 1,
    requestId: 'history-reuse-readback', method: 'studies.inspectStudyAttemptHistory',
    arguments: [{ records: session.document.authoredRecords }] })));
  assert.equal(historyAgent.ok, true);
  assert.deepEqual(historyAgent.value, savedRows, 'serialized agent readback preserves the same non-authoritative history');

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
  assert.deepEqual(reopened.evidence.entries[0].reuseObservation, savedEntry.reuseObservation,
    'export/reopen retains observed reuse separately from legacy absence');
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

test('dependency explanation names the exact port and separates byte-only edits from selected-value changes', async () => {
  const study = await loadInspectedBandStudy();
  const previous = study.requests.projection;
  const changedValue = structuredClone(previous);
  const changedData = JSON.parse(changedValue.sourceText);
  changedData.projections['1'][1][2][1][2] = 2.25;
  changedData.sourceSHA256 = hash('fabricated source changed selected value');
  changedValue.sourceText = JSON.stringify(changedData);
  changedValue.expected.exportSHA256 = hash(changedValue.sourceText);
  changedValue.expected.sourceSHA256 = changedData.sourceSHA256;
  changedValue.expected.sourceChecks[0].rawValue = 2.25;

  const valueExplanation = await explainInspectedBandProjectionChange(previous, changedValue);
  assert.equal(valueExplanation.inputPort, 'Projection.request');
  assert.equal(valueExplanation.selectedRawValueChanged, true);
  assert.deepEqual(valueExplanation.invalidatedNodeIds, ['Projection', 'Pair']);
  assert.deepEqual(valueExplanation.preservedNodeIds, ['Energy']);
  assert.match(valueExplanation.explanation, /Projection\.request/u);
  assert.match(valueExplanation.explanation, /Pair\.projection/u);
  assert.doesNotMatch(JSON.stringify(valueExplanation), /2\.25|sourceText|fixture input/iu);

  const changedSelection = structuredClone(previous);
  changedSelection.selection = { ...changedSelection.selection, siteId: 'site-2', orbital: 's' };
  const selectionExplanation = await explainInspectedBandProjectionChange(previous, changedSelection);
  assert.equal(selectionExplanation.exportDigestChanged, false);
  assert.equal(selectionExplanation.inspectionChanged, true);
  assert.equal(selectionExplanation.selectionChanged, true);
  assert.equal(selectionExplanation.selectedRawValueChanged, true);
  assert.deepEqual(selectionExplanation.invalidatedNodeIds, ['Projection', 'Pair']);
  assert.deepEqual(selectionExplanation.preservedNodeIds, ['Energy']);
  assert.match(selectionExplanation.explanation, /selected site, orbital or band position changed/u);
  assert.doesNotMatch(JSON.stringify(selectionExplanation), /0\.5|2\.2|sourceText|site-2|px/iu);

  const byteOnly = structuredClone(changedValue);
  byteOnly.sourceText += '\n';
  byteOnly.expected.exportSHA256 = hash(byteOnly.sourceText);
  const byteExplanation = await explainInspectedBandProjectionChange(changedValue, byteOnly);
  assert.equal(byteExplanation.exportDigestChanged, true);
  assert.equal(byteExplanation.selectedRawValueChanged, false);
  assert.deepEqual(byteExplanation.invalidatedNodeIds, ['Projection', 'Pair']);
  assert.deepEqual(byteExplanation.preservedNodeIds, ['Energy']);
  assert.match(byteExplanation.explanation, /exact export bytes changed/u);
  assert.doesNotMatch(JSON.stringify(byteExplanation), /2\.25|sourceText|fixture input/iu);

  const energyOnly = structuredClone(study.requests.energy);
  delete energyOnly.expected.sourcePoint;
  const energySelection = structuredClone(energyOnly);
  energySelection.selection = { ...energySelection.selection, bandIndex: 0 };
  const energyExplanation = await explainInspectedBandProjectionChange(energyOnly, energySelection);
  assert.equal(energyExplanation.inputPort, 'Energy.request');
  assert.equal(energyExplanation.projectionAvailableBefore, false);
  assert.equal(energyExplanation.projectionAvailableAfter, false);
  assert.equal(energyExplanation.selectedRawValueChanged, false);
  assert.deepEqual(energyExplanation.invalidatedNodeIds, ['Energy', 'Pair']);
  assert.deepEqual(energyExplanation.preservedNodeIds, ['Projection']);
  assert.match(energyExplanation.explanation, /site projection values are unavailable/u);
  assert.doesNotMatch(JSON.stringify(energyExplanation), /sourceText|energyEV|\b2\b/iu);

  const tampered = structuredClone(byteOnly);
  tampered.sourceText += 'tampered';
  await assert.rejects(() => explainInspectedBandProjectionChange(changedValue, tampered),
    error => ['VALIDATION_FAILED', 'STALE_SELECTION'].includes(error.code));
});

test('both bound inputs drive planning even when projection availability changes or phases switch', async () => {
  const study = await loadInspectedBandStudy();
  const { projection, energy } = study.requests;
  const missing = await planInspectedBandEdits(study.requests, {projection:energy,energy});
  assert.equal(missing.definitionSHA256,study.plan.definitionSHA256);
  assert.deepEqual(missing.preservedNodeIds,['Energy']);
  const gainsGrid = await explainInspectedBandProjectionChange(energy,projection,'energy');
  assert.equal(gainsGrid.inputPort,'Energy.request');
  assert.deepEqual(gainsGrid.preservedNodeIds,['Projection']);
  const swapped = await planInspectedBandEdits(study.requests, {projection:energy,energy:projection});
  assert.deepEqual(swapped.preservedNodeIds,[]);
  assert.deepEqual(swapped.invalidated.map(row=>row.nodeId),['Projection','Energy','Pair']);
  assert.deepEqual(swapped.invalidated.at(-1).reasons.map(row=>row.input),['energy','projection']);
  const args = { definition: study.plan.definition, changes: swapped.changes };
  assert.deepEqual(await browserPlan(args.definition, args.changes), swapped);
  const agent = JSON.parse(await dispatchChainInvalidationAgent(JSON.stringify({
    protocolVersion: 1, requestId: 'band-swap', method: 'studies.planMultiChainInvalidation', arguments: [args]
  })));
  assert.equal(agent.ok, true);
  assert.deepEqual(agent.value, swapped);
  assert.doesNotMatch(JSON.stringify(swapped),/sourceText|site-3|mp-149|synthetic-zero/u);
  const reordered=structuredClone(projection);
  reordered.selection=Object.fromEntries(Object.entries(reordered.selection).reverse());
  const same=await planInspectedBandEdits(study.requests,{energy,projection:reordered});
  assert.deepEqual(same.invalidated,[]);
  const saved=structuredClone(reordered);
  saved.expected.inspectionSHA256=(await study.projectInput(projection)).inspectionSHA256;
  const pinned=await planInspectedBandEdits(study.requests,{energy,projection:saved});
  assert.deepEqual(pinned.preservedNodeIds,['Energy']);
  await assert.rejects(planInspectedBandEdits(study.requests,{'energy,projection':energy}),{code:'VALIDATION_FAILED'});
});

test('same-byte site and orbital rebind recovers the selected projection, retains Energy only with authorization, and matches fresh output', async () => {
  const study = await loadInspectedBandStudy();
  const originalInputs = { projection: study.requests.projection, energy: study.requests.energy };
  const originalPlan = planFor(originalInputs);
  const calls = [];
  const makeHost = (authorize = () => true) => {
    let held = null;
    return {
      authorize,
      async invoke(node, parents, signal, ports) {
        calls.push(node.id);
        return study.invoke(node, parents, signal, ports);
      },
      publish(text, custody, previous) {
        assert.equal(previous, held ? held.custody.checkpointSHA256 : null);
        held = { text, custody: structuredClone(custody) };
        return true;
      },
      readCustody: () => held
    };
  };
  const originalHost = makeHost();
  const original = await runCheckpointedStudy(originalPlan, owner('SelectionOriginal'), originalHost);
  const prior = structuredClone(originalHost.readCustody());
  const reboundProjection = structuredClone(originalInputs.projection);
  reboundProjection.selection = { ...reboundProjection.selection, siteId: 'site-2', orbital: 's' };
  assert.equal(reboundProjection.sourceText, originalInputs.projection.sourceText);
  assert.equal(reboundProjection.expected.exportSHA256, originalInputs.projection.expected.exportSHA256);
  const reboundInputs = { projection: reboundProjection, energy: originalInputs.energy };
  const reboundPlan = planFor(reboundInputs);

  const deniedHost = makeHost(({ action, node }) => !(action === 'reuse' && node.id === 'Energy'));
  deniedHost.authenticateInputRebind = () => ({ owner: owner('SelectionOriginal'), preflight: originalPlan });
  const denied = await runCheckpointedStudy(reboundPlan, owner('SelectionDenied'), deniedHost, prior);
  const deniedProjection = denied.settlement.results.find(row => row.id === 'Projection');
  assert.equal(deniedProjection.status, 'succeeded');
  assert.equal(deniedProjection.artifact.value.projection.rawValue, 0.5);
  assert.equal(denied.settlement.results.find(row => row.id === 'Energy').status, 'failed');
  assert.equal(denied.settlement.results.find(row => row.id === 'Energy').artifact, undefined);
  assert.equal(denied.settlement.results.find(row => row.id === 'Pair').status, 'skipped');
  assert.equal(denied.settlement.outputs.find(row => row.id === 'Pair').artifact, undefined);

  const trustedHost = makeHost();
  trustedHost.authenticateInputRebind = () => ({ owner: owner('SelectionOriginal'), preflight: originalPlan });
  const upgraded = structuredClone(definition);
  upgraded.nodes[1].operator = 'MaterialsProjectBandInspection@3';
  const beforeUpgrade = calls.length;
  await assert.rejects(runCheckpointedStudy(planFor(reboundInputs, upgraded), owner('ChangedMethod'), trustedHost, prior),
    { code: 'STALE_REBIND' });
  assert.equal(calls.length, beforeUpgrade);
  const recovered = await runCheckpointedStudy(reboundPlan, owner('SelectionRecovered'), trustedHost, prior);
  const clean = await runCheckpointedStudy(reboundPlan, owner('SelectionClean'), makeHost());
  assert.deepEqual(recovered.reused, ['Energy']);
  const forecast = await planInspectedBandEdits(originalInputs, reboundInputs);
  assert.equal(forecast.definitionSHA256, recovered.settlement.record.binding.definitionSHA256);
  assert.deepEqual(forecast.preservedNodeIds, recovered.reused);
  assert.deepEqual(forecast.invalidated.map(row => row.nodeId), recovered.inputRevision.invalidated.map(row => row.nodeId));
  assert.deepEqual(recovered.dispatched, ['Projection', 'Pair']);
  assert.deepEqual(recovered.inputRevision.invalidated.map(row => row.nodeId), ['Projection', 'Pair']);
  assert.deepEqual(recovered.settlement.results, clean.settlement.results);
  assert.deepEqual(recovered.settlement.outputs, clean.settlement.outputs);
  const selected = recovered.settlement.outputs.find(row => row.id === 'Projection').artifact.value;
  assert.equal(selected.projection.rawValue, 0.5);
  assert.equal(selected.projection.siteIndex, 1);
  assert.equal(selected.projection.orbitalIndex, 0);
  assert.notEqual(selected.inspectionSHA256, original.settlement.outputs[0].artifact.value.inspectionSHA256);
  const energy = recovered.settlement.outputs.find(row => row.id === 'Energy').artifact.value;
  assert.deepEqual(energy, original.settlement.outputs.find(row => row.id === 'Energy').artifact.value);
  const pair = recovered.settlement.outputs.find(row => row.id === 'Pair').artifact.value;
  assert.equal(pair.projected.rawValue, 0.5);
  assert.equal(pair.projected.siteIndex, 1);
  assert.equal(pair.projected.orbitalIndex, 0);
  assert.equal(pair.energyAgreement, true);
  assert.equal(pair.energyInspectionSHA256, energy.inspectionSHA256);
  assert.equal(JSON.stringify(recovered.settlement.outputs).includes('2.2'), false,
    'the old selected projection must not leak into recovered outputs');
  const persisted = JSON.parse(trustedHost.readCustody().text);
  assert.equal(persisted.completed.find(row => row.id === 'Projection').value.projection.rawValue, 0.5);
  assert.deepEqual(persisted.completed.find(row => row.id === 'Energy').value, energy);
  assert.equal(persisted.completed.find(row => row.id === 'Pair').value.projected.rawValue, 0.5);
});

test('late cancellation and child process loss preserve only pinned ordered siblings and recover like a clean run',
  { timeout: 10000 }, async t => {
  const study = await loadInspectedBandStudy();
  const inputs = { projection: study.requests.projection, energy: study.requests.energy };
  const cancelDefinition = {
    ...definition,
    id: 'InspectedBandLateStudy',
    nodes: [
      definition.nodes[0],
      definition.nodes[1],
      { id: 'ProjectionGate', operator: 'ProjectionReadback@1', parameters: {},
        bindings: [{ port: 'projection', node: 'Projection', output: 'result' }] },
      { ...definition.nodes[2], bindings: [
        { port: 'projection', node: 'ProjectionGate', output: 'result' },
        { port: 'energy', node: 'Energy', output: 'result' }
      ] }
    ],
    outputs: ['ProjectionGate', 'Energy', 'Pair'],
    limits: { ...definition.limits, maxNodes: 4, concurrency: 2 }
  };
  const cancelPlan = planFor(inputs, cancelDefinition);
  const lateEnergyValue = await study.projectInput(inputs.energy);
  const abort = new AbortController();
  let energyStarted;
  const energyStartedPromise = new Promise(resolve => { energyStarted = resolve; });
  let releaseLateEnergy;
  const lateEnergyGate = new Promise(resolve => { releaseLateEnergy = resolve; });
  let confirmCancellation;
  const cancellationConfirmed = new Promise(resolve => { confirmCancellation = resolve; });
  abort.signal.addEventListener('abort', confirmCancellation, { once: true });
  let lateEnergyFinished;
  const lateDone = new Promise(resolve => { lateEnergyFinished = resolve; });
  let lateSawAbort = false;
  let held = null;
  const publications = [];
  const cancelHost = {
    authorize: () => true,
    async invoke(node, parents, signal, ports) {
      if (node.id === 'Energy') {
        energyStarted();
        await lateEnergyGate;
        lateSawAbort = signal.aborted;
        lateEnergyFinished();
        return { value: lateEnergyValue, receipt: { late: true, fixtureOnly: true } };
      }
      if (node.id === 'ProjectionGate') return { value: parents.projection.artifact.value,
        receipt: { fixtureOnly: true, route: 'projection-sibling' } };
      return study.invoke(node, parents, signal, ports);
    },
    async publish(text, custody, previous) {
      assert.equal(previous, held ? held.custody.checkpointSHA256 : null);
      held = { text, custody: structuredClone(custody) };
      publications.push(structuredClone(held));
      const completed = JSON.parse(text).completed.map(row => row.id);
      if (completed.includes('Projection')) {
        await energyStartedPromise;
        abort.abort();
      }
      return true;
    }
  };
  const cancelledPromise = runCheckpointedStudy(cancelPlan, owner('LateCancel'), cancelHost, {}, abort.signal);
  await energyStartedPromise;
  await cancellationConfirmed;
  assert.equal(abort.signal.aborted, true);
  releaseLateEnergy();
  const cancelled = await cancelledPromise;
  await lateDone;
  assert.equal(cancelled.settlement.record.cancelled, true);
  assert.deepEqual(cancelled.settlement.results.map(row => row.id), cancelPlan.order);
  assert.equal(cancelled.settlement.results.findIndex(row => row.status !== 'succeeded'), 1,
    'the first unavailable position remains Energy in original request order');
  assert.equal(lateSawAbort, true);
  assert.equal(cancelled.settlement.results.find(row => row.id === 'Energy').artifact, undefined);
  assert.equal(cancelled.settlement.results.find(row => row.id === 'Pair').artifact, undefined);
  assert.equal(publications.length, 1, 'the late Energy completion must not publish a new checkpoint');
  assert.deepEqual(JSON.parse(held.text).completed.map(row => row.id), ['Projection']);
  assert.equal(held.custody.attemptId, 'LateCancel');
  assert.equal(held.custody.checkpointSHA256, hash(held.text));

  const cancelRecovered = await runCheckpointedStudy(cancelPlan, owner('LateRecovered'), {
    authorize: () => true,
    invoke: async (node, parents, signal, ports) => {
      if (node.id === 'ProjectionGate') return { value: parents.projection.artifact.value,
        receipt: { fixtureOnly: true, route: 'projection-sibling' } };
      return study.invoke(node, parents, signal, ports);
    },
    publish: () => true
  }, structuredClone(held));
  const cancelClean = await runCheckpointedStudy(cancelPlan, owner('LateClean'), {
    authorize: () => true,
    invoke: async (node, parents, signal, ports) => {
      if (node.id === 'ProjectionGate') return { value: parents.projection.artifact.value,
        receipt: { fixtureOnly: true, route: 'projection-sibling' } };
      return study.invoke(node, parents, signal, ports);
    },
    publish: () => true
  });
  assert.deepEqual(cancelRecovered.reused, ['Projection']);
  assert.deepEqual(cancelRecovered.settlement.results.map(row => row.id), cancelPlan.order);
  assert.deepEqual(cancelRecovered.settlement.results, cancelClean.settlement.results);
  assert.deepEqual(cancelRecovered.settlement.outputs, cancelClean.settlement.outputs);

  // The child host persists both successful siblings and their independent pin
  // before Pair dispatch, then exits from Pair to model actual process loss.
  const temporary = mkdtempSync(join(tmpdir(), 'inspected-band-process-loss-'));
  const bodyPath = join(temporary, 'study-body.sqlite');
  const ledgerPath = join(temporary, 'study-receipt.sqlite');
  let bodyDatabase = null, receiptLedger = null;
  t.after(() => {
    receiptLedger?.close();
    bodyDatabase?.close();
    rmSync(temporary, { recursive: true, force: true });
  });
  const exampleURL = pathToFileURL(fileURLToPath(new URL('../examples/inspected-band-study.mjs', import.meta.url))).href;
  const checkpointURL = pathToFileURL(fileURLToPath(new URL('../packages/chains/src/study-checkpoint.mjs', import.meta.url))).href;
  const jsonURL = pathToFileURL(fileURLToPath(new URL('../packages/imports/src/json.ts', import.meta.url))).href;
  const receiptURL = pathToFileURL(fileURLToPath(new URL('../packages/projects/src/study-receipt-sqlite.mjs', import.meta.url))).href;
  const childProgram = `
    import { DatabaseSync } from 'node:sqlite';
    import { loadInspectedBandStudy } from ${JSON.stringify(exampleURL)};
    import { runCheckpointedStudy } from ${JSON.stringify(checkpointURL)};
    import { guardedStudySlot } from ${JSON.stringify(receiptURL)};
    import { canonical } from ${JSON.stringify(jsonURL)};
    import { createHash } from 'node:crypto';
    const hash = value => createHash('sha256').update(value).digest('hex');
    const digest = value => hash(canonical(value));
    const study = await loadInspectedBandStudy();
    const inputs = { projection: study.requests.projection, energy: study.requests.energy };
    const definition = JSON.parse(process.env.CD077_DEFINITION);
    const owner = JSON.parse(process.env.CD077_OWNER);
    const plan = { definition, order: definition.nodes.map(node => node.id), inputs,
      definitionSHA256: digest(definition), inputsSHA256: digest(inputs) };
    const body = new DatabaseSync(process.env.CD077_BODY_PATH);
    const ledger = new DatabaseSync(process.env.CD077_LEDGER_PATH);
    const storageActions = new Set(['open-ledger','publish','prepare-receipt','confirm-receipt']);
    const slot = guardedStudySlot(body,ledger,'InspectedBands',request =>
      request.studyId==='InspectedBands' && storageActions.has(request.action));
    const host = {
      authorize: ({action,node,attempt}) => attempt.studyId==='InspectedBands' &&
        action==='execute' && ['Projection','Energy','Pair'].includes(node.id),
      async invoke(node, _parents, signal, ports) {
        if (node.id === 'Pair') {
          process.stdout.write('PAIR_REACHED_AFTER_PIN\\n');
          setTimeout(() => process.exit(73), 20);
          return new Promise(() => {});
        }
        return study.invoke(node, _parents, signal, ports);
      },
      publish: slot.publisher()
    };
    await runCheckpointedStudy(plan, owner, host);
    process.exit(74);
  `;
  const lostOwner = owner('ProcessLost');
  const child = spawnSync(process.execPath, ['--input-type=module', '-e', childProgram], {
    encoding: 'utf8', timeout: 10000, windowsHide: true,
    env: { ...process.env, NODE_OPTIONS: '', NODE_PATH: '', CD077_BODY_PATH: bodyPath,
      CD077_LEDGER_PATH: ledgerPath,
      CD077_DEFINITION: JSON.stringify(definition), CD077_OWNER: JSON.stringify(lostOwner) }
  });
  assert.ifError(child.error);
  assert.equal(child.status, 73, child.stderr);
  assert.match(child.stdout, /PAIR_REACHED_AFTER_PIN/);
  bodyDatabase = new DatabaseSync(bodyPath);
  receiptLedger = new DatabaseSync(ledgerPath);
  const storageActions = new Set(['open-ledger','read-receipt','read','publish','prepare-receipt','confirm-receipt']);
  const guarded = guardedStudySlot(bodyDatabase, receiptLedger, 'InspectedBands', request =>
    request.studyId === 'InspectedBands' && storageActions.has(request.action));
  const processPin = guarded.read();
  assert.equal(processPin.custody.attemptId, 'ProcessLost');
  assert.equal(processPin.custody.checkpointSHA256, hash(processPin.text));
  const lostCheckpoint = JSON.parse(processPin.text);
  assert.deepEqual(lostCheckpoint.completed.map(row => row.id), ['Projection', 'Energy']);
  assert.equal(lostCheckpoint.completed[0].value.projection.rawValue, 2.2);
  assert.equal(lostCheckpoint.completed[1].value.energyEV, 2);
  const ledgerRow = receiptLedger.prepare('SELECT attempt,pin,pending FROM cd_study_receipt_v1 WHERE study=?').get('InspectedBands');
  const bodyRow = bodyDatabase.prepare('SELECT attempt,pin,body FROM cd_study_checkpoint_v1 WHERE study=?').get('InspectedBands');
  assert.deepEqual([ledgerRow.attempt,ledgerRow.pin,ledgerRow.pending],
    [processPin.custody.attemptId,processPin.custody.checkpointSHA256,0]);
  assert.deepEqual([bodyRow.attempt,bodyRow.pin,bodyRow.body],
    [processPin.custody.attemptId,processPin.custody.checkpointSHA256,processPin.text]);
  assert.notEqual(bodyDatabase.location('main'), receiptLedger.location('main'));
  const processPlan = planFor(inputs);
  const processAuthorize = ({ action, node, attempt }) => attempt.studyId === 'InspectedBands' &&
    (action === 'reuse' ? ['Projection', 'Energy'].includes(node.id) : action === 'execute' && node.id === 'Pair');
  const processHost = { authorize: processAuthorize, invoke: study.invoke,
    publish: guarded.publisher(processPin.custody) };
  const processRecovered = await runCheckpointedStudy(processPlan, owner('ProcessRecovered'), processHost, processPin);
  const processClean = await runCheckpointedStudy(processPlan, owner('ProcessClean'), {
    authorize: ({ action, node, attempt }) => attempt.studyId === 'InspectedBands' &&
      action === 'execute' && ['Projection', 'Energy', 'Pair'].includes(node.id),
    invoke: study.invoke, publish: () => true
  });
  assert.deepEqual(processRecovered.reused, ['Projection', 'Energy']);
  assert.deepEqual(processRecovered.dispatched, ['Pair']);
  assert.deepEqual(processRecovered.settlement.results.map(row => row.id), processPlan.order);
  assert.deepEqual(processRecovered.settlement.results, processClean.settlement.results);
  assert.deepEqual(processRecovered.settlement.outputs, processClean.settlement.outputs);
  assert.equal(guarded.read().custody.attemptId, 'ProcessRecovered');

  const denyRead = guardedStudySlot(bodyDatabase, receiptLedger, 'InspectedBands', request =>
    request.studyId === 'InspectedBands' && request.action !== 'read-receipt');
  assert.throws(() => denyRead.read(), { code: 'PERMISSION_DENIED' });
  const ledgerBeforeTamper = receiptLedger.prepare(
    'SELECT attempt,pin,pending FROM cd_study_receipt_v1 WHERE study=?').get('InspectedBands');
  const current = guarded.read();
  const forged = JSON.parse(current.text);
  const forgedEnergy = forged.completed.find(row => row.id === 'Energy');
  forgedEnergy.value.energyEV = 999;
  forgedEnergy.sha256 = digest(forgedEnergy.value);
  const forgedText = canonical(forged);
  const forgedBodyPin = hash(forgedText);
  bodyDatabase.prepare('UPDATE cd_study_checkpoint_v1 SET pin=?,body=? WHERE study=?')
    .run(forgedBodyPin, forgedText, 'InspectedBands');
  const tamperedRow = bodyDatabase.prepare(
    'SELECT attempt,pin,body FROM cd_study_checkpoint_v1 WHERE study=?').get('InspectedBands');
  assert.deepEqual([tamperedRow.attempt,tamperedRow.pin,tamperedRow.body],
    ['ProcessRecovered',forgedBodyPin,forgedText]);
  assert.deepEqual(receiptLedger.prepare(
    'SELECT attempt,pin,pending FROM cd_study_receipt_v1 WHERE study=?').get('InspectedBands'),ledgerBeforeTamper);
  assert.throws(() => guarded.read(), { code: 'STALE_CHECKPOINT' });
});
