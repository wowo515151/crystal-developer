import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { MemoryProjectBackend, ProjectStore } from '../packages/projects/src/store.ts';
import { createProjectResearchPackage, inspectProjectResearchPackageArtifacts, restoreOwnedProjectResearchPackageInert } from '../apps/headless/src/project-research-package.ts';
import { createRetainedSpectralIntervalReport } from '../packages/sdk/src/retained-spectral-density-native.mjs';
import { ResearchPackageError, validateResearchPackageJSON } from '../packages/projects/src/research-package.ts';
import { canonical } from '../packages/imports/src/json.ts';
import { sha256Text } from '../packages/chains/src/sha256.ts';
import { projectFixture, projectRunFixture } from './projects/cases.ts';

const at = '2026-12-26T00:00:00.000Z';
const hash = sha256Text;

test('selected periodic report survives redacted package, inert reopen and exact re-export', async () => {
  const contracts = new Proxy({}, { get: () => () => true });
  const services = { hash, timestamp: () => at, contracts };
  const store = new ProjectStore(new MemoryProjectBackend(), services);
  const document = await projectFixture(services);
  const packDirectory = new URL('../apps/web/public/data-packs/packs/synthetic_v1-1220224a2421b2b5497d5d02812d8cdd4f235893a213514749d78d51ecff180b/', import.meta.url);
  const manifest = JSON.parse(readFileSync(new URL('manifest.json', packDirectory), 'utf8'));
  const syntheticPack = { format: 'crystal-native-synthetic-pack/v1',
    manifest: readFileSync(new URL('manifest.json', packDirectory), 'utf8'),
    shards: manifest.shards.map(({ path }) => ({ path, text: readFileSync(new URL(path, packDirectory), 'utf8') })) };
  document.packs = [{ id: 'crystal:synthetic:curated-v1',
    version: 'v1-1220224a2421b2b5497d5d02812d8cdd4f235893a213514749d78d51ecff180b',
    manifestSHA256: '64dc0a10df82b2471a6eb12a56d08e7b1e8dca402094294ae7ed312d5dc1d1ec' }];
  await store.create('project:cd074-periodic-report', 'Selected periodic report fixture', document);

  const report = await createRetainedSpectralIntervalReport({
    schema: 'retained-spectral-density-inspection@1', status: 'prebinned-interval-inspected-unverified',
    productSHA256: 'a'.repeat(64), selection: { structureId: 'JVASP-104', structureSHA256: 'b'.repeat(64) },
    projectionReport: { binding: 'synthetic periodic basis binding' },
    spectralDensityReport: { status: 'prebinned-interval-inspected-unverified', calculationId: 'calc:selected',
      sourceFileSHA256: 'c'.repeat(64), spinRepresentation: 'total-spinor-no-axis',
      energyReference: { unit: 'eV', zero: 'declared-zero' }, selected: { fromEV: -2, toEV: 0, siteId: 'site:1', orbitalIndex: 1 },
      weightedGrid: { convention: 'fractional-reciprocal-3d-periodic-full-grid', shape: [2, 2, 2], pointCount: 8, weightsNormalized: true },
      rows: [{ lowerEV: -2, upperEV: -1, totalStatesInBinPerCell: 2, selectedStatesInBinPerCell: 0.5 },
        { lowerEV: -1, upperEV: 0, totalStatesInBinPerCell: 3, selectedStatesInBinPerCell: 1 }] }
  });
  const value = JSON.parse(JSON.stringify(report));
  const source = document.source;
  const provenance = { origin: 'synthetic_fixture', extraction: 'derived', review: 'validated_schema', phaseMatch: 'unresolved',
    sources: [], methodId: 'supplied-spectral-interval', methodVersion: '1', inputIds: [],
    limitations: ['Caller-declared periodic metadata; not independently verified.'] };
  const payload = { format: 'json', kind: 'json', value, rowType: 'evidence', source, provenance };
  const summary = { id: 'artifact:periodic-report', runId: 'run:periodic-report', kind: 'json', name: 'selected-periodic-interval-report.json',
    status: 'complete', hash: await hash(canonical(payload)), bytes: new TextEncoder().encode(canonical(value)).length,
    mediaType: 'application/json', provenance };
  const run = await projectRunFixture(services, document);
  run.runId = 'run:periodic-report';
  run.manifest.runId = run.runId;
  run.artifacts = [summary];
  run.manifest.artifacts = [{ id: summary.id, hash: summary.hash, bytes: summary.bytes, status: summary.status }];
  await store.finalize('project:cd074-periodic-report', 1, run);

  const declarations = { packageId: 'research:cd074-periodic-report', createdAt: at,
    producer: { id: 'crystal:workbench', version: 'synthetic-fixture' }, dependencyInventory: 'unknown' };
  const captureRetainedRun = async retained => ({ runId: retained.runId,
    events: { status: 'unavailable', reason: 'not-retained' },
    artifacts: [{ artifactId: summary.id, status: 'retained', summary, source, format: 'json', kind: 'json', rowType: 'evidence',
      provenance, value, durability: 'memory' }] });
  const sealed = await createProjectResearchPackage(store, 'project:cd074-periodic-report', declarations, hash, captureRetainedRun, [syntheticPack]);
  const checked = await validateResearchPackageJSON(sealed.text, hash);
  const member = checked.manifest.entries.find(item => item.id === 'entry:artifact-data:0');
  assert.equal(member?.availability, 'included');
  assert.equal(member?.sha256, await hash(canonical(member.data)));
  const inner = JSON.parse(member.data);
  assert.equal(inner.summary.id, summary.id);
  assert.equal(inner.value.schema, 'crystal-supplied-spectral-interval-report@1');
  assert.deepEqual(inner.value.rows.map(row => [row.lowerEV, row.upperEV, row.totalStatesInBinPerCell,
    row.selectedStatesInBinPerCell, row.omittedStatesInBinPerCell]), [[-2, -1, 2, 0.5, 1.5], [-1, 0, 3, 1, 2]]);
  assert.deepEqual(inner.value.integrated, { totalStatesPerCell: 5, selectedStatesPerCell: 1.5,
    omittedStatesPerCell: 3.5, omittedFraction: 0.7 });
  const reportText = JSON.stringify(inner.value);
  for (const forbidden of ['fractionalReciprocal', 'statesPerEVPerCell', 'sourceEvidence', 'pack', 'note', 'handle', 'https://'])
    assert.equal(reportText.includes(forbidden), false, `portable report included redacted field ${forbidden}`);
  assert.equal(checked.manifest.completeness.state, 'incomplete');
  assert.equal(checked.manifest.completeness.dependencyInventory, 'unknown');
  assert.ok(checked.manifest.dependencies.some(dep => dep.kind === 'data' && dep.availability === 'included'
    && dep.id === document.packs[0].id && dep.version === document.packs[0].version));
  assert.ok(checked.manifest.dependencies.every(dep => dep.kind !== 'license' || dep.rightsStatus === 'unresolved'));

  const changedBundle = { ...syntheticPack,
    manifest: syntheticPack.manifest.replace('Synthetic finite planning examples', 'Changed dependency example') };
  await assert.rejects(createProjectResearchPackage(store, 'project:cd074-periodic-report', declarations, hash, captureRetainedRun, [changedBundle]),
    error => error instanceof ResearchPackageError && error.code === 'VALIDATION_FAILED');

  const reopened = await inspectProjectResearchPackageArtifacts(sealed.text, services, hash);
  assert.equal(reopened.artifacts.retained.length, 1);
  assert.equal(reopened.artifacts.retained[0].summary.id, summary.id);
  assert.equal(reopened.original.runs.length, 1);
  assert.equal(reopened.original.runs[0].runId, 'run:periodic-report');
  assert.equal(reopened.artifacts.executed, undefined);
  const importBackend = new MemoryProjectBackend();
  let importWrites = 0;
  const countedBackend = { durability: 'indexeddb', get: id => importBackend.get(id),
    compareAndSwap: async (id, expected, text) => { importWrites++; return importBackend.compareAndSwap(id, expected, text); } };
  const imported = await restoreOwnedProjectResearchPackageInert(new ProjectStore(countedBackend, services), sealed.text,
    { newProjectId: 'project:cd074-periodic-report-import', packs: document.packs, input: document.input,
      signal: new AbortController().signal }, hash);
  assert.equal(imported.importedInert, true);
  assert.equal(imported.executed, false);
  assert.equal(imported.replayPerformed, false);
  assert.equal(imported.scientificQualification, 'not-assessed');
  assert.equal(importWrites, 1);
  const reexport = await createProjectResearchPackage(store, 'project:cd074-periodic-report', declarations, hash, captureRetainedRun, [syntheticPack]);
  assert.equal(reexport.text, sealed.text);
  assert.deepEqual(reexport.manifest.entries.map(({ id, sha256 }) => [id, sha256]),
    sealed.manifest.entries.map(({ id, sha256 }) => [id, sha256]));
});
