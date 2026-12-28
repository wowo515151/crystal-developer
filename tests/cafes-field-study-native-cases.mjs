import assert from 'node:assert/strict';
import { inspectCafesFieldRecords, inspectCafesFieldPackage } from '../packages/sdk/src/cafes-field-study.mjs';
import { dispatchCafesFieldStudyAgent } from '../packages/sdk/src/cafes-field-study-agent.mjs';
import { cafesFieldStudyProfile } from '../apps/headless/src/cafes-field-records.mjs';
import { WorkbenchProjectSession } from '../apps/headless/src/project-session.ts';
import { createProjectResearchPackage } from '../apps/headless/src/project-research-package.ts';
import { createOwnedProjectStore, ownedProjectSchemaPins } from '../packages/projects/src/owned-project-contracts.ts';
import { MemoryProjectBackend } from '../packages/projects/src/store.ts';
import { canonical } from '../packages/imports/src/json.ts';
import { sha256Text } from '../packages/chains/src/sha256.ts';
import { CAFES_SHARD_SHA256 } from '../packages/data/src/cafes-catalogue-selection.mjs';

// Caller-authored unverified fixture. Sample numbers and hashes are illustrative;
// no field evaluation, actual source-body capture, or scientific provenance is asserted.
const clone = v => JSON.parse(JSON.stringify(v));
const hash = v => sha256Text(canonical(v));
async function fixture() {
  const h = name => sha256Text('authored-unverified-fixture:' + name);
  const selection = { sampleId: 'qm9_000003:frame-000322', field: 'rhf-mo', index: 1, indices: [0, 1] };
  const observation = { kind: 'cafes-derived-field-observation', version: 1, sampleId: selection.sampleId, field: selection.field,
    source: { moleculeId: 'qm9_000003', doi: '10.5281/zenodo.23068308', license: 'CC BY 4.0', creators: ['Tenghui Li','Chong Sun'],
      notice: 'electronic-pipeline/fixtures/cafes-qm9/NOTICE.md', shardSHA256: CAFES_SHARD_SHA256,
      extractionSHA256: await h('extraction'), compressedPayloadSHA256: await h('compressed'), decodedPayloadSHA256: await h('decoded'),
      geometryFrameSHA256: await h('frame'), ccsdArraySHA256: await h('density') },
    method: 'source RHF', basis: 'def2-SVP', units: 'bohr^-3/2', sourceOrbitalIndex: 1,
    sourceOrbitalOccupation: 2,
    fieldSemantics: 'source RHF spatial molecular-orbital amplitude; source occupation is supplied separately; no orbital-specific alpha/beta channel label',
    sourceSpin: 0, spinSemantics: 'Source restricted RHF with source spin=0; source spatial MO coefficients, per-orbital alpha/beta labels not supplied.',
    gridPolicy: { spacingBohr: 0.45, marginBohr: 4.2, maxDimension: 36, maxVoxels: 35000 }, effectiveMaxVoxels: 35000,
    representation: 'derived CUBE UTF-8 from stored QH9 evaluator', derivedCubeSHA256: await h('no-cube'),
    dimensions: [2,2,2], voxelCount: 8, origin: [0,0,0], axes: [[1,0,0],[0,1,0],[0,0,1]],
    coordinateUnits: 'angstrom', samples: [{ index: 0, value: 0.125 }, { index: 1, value: -0.25 }],
    scientificAccuracy: 'not-qualified', solverRun: false };
  const body = { kind: cafesFieldStudyProfile.kind, version: 1, projectId: 'project:cafes-fixture', baseRevision: 1,
    selection, observation, attribution: cafesFieldStudyProfile.attribution, dependencies: cafesFieldStudyProfile.dependencies };
  return { ...body, sha256: await hash(body) };
}
async function document() {
  const source = { documentId: 'document:cafes-fixture', revision: 1, source: '// unverified CAFES fixture', hash: '' };
  source.hash = await sha256Text(source.source);
  const inputs = { costScenarios: { fixture: {} } };
  return { source, input: { revision: 1, schemaId: 'urn:crystal:v1:JsonRecord', schemaVersion: '1',
    schemaHash: ownedProjectSchemaPins.JsonRecord, inputs, hash: await sha256Text(JSON.stringify(inputs)) },
    packs: [], priceOverrides: {}, authoredRecords: [], preferences: {} };
}
const envelope = (method, value) => JSON.stringify({ protocolVersion: 1, requestId: 'request:cafes-fixture', method, arguments: [value] });
export async function runCafesFieldStudyNativeCases() {
  const record = await fixture(), doc = await document();
  const legacy = clone(record);
  for (const key of ['sourceOrbitalOccupation','fieldSemantics','sourceSpin','spinSemantics']) delete legacy.observation[key];
  delete legacy.sha256;
  legacy.sha256 = await hash(legacy);
  const legacyRead = await inspectCafesFieldRecords([legacy]);
  assert.equal(legacyRead.entries[0].status, 'integrity-checked-untrusted');
  const store = createOwnedProjectStore(new MemoryProjectBackend(), { hash: sha256Text, timestamp: () => new Date().toISOString() });
  const session = await WorkbenchProjectSession.open(store, record.projectId, 'Unverified CAFES fixture', doc);
  const saved = await session.appendAuthoredRecords(1, [record]);
  assert.equal(saved.state.project.revision, 2);
  const originalFetch = globalThis.fetch; let network = 0;
  globalThis.fetch = async () => { network++; throw Error('Network is unavailable during inert inspection'); };
  try {
    const inspection = await inspectCafesFieldRecords(session.document.authoredRecords);
    assert.equal(inspection.authority, 'none'); assert.equal(inspection.executed, false);
    assert.equal(inspection.entries[0].status, 'integrity-checked-untrusted');
    assert.deepEqual(inspection.entries[0].record, record);
    assert.deepEqual(record.attribution.creators, ['Tenghui Li','Chong Sun']);
    assert.equal(record.dependencies.payloadBytes, 'not-embedded'); assert.equal(record.dependencies.runtime, 'not-embedded');
    const agent = JSON.parse(await dispatchCafesFieldStudyAgent(envelope('cafes.field-study.inspect', [record])));
    assert.equal(agent.ok, true); assert.deepEqual(agent.value, inspection);
    const changed = clone(record); changed.observation.samples[0].value += 1;
    assert.equal((await inspectCafesFieldRecords([changed])).entries[0].status, 'invalid');
    const forged = clone(record); forged.attribution.license = 'unknown';
    const { sha256: _old, ...body } = forged; forged.sha256 = await hash(body);
    assert.equal((await inspectCafesFieldRecords([forged])).entries[0].status, 'invalid');
    const duplicates = await inspectCafesFieldRecords([record, record]);
    assert.equal(duplicates.entries[1].status, 'invalid');
    const sealed = await createProjectResearchPackage(store, record.projectId, {
      packageId: 'cafes-fixture-package', createdAt: new Date().toISOString(),
      producer: { id: 'native-fixture', version: '1' }, dependencyInventory: 'unknown'
    }, sha256Text);
    const opened = await inspectCafesFieldPackage(sealed.text);
    assert.deepEqual(opened.evidence, inspection); assert.equal(opened.projectId, record.projectId);
    assert.equal(opened.revision, 2); assert.equal(opened.imported, false); assert.equal(opened.executed, false);
    const agentPackage = JSON.parse(await dispatchCafesFieldStudyAgent(envelope('cafes.field-study.inspect-package', sealed.text)));
    assert.equal(agentPackage.ok, true); assert.deepEqual(agentPackage.value, opened);
    const altered = sealed.text.replace(record.sha256, '0'.repeat(64)); assert.notEqual(altered, sealed.text);
    await assert.rejects(inspectCafesFieldPackage(altered));
    const invalidPackage = JSON.parse(await dispatchCafesFieldStudyAgent(envelope('cafes.field-study.inspect-package', altered)));
    assert.equal(invalidPackage.ok, false);
    const controller = new AbortController(); controller.abort();
    await assert.rejects(inspectCafesFieldRecords([record], controller.signal), e => e.code === 'CANCELLED');
    await assert.rejects(inspectCafesFieldPackage(sealed.text, controller.signal), e => e.code === 'CANCELLED');
    const cancelled = JSON.parse(await dispatchCafesFieldStudyAgent(envelope('cafes.field-study.inspect', [record]), controller.signal));
    assert.equal(cancelled.error.code, 'CANCELLED');
    const unknown = JSON.parse(await dispatchCafesFieldStudyAgent(envelope('cafes.field-study.execute', [record])));
    assert.equal(unknown.error.code, 'VALIDATION_FAILED'); assert.equal(network, 0);
    return { recordSHA256: record.sha256, packageSHA256: opened.packageSHA256, cases: [
      'sdk-agent-record-parity', 'package-inert-parity', 'attribution-and-dependencies', 'tamper-and-duplicates',
      'cancel-and-unknown-method', 'zero-network'] };
  } finally { globalThis.fetch = originalFetch; }
}
