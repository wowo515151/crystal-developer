import type { InputSnapshot, JsonRecord, SourceSnapshot } from '../../packages/contracts/generated/dtos.js';
import { MemoryProjectBackend, ProjectStore, ProjectError, type ProjectDocument, type ProjectServices, type ProjectBackend } from '../../packages/projects/src/store.ts';

function assert(value: unknown, message: string): asserts value { if (!value) throw new Error(message); }
async function rejected(work: () => Promise<unknown>, code: ProjectError['code']): Promise<void> { let failure: unknown; try { await work(); } catch (error) { failure = error; } assert(failure instanceof ProjectError && failure.code === code, 'Expected project error ' + code); }
export async function projectFixture(services: ProjectServices): Promise<ProjectDocument> {
  const text = 'const decimal = "123.00000000000000000001";\n';
  const source: SourceSnapshot = { documentId: 'document:project-fixture', revision: 7, source: text, hash: await services.hash(text) };
  const inputs: JsonRecord = { z: '123.00000000000000000001', a: { status: 'unknown', reasons: ['No measured fixture evidence'] } };
  const input: InputSnapshot = { revision: 3, schemaId: 'inputs:project-fixture', schemaVersion: '1', schemaHash: 'a'.repeat(64), inputs, hash: await services.hash(JSON.stringify(inputs)) };
  return { source, input, packs: [{ id: 'fixture:synthetic', version: 'v1-' + 'b'.repeat(64), manifestSHA256: 'b'.repeat(64) }], priceOverrides: { currency: 'CAD', priceDate: '2026-11-30', amount: '0.00000000000000000001', origin: 'user_input' }, authoredRecords: [], preferences: { editor: 'plain' } };
}
export async function runProjectCases(services: ProjectServices, record: (name: string) => void): Promise<void> {
  const backend = new MemoryProjectBackend(), store = new ProjectStore(backend, services), fixture = await projectFixture(services);
  const original = JSON.stringify(fixture), created = await store.create('project:fixture', 'Exact snapshot fixture', fixture);
  assert(created.unsaved && created.project.revision === 1 && JSON.stringify(fixture) === original, 'Memory state and caller preservation'); record('memory project preserves exact source, key order, decimal strings and unknown values');
  fixture.preferences.editor = 'changed'; assert(created.project.revisions[0].document.preferences.editor === 'plain', 'Caller aliases escaped'); record('project snapshot detached from later caller edits');
  const portable = await store.export('project:fixture'), restored = new ProjectStore(new MemoryProjectBackend(), services);
  const imported = await restored.import(portable, 'project:import'); assert(JSON.stringify(imported.project.revisions[0].document) === original, 'Portable snapshot changed'); record('portable export/import preserves exact immutable input hash and scientific flags');
  await rejected(() => store.save('project:fixture', 0, fixture), 'REVISION_CONFLICT'); assert((await store.open('project:fixture')).project.revision === 1, 'Conflict changed project'); record('stale expected revision cannot overwrite project');
  const second = new ProjectStore(backend, services);
  const concurrent = await Promise.allSettled([store.save('project:fixture', 1, fixture), second.save('project:fixture', 1, fixture)]);
  assert(concurrent.filter(row => row.status === 'fulfilled').length === 1 && (await store.open('project:fixture')).project.revision === 2, 'Concurrent compare-and-swap lost update'); record('two controllers serialize writes through atomic revision compare-and-swap');
  const doc = (await store.open('project:fixture')).project.revisions[0].document;
  const run = { runId: 'run:project-fixture', projectRevision: 1, source: doc.source, input: doc.input, packs: doc.packs, state: 'succeeded' as const, manifest: { releaseId: 'fixture-only', compilerVersion: 'fixture', sourceHash: doc.source.hash, inputHash: doc.input.hash } as JsonRecord, artifacts: [] };
  const finished = await store.finalize('project:fixture', 2, run); assert(finished.project.runs.length === 1 && finished.project.revision === 3, 'Run transaction missing'); record('run finalization atomically appends an immutable run bound to its original revision');
  const repeated = await store.finalize('project:fixture', 3, run); assert(repeated.project.revision === 3, 'Idempotent run appended twice');
  await rejected(() => store.finalize('project:fixture', 3, { ...run, state: 'failed' }), 'REVISION_CONFLICT'); record('same run is idempotent and differing run payload cannot replace it');
  await rejected(() => store.finalize('project:fixture', 3, { ...run, runId: 'run:bad-source', source: { ...run.source, source: 'altered' } }), 'DATA_CORRUPT'); record('run source cannot differ from its captured project revision');
  const bad = JSON.parse(portable); bad.revisions[0].document.source.source += 'tampered'; await rejected(() => restored.import(JSON.stringify(bad), 'project:tampered'), 'DATA_CORRUPT'); record('portable source corruption is rejected without altering prior records');
  const before = await backend.get('project:fixture');
  const quota: ProjectBackend = { durability: 'indexeddb', get: id => backend.get(id), compareAndSwap: async () => { throw new Error('QuotaExceededError'); } };
  const limited = new ProjectStore(quota, services), fallback = await limited.save('project:fixture', 3, fixture);
  assert(fallback.unsaved && fallback.durability === 'memory' && Boolean(fallback.warning) && await backend.get('project:fixture') === before, 'Storage failure altered durable project');
  assert(JSON.parse(await limited.export('project:fixture')).revision === 4, 'Unsaved work not exportable'); record('quota failure retains existing stored project and offers explicitly unsaved portable work');
  const future = JSON.parse(portable); future.schema = 2; await rejected(() => restored.import(JSON.stringify(future), 'project:future'), 'VALIDATION_FAILED'); record('unknown project format is rejected without migration deletion');
  await rejected(() => store.create('project:nonfinite', 'Invalid', { ...fixture, priceOverrides: { amount: Infinity } }), 'VALIDATION_FAILED'); record('nonfinite imported or authored values cannot enter project snapshots');
}
