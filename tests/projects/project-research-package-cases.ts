import type { ArtifactSummary } from '../../packages/contracts/generated/dtos.js';
import { canonical } from '../../packages/imports/src/json.ts';
import { MemoryProjectBackend, ProjectError, ProjectStore, type ProjectBackend, type ProjectRun, type ProjectServices } from '../../packages/projects/src/store.ts';
import { ResearchPackageError, sealResearchPackage, type ResearchDependencyDraft, type ResearchEntryDraft, type ResearchPackageDraft } from '../../packages/projects/src/research-package.ts';
import { createProjectResearchPackage, restoreProjectResearchPackageInert,
  type RetainedRunCapture } from '../../apps/headless/src/project-research-package.ts';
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
  const provenance: ArtifactSummary['provenance'] = { origin: 'synthetic_fixture', extraction: 'derived', review: 'validated_schema', phaseMatch: 'unresolved',
    sources: [], methodId: 'fixture:package', methodVersion: '1', inputIds: [], limitations: ['Synthetic inert retained-payload fixture.'] };
  const artifactValue = { payload: 'retained elsewhere' };
  const artifactPayload = { format: 'json' as const, kind: 'json' as const, value: artifactValue, rowType: 'generic' as const,
    source: document.source, provenance };
  const artifactHash = await services.hash(canonical(artifactPayload));
  const artifact: ArtifactSummary = { id: 'artifact:package-fixture', runId, kind: 'json', name: 'sample.json', status: 'complete',
    hash: artifactHash, bytes: new TextEncoder().encode(canonical(artifactValue)).length, mediaType: 'application/json', provenance };
  const oversizedValue = { payload: 'x'.repeat(530 * 1024) };
  const oversizedPayload = { format: 'json' as const, kind: 'json' as const, value: oversizedValue, rowType: 'generic' as const,
    source: document.source, provenance };
  const oversizedArtifact: ArtifactSummary = { id: 'artifact:package-oversized', runId, kind: 'json', name: 'large.json', status: 'complete',
    hash: await services.hash(canonical(oversizedPayload)), bytes: new TextEncoder().encode(canonical(oversizedValue)).length,
    mediaType: 'application/json', provenance };
  const budget = { sourceBytes: 262144, inputBytes: 2097152, rpcBytes: 1048576, guestHeapBytes: 1048576, guestStackBytes: 65536,
    pendingCalls: 1, logEvents: 10, logBytes: 1024, wallTimeMs: 1000, compileTimeMs: 1000, artifactBytes: 1048576, nativeWorkers: 1 };
  const run: Omit<ProjectRun, 'hash'> = { runId, projectRevision: 1, source: document.source, input: document.input,
    packs: document.packs, state: 'succeeded', emittedJavaScript, artifacts: [artifact, oversizedArtifact],
    manifest: { schema: 1, runId, state: 'succeeded', releaseId: 'fixture-release', sourceHash: document.source.hash,
      inputHash: document.input.hash, emittedHash: await services.hash(emittedJavaScript),
      versions: { sdk: 'fixture-sdk', compiler: 'fixture-compiler', runtime: 'fixture-runtime', algorithms: [] },
      seed: 1, budget, packs: document.packs, models: [{ id: 'model:fixture', version: 'v1', sha256: 'c'.repeat(64) }],
      scenarios: [{ id: 'scenario:baseline', inputPath: ['costScenarios', 'baseline'],
        inputHash: await services.hash(JSON.stringify(baseline)), normalizedHash: null }],
      coverage: { fixture: 'synthetic', scientificQualification: 'not-assessed' }, diagnostics: [],
      artifacts: [artifact, oversizedArtifact].map(item => ({ id: item.id, hash: item.hash, bytes: item.bytes, status: item.status })) } };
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

  const retainedCapture = async (capturedRun: Readonly<ProjectRun>): Promise<RetainedRunCapture> => {
    assert(Object.isFrozen(capturedRun) && Object.isFrozen(capturedRun.source) && Object.isFrozen(capturedRun.artifacts),
      'Evidence callback did not receive the exact deeply frozen project snapshot run');
    const capturedSource = capturedRun.source.source, capturedSummary = capturedRun.artifacts[0];
    await Promise.resolve();
    assert(capturedRun.source.source === capturedSource && capturedRun.artifacts[0] === capturedSummary,
      'Frozen project snapshot changed across an asynchronous capture boundary');
    return { runId: capturedRun.runId,
      events: { status: 'retained', value: { scope: 'retained-live-session-ring', history: 'Earlier events may be absent.', pages: [
        { runId: capturedRun.runId, gap: true, truncated: true, events: [{ runId: capturedRun.runId, sequence: 1, type: 'gap',
          timestamp: '2026-12-01T00:00:00.000Z', payload: { reason: 'fixture-history-gap', droppedCount: 2 } }] }
      ] } },
      artifacts: capturedRun.artifacts.map(summary => {
        const payload = summary.id === artifact.id ? artifactPayload : oversizedPayload;
        return { artifactId: summary.id, status: 'retained', summary, source: capturedRun.source,
          format: payload.format, kind: payload.kind, rowType: payload.rowType, provenance: payload.provenance,
          value: payload.value, durability: 'memory' } as const;
      }) };
  };
  const captureDeclarations = { packageId: 'research:captured-fixture', createdAt: declarations.createdAt,
    producer: { id: 'crystal:workbench', version: 'fixture' }, dependencyInventory: 'unknown' as const };
  const capturedPackage = await createProjectResearchPackage(sourceStore, 'project:package-source', captureDeclarations, hash, retainedCapture);
  const capturedEntry = (id: string) => capturedPackage.manifest.entries.find(item => item.id === id)!;
  const retainedArtifactEntry = capturedEntry('entry:artifact-data:0'), boundedArtifactEntry = capturedEntry('entry:artifact-data:1');
  assert(retainedArtifactEntry.availability === 'included' && typeof retainedArtifactEntry.data === 'string',
    'Verified retained artifact payload was not included');
  const retainedEnvelope = JSON.parse(retainedArtifactEntry.data as string);
  assert(retainedEnvelope.summary.hash === artifact.hash && retainedEnvelope.summary.bytes === artifact.bytes
    && retainedEnvelope.source.hash === document.source.hash && retainedEnvelope.value.payload === artifactValue.payload
    && retainedEnvelope.format === 'json' && retainedEnvelope.kind === 'json' && retainedEnvelope.rowType === 'generic'
    && retainedEnvelope.provenance.methodId === provenance.methodId && retainedEnvelope.durability === 'memory',
    'Artifact envelope lost the saved summary, exact source, format/kind/row type/provenance/value, or backend durability');
  assert(boundedArtifactEntry.availability === 'unavailable' && boundedArtifactEntry.unavailableReason === 'not-retained',
    'Oversized retained artifact was included or not explicitly bounded');
  const capturedEventsEntry = capturedEntry('entry:events');
  assert(capturedEventsEntry.availability === 'included' && typeof capturedEventsEntry.data === 'string', 'Retained event page was omitted');
  const eventRows = JSON.parse(capturedEventsEntry.data as string);
  assert(eventRows[0].events.scope === 'retained-live-session-ring' && eventRows[0].events.pages[0].gap === true
    && eventRows[0].events.pages[0].truncated === true, 'Event scope or historical gap metadata was not preserved');
  assert(capturedPackage.manifest.completeness.reasons.includes('NATIVE_EVENT_HISTORY_PARTIAL_SCOPE')
    && capturedPackage.manifest.completeness.reasons.includes('NATIVE_EVENT_HISTORY_GAP')
    && capturedPackage.manifest.completeness.reasons.includes('ARTIFACT_CAPTURE_BUDGET_EXCEEDED'),
    'Bounded event/artifact omissions or historical gaps were not explicit');
  const eventBudgetCapture = async (capturedRun: Readonly<ProjectRun>): Promise<RetainedRunCapture> => ({
    ...await retainedCapture(capturedRun), events: { status: 'unavailable', reason: 'capture-budget' }
  });
  const eventBudgetPackage = await createProjectResearchPackage(sourceStore, 'project:package-source',
    { ...captureDeclarations, packageId: 'research:event-budget-fixture' }, hash, eventBudgetCapture);
  const eventBudgetEntry = eventBudgetPackage.manifest.entries.find(item => item.id === 'entry:events')!;
  const eventBudgetRows = JSON.parse(String(eventBudgetEntry.data));
  assert(eventBudgetEntry.availability === 'included' && eventBudgetRows[0].reason === 'not-retained'
    && eventBudgetPackage.manifest.completeness.reasons.includes('EVENT_CAPTURE_BUDGET_EXCEEDED'),
    'Session event-budget omission was not distinguished from absent history');
  const malformedReasonCapture = async (capturedRun: Readonly<ProjectRun>) => ({
    ...await retainedCapture(capturedRun), events: { status: 'unavailable', reason: ['capture-budget'] }
  }) as unknown as RetainedRunCapture;
  const malformedReasonPackage = await createProjectResearchPackage(sourceStore, 'project:package-source',
    { ...captureDeclarations, packageId: 'research:invalid-event-reason' }, hash, malformedReasonCapture);
  const malformedEvents = malformedReasonPackage.manifest.entries.find(item => item.id === 'entry:events')!;
  assert(typeof malformedEvents.data === 'string' && JSON.parse(malformedEvents.data)[0].reason === 'not-accessible'
    && !malformedReasonPackage.manifest.completeness.reasons.includes('EVENT_CAPTURE_BUDGET_EXCEEDED'),
    'Array capture reason was coerced into an accepted reason');
  const coverageEntry = capturedEntry('entry:retained-evidence-coverage');
  assert(coverageEntry.availability === 'included' && typeof coverageEntry.data === 'string'
    && JSON.parse(coverageEntry.data as string).artifactBudgetBytes === 524288, 'Capture budget coverage record was absent');
  record('bounded retained artifact payload and live event pages preserve their distinct hash/value-byte scopes, durability and gap metadata');

  const badHashCapture = async (capturedRun: Readonly<ProjectRun>): Promise<RetainedRunCapture> => {
    const good = await retainedCapture(capturedRun);
    const alteredValue = { payload: artifactValue.payload.slice(0, -1) + 'X' };
    assert(new TextEncoder().encode(canonical(alteredValue)).length === artifact.bytes, 'Hash-mismatch fixture changed value-byte count');
    return { ...good, artifacts: good.artifacts.map(item => item.artifactId === artifact.id && item.status === 'retained'
      ? { ...item, value: alteredValue } : item) };
  };
  const rejectedCapture = await createProjectResearchPackage(sourceStore, 'project:package-source',
    { ...captureDeclarations, packageId: 'research:bad-capture-fixture' }, hash, badHashCapture);
  const rejectedArtifact = rejectedCapture.manifest.entries.find(item => item.id === 'entry:artifact-data:0');
  assert(rejectedArtifact?.availability === 'unavailable' && rejectedArtifact.unavailableReason === 'not-accessible'
    && !Object.hasOwn(rejectedArtifact, 'data'), 'Artifact with a mismatched full-payload hash was included');
  record('same-size artifact value mutation with the saved summary unchanged fails whole-payload hash verification and is excluded');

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
