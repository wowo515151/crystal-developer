import type { InputSnapshot } from '../../../packages/contracts/generated/dtos.js';
import {
  ResearchPackageError, researchPackageLimits, sealResearchPackage, validateResearchPackageJSON,
  type ResearchDependencyDraft, type ResearchEntryDraft, type ResearchPackage, type ResearchPackageDraft, type ResearchPackageHash
} from '../../../packages/projects/src/research-package.ts';
import { ProjectStore, type PinnedPack, type ProjectEnvelope, type ProjectState } from '../../../packages/projects/src/store.ts';
import { assertProjectImportCompatible } from './project-import-compat.ts';
import { copy, ImportError, inspect, parseJSON } from '../../../packages/imports/src/json.ts';

export interface NativePackageDeclarations {
  readonly packageId: string; readonly createdAt: string;
  readonly producer: { readonly id: string; readonly version: string };
  readonly runtime?: { readonly id: string; readonly version: string; readonly sha256: string } | null;
  readonly dependencyInventory?: 'complete' | 'incomplete' | 'unknown';
}
export interface InertPackageRestoreOptions {
  readonly newProjectId: string; readonly packs: readonly PinnedPack[];
  readonly input: InputSnapshot; readonly signal: AbortSignal;
}

function projectEnvelope(text: string): ProjectEnvelope {
  try {
    const value = parseJSON(text);
    if (!value || typeof value !== 'object' || Array.isArray(value) || !Array.isArray((value as { revisions?: unknown }).revisions)) {
      throw new ResearchPackageError('VALIDATION_FAILED');
    }
    return value as ProjectEnvelope;
  }
  catch (error) {
    throw new ResearchPackageError(error instanceof ImportError && error.code === 'RESOURCE_LIMIT' ? 'RESOURCE_LIMIT' : 'VALIDATION_FAILED');
  }
}
function latestDocument(project: ProjectEnvelope): ProjectEnvelope['revisions'][number]['document'] {
  const row = project.revisions.at(-1), document = row && row.document;
  if (!document || typeof document !== 'object' || !document.source || !document.input) throw new ResearchPackageError('VALIDATION_FAILED');
  return document;
}
function addReference(map: Map<string, { id: string; version: string; sha256: string }>, value: { id: string; version: string; sha256: string }, conflicts: Set<string>, kind: string): void {
  const key = value.id + '\0' + value.version, old = map.get(key);
  if (old && old.sha256 !== value.sha256) conflicts.add(kind + '_REFERENCE_IDENTITY_CONFLICT');
  else if (!old) map.set(key, { ...value });
}

