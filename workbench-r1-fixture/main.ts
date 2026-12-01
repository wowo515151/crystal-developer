import { createWorkbenchSession, type WorkbenchSession, type WorkbenchSnapshot } from '../apps/headless/src/workbench-session.ts';
import type { WorkbenchBuildIdentity } from '../apps/headless/src/project-manifest.ts';
import reference from '../tests/contracts/r1-reference.ts?raw';
declare const __R1_FIXTURE_IDENTITY__: WorkbenchBuildIdentity;
const mode = new URL(location.href).searchParams.get('mode') as WorkbenchSnapshot['mode'];
if (!['monaco', 'standalone', 'headless'].includes(mode)) throw new Error('Explicit fixture mode required');
const hash = async (text: string) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)))].map(n => n.toString(16).padStart(2, '0')).join('');
function assert(value: unknown, message: string): asserts value { if (!value) throw new Error(message); }
let session: WorkbenchSession | undefined, portable: string;
const projectId = 'project:workbench-' + mode;
async function create(action: 'create' | 'open' | 'import', id = projectId, text?: string): Promise<WorkbenchSession> {
  const next = await createWorkbenchSession({ mode, profile: 'r1', r1: { baseURL: new URL('/crystal-developer/', location.href).href,
    identity: __R1_FIXTURE_IDENTITY__, allowLoopbackTestOrigin: true, project: { action, id, portable: text, title: 'Hosted native R1 integration' } } });
  if (mode !== 'headless') await next.bindEditor(document.getElementById('editor')!);
  return next;
}
const probe = {
  async execute() {
    session = await create('create'); session.setSource(reference); await session.run();
    const result = session.latestResult; assert(result?.state === 'succeeded', JSON.stringify(session.snapshot.diagnostics));
    assert(result.compilation?.compilerVersion === '5.9.3', 'Actual compiler version mismatch');
    assert(result.runtime?.stats.vmCreated === true, 'Actual guest VM was not created');
    assert(session.snapshot.project?.durability === 'indexeddb' && !session.snapshot.project.unsaved, 'Actual Dexie project was not saved');
    portable = await session.exportProject(); const saved = JSON.parse(portable), run = saved.runs[0];
    assert(saved.runs.length === 1 && run.runId === result.run.runId, 'Immutable actual run was not finalized');
    assert(run.manifest.emittedHash === await hash(run.emittedJavaScript), 'Actual persisted emission hash mismatch');
    assert(run.input.hash === await hash(JSON.stringify(run.input.inputs)), 'Captured ordered input hash mismatch');
    assert(run.manifest.scenarios.length > 0 && run.manifest.scenarios[0].inputHash !== undefined && run.manifest.scenarios[0].normalizedHash !== null, 'Native scenario metadata absent');
    const artifact = session.snapshot.artifacts.find(item => item.name === 'study-summary'); assert(artifact, 'Reference summary artifact missing');
    const read = await session.readArtifact(artifact.id); assert(read.source.hash === result.run.source.hash, 'Artifact source mismatch');
    const observation = { state: result.state, compilerVersion: result.compilation.compilerVersion, vmCreated: true, sourceHash: result.run.source.hash,
      inputHash: result.run.input.hash, emittedHash: run.manifest.emittedHash, projectRevision: saved.revision, runHash: run.hash,
      artifactId: artifact.id, artifactHash: artifact.hash, viewKinds: session.snapshot.views.map(view => view.kind).sort(), portableBytes: new TextEncoder().encode(portable).length };
    await session.dispose(); session = undefined; return observation;
  },
  async reopen() {
    session = await create('open'); assert(session.snapshot.artifacts.length > 0, 'Authorized same-project artifact metadata was not restored');
    const summary = session.snapshot.artifacts.find(item => item.name === 'study-summary')!;
    const restored = await session.readArtifact(summary.id); assert(restored.summary.hash === summary.hash, 'Restored artifact integrity changed');
    const exported = JSON.parse(await session.exportProject()); assert(exported.runs.length === 1, 'Opening a project mutated run history');
    await session.dispose(); session = undefined;
    return { artifactId: restored.summary.id, artifactHash: restored.summary.hash, sourceHash: restored.source.hash, runHash: exported.runs[0].hash };
  },
  async importedInert() {
    session = await create('import', projectId + '-import', portable);
    assert(session.snapshot.artifacts.length === 0 && session.latestResult === undefined, 'Import activated stored artifact or runtime authority');
    const oldId = JSON.parse(portable).runs[0].artifacts[0].id; let denied = false;
    try { await session.readArtifact(oldId); } catch { denied = true; } assert(denied, 'Portable artifact ID acquired native selection authority');
    const count = JSON.parse(await session.exportProject()).runs.length; assert(count === 1, 'Import executed a guest run');
    await session.dispose(); session = undefined; return { priorArtifactDenied: true, priorRunsRetained: count, executed: false };
  },
  async captureStopAndRecover() {
    session = await create('create', projectId + '-cancel'); const current = session;
    const source = 'import type {StudyContext} from "@crystal/sdk";\nexport default async function main(ctx:StudyContext):Promise<void>{await ctx.output.json({name:"fresh",value:{ok:true}});}\n';
    current.setSource(source); const original = IDBObjectStore.prototype.put; let stop: Promise<void> | undefined, captured = false;
    try {
      IDBObjectStore.prototype.put = function(...args: Parameters<IDBObjectStore['put']>): IDBRequest<IDBValidKey> {
        const request = original.apply(this, args);
        if (!captured && this.name === 'projects' && this.transaction.db.name === 'crystal-user-projects-v1') { captured = true; queueMicrotask(() => { stop = current.stop(); }); }
        return request;
      };
      await current.run(); await stop;
    } finally { IDBObjectStore.prototype.put = original; }
    assert(Boolean(captured && current.latestResult === undefined && current.snapshot.state === 'cancelled'), 'Stop during actual capture save did not cancel before submission');
    assert(JSON.parse(await current.exportProject()).runs.length === 0, 'Preparation cancellation invented an executed run');
    await current.run(); assert(current.latestResult?.state === 'succeeded', 'Fresh run after capture cancellation failed');
    const saved = JSON.parse(await current.exportProject()); assert(saved.runs.length === 1, 'Fresh recovered run was not persisted');
    await current.dispose(); session = undefined; return { captureWriteObserved: captured, preSubmissionCancelled: true, freshState: saved.runs[0].state, runHash: saved.runs[0].hash };
  },
  async disposeActiveAndReopen() {
    session = await create('create', projectId + '-dispose'); const current = session;
    current.setSource('import type {StudyContext} from "@crystal/sdk";\nexport default async function main(ctx:StudyContext):Promise<void>{while(true){}}\n');
    let disposed: Promise<void> | undefined;
    const unsubscribe = current.subscribe(snapshot => { if (snapshot.state === 'running' && !disposed) disposed = current.dispose(); });
    await current.run({ budget: { wallTimeMs: 3000 } }); await disposed; unsubscribe(); assert(disposed, 'Active runtime dispose phase was not observed');
    session = await create('open', projectId + '-dispose'); const saved = JSON.parse(await session.exportProject());
    assert(saved.runs.length === 1 && saved.runs[0].state === 'cancelled', 'Dispose closed project storage before actual cancellation finalization');
    await session.dispose(); session = undefined; return { actualRunningObserved: true, terminalState: saved.runs[0].state, runHash: saved.runs[0].hash };
  },
  async close() { await session?.dispose(); session = undefined; }
};
declare global { interface Window { workbenchR1Probe: typeof probe } }
window.workbenchR1Probe = probe;
