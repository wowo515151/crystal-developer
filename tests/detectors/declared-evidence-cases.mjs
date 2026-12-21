import assert from 'node:assert/strict';
import { evaluateDeclaredDetectorStudyForEvidence } from '../../packages/sdk/src/detector-study-evidence-native.mjs';
import { evaluateDeclaredDetectorStudy } from '../../packages/sdk/src/detector-study-native.mjs';
import { normalizeSpectrum } from '../../packages/spectra/src/series.ts';
import { eqeInput, scenario, measured, point } from './fixtures.ts';
import { WorkbenchProjectSession } from '../../apps/headless/src/project-session.ts';
import { createOwnedProjectStore, ownedProjectSchemaPins } from '../../packages/projects/src/owned-project-contracts.ts';
import { MemoryProjectBackend } from '../../packages/projects/src/store.ts';
import { restoreProjectResearchPackageInert } from '../../apps/headless/src/project-research-package.ts';
import { saveDeclaredDetectorEvidence, inspectDeclaredDetectorEvidence, exportDeclaredDetectorPackage,
  inspectDeclaredDetectorPackage } from '../../apps/headless/src/declared-detector-project.ts';
import { sha256Text } from '../../packages/chains/src/sha256.ts';

export async function runDeclaredDetectorEvidenceCases(check, mark) {
  const spectrum = eqeInput(), device = scenario(normalizeSpectrum(spectrum));
  const request = { schemaVersion: 1, spectrum, scenario: device, point, illumination: null, noise: measured(device) };
  mark('issuance');
  const live = await evaluateDeclaredDetectorStudyForEvidence(request);
  mark('project-cas');
  const store = () => createOwnedProjectStore(new MemoryProjectBackend(), { hash: sha256Text, timestamp: () => new Date().toISOString() });
  const source = { documentId: 'document:detector-evidence', revision: 1, source: 'Synthetic detector study', hash: await sha256Text('Synthetic detector study') };
  const inputs = { costScenarios: { fixture: {} } };
  const doc = { source, input: { revision: 1, schemaId: 'urn:crystal:v1:JsonRecord', schemaVersion: '1',
    schemaHash: ownedProjectSchemaPins.JsonRecord, inputs, hash: await sha256Text(JSON.stringify(inputs)) },
    packs: [], priceOverrides: {}, authoredRecords: [], preferences: {} };
  const id = 'project:detector-evidence', session = await WorkbenchProjectSession.open(store(), id, 'Detector evidence', doc);
  const save = (s, result, project, revision, parent = null) => saveDeclaredDetectorEvidence(s, result, project, revision, () => true, parent);
  await check('live-only-cas-and-tamper', async () => {
    const plain = await evaluateDeclaredDetectorStudy(request);
    await assert.rejects(save(session, plain, id, 1));
    await assert.rejects(save(session, structuredClone(live), id, 1));
    const saved = await save(session, live, id, 1);
    assert.equal(saved.revision, 2); assert.equal(saved.readback, 'verified-untrusted');
    assert.equal(saved.accepted, 'unsaved-memory');
    await assert.rejects(save(session, live, id, 1));
    const records = session.document.authoredRecords;
    const inspected = await inspectDeclaredDetectorEvidence(records);
    assert.equal(inspected.entries[0].status, 'integrity-checked-untrusted');
    assert.deepEqual(inspected.entries[0].record.study, live);
    const tampered = structuredClone(records); tampered[0].study.result.scientificAdmission = true;
    assert.equal((await inspectDeclaredDetectorEvidence(tampered)).entries[0].status, 'invalid');
  });
  await check('portable-inert-and-explicit-fresh-lineage', async () => {
    mark('portable-package');
    const records = session.document.authoredRecords, text = await exportDeclaredDetectorPackage(session, id, 2, () => true);
    const inspected = await inspectDeclaredDetectorPackage(text);
    assert.equal(inspected.executed, false); assert.equal(inspected.authority, 'none');
    const target = store(), importedId = 'project:detector-import';
    const restored = await restoreProjectResearchPackageInert(target, text, { newProjectId: importedId,
      packs: doc.packs, input: doc.input, signal: new AbortController().signal }, sha256Text, null);
    assert.equal(restored.executed, false);
    const imported = await WorkbenchProjectSession.open(target, importedId, 'Imported', doc);
    assert.deepEqual(await inspectDeclaredDetectorEvidence(imported.document.authoredRecords), inspected.evidence);
    await assert.rejects(save(imported, inspected.evidence.entries[0].record.study, importedId, 2));
    mark('fresh-lineage');
    const fresh = await evaluateDeclaredDetectorStudyForEvidence(request);
    const saved = await save(imported, fresh, importedId, 2, records[0].sha256);
    assert.equal(saved.revision, 3);
    const history = await inspectDeclaredDetectorEvidence(imported.document.authoredRecords);
    assert.deepEqual(history.entries[0], inspected.evidence.entries[0]);
    assert.deepEqual(history.entries[1].record.parent, { projectId: id, sha256: records[0].sha256 });
  });
}
