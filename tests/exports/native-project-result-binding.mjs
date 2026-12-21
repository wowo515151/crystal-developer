import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createHash } from 'node:crypto';
import { ArtifactStore, MemoryArtifactBackend } from '../../packages/artifacts/src/store.ts';
import { ProjectStore, MemoryProjectBackend } from '../../packages/projects/src/store.ts';
import { projectFixture, projectRunFixture } from '../projects/cases.ts';
import { prepareResultExport } from '../../apps/headless/src/result-export.ts';

/** Actual native stores and result formatter, with authored immutable evidence. */
export function registerBindingCase(contracts) {
  test('project transport retains source, inputs, revision and native result export identities', async () => {
    const hash = async value => createHash('sha256').update(value, 'utf8').digest('hex');
    const services = { contracts, hash, timestamp: () => '2026-12-01T10:00:00.000Z' };
    const doc = await projectFixture(services), project = new ProjectStore(new MemoryProjectBackend(), services);
    await project.create('project:binding', 'Synthetic export binding', doc);
    const run = await projectRunFixture(services, doc);
    const provenance = { origin: 'synthetic_fixture', extraction: 'direct_record', review: 'unreviewed',
      phaseMatch: 'unresolved', sources: [], methodId: 'method:export-fixture', methodVersion: '1',
      inputIds: [], limitations: ['Synthetic export fixture.'] };
    const backend = new MemoryArtifactBackend(), allowed = new Set();
    const artifacts = new ArtifactStore({ projectId: 'project:binding', backend, validators: contracts,
      authorizeSelection: metadata => allowed.has(metadata.summary.id), id: () => 'artifact:binding' });
    const native = artifacts.openRun({ runId: run.runId, source: doc.source, provenance });
    const rows = [{ id: 'row:one', note: '=SUM(1)', cost: '-35.0000000000000000000000001',
      condition: { value: 700, unit: 'K' }, unknown: { status: 'unknown', reasons: ['No specimen join'] } }];
    await native.outputTable({ name: 'bound-table', data: native.createCollection(rows) });
    run.artifacts = await native.finish('succeeded');
    for (const item of run.artifacts) allowed.add(item.id);
    run.manifest.artifacts = run.artifacts.map(({ id, hash, bytes, status }) => ({ id, hash, bytes, status }));
    const finalized = await project.finalize('project:binding', 1, run);
    const retained = finalized.project.runs[0];
    const identity = { releaseId: 'fixture:export', sourceCommit: 'e'.repeat(40), sdkVersion: 'fixture-sdk', runtimeVersion: 'fixture-runtime' };
    const hooks = { store: artifacts, run: retained, identity, hash };
    const request = { kind: 'artifact', runId: retained.runId, artifactId: retained.artifacts[0].id, format: 'csv',
      columns: [{ field: 'note', label: '=Note', kind: 'text' }, { field: 'cost', label: 'Cost', kind: 'decimal' },
        { field: 'condition', label: 'Condition', kind: 'json' }, { field: 'unknown', label: 'Unknown', kind: 'json' }] };
    const csv = (await prepareResultExport(request, hooks)).value;
    assert.ok(csv.text.includes('"\t=SUM(1)"'));
    assert.ok(csv.text.includes('"-35.0000000000000000000000001"'));
    assert.equal(csv.presentation.neutralizedHeaders, 1);
    const raw = (await prepareResultExport({ kind: 'run', runId: retained.runId, format: 'json' }, hooks)).value;
    assert.deepEqual(JSON.parse(raw.text).artifacts[0].value, rows);
    assert.equal(JSON.parse(raw.text).run.originalRunHash, retained.hash);
    const portable = await project.export('project:binding');
    const imported = await new ProjectStore(new MemoryProjectBackend(), services).import(portable, 'project:binding-copy');
    assert.deepEqual(imported.project.runs, finalized.project.runs);
    assert.deepEqual(imported.project.revisions, finalized.project.revisions);
    assert.equal(imported.unsaved, true);
    assert.equal(JSON.parse(raw.text).replay.selfContained, false);
    allowed.clear();
    await assert.rejects(() => prepareResultExport(request, { ...hooks, run: imported.project.runs[0] }),
      error => error.code === 'HANDLE_INVALID');
  });
}
