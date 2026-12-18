import test from 'node:test';
import assert from 'node:assert/strict';
import { nominalProcessExample } from '../apps/web/owned-workbench/preview-examples.mjs';
import { createHash } from 'node:crypto';
import { createNominalMgoCalcinationDraft } from '../apps/headless/src/mgo-nominal-calcination-draft.ts';
import { assessSavedMgoProcessFlowInput, saveMgoProcessFlowInput } from '../apps/headless/src/mgo-process-flow-save.ts';
import { assessR1Product } from '../apps/headless/src/r1-process.ts';
import { WorkbenchProjectSession } from '../apps/headless/src/project-session.ts';
import { RationalArithmetic } from '../packages/core/src/rational.ts';
import { createOwnedProjectStore, ownedProjectSchemaPins, ownedReactionContracts } from '../packages/projects/src/owned-project-contracts.ts';
import { MemoryProjectBackend } from '../packages/projects/src/store.ts';
import { canonicalPackJson } from '../packages/data/src/pack.ts';
import { resolveMgoProcessFlowInputs } from '../packages/data/src/mgo-process-flow-reference.ts';
import { mgoRouteReferenceId, sealMgoLiteratureRouteReference, resolveMgoLiteratureRouteReferences,
  planMgoPhaseFormObservationAppend, resolveMgoPhaseFormObservations } from '../packages/data/src/mgo-process-reference.ts';

const hashText = async text => createHash('sha256').update(text, 'utf8').digest('hex');
const form = { id: 'conditional', feedMol: '1', requestedMol: '1', minimumPurity: '0',
  conversion: '1', recovery: '1', acceptance: '1', purity: '1',
  note: 'Synthetic formula-level control, not measured process performance.', acknowledged: true };
async function setup() {
  const initial = { source: { documentId: 'document:flow-test', revision: 1, source: '', hash: await hashText('') },
    input: { revision: 1, schemaId: 'urn:crystal:v1:JsonRecord', schemaVersion: '1',
      schemaHash: ownedProjectSchemaPins.JsonRecord, inputs: {}, hash: await hashText('{}') },
    packs: [], priceOverrides: {}, authoredRecords: [], preferences: {} };
  const store = createOwnedProjectStore(new MemoryProjectBackend(), { hash: hashText, timestamp: () => '2026-12-18T14:00:00Z' });
  const session = await WorkbenchProjectSession.open(store, 'project:flow-test', 'Conditional flow', initial);
  const route = await sealMgoLiteratureRouteReference(hashText, mgoRouteReferenceId);
  await session.appendAuthoredRecords(1, [route]);
  const phase = await planMgoPhaseFormObservationAppend(session.document.authoredRecords, session.state.project.id, route, hashText);
  await session.appendAuthoredRecords(2, [phase.record]);
  const routes = (await resolveMgoLiteratureRouteReferences(session.document.authoredRecords, hashText)).routes;
  const ensureActive = () => assert.equal(session.state.project.id, 'project:flow-test');
  const common = () => ({ renderedProjectId: session.state.project.id, renderedProjectRevision: session.state.project.revision,
    routeId: route.id, routeBindingSHA256: route.bindingSHA256, getState: () => session.state,
    getAuthoredRecords: () => session.document.authoredRecords, getRoutes: () => routes, hashText, ensureActive });
  const read = () => resolveMgoProcessFlowInputs(session.document.authoredRecords, session.state.project.id, routes, hashText);
  const save = input => saveMgoProcessFlowInput({ ...common(), draft: createNominalMgoCalcinationDraft(input),
    appendAuthoredRecords: (revision, additions) => session.appendAuthoredRecords(revision, additions),
    refreshReadback: async () => (await read()).inputs });
  const assess = (id, overrides = {}) => assessSavedMgoProcessFlowInput({ ...common(), inputId: id,
    assess(scenario, context) {
      const reactionRecords = new Map(scenario.operations.map(operation => [operation.reaction.id, operation.reaction]));
      return assessR1Product(scenario, { ...context, reactionRecords },
        { contracts: ownedReactionContracts, createRational: () => new RationalArithmetic() });
    }, ...overrides });
  return { store, session, route, routes, read, save, assess, initial };
}
function amount(flow, id) {
  const stream = flow.streams.find(item => item.id === id);
  assert.ok(stream, id);
  return stream.amount?.value ?? null;
}

