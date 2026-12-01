import { WorkbenchProjectSession } from '../../apps/headless/src/project-session.ts';
import { MemoryProjectBackend, ProjectStore, ProjectError, type ProjectServices, type ProjectDocument } from '../../packages/projects/src/store.ts';
import type { ControlledRunResult } from '../../packages/runner/src/run-controller.ts';
import { projectFixture, projectRunFixture } from './cases.ts';
import { createProjectRunManifest } from '../../apps/headless/src/project-manifest.ts';
function assert(value: unknown, message: string): asserts value { if (!value) throw new Error(message); }
export async function runProjectSessionCases(services: ProjectServices, record: (name: string) => void): Promise<void> {
  const original = await projectFixture(services), store = new ProjectStore(new MemoryProjectBackend(), services);
  const session = await WorkbenchProjectSession.open(store, 'project:session', 'Native adapter fixture', original);
  const edited = JSON.parse(JSON.stringify(original)) as ProjectDocument;
  edited.source.source += '// edited after run capture\n'; edited.source.revision++; edited.source.hash = await services.hash(edited.source.source);
  await Promise.all([session.capture('run:session', original), session.save(edited)]);
  const fixture = await projectRunFixture(services, original), manifest = fixture.manifest;
  manifest.runId = 'run:session'; manifest.state = 'failed'; manifest.emittedHash = null; manifest.versions.compiler = null; manifest.versions.runtime = null;
  const result: ControlledRunResult = { run: { runId: 'run:session', mode: 'headless', source: original.source, input: original.input, seed: 1, budget: manifest.budget }, state: 'failed', events: [], diagnostics: [], artifacts: [], failure: { code: 'COMPILE_FAILED', message: 'Intentional adapter fixture; no compiler ran', phase: 'compiling' }, cleanup: { compilerDisposed: null, runtimeSettled: null, finalizerSettled: null, nativeDrained: true } };
  const observed = await createProjectRunManifest({ result, identity: { releaseId: 'synthetic-manifest-adapter-fixture', sourceCommit: 'f'.repeat(40), sdkVersion: 'fixture-only', runtimeVersion: 'fixture-not-executed' }, packs: original.packs,
    nativeData: { scenarios: [{ ref: { id: 'scenario:fixture' }, inputPath: ['a'], normalizedHash: 'd'.repeat(64) }], algorithms: [], scientificExecution: 'not-established; native metadata adapter fixture' }, hash: services.hash });
  assert(observed.versions.compiler === null && observed.versions.runtime === null && observed.emittedHash === null && observed.scenarios[0].inputHash === await services.hash(JSON.stringify(original.input.inputs.a)) && observed.sourceHash === original.source.hash, 'Manifest invented execution or changed captured scenario serialization'); record('manifest adapter binds actual captured inputs and records absent compiler/runtime/emission explicitly');
  const oldRelease = manifest.releaseId, finalizing = session.finalize(result, manifest); manifest.releaseId = 'changed-after-admission';
  const finalized = await finalizing;
  assert(finalized.project.runs[0].projectRevision === 1 && finalized.project.runs[0].source.hash === original.source.hash, 'Run source drifted to a subsequent edit');
  assert(finalized.project.revisions[finalized.project.revisions.length - 1].document.source.hash === edited.source.hash, 'Run finalization discarded newer edit'); record('queued run capture retains its own revision while later edits survive finalization');
  assert(finalized.project.runs[0].manifest.releaseId === oldRelease, 'Caller mutation changed captured manifest'); record('native finalization snapshots manifest before asynchronous storage');
  const duplicate = await Promise.allSettled([session.capture('run:duplicate', edited), session.capture('run:duplicate', edited)]);
  assert(duplicate.filter(row => row.status === 'fulfilled').length === 1 && duplicate.some(row => row.status === 'rejected' && row.reason instanceof ProjectError && row.reason.code === 'REVISION_CONFLICT'), 'Duplicate pending run snapshot admitted'); record('concurrent duplicate run captures cannot replace the first snapshot');
  const beforeDiscard = session.state.project.revision;
  await session.discardCapture('run:duplicate'); await session.capture('run:duplicate', edited); await session.discardCapture('run:duplicate');
  assert(session.state.project.revision === beforeDiscard && session.state.project.runs.length === 1, 'Discarding a pre-submit capture changed stored history'); record('discarded pre-submit captures release pending identity without altering saved revisions or fabricating runs');
  let reads = 0; const hostile = { ...edited }; Object.defineProperty(hostile, 'preferences', { enumerable: true, get() { reads++; return {}; } });
  let denied = false; try { await session.save(hostile); } catch { denied = true; }
  assert(denied && reads === 0, 'Project adapter executed a caller accessor'); record('native project adapter rejects accessors before cloning or queued mutation');
}
