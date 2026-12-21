import assert from 'node:assert/strict';
import { isDeepStrictEqual } from 'node:util';
import { prepareNativeCatalogueQuery as queryNativeCatalogue } from '../../apps/headless/src/native-catalogue-query-issuance.mjs';
import { saveNativeCatalogueEvidence, inspectNativeCatalogueEvidence, exportNativeCatalogueResearchPackage,
  inspectNativeCatalogueResearchPackage } from '../../apps/headless/src/native-catalogue-query-project.ts';
import { WorkbenchProjectSession } from '../../apps/headless/src/project-session.ts';
import { createOwnedProjectStore, ownedProjectSchemaPins } from '../../packages/projects/src/owned-project-contracts.ts';
import { MemoryProjectBackend } from '../../packages/projects/src/store.ts';
import { restoreProjectResearchPackageInert } from '../../apps/headless/src/project-research-package.ts';
import { sha256Text } from '../../packages/chains/src/sha256.ts';

const request = () => ({ alias: 'tutorial-solid-state@1', query: { properties: [{ id: 'zt', minimum: 0.9 }],
  subjectKinds: ['specimen'], evidencePolicy: 'tutorial-records', unknown: 'separate', limit: 10 } });
const store = () => createOwnedProjectStore(new MemoryProjectBackend(), { hash: sha256Text, timestamp: () => new Date().toISOString() });
async function document(catalogue) {
  const source = { documentId: 'document:catalogue-evidence', revision: 1, source: '// native catalogue evidence fixture', hash: '' };
  source.hash = await sha256Text(source.source);
  const inputs = { costScenarios: { fixture: {} } };
  return { source, input: { revision: 1, schemaId: 'urn:crystal:v1:JsonRecord', schemaVersion: '1',
    schemaHash: ownedProjectSchemaPins.JsonRecord, inputs, hash: await sha256Text(JSON.stringify(inputs)) },
    packs: [{ id: catalogue.id, version: catalogue.version, manifestSHA256: catalogue.manifestSHA256 }],
    priceOverrides: {}, authoredRecords: [], preferences: {} };
}
export async function runCatalogueEvidenceCases(check) {
  const live = await queryNativeCatalogue(request());
  const doc = await document(live.catalogue), id = 'project:catalogue-evidence';
  const session = await WorkbenchProjectSession.open(store(), id, 'Catalogue evidence', doc);
  const save = (value, revision, parent = null) => saveNativeCatalogueEvidence(session, value, id, revision, parent, () => true);
  const invalid = error => error?.code === 'VALIDATION_FAILED';
  await check('only-live-fixed-host-result-can-save', async () => {
    await assert.rejects(save(JSON.parse(JSON.stringify(live)), 1), invalid);
    const saved = await save(live, 1);
    assert.equal(saved.revision, 2); assert.equal(saved.readback, 'verified-untrusted');
    assert.equal(saved.accepted, 'unsaved-memory');
    await assert.rejects(save(live, 1), invalid);
  });
  const records = session.document.authoredRecords;
  const inspected = await inspectNativeCatalogueEvidence(records);
  await check('raw-result-lineage-and-tamper', async () => {
    const record = inspected.entries[0].record;
    assert.deepEqual(record.result, live);
    assert.deepEqual(record.plan.request, request());
    assert.equal(record.plan.host.id, 'fixed-synthetic-tutorial-node');
    assert.equal(record.plan.resources.length, 6);
    assert.equal(record.compiler, null); assert.equal(record.dependencies.catalogueBodies, 'not-embedded');
    assert.equal(record.dependencies.operatorClosure, 'source-closure-bound');
    assert.equal(record.version, 2);
    assert.ok(record.plan.closure.manifest.files['packages/data/src/query.ts']);
    assert.ok(record.plan.closure.manifest.files['packages/data/src/catalogue.ts']);
    assert.ok(record.plan.closure.manifest.files['packages/data/src/native-material-row.ts']);
    assert.equal(record.plan.closure.runtime.binaryIdentity, 'unavailable');
    const changed = JSON.parse(JSON.stringify(records)); changed[0].result.result.matches[0].formulaLabel = 'tampered';
    assert.equal((await inspectNativeCatalogueEvidence(changed)).entries[0].status, 'invalid');
  });
  await check('portable-inert-restore-and-explicit-fresh-lineage', async () => {
    const text = await exportNativeCatalogueResearchPackage(session, id, 2, () => true);
    const inspection = await inspectNativeCatalogueResearchPackage(text);
    assert.deepEqual(inspection.evidence, inspected); assert.equal(inspection.executed, false);
    assert.equal(inspection.authority, 'none');
    const target = store(), importedId = 'project:catalogue-import';
    const restored = await restoreProjectResearchPackageInert(target, text, { newProjectId: importedId,
      packs: doc.packs, input: doc.input, signal: new AbortController().signal }, sha256Text, null);
    assert.equal(restored.importedInert, true); assert.equal(restored.executed, false);
    const imported = await WorkbenchProjectSession.open(target, importedId, 'Imported', doc);
    assert.deepEqual(await inspectNativeCatalogueEvidence(imported.document.authoredRecords), inspected);
    await assert.rejects(saveNativeCatalogueEvidence(imported, JSON.parse(JSON.stringify(live)), importedId, 2,
      records[0].sha256, () => true), invalid);
    const fresh = await queryNativeCatalogue(request());
    const next = await saveNativeCatalogueEvidence(imported, fresh, importedId, 2, records[0].sha256, () => true);
    const history = await inspectNativeCatalogueEvidence(imported.document.authoredRecords);
    assert.equal(next.revision, 3); assert.deepEqual(history.entries[0], inspected.entries[0]);
    assert.deepEqual(history.entries[1].record.parent, { projectId: id, sha256: records[0].sha256 });
  });
  await check('missing-project-pack-and-selection-denied', async () => {
    const missing = await WorkbenchProjectSession.open(store(), 'project:missing', 'Missing', { ...doc, packs: [] });
    await assert.rejects(saveNativeCatalogueEvidence(missing, live, 'project:missing', 1, null, () => true), invalid);
    await assert.rejects(saveNativeCatalogueEvidence(session, live, id, 2, null, () => false), invalid);
    assert.equal(isDeepStrictEqual(session.document.authoredRecords, records), true);
  });
}
