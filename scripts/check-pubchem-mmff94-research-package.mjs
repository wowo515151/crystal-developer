// One hosted private project export. Provider bodies never enter the public log.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { canonical } from '../packages/imports/src/json.ts';
import { sha256Text } from '../packages/chains/src/sha256.ts';
import { acquirePubChemIdentityCapture } from '../packages/chains/src/pubchem-identity-data.ts';
import { retainPubChemMMFF94VersionedStudy, replayPubChemMMFF94VersionedStudy } from '../packages/sdk/src/pubchem-mmff94-replay.mjs';
import { executePubChemMMFF94GeometryChain } from '../packages/chains/src/pubchem-mmff94-geometry-chain.ts';
import { createMMFF94Descriptor } from '../packages/chains/src/pubchem-mmff94-descriptor.ts';
import { MemoryProjectBackend } from '../packages/projects/src/store.ts';
import { createOwnedProjectStore, ownedProjectSchemaPins } from '../packages/projects/src/owned-project-contracts.ts';
import { sealResearchPackage } from '../packages/projects/src/research-package.ts';
import { WorkbenchProjectSession } from '../apps/headless/src/project-session.ts';
import { exportPubChemMMFF94Project, inspectPubChemMMFF94ProjectPackage } from '../apps/web/owned-workbench/pubchem-mmff94-project.ts';
import { exportPubChemMMFF94ResearchPackage, inspectPubChemMMFF94ResearchPackage } from '../apps/headless/src/pubchem-mmff94-research-package.mjs';
import { dispatchPubChemMMFF94Agent } from '../packages/sdk/src/pubchem-mmff94-agent.mjs';
import { stageSolverPackages } from './stage-solver-packages.mjs';

assert.equal(process.env.GITHUB_ACTIONS, 'true');
assert.equal(process.env.RUNNER_ENVIRONMENT, 'github-hosted');
assert.equal(process.env.RUNNER_OS, 'Linux');
assert.equal(process.env.GITHUB_REPOSITORY, 'wowo515151/crystal-developer');
assert.equal(process.env.GITHUB_EVENT_NAME, 'workflow_dispatch');
assert.equal(process.env.GITHUB_REF, 'refs/heads/main');
assert.equal(process.env.GITHUB_WORKFLOW_REF,
  'wowo515151/crystal-developer/.github/workflows/pubchem-mmff94-research-package.yml@refs/heads/main');
assert.equal(process.env.GITHUB_RUN_ATTEMPT, '1');
assert.match(process.env.EXPECTED_SHA || '', /^[a-f0-9]{40}$/);
assert.equal(process.env.GITHUB_SHA, process.env.EXPECTED_SHA);
assert.equal(process.version, 'v24.22.3');
const spec = JSON.parse(readFileSync('solver-pipeline/packages.json', 'utf8')).packages.find(p => p.name === 'openchemlib');
assert.equal(spec.version, '9.26.0'); assert.equal(spec.license, 'BSD-3-Clause');
assert.equal(spec.url, 'https://registry.npmjs.org/openchemlib/-/openchemlib-9.26.0.tgz');
assert.equal(spec.integrity, 'sha512-pbB641c9ykhZC8eRjqQzaaYhMOWiyp2RTsZo/fvgw7fie6fvMkgzsSvK+6/ERSOTZzyZ4X8ukhJG/MxI7aGFMA==');
assert.deepEqual(spec.members, { 'package/dist/openchemlib.js': 'openchemlib.js',
  'package/dist/resources.json': 'resources.json', 'package/LICENSE': 'openchemlib-LICENSE.txt' });
