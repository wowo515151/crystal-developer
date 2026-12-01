import { createWorkbenchSession, type WorkbenchSession } from '../apps/headless/src/workbench-session.ts';
import { createBrowserR1Environment, type BrowserR1Environment } from '../apps/headless/src/r1-bootstrap.ts';
import { R1Imports, type R1ImportProjectHooks } from '../apps/headless/src/r1-imports.ts';
import type { WorkbenchBuildIdentity } from '../apps/headless/src/project-manifest.ts';
import { ProjectStore, type ProjectState } from '../packages/projects/src/store.ts';
import { DexieProjectBackend } from '../packages/projects/src/dexie.ts';
import { WorkbenchProjectSession } from '../apps/headless/src/project-session.ts';
import { createAutomation } from '../apps/headless/src/automation.ts';
import { catalogueSnapshot } from '../packages/data/src/catalogue.ts';
import type { HypothesisRef } from '../packages/imports/src/types.ts';
import type { JsonRecord } from '../packages/contracts/generated/dtos.js';
import { canonical } from '../packages/imports/src/json.ts';
import * as validators from '../packages/contracts/generated/validators.mjs';
import reference from '../tests/contracts/r1-reference.ts?raw';

declare const __IMPORT_FIXTURE_IDENTITY__: WorkbenchBuildIdentity;
function assert(value: unknown, check: string): asserts value { if (!value) { const error = new Error(); error.name = 'ImportFixtureAssertion'; Object.assign(error, { code: check }); throw error; } }
function errorCode(error: unknown): string { return error && typeof error === 'object' && 'code' in error && typeof error.code === 'string' ? error.code : 'UNCLASSIFIED'; }
const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
const projectId = 'project:scientific-imports', baseURL = new URL('/crystal-developer/', location.href).href;
let session: WorkbenchSession | undefined, environment: BrowserR1Environment | undefined, backend: DexieProjectBackend | undefined;
let store: ProjectStore, state: ProjectState, native: R1Imports, lifecycle: AbortController;
let projectSession: WorkbenchProjectSession;
let portable = '', structureText = '', experimentText = '', hypothesis: HypothesisRef, originalRunHash = '', sourceHash = '', inputHash = '';
let receiptId = '', receiptHash = '', failedCAS = 0;
let checkpoint = 'initializing';
let registration: { id: string; version: string; runId: string; routeArtifactId: string; scenarioRefId: string; evaluationArtifactId: string };
const retained = sessionStorage.getItem('scientific-import-fixture');
if (retained) { const prior = JSON.parse(retained); portable = prior.portable; structureText = prior.structureText; receiptId = prior.receiptId; receiptHash = prior.receiptHash; originalRunHash = prior.originalRunHash; sourceHash = prior.sourceHash; inputHash = prior.inputHash; }
const currentDocument = () => state.project.revisions.at(-1)!.document;
async function create(action: 'create' | 'open' | 'import', id = projectId, body?: string) {
  return createWorkbenchSession({ mode: 'headless', profile: 'r1', r1: { baseURL, identity: __IMPORT_FIXTURE_IDENTITY__, allowLoopbackTestOrigin: true, project: { action, id, portable: body, title: 'Native scientific imports fixture' } } });
}
async function connect(id = projectId) {
  lifecycle = new AbortController(); environment = await createBrowserR1Environment(baseURL, lifecycle.signal, { allowLoopbackTestOrigin: true });
  backend = new DexieProjectBackend(); store = new ProjectStore(backend, { hash: environment.services.hashText, timestamp: () => new Date().toISOString(), contracts: validators }); state = await store.open(id);
  projectSession = await WorkbenchProjectSession.open(store, id, state.project.title, currentDocument());
  const hooks: R1ImportProjectHooks = {
    state: () => projectSession.state,
    readArtifact: id => { assert(session, 'SESSION_PRESENT'); return session.readArtifact(id); },
    async appendAuthoredRecords(expected, additions) {
      try { const result = await projectSession.appendAuthoredRecords(expected, additions); state = result.state; return result; }
      catch (error) { state = projectSession.state; failedCAS++; throw error; }
    },
  };
  native = await R1Imports.open(environment, hooks, lifecycle.signal);
}
async function close() {
  lifecycle?.abort(); await native?.settled(); await session?.dispose(); session = undefined;
  environment?.close(); environment = undefined; await backend?.close(); backend = undefined;
}
async function rejected(work: () => Promise<unknown>, code: string) { let actual = ''; try { await work(); } catch (error) { actual = errorCode(error); } assert(actual === code, 'EXPECTED_' + code); }
const probe = {
  async execute() {
    checkpoint = 'actual-reference-worker';
    session = await create('create'); session.setSource(reference); await session.run();
    const result = session.latestResult; assert(result?.state === 'succeeded' && result.runtime?.stats.vmCreated && result.compilation?.compilerVersion === '5.9.3', 'ACTUAL_REFERENCE_EXECUTED');
    const saved = JSON.parse(await session.exportProject()), run = saved.runs[0]; originalRunHash = run.hash; sourceHash = run.source.hash; inputHash = run.input.hash;
    const route = session.snapshot.artifacts.find(item => item.kind === 'view' && item.name === 'selected-route.json'), evaluation = session.snapshot.artifacts.find(item => item.kind === 'view' && item.name === 'selected-cost.json');
    assert(route && evaluation && run.manifest.scenarios.length > 0, 'ACTUAL_ROUTE_EVALUATION_RETAINED');
    registration = { id: 'hypothesis:native-project', version: '1', runId: run.runId, routeArtifactId: route.id, evaluationArtifactId: evaluation.id, scenarioRefId: run.manifest.scenarios[0].id };
    checkpoint = 'native-adapter-open'; await connect();
    checkpoint = 'hypothesis-registration';
    const registered = await native.registerHypothesis(registration, state.project.revision); hypothesis = registered.hypothesis;
    assert(hypothesis.sourceHash === sourceHash && hypothesis.inputHash === inputHash, 'HYPOTHESIS_SNAPSHOT_BOUND');
    const revision = state.project.revision, authored = currentDocument().authoredRecords.length;
    await native.registerHypothesis(registration, revision); assert(state.project.revision === revision && currentDocument().authoredRecords.length === authored, 'DUPLICATE_REGISTRATION_CAS');
    await rejected(() => native.registerHypothesis(registration, revision - 1), 'REVISION_CONFLICT');
    checkpoint = 'actual-structure-selection'; const catalogue = await environment!.services.catalogues.open('jarvis-curated@1', { signal: lifecycle.signal }), snapshot = catalogueSnapshot(catalogue), structure = snapshot.tables.structures.values().next().value;
    assert(structure, 'ACTUAL_STRUCTURE_PRESENT'); structureText = '\n  ' + JSON.stringify({ schema: 1, kind: 'structure', id: structure.id, version: '1', record: clone(structure) }, null, 1) + '\n';
    // A genuine competing Dexie writer wins after the adapter captured its old revision.
    checkpoint = 'competing-writer-cas'; const competitorBackend = new DexieProjectBackend(), competitor = new ProjectStore(competitorBackend, store.services);
    try { const before = state; await competitor.save(projectId, revision, { ...currentDocument(), preferences: { ...currentDocument().preferences, competingWriter: true } }); await rejected(() => native.importScientificRecord(structureText, revision), 'REVISION_CONFLICT'); assert((await native.listImportedEvidence()).total === 0 && before.project.runs[0].hash === state.project.runs[0].hash, 'CAS_FAILURE_NO_PHANTOM'); }
    finally { await competitorBackend.close(); }
    checkpoint = 'structure-admission'; const admitted = await native.importScientificRecord(structureText, state.project.revision); receiptId = admitted.receipt.id; receiptHash = await environment!.services.hashText(canonical(admitted.receipt));
    assert(admitted.receipt.authority === 'user_input' && admitted.receipt.eligibility === 'quarantined' && currentDocument().preferences.competingWriter === true, 'QUARANTINE_AND_USER_EDITS_PRESERVED');
    const stableRevision = state.project.revision; const duplicate = await native.importScientificRecord(structureText, stableRevision); assert(duplicate.deduplicated && state.project.revision === stableRevision, 'DUPLICATE_IMPORT_NO_MUTATION');
    assert(state.durability === 'indexeddb' && !state.unsaved, 'DUPLICATE_IMPORT_REMAINS_DURABLE');
    await rejected(() => native.importScientificRecord(structureText, stableRevision - 1), 'REVISION_CONFLICT');
    checkpoint = 'duplicate-backend-cas-race';
    const raceBackend = new DexieProjectBackend(), raceStore = new ProjectStore(raceBackend, store.services), ownedBackend = backend!, originalCAS = ownedBackend.compareAndSwap.bind(ownedBackend); let raced = false;
    try {
      ownedBackend.compareAndSwap = async (id, expected, body) => {
        if (!raced && expected === stableRevision && JSON.parse(body).revision === expected) { raced = true; const other = await raceStore.open(projectId); await raceStore.save(projectId, stableRevision, { ...other.project.revisions.at(-1)!.document, preferences: { ...other.project.revisions.at(-1)!.document.preferences, duplicateWriter: true } }); }
        return originalCAS(id, expected, body);
      };
      await rejected(() => native.importScientificRecord(structureText, stableRevision), 'REVISION_CONFLICT');
    } finally { ownedBackend.compareAndSwap = originalCAS; await raceBackend.close(); }
    assert(raced && currentDocument().authoredRecords.length === 2 && currentDocument().preferences.duplicateWriter === true, 'DUPLICATE_CAS_RACE_NO_APPEND');
    const afterRace = await native.importScientificRecord(structureText, state.project.revision); assert(afterRace.deduplicated && !afterRace.project.unsaved, 'DUPLICATE_CAS_FRESH_RETRY');
    const record = currentDocument().authoredRecords.find(row => row.recordType === 'scientific-import-record')!;
    assert(record.source && typeof record.source === 'object' && !Array.isArray(record.source) && record.source.text === structureText, 'EXACT_SOURCE_TEXT_RETAINED');
    const routeValue = await session.readArtifact(route.id); assert(routeValue.value && typeof routeValue.value === 'object' && !Array.isArray(routeValue.value), 'ROUTE_VALUE_OBJECT');
    const unknown = { status: 'unknown', reasons: ['No measurement from failed native import fixture'] }, mass = { value: { status: 'known', value: { value: 0, unit: 'kg', basis: 'experiment:experiment:native-failed' } }, uncertainty: unknown };
    experimentText = JSON.stringify({ schema: 1, kind: 'experiment', id: 'experiment:native-failed', version: '1', record: { id: 'experiment:native-failed', outcome: 'failed', hypothesis, specimen: unknown, performedRecipe: unknown, performedOutputId: null, phaseIdentification: unknown, inputAmounts: [], recoveredMass: mass, acceptedMass: mass, observedProperties: [], provenance: { ...clone(route.provenance), origin: 'user_input', review: 'unreviewed' }, attachments: [], notes: '<script>globalThis.importExecuted=true</script> https://example.invalid/data-only' } });
    checkpoint = 'failed-experiment-admission'; await native.importScientificRecord(experimentText, state.project.revision);
    checkpoint = 'actual-prediction-comparison';
    const comparison = await native.compareExperiment({ id: 'experiment:native-failed', version: '1' });
    assert(comparison.total > 0 && comparison.rows.every(row => row.compatibility === 'unknown' && row.observed === null && row.predictionId !== null), 'FAILED_RESULT_RETAINS_ORIGINAL_PREDICTION');
    assert(!(globalThis as unknown as Record<string, unknown>).importExecuted && state.project.runs[0].hash === originalRunHash, 'DATA_ONLY_NO_PREDICTION_OVERWRITE');
    await rejected(() => native.importScientificRecord('x'.repeat(524289), state.project.revision), 'RESOURCE_LIMIT');
    await rejected(() => native.listImportedEvidence({ limit: 21 }), 'VALIDATION_FAILED');
    checkpoint = 'portable-exact-data'; portable = await store.export(projectId); assert(portable.includes('globalThis.importExecuted') && JSON.parse(portable).revisions.at(-1).document.authoredRecords.length === 3, 'PORTABLE_FULL_RECORDS_RETAINED');
    sessionStorage.setItem('scientific-import-fixture', JSON.stringify({ portable, structureText, receiptId, receiptHash, originalRunHash, sourceHash, inputHash }));
    const evidence = await native.listImportedEvidence(); const observation = { state: result.state, actualVM: true, compilerVersion: result.compilation.compilerVersion, sourceHash, inputHash, originalRunHash, hypothesisHash: hypothesis.hash, records: evidence.total, authoredRecords: currentDocument().authoredRecords.length, failedCAS, receiptHash, exactTextHash: await environment!.services.hashText(structureText), comparisonRows: comparison.total, revision: state.project.revision };
    await close(); return observation;
  },
  async reopen() {
    checkpoint = 'fresh-page-restore'; session = await create('open'); await connect();
    const evidence = await native.listImportedEvidence(), restored = evidence.rows.find(row => row.receiptId === receiptId);
    assert(evidence.total === 2 && evidence.unavailableCount === 0 && restored?.state === 'restored', 'ACTUAL_DEXIE_RESTORE');
    const comparison = await native.compareExperiment({ id: 'experiment:native-failed', version: '1' }); assert(comparison.total > 0 && comparison.rows.every(row => row.observed === null), 'RESTORED_COMPARISON');
    const duplicate = await native.importScientificRecord(structureText, state.project.revision); assert(duplicate.deduplicated && await environment!.services.hashText(canonical(duplicate.receipt)) === receiptHash, 'RESTORED_RECEIPT_EXACT');
    assert(state.project.runs[0].hash === originalRunHash && currentDocument().source.hash === sourceHash && currentDocument().input.hash === inputHash, 'RESTORED_SNAPSHOTS_UNCHANGED');
    const result = { records: evidence.total, unavailable: evidence.unavailableCount, receiptHash, originalRunHash, comparisonRows: comparison.total }; await close(); return result;
  },
  async portableInert() {
    checkpoint = 'portable-new-project-unavailable'; session = await create('import', projectId + '-copy', portable); await connect(projectId + '-copy');
    const evidence = await native.listImportedEvidence(); assert(evidence.total === 2 && evidence.rows.every(row => row.state === 'unavailable'), 'FOREIGN_EVIDENCE_RETAINED_UNAVAILABLE');
    assert(session.snapshot.artifacts.length === 0, 'IMPORTED_METADATA_NO_AUTHORITY');
    await rejected(() => native.compareExperiment({ id: 'experiment:native-failed', version: '1' }), 'DEPENDENCY_UNAVAILABLE');
    await rejected(() => native.importScientificRecord(structureText, state.project.revision), 'DEPENDENCY_UNAVAILABLE');
    const text = await store.export(projectId + '-copy'); assert(text.includes('globalThis.importExecuted') && state.project.runs[0].hash === originalRunHash, 'FOREIGN_PORTABLE_DATA_PRESERVED');
    const result = { records: evidence.total, unavailable: evidence.rows.length, priorRuns: state.project.runs.length, authorityGranted: false, portableHash: await environment!.services.hashText(text) }; await close(); return result;
  },
  async unsavedMemory() {
    checkpoint = 'explicit-memory-fallback'; session = await create('open'); await connect();
    // Explicitly injected storage rejection tests fallback semantics, not real device quota exhaustion.
    const memoryStore = new ProjectStore({ durability: 'indexeddb', get: async () => undefined, compareAndSwap: async () => { throw new Error(); } }, store.services);
    const memory = await memoryStore.import(portable, projectId), memoryProject = await WorkbenchProjectSession.open(memoryStore, projectId, memory.project.title, memory.project.revisions.at(-1)!.document);
    const adapter = await R1Imports.open(environment!, { state: () => memoryProject.state, readArtifact: id => session!.readArtifact(id), appendAuthoredRecords: (expected, additions) => memoryProject.appendAuthoredRecords(expected, additions) }, lifecycle.signal);
    const versioned = { ...JSON.parse(structureText), version: '2' }, raw = JSON.stringify(versioned), result = await adapter.importScientificRecord(raw, memoryProject.state.project.revision);
    assert(result.project.durability === 'memory' && result.project.unsaved && typeof result.project.warning === 'string' && result.project.warning.length > 0, 'EXPLICIT_UNSAVED_WARNING');
    const backup = await memoryStore.export(projectId), rows = JSON.parse(backup).revisions.at(-1).document.authoredRecords;
    assert(rows.some((row: JsonRecord) => row.recordType === 'scientific-import-record' && row.source && typeof row.source === 'object' && !Array.isArray(row.source) && row.source.text === raw), 'MEMORY_PORTABLE_EXACT_TEXT');
    assert((await store.open(projectId)).project.revisions.at(-1)!.document.authoredRecords.length === 3, 'PRIOR_DURABLE_DATA_PRESERVED');
    const observation = { unsaved: true, warning: true, records: (await adapter.listImportedEvidence()).total, backupHash: await environment!.services.hashText(backup), retainedDurableRecords: 3 }; await close(); return observation;
  },
  async queueRaces() {
    checkpoint = 'production-source-input-capture-queue'; session = await create('open'); await connect();
    const original = await backend!.get(projectId); assert(original, 'ACTUAL_STORED_ENVELOPE');
    const changed = JSON.parse(original); changed.title = 'Unauthorized same-revision mutation';
    assert(await backend!.compareAndSwap(projectId, state.project.revision, JSON.stringify(changed)) === false && await backend!.get(projectId) === original, 'CHANGED_SAME_REVISION_REFUSED');
    const initial = clone(currentDocument()), id = projectId + '-queue'; initial.authoredRecords = [];
    const queued = await WorkbenchProjectSession.open(store, id, 'Production evidence queue fixture', initial), nextText = initial.source.source + '\n// native queue fixture edit\n', nextSource = { ...initial.source, revision: initial.source.revision + 1, source: nextText, hash: await environment!.services.hashText(nextText) };
    const append = queued.appendAuthoredRecords(queued.state.project.revision, [{ recordType: 'native-queue-fixture', ordinal: 1 }]), edit = queued.updateSourceInput(nextSource, initial.input);
    await Promise.all([append, edit]); assert(queued.document.authoredRecords.length === 1 && queued.document.source.hash === nextSource.hash, 'QUEUED_EDIT_PRESERVES_EVIDENCE');
    const stale = clone(queued.document); stale.authoredRecords = [];
    const appendAgain = queued.appendAuthoredRecords(queued.state.project.revision, [{ recordType: 'native-queue-fixture', ordinal: 2 }]), capture = queued.capture('run:native-evidence-queue', stale);
    await Promise.all([appendAgain, capture]); await queued.discardCapture('run:native-evidence-queue');
    assert(Number(queued.document.authoredRecords.length) === 2 && queued.document.source.hash === nextSource.hash && queued.state.project.runs.length === 0, 'QUEUED_CAPTURE_PRESERVES_EVIDENCE_AND_SCIENCE');
    const staleMetadata = clone(queued.document), preferences = queued.save({ ...queued.document, preferences: { ...queued.document.preferences, queuePreference: 'retained' }, priceOverrides: { ...queued.document.priceOverrides, queueOverride: 'retained' } });
    const metadataCapture = queued.capture('run:native-metadata-queue', staleMetadata); await Promise.all([preferences, metadataCapture]); await queued.discardCapture('run:native-metadata-queue');
    assert(queued.document.preferences.queuePreference === 'retained' && queued.document.priceOverrides.queueOverride === 'retained', 'QUEUED_CAPTURE_PRESERVES_CURRENT_METADATA');
    let dependencyChangesRejected = 0;
    for (const kind of ['pack', 'schema']) {
      const prior = clone(queued.document), changed = clone(prior);
      if (kind === 'pack') { assert(changed.packs.length > 0, 'QUEUE_PACK_PRESENT'); changed.packs[0].version += '-unavailable-fixture'; }
      else changed.input.schemaVersion += '-unavailable-fixture';
      const update = queued.save(changed), rejectedCapture = rejected(() => queued.capture('run:native-dependency-' + kind, prior), 'REVISION_CONFLICT');
      await Promise.all([update, rejectedCapture]); dependencyChangesRejected++;
      // This separate data-only queue project never executes with these fixture dependencies.
      await queued.save({ ...queued.document, packs: prior.packs, input: prior.input });
    }
    assert(dependencyChangesRejected === 2 && queued.state.project.runs.length === 0 && queued.document.preferences.queuePreference === 'retained', 'QUEUED_DEPENDENCY_CHANGES_REJECTED');
    const result = { records: queued.document.authoredRecords.length, sourceHash: queued.document.source.hash, inputHash: queued.document.input.hash, revision: queued.state.project.revision, executedRuns: 0, preferencesPreserved: true, dependencyChangesRejected }; await close(); return result;
  },
  async facadeCrossWriter() {
    checkpoint = 'actual-facade-cross-writer-prime'; session = await create('open'); await connect(); const api = createAutomation(session);
    const before = await api.listImportedEvidence({ offset: 0, limit: 20 }), oldProject = before.project;
    assert(before.total === 2 && oldProject && typeof oldProject === 'object' && !Array.isArray(oldProject) && typeof oldProject.revision === 'number', 'ACTUAL_FACADE_LEDGER_PRIMED');
    const staleRevision = oldProject.revision, externalText = JSON.stringify({ ...JSON.parse(structureText), version: 'facade-external' }), localText = JSON.stringify({ ...JSON.parse(structureText), version: 'facade-local' });
    checkpoint = 'native-external-writer-admission'; const external = await native.importScientificRecord(externalText, state.project.revision); assert(external.project.revision === staleRevision + 1, 'EXTERNAL_NATIVE_APPEND_COMMITTED');
    checkpoint = 'same-facade-stale-cas-conflict'; await rejected(() => api.importScientificRecord({ text: localText, expectedProjectRevision: staleRevision }), 'REVISION_CONFLICT');
    checkpoint = 'same-facade-refresh-sees-external'; const refreshed = await api.listImportedEvidence({ offset: 0, limit: 20 }), refreshedProject = refreshed.project;
    assert(refreshedProject && typeof refreshedProject === 'object' && !Array.isArray(refreshedProject) && refreshedProject.revision === staleRevision + 1 && refreshed.total === 3 && Array.isArray(refreshed.rows), 'PRODUCTION_REFRESH_ADVANCES_REVISION_AND_LEDGER');
    assert(refreshed.rows.some(row => row && typeof row === 'object' && !Array.isArray(row) && row.version === 'facade-external' && row.sourceHash === external.receipt.sourceHash), 'SAME_FACADE_EXPOSES_EXTERNAL_EVIDENCE');
    checkpoint = 'same-facade-refreshed-retry'; const admitted = await api.importScientificRecord({ text: localText, expectedProjectRevision: staleRevision + 1 });
    const final = await api.listImportedEvidence({ offset: 0, limit: 20 }), finalProject = final.project;
    assert(admitted.deduplicated === false && final.total === 4 && finalProject && typeof finalProject === 'object' && !Array.isArray(finalProject) && finalProject.revision === staleRevision + 2, 'SAME_FACADE_RETRY_ADMITTED_ONCE');
    // This read verifies storage only after the live facade itself proved recovery.
    const stored = await store.open(projectId); assert(stored.project.runs.length === 1 && stored.project.runs[0].hash === originalRunHash, 'FACADE_RECOVERY_PRESERVES_ORIGINAL_RUN');
    const result = { initialRecords: before.total, externalRecordsVisible: refreshed.total, finalRecords: final.total, staleRevision, finalRevision: finalProject.revision, originalRunHash, externalSourceHash: external.receipt.sourceHash, externalVisibleThroughSameFacade: true, refreshedRetryAdmitted: true }; await close(); return result;
  },
  close,
  async invoke(name: 'execute' | 'reopen' | 'portableInert' | 'unsavedMemory' | 'queueRaces' | 'facadeCrossWriter'): Promise<{ ok: true; observation: unknown } | { ok: false; failure: { check: string; code: string; field?: string } }> {
    try { return { ok: true as const, observation: await probe[name]() }; }
    catch (error) {
      const field = error && typeof error === 'object' && 'field' in error ? error.field : undefined, code = errorCode(error);
      return { ok: false as const, failure: { check: checkpoint, code: /^[A-Z][A-Z0-9_]{0,63}$/.test(code) ? code : 'UNCLASSIFIED', ...(typeof field === 'string' && /^[A-Za-z0-9_.]{1,100}$/.test(field) ? { field } : {}) } };
    }
  },
};
declare global { interface Window { importsProjectProbe: typeof probe } }
window.importsProjectProbe = probe;
