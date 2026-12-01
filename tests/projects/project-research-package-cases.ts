import type { ArtifactSummary } from '../../packages/contracts/generated/dtos.js';
import { MemoryProjectBackend, ProjectError, ProjectStore, type ProjectBackend, type ProjectRun, type ProjectServices } from '../../packages/projects/src/store.ts';
import { ResearchPackageError, sealResearchPackage, type ResearchDependencyDraft, type ResearchEntryDraft, type ResearchPackageDraft } from '../../packages/projects/src/research-package.ts';
import { createProjectResearchPackage, restoreProjectResearchPackageInert } from '../../apps/headless/src/project-research-package.ts';
import { projectFixture } from './cases.ts';

function assert(value: unknown, message: string): asserts value { if (!value) throw new Error(message); }
async function notFound(work: () => Promise<unknown>): Promise<void> {
  let error: unknown; try { await work(); } catch (caught) { error = caught; }
  assert(error instanceof ProjectError && error.code === 'NOT_FOUND', 'Expected absent imported project');
}

export async function runProjectResearchPackageCases(services: ProjectServices, record: (name: string) => void): Promise<void> {
  const hash = (text: string) => services.hash(text);
  const document = await projectFixture(services), baseline = { amount: '123.00000000000000000001', status: 'unknown' as const };
  document.input = { ...document.input, inputs: { costScenarios: { baseline } } };
  document.input.hash = await services.hash(JSON.stringify(document.input.inputs));
  const sourceStore = new ProjectStore(new MemoryProjectBackend(), services);
  await sourceStore.create('project:package-source', 'Research package fixture', document);
  const runId = 'run:package-fixture', emittedJavaScript = '/* synthetic inert package fixture */\n';
  const artifactText = '{"payload":"retained elsewhere"}', artifactHash = await services.hash(artifactText);
  const artifact: ArtifactSummary = { id: 'artifact:package-fixture', runId, kind: 'json', name: 'sample.json', status: 'complete',
    hash: artifactHash, bytes: new TextEncoder().encode(artifactText).length, mediaType: 'application/json',
    provenance: { origin: 'synthetic_fixture', extraction: 'derived', review: 'validated_schema', phaseMatch: 'unresolved',
      sources: [], methodId: 'fixture:package', methodVersion: '1', inputIds: [], limitations: ['No payload body is persisted in ProjectStore.'] } };
  const budget = { sourceBytes: 262144, inputBytes: 2097152, rpcBytes: 1048576, guestHeapBytes: 1048576, guestStackBytes: 65536,
    pendingCalls: 1, logEvents: 10, logBytes: 1024, wallTimeMs: 1000, compileTimeMs: 1000, artifactBytes: 1024, nativeWorkers: 1 };
  const run: Omit<ProjectRun, 'hash'> = { runId, projectRevision: 1, source: document.source, input: document.input,
    packs: document.packs, state: 'succeeded', emittedJavaScript, artifacts: [artifact],
    manifest: { schema: 1, runId, state: 'succeeded', releaseId: 'fixture-release', sourceHash: document.source.hash,
      inputHash: document.input.hash, emittedHash: await services.hash(emittedJavaScript),
      versions: { sdk: 'fixture-sdk', compiler: 'fixture-compiler', runtime: 'fixture-runtime', algorithms: [] },
      seed: 1, budget, packs: document.packs, models: [{ id: 'model:fixture', version: 'v1', sha256: 'c'.repeat(64) }],
      scenarios: [{ id: 'scenario:baseline', inputPath: ['costScenarios', 'baseline'],
        inputHash: await services.hash(JSON.stringify(baseline)), normalizedHash: null }],
      coverage: { fixture: 'synthetic', scientificQualification: 'not-assessed' }, diagnostics: [],
      artifacts: [{ id: artifact.id, hash: artifact.hash, bytes: artifact.bytes, status: artifact.status }] } };
  await sourceStore.finalize('project:package-source', 1, run);
  const nativeText = await sourceStore.export('project:package-source'), native = JSON.parse(nativeText);
  const declarations = {
    packageId: 'research:project-fixture', createdAt: '2026-12-01T00:00:00.000Z',
    producer: { id: 'crystal:workbench', version: 'fixture' },
    runtime: { id: 'runtime:declared-fixture', version: 'fixture', sha256: 'd'.repeat(64) }
  };
  let packageHashStarted!: () => void, releasePackageHash!: () => void;
  const packageHashStartedPromise = new Promise<void>(resolve => { packageHashStarted = resolve; });
  const packageHashWait = new Promise<void>(resolve => { releasePackageHash = resolve; });
  const gatedPackageHash = async (text: string) => { packageHashStarted(); await packageHashWait; return hash(text); };
  const sealing = createProjectResearchPackage(sourceStore, 'project:package-source', declarations, gatedPackageHash);
  await packageHashStartedPromise;
  declarations.packageId = 'research:mutated'; declarations.producer.version = 'mutated'; declarations.runtime.version = 'mutated';
  releasePackageHash();
  const sealed = await sealing;
  assert(sealed.manifest.packageId === 'research:project-fixture' && sealed.manifest.producer.version === 'fixture',
    'Package declarations changed while asynchronous sealing was underway');
  const entries = sealed.manifest.entries, entry = (id: string) => entries.find(item => item.id === id)!;
  assert(entry('entry:native-project').data === nativeText, 'Native project JSON text changed inside package');
  assert(entry('entry:source-snapshot').data === JSON.stringify(native.revisions.at(-1).document.source), 'Source JSON key order/snapshot changed');
  assert(entry('entry:input-snapshot').data === JSON.stringify(native.revisions.at(-1).document.input), 'Input JSON key order/snapshot changed');
  assert(entry('entry:events').availability === 'unavailable' && entry('entry:events').unavailableReason === 'not-retained', 'Missing events were implied present');
  assert(entries.some(item => item.kind === 'artifact-data' && item.availability === 'unavailable'), 'Artifact payload absence was not represented');
  assert(sealed.manifest.completeness.state === 'incomplete' && sealed.manifest.completeness.dependencyInventory === 'unknown', 'Unknown inventory was promoted');
  assert(sealed.manifest.replayCompatibility.state === 'requires-dependencies' && sealed.manifest.replayCompatibility.runtime === null,
    'Host runtime declaration was treated as replay approval');
  assert(sealed.manifest.replayCompatibility.blockers.includes('RUNTIME_NOT_PINNED')
    && sealed.manifest.replayCompatibility.blockers.includes('LICENSE_INVENTORY_MISSING'), 'Missing runtime/rights blockers were dropped');
  assert(sealed.manifest.completeness.reasons.includes('RIGHTS_NOT_ASSESSED'), 'Unresolved rights state was dropped');
  const packDependency = sealed.manifest.dependencies.find(item => item.kind === 'data' && item.id === document.packs[0].id);
  assert(packDependency?.availability === 'unavailable' && packDependency.unavailableReason === 'not-accessible', 'Pack payload absence was not explicit');
  const model = sealed.manifest.dependencies.find(item => item.kind === 'model' && item.id === 'model:fixture');
  assert(model?.availability === 'unavailable' && model.unavailableReason === 'not-accessible', 'Model body absence was not explicit');
  const referenceEvidence = String(entry('entry:dependency-declarations').data);
  assert(referenceEvidence.includes(document.packs[0].manifestSHA256) && referenceEvidence.includes('c'.repeat(64))
    && referenceEvidence.includes('runtime:declared-fixture') && referenceEvidence.includes('"version":"fixture"')
    && !referenceEvidence.includes('mutated'), 'Known hashes/runtime declaration were not retained as evidence');
  record('package preserves exact native JSON text, snapshots and all run hashes; missing events/artifact/model/rights/runtime stay explicit and incomplete');

  const targetBackend = new MemoryProjectBackend(); let writes = 0;
  const counted: ProjectBackend = { durability: 'indexeddb', get: id => targetBackend.get(id),
    compareAndSwap: async (id, expected, text) => { writes++; return targetBackend.compareAndSwap(id, expected, text); } };
  const target = new ProjectStore(counted, services), abort = new AbortController();
  const restoreOptions = { newProjectId: 'project:package-copy', packs: document.packs, input: document.input, signal: abort.signal };
  let restoreHashStarted!: () => void, releaseRestoreHash!: () => void;
  const restoreHashStartedPromise = new Promise<void>(resolve => { restoreHashStarted = resolve; });
  const restoreHashWait = new Promise<void>(resolve => { releaseRestoreHash = resolve; });
  const gatedRestoreHash = async (text: string) => { restoreHashStarted(); await restoreHashWait; return hash(text); };
  const restoring = restoreProjectResearchPackageInert(target, sealed.text, restoreOptions, gatedRestoreHash);
  await restoreHashStartedPromise;
  restoreOptions.newProjectId = 'project:retargeted'; restoreOptions.packs = []; restoreOptions.input = { ...document.input, schemaHash: 'e'.repeat(64) };
  releaseRestoreHash();
  const restored = await restoring;
  assert(restored.importedInert && restored.executed === false && restored.replayPerformed === false
    && restored.scientificQualification === 'not-assessed' && restored.state.project.id === 'project:package-copy'
    && Number(writes) === 1, 'Restore executed, retargeted, or was not single-commit inert import');
  assert(JSON.stringify(restored.state.project.revisions) === JSON.stringify(native.revisions)
    && JSON.stringify(restored.state.project.runs) === JSON.stringify(native.runs), 'Restore changed revision/run history or hashes');
  record('validated package restores exact project history through native store without executing source');

  const duplicateNativeText = nativeText.replace('"id":"project:package-source"', '"id":"project:package-source","id":"project:package-source"');
  assert(duplicateNativeText !== nativeText, 'Duplicate-key fixture did not match native project identity');
  const duplicateEntries: ResearchEntryDraft[] = sealed.manifest.entries.map(item => {
    const common = { id: item.id, kind: item.kind, path: item.path, required: item.required,
      ...(item.kind === 'dependency' ? { dependencyKind: item.dependencyKind! } : {}) };
    if (item.availability === 'included') return { ...common, availability: 'included',
      data: item.id === 'entry:native-project' ? duplicateNativeText : item.data! };
    if (item.availability === 'reference-only') return { ...common, availability: 'reference-only', reference: item.reference! };
    return { ...common, availability: 'unavailable', unavailableReason: item.unavailableReason! };
  });
  const duplicateDependencies: ResearchDependencyDraft[] = sealed.manifest.dependencies.map(item => {
    if (item.availability !== 'unavailable') throw new Error('Expected only unavailable fixture dependencies');
    return { kind: item.kind, id: item.id, version: item.version, availability: 'unavailable', unavailableReason: item.unavailableReason! };
  });
  const duplicateDraft: ResearchPackageDraft = { packageId: 'research:duplicate-native-json', createdAt: sealed.manifest.createdAt,
    producer: { ...sealed.manifest.producer },
    completeness: { requestedState: 'incomplete', dependencyInventory: 'unknown', reasons: [...sealed.manifest.completeness.reasons] },
    replayCompatibility: { state: 'requires-dependencies' }, entries: duplicateEntries, dependencies: duplicateDependencies };
  const resealedDuplicate = await sealResearchPackage(duplicateDraft, hash);
  let duplicateRejected = false;
  try { await restoreProjectResearchPackageInert(target, resealedDuplicate.text,
    { newProjectId: 'project:duplicate-key', packs: document.packs, input: document.input, signal: abort.signal }, hash); }
  catch (error) { duplicateRejected = error instanceof ResearchPackageError && error.code === 'VALIDATION_FAILED'; }
  assert(duplicateRejected && Number(writes) === 1, 'Resealed duplicate-key native JSON reached ProjectStore');
  await notFound(() => target.open('project:duplicate-key'));

  const tampered = JSON.parse(sealed.text); tampered.entries.find((item: { id: string }) => item.id === 'entry:native-project').data += ' ';
  const before = await targetBackend.get('project:package-copy'); let tamperRejected = false;
  try { await restoreProjectResearchPackageInert(target, JSON.stringify(tampered), { ...restoreOptions, newProjectId: 'project:tampered' }, hash); }
  catch (error) { tamperRejected = error instanceof ResearchPackageError; }
  assert(tamperRejected && Number(writes) === 1 && await targetBackend.get('project:package-copy') === before, 'Tampered package wrote or changed prior storage');
  await notFound(() => target.open('project:tampered'));
  const compatibleOptions = { newProjectId: 'project:blocked-pack', packs: document.packs, input: document.input, signal: abort.signal };
  let compatibilityRejected = false;
  try { await restoreProjectResearchPackageInert(target, sealed.text, { ...compatibleOptions, packs: [] }, hash); }
  catch (error) { compatibilityRejected = error instanceof Error && 'code' in error && error.code === 'DEPENDENCY_UNAVAILABLE'; }
  assert(compatibilityRejected && Number(writes) === 1, 'Pack mismatch reached storage commit');
  abort.abort(); let cancellationRejected = false;
  try { await restoreProjectResearchPackageInert(target, sealed.text, { ...compatibleOptions, newProjectId: 'project:blocked-abort' }, hash); }
  catch (error) { cancellationRejected = error instanceof Error && 'code' in error && error.code === 'CANCELLED'; }
  assert(cancellationRejected && Number(writes) === 1, 'Aborted package restore reached storage commit');
  record('tampered, dependency-incompatible, and pre-aborted restores reject without CAS or storage mutation');
}
