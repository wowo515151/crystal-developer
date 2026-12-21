import assert from 'node:assert/strict';
import { prepareNativeOrbitalEvidence } from '../../apps/headless/src/native-orbital-evidence-issuance.mjs';
import { saveNativeOrbitalEvidence, inspectNativeOrbitalEvidence, exportNativeOrbitalResearchPackage,
  inspectNativeOrbitalResearchPackage } from '../../apps/headless/src/native-orbital-evidence-project.ts';
import { WorkbenchProjectSession } from '../../apps/headless/src/project-session.ts';
import { createOwnedProjectStore, ownedProjectSchemaPins } from '../../packages/projects/src/owned-project-contracts.ts';
import { MemoryProjectBackend } from '../../packages/projects/src/store.ts';
import { restoreProjectResearchPackageInert } from '../../apps/headless/src/project-research-package.ts';
import { sha256Text } from '../../packages/chains/src/sha256.ts';

const selection = () => ({ datasetId: 'water-b3lyp-631gstar', fieldId: 'mo4', indices: [0, 1] });
const clone = v => JSON.parse(JSON.stringify(v));
const store = () => createOwnedProjectStore(new MemoryProjectBackend(), { hash: sha256Text, timestamp: () => new Date().toISOString() });
async function document() {
  const source = { documentId: 'document:orbital-evidence', revision: 1, source: '// orbital evidence fixture', hash: '' };
  source.hash = await sha256Text(source.source);
  const inputs = { costScenarios: { fixture: {} } };
  return { source, input: { revision: 1, schemaId: 'urn:crystal:v1:JsonRecord', schemaVersion: '1',
    schemaHash: ownedProjectSchemaPins.JsonRecord, inputs, hash: await sha256Text(JSON.stringify(inputs)) },
    packs: [], priceOverrides: {}, authoredRecords: [{ kind: 'existing', id: 'preserved' }], preferences: {} };
}
export async function runNativeOrbitalEvidenceCases(run) {
  const doc = await document(), id = 'project:orbital-evidence';
  const session = await WorkbenchProjectSession.open(store(), id, 'Orbital evidence', doc);
  const live = await prepareNativeOrbitalEvidence(selection());
  const save = (value, revision, parent = null, selected = true) =>
    saveNativeOrbitalEvidence(session, value, id, revision, parent, () => selected);
  const invalid = e => e?.code === 'VALIDATION_FAILED';
  await run('live issuance and atomic revision', async () => {
    await assert.rejects(save(clone(live), 1), invalid);
    await assert.rejects(save({ ...live, trust: 'native-produced' }, 1), invalid);
    await assert.rejects(save(live, 1, null, false), invalid);
    const saved = await save(live, 1);
    assert.equal(saved.revision, 2); assert.equal(saved.readback, 'verified-untrusted');
    assert.equal(saved.accepted, 'unsaved-memory');
    await assert.rejects(save(live, 1), invalid);
    assert.deepEqual(session.document.authoredRecords[0], doc.authoredRecords[0]);
  });
  const records = session.document.authoredRecords;
  const inspection = await inspectNativeOrbitalEvidence(records);
  await run('source identity and tamper', async () => {
    const record = inspection.entries[0].record;
    assert.deepEqual(record.observation, live); assert.deepEqual(record.plan.request, selection());
    assert.equal(record.compiler, null); assert.equal(record.dependencies.fieldBytes, 'not-embedded');
    assert.ok(record.plan.dependencies.manifest.files['dataviewer/orbitals/volume.mjs']);
    assert.ok(record.plan.dependencies.manifest.files['packages/chains/src/chain-executor.ts']);
    assert.equal(record.plan.dependencies.runtime.binaryIdentity, 'unavailable');
    const changed = clone(records); changed[1].observation.samples[0].value += 1;
    assert.equal((await inspectNativeOrbitalEvidence(changed)).entries[0].status, 'invalid');
  });
  await run('portable inert and fresh parent', async () => {
    const text = await exportNativeOrbitalResearchPackage(session, id, 2, () => true);
    const inspected = await inspectNativeOrbitalResearchPackage(text);
    assert.deepEqual(inspected.evidence, inspection); assert.equal(inspected.authority, 'none');
    assert.equal(inspected.executed, false);
    const target = store(), importedId = 'project:orbital-import';
    const restored = await restoreProjectResearchPackageInert(target, text, { newProjectId: importedId,
      packs: doc.packs, input: doc.input, signal: new AbortController().signal }, sha256Text, null);
    assert.equal(restored.importedInert, true);
    const imported = await WorkbenchProjectSession.open(target, importedId, 'Imported', doc);
    assert.deepEqual(await inspectNativeOrbitalEvidence(imported.document.authoredRecords), inspection);
    await assert.rejects(saveNativeOrbitalEvidence(imported, clone(live), importedId, 2, records[1].sha256, () => true), invalid);
    const fresh = await prepareNativeOrbitalEvidence(selection());
    const next = await saveNativeOrbitalEvidence(imported, fresh, importedId, 2, records[1].sha256, () => true);
    const history = await inspectNativeOrbitalEvidence(imported.document.authoredRecords);
    assert.equal(next.revision, 3); assert.deepEqual(history.entries[0], inspection.entries[0]);
    assert.deepEqual(history.entries[1].record.parent, { projectId: id, sha256: records[1].sha256 });
  });
  await run('cancelled preparation', async () => {
    const controller = new AbortController(); controller.abort();
    await assert.rejects(prepareNativeOrbitalEvidence(selection(), controller.signal), e => e?.code === 'CANCELLED');
  });
}