/** Seal only validated native project text plus explicit non-retained-content descriptors. */
export async function createProjectResearchPackage(store: ProjectStore, projectId: string,
  declarations: NativePackageDeclarations, hashText: ResearchPackageHash): Promise<{ manifest: ResearchPackage; text: string }> {
  inspect(declarations);
  const capturedDeclarations = copy(declarations);
  const nativeText = await store.export(projectId), project = projectEnvelope(nativeText), latest = latestDocument(project);
  const sourceText = JSON.stringify(latest.source), inputText = JSON.stringify(latest.input);
  if (typeof sourceText !== 'string' || typeof inputText !== 'string') throw new ResearchPackageError('VALIDATION_FAILED');
  const entries: ResearchEntryDraft[] = [
    { id: 'entry:native-project', kind: 'evidence', path: 'project/native-project.json.txt', required: true, availability: 'included', data: nativeText },
    { id: 'entry:source-snapshot', kind: 'source', path: 'source/current-snapshot.json.txt', required: true, availability: 'included', data: sourceText },
    { id: 'entry:input-snapshot', kind: 'inputs', path: 'inputs/current-snapshot.json.txt', required: true, availability: 'included', data: inputText },
    { id: 'entry:events', kind: 'events', path: 'events/session-log.json', required: true, availability: 'unavailable', unavailableReason: 'not-retained' }
  ];
  const packs = new Map<string, { id: string; version: string; sha256: string }>();
  const models = new Map<string, { id: string; version: string; sha256: string }>();
  const packDeclarations = new Map<string, { id: string; version: string; manifestSHA256: string }>();
  const modelDeclarations = new Map<string, { id: string; version: string; sha256: string }>();
  const conflicts = new Set<string>();
  const addPack = (pack: PinnedPack) => {
    addReference(packs, { id: pack.id, version: pack.version, sha256: pack.manifestSHA256 }, conflicts, 'PACK');
    packDeclarations.set([pack.id, pack.version, pack.manifestSHA256].join('\0'),
      { id: pack.id, version: pack.version, manifestSHA256: pack.manifestSHA256 });
  };
  for (const revision of project.revisions) for (const pack of revision.document.packs) addPack(pack);
  for (const run of project.runs) {
    for (const pack of run.packs) addPack(pack);
    for (const model of run.manifest.models) {
      addReference(models, model, conflicts, 'MODEL');
      modelDeclarations.set([model.id, model.version, model.sha256].join('\0'), { ...model });
    }
  }
  const dependencies: ResearchDependencyDraft[] = [];
  for (const reference of packs.values()) dependencies.push({ kind: 'data', id: reference.id, version: reference.version,
    availability: 'unavailable', unavailableReason: 'not-accessible' });
  for (const reference of models.values()) dependencies.push({ kind: 'model', id: reference.id, version: reference.version,
    availability: 'unavailable', unavailableReason: 'not-accessible' });
  const artifactIndex = project.runs.map(run => ({ runId: run.runId, artifacts: run.artifacts }));
  entries.push({ id: 'entry:artifact-index', kind: 'evidence', path: 'artifacts/index.json.txt', required: true,
    availability: 'included', data: JSON.stringify(artifactIndex) });
  let artifactOrdinal = 0;
  for (let runIndex = 0; runIndex < project.runs.length; runIndex++) {
    for (let artifactIndex = 0; artifactIndex < project.runs[runIndex].artifacts.length; artifactIndex++) {
      entries.push({ id: `entry:artifact-data:${artifactOrdinal++}`, kind: 'artifact-data',
        path: `artifacts/run-${runIndex}/artifact-${artifactIndex}.json`, required: false,
        availability: 'unavailable', unavailableReason: 'not-accessible' });
    }
  }
  const dependencyDeclaration = JSON.stringify({ packs: [...packDeclarations.values()], models: [...modelDeclarations.values()],
    runtime: capturedDeclarations.runtime ?? null, dependencyInventory: capturedDeclarations.dependencyInventory ?? 'unknown',
    rightsAssessment: 'unresolved', conflicts: [...conflicts].sort() });
  entries.push({ id: 'entry:dependency-declarations', kind: 'evidence', path: 'dependencies/host-declarations.json.txt',
    required: true, availability: 'included', data: dependencyDeclaration });
  if (entries.length > researchPackageLimits.entries || dependencies.length > researchPackageLimits.dependencies) {
    throw new ResearchPackageError('RESOURCE_LIMIT');
  }
  const draft: ResearchPackageDraft = { packageId: capturedDeclarations.packageId, createdAt: capturedDeclarations.createdAt,
    producer: { ...capturedDeclarations.producer }, completeness: { requestedState: 'incomplete',
      dependencyInventory: capturedDeclarations.dependencyInventory ?? 'unknown', reasons: [
        'NATIVE_EVENT_LOG_NOT_RETAINED', 'ARTIFACT_PAYLOADS_NOT_ACCESSIBLE', 'MODEL_BODY_INVENTORY_UNAVAILABLE',
        'RIGHTS_NOT_ASSESSED', ...conflicts] }, replayCompatibility: { state: 'requires-dependencies' }, entries, dependencies };
  return sealResearchPackage(draft, hashText);
}

/** Validate the whole package, then import only its exact native project text through the precommit gate. */
export async function restoreProjectResearchPackageInert(store: ProjectStore, text: string,
  options: InertPackageRestoreOptions, hashText: ResearchPackageHash): Promise<{
    state: ProjectState; importedInert: true; executed: false; replayPerformed: false;
    replayBlockers: string[]; missingDependencies: ResearchPackage['dependencies']; scientificQualification: 'not-assessed';
  }> {
  const own = (key: 'newProjectId' | 'packs' | 'input' | 'signal'): unknown => {
    const descriptor = Object.getOwnPropertyDescriptor(options, key);
    if (!descriptor || !Object.hasOwn(descriptor, 'value')) throw new ResearchPackageError('VALIDATION_FAILED');
    return descriptor.value;
  };
  const signal = own('signal') as AbortSignal;
  const plainOptions = { newProjectId: own('newProjectId'), packs: own('packs'), input: own('input') };
  inspect(plainOptions);
  const capturedOptions = copy(plainOptions) as Pick<InertPackageRestoreOptions, 'newProjectId' | 'packs' | 'input'>;
  const checked = await validateResearchPackageJSON(text, hashText), entries = checked.manifest.entries;
  const entry = (id: string, kind: ResearchEntryDraft['kind']) => entries.find(item => item.id === id && item.kind === kind
    && item.required && item.availability === 'included' && typeof item.data === 'string')?.data;
  const nativeText = entry('entry:native-project', 'evidence'), sourceText = entry('entry:source-snapshot', 'source'), inputText = entry('entry:input-snapshot', 'inputs');
  if (typeof nativeText !== 'string' || typeof sourceText !== 'string' || typeof inputText !== 'string') throw new ResearchPackageError('VALIDATION_FAILED');
  const original = projectEnvelope(nativeText), latest = latestDocument(original);
  if (JSON.stringify(latest.source) !== sourceText || JSON.stringify(latest.input) !== inputText) throw new ResearchPackageError('INTEGRITY_MISMATCH');
  const state = await store.import(nativeText, capturedOptions.newProjectId,
    candidate => assertProjectImportCompatible(candidate, capturedOptions.packs, capturedOptions.input, signal));
  return { state, importedInert: true, executed: false, replayPerformed: false,
    replayBlockers: [...checked.manifest.replayCompatibility.blockers],
    missingDependencies: checked.manifest.dependencies.filter(item => item.availability !== 'included'),
    scientificQualification: 'not-assessed' };
}