const temp = mkdtempSync(join(process.env.RUNNER_TEMP, 'ocl-package-manifest-'));
try {
  const manifest = join(temp, 'manifest.json');
  writeFileSync(manifest, JSON.stringify({ schema: 1, packages: [spec] }));
  assert.equal((await stageSolverPackages(process.cwd(), manifest)).packages.length, 1);
  const capture = await acquirePubChemIdentityCapture(['4133'], { signal: AbortSignal.timeout(90000) });
  const baseline = await retainPubChemMMFF94VersionedStudy(capture, '4133');
  const replay = await replayPubChemMMFF94VersionedStudy(baseline);
  const chain = await executePubChemMMFF94GeometryChain(baseline.study, [0, 1]);
  const descriptor = await createMMFF94Descriptor(baseline.study, [0, 1], chain.result);
  const selection = { study: baseline.study.sha256, descriptor: descriptor.sha256, baseline: baseline.sha256, replay: replay.sha256 };
  const inputs = {}, initial = {
    source: { documentId: 'document:mmff94-package', revision: 1, source: '', hash: await sha256Text('') },
    input: { revision: 1, schemaId: 'urn:crystal:v1:JsonRecord', schemaVersion: '1',
      schemaHash: ownedProjectSchemaPins.JsonRecord, inputs, hash: await sha256Text(JSON.stringify(inputs)) },
    packs: [], priceOverrides: {}, authoredRecords: [], preferences: {}
  };
  const store = createOwnedProjectStore(new MemoryProjectBackend(), { hash: sha256Text, timestamp: () => new Date().toISOString() });
  const session = await WorkbenchProjectSession.open(store, 'project:mmff94-package', 'Private bounded study', initial);
  await session.appendAuthoredRecords(session.state.project.revision, [baseline.study, descriptor, baseline, replay]);
  const genericText = await exportPubChemMMFF94Project(session, () => true);
  const genericRead = await inspectPubChemMMFF94ProjectPackage(genericText);
  assert.deepEqual(genericRead.replayBaselines.entries.map(e => e.status), ['integrity-checked-caller-unverified']);
  assert.deepEqual(genericRead.replayResults.entries.map(e => e.status), ['integrity-checked-caller-unverified']);
  assert.equal(genericRead.replayResults.entries[0].record.originalBaselineSHA256, baseline.sha256);
  assert.equal(genericRead.replayResults.executed, false);
  assert.equal(genericRead.executed, false);
  const activeRevision = session.state.project.revision;
  const activeDocument = canonical(session.document);
  const agentRequest = packageText => JSON.stringify({ protocolVersion: 1, requestId: 'mmff94-package-inspect',
    method: 'pubchem.mmff94.inspectProjectPackage', arguments: [{ packageText }] });
  const agentRequestText = agentRequest(genericText);
  assert.ok(new TextEncoder().encode(agentRequestText).length <= 530000);
  const agentRead = JSON.parse(await dispatchPubChemMMFF94Agent(agentRequestText));
  assert.equal(agentRead.ok, true);
  assert.equal(agentRead.method, 'pubchem.mmff94.inspectProjectPackage');
  assert.equal(agentRead.value.executed, false);
  assert.equal(agentRead.value.authority, 'none');
  assert.equal(agentRead.value.scientificQualification, false);
  assert.equal(agentRead.value.replayBaselines.length, 1);
  assert.equal(agentRead.value.replayResults.length, 1);
  assert.equal(agentRead.value.replayBaselines[0].sha256, baseline.sha256);
  assert.equal(agentRead.value.replayResults[0].sha256, replay.sha256);
  assert.equal(agentRead.value.replayResults[0].originalBaselineSHA256, baseline.sha256);
  assert.equal(session.state.project.revision, activeRevision);
  assert.equal(canonical(session.document), activeDocument);
  assert.deepEqual(Object.keys(agentRead.value.replayBaselines[0]).sort(), ['runtimeFormat','sha256','status','studySHA256']);
  assert.deepEqual(Object.keys(agentRead.value.replayResults[0]).sort(),
    ['grade','originalBaselineSHA256','sha256','status']);
  assert.deepEqual(Object.keys(agentRead.value).sort(), ['authority','executed','packageSHA256','projectId',
    'replayBaselines','replayResults','revision','scientificQualification'].sort());
  const tamperedText = genericText.replace('project:mmff94-package', 'project:mmff94-tampered');
  assert.notEqual(tamperedText, genericText);
  const tamperedRead = JSON.parse(await dispatchPubChemMMFF94Agent(agentRequest(tamperedText)));
  assert.equal(tamperedRead.ok, false);
  assert.equal(tamperedRead.error.code, 'VALIDATION_FAILED');
  const cancelledRead = JSON.parse(await dispatchPubChemMMFF94Agent(agentRequest(genericText), AbortSignal.abort()));
  assert.equal(cancelledRead.ok, false);
  assert.equal(cancelledRead.error.code, 'CANCELLED');
  const sealed = await exportPubChemMMFF94ResearchPackage(session, session.state.project.revision, selection);
  const opened = await inspectPubChemMMFF94ResearchPackage(sealed.text, store.services);
  assert.deepEqual(opened.inventory.selection, selection);
  assert.equal(opened.executed, false); assert.equal(opened.authority, 'none');
  assert.equal(opened.readiness.status, 'blocked');
  assert.ok(opened.readiness.blockers.includes('DEPENDENCY_UNAVAILABLE'));
  assert.equal(opened.manifest.completeness.state, 'incomplete');
  // Reseal a changed inventory to test lineage checks beyond package integrity.
  const p = sealed.manifest;
  const entries = p.entries.map(({ id, kind, path, required, availability, data, reference, unavailableReason, dependencyKind }) =>
    ({ id, kind, path, required, availability, ...(kind === 'dependency' ? { dependencyKind } : {}),
      ...(availability === 'included' ? { data: structuredClone(data) } : availability === 'reference-only'
        ? { reference } : { unavailableReason }) }));
  entries.find(e => e.id === 'entry:mmff94-selected-inventory').data.lineage.geometrySHA256 = '0'.repeat(64);
  const dependencies = p.dependencies.map(({ kind, id, version, availability, entryId, sha256, bytes, unavailableReason, rightsStatus, rightsEvidenceEntryId }) =>
    ({ kind, id, version, availability, ...(availability === 'included' ? { entryId } : availability === 'reference-only'
      ? { sha256, bytes } : { unavailableReason }), ...(kind === 'license' ? { rightsStatus,
        ...(rightsStatus === 'evidence-recorded' ? { rightsEvidenceEntryId } : {}) } : {}) }));
  const forged = await sealResearchPackage({ packageId: p.packageId, createdAt: p.createdAt, producer: p.producer,
    completeness: { requestedState: 'incomplete', dependencyInventory: 'incomplete', reasons: p.completeness.reasons },
    replayCompatibility: { state: 'requires-dependencies' }, entries, dependencies }, sha256Text);
  await assert.rejects(inspectPubChemMMFF94ResearchPackage(forged.text, store.services));
  console.log('MMFF94_PACKAGE_SUMMARY=' + JSON.stringify({ sourceCommit: process.env.EXPECTED_SHA, cid: '4133',
    packageSHA256: opened.manifest.integrity.sha256, selection, inventorySHA256: createHash('sha256').update(canonical(opened.inventory)).digest('hex'),
    dependencies: opened.inventory.dependencies.map(({ kind, id, availability }) => ({ kind, id, availability })),
    readiness: opened.readiness, inert: true, resealedTamperRejected: true, selectedLineageVerified: true,
    genericProjectReplayBaselines: genericRead.replayBaselines.entries.length,
    genericProjectReplayResults: genericRead.replayResults.entries.length, genericProjectInspectionInert: true,
    serializedAgentProjectInspection: true, agentTamperRejected: true, agentPrecancellationRejected: true,
    scientificQualification: false, rawBodiesPublished: false, publicDeployment: false }));
} finally { rmSync(temp, { recursive: true, force: true }); }