test('guided synthetic example saves and assesses with the supported unity fractions', async () => {
  const { save, assess } = await setup();
  const saved = await save(nominalProcessExample);
  const result = (await assess(saved.record.id)).result;
  assert.equal(amount(result.flow, 'lot:oxide:inventory'), '100');
  assert.equal(amount(result.flow, 'lot:water:byproduct'), '100');
});
test('explicit conditional formula-level inputs save and reopen without persisting assessment authority', async () => {
  const { store, session, route, read, save, assess, initial } = await setup();
  const input = { ...form, feedMol: '2', requestedMol: '2' };
  const saved = await save(input);
  assert.equal(saved.created, true);
  assert.equal(saved.record.routeReference.bindingSHA256, route.bindingSHA256);
  assert.equal(route.route.intermediateOutput.reportedYield, '63.3% based on MgO');
  assert.equal(route.route.oxideOutput.recoveredMass, null);
  const before = canonicalPackJson(session.document.authoredRecords), revision = session.state.project.revision;
  const result = (await assess(saved.record.id)).result;
  // Two explicitly assumed mol Mg(OH)2 give two mol each MgO and H2O.
  assert.equal(amount(result.flow, 'lot:oxide:inventory'), '2');
  assert.equal(amount(result.flow, 'lot:water:byproduct'), '2');
  assert.equal(result.flow.checks.nominalMass.status, 'unknown');
  assert.equal(result.checks.productQuality.status, 'unknown');
  assert.equal(result.flow.targets[0].acceptedMass, null);
  assert.equal(canonicalPackJson(session.document.authoredRecords), before);
  assert.equal(session.state.project.revision, revision);
  assert.equal(Object.hasOwn(saved.record, 'result'), false);
  assert.equal((await save(input)).created, false);
  assert.equal((await read()).inputs.length, 1);
  const reopened = await WorkbenchProjectSession.open(store, session.state.project.id, 'Unused', initial);
  assert.equal(canonicalPackJson(reopened.document.authoredRecords), before);
  const reread = await resolveMgoProcessFlowInputs(reopened.document.authoredRecords, reopened.state.project.id, [route], hashText);
  assert.equal(reread.inputs[0].bindingSHA256, saved.record.bindingSHA256);
});
test('unknowns and unsupported coupled fractions stay distinct; stale and tampered records cannot be assessed', async () => {
  const { session, route, routes, save, assess } = await setup();
  const saved = await save({ ...form, id: 'unknown', conversion: '', recovery: '', acceptance: '', purity: '' });
  const result = (await assess(saved.record.id)).result;
  assert.equal(amount(result.flow, 'lot:oxide:inventory'), null);
  assert.equal(result.checks.acceptedQuantity.status, 'unknown');
  await assert.rejects(assess(saved.record.id, { renderedProjectRevision: 1 }));
  await assert.rejects(assess(saved.record.id, { routeBindingSHA256: '0'.repeat(64) }));
  const changed = structuredClone(saved.record);
  changed.scenario.stocks[0].offered.value = '2';
  const bad = await resolveMgoProcessFlowInputs([changed], session.state.project.id, routes, hashText);
  assert.equal(bad.inputs.length, 0); assert.equal(bad.issues.length, 1);
  const copied = await resolveMgoProcessFlowInputs([saved.record], 'project:other', [route], hashText);
  assert.equal(copied.inputs.length, 0); assert.equal(copied.issues.length, 1);
  const partial = await save({ ...form, id: 'nonunity', recovery: '0.5', acceptance: '' });
  await assert.rejects(assess(partial.record.id), error => error.code === 'UNSUPPORTED_CAPABILITY');
  assert.throws(() => createNominalMgoCalcinationDraft({ ...form, acknowledged: false }));
  assert.throws(() => createNominalMgoCalcinationDraft({ ...form, feedMol: '0' }));
  assert.throws(() => createNominalMgoCalcinationDraft({ ...form, recovery: '1.1' }));
});
