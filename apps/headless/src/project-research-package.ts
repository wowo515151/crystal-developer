import type { ArtifactSummary, CollectionRef, InputSnapshot, JsonValue, Provenance, SourceSnapshot } from '../../../packages/contracts/generated/dtos.js';
import {
  ResearchPackageError, researchPackageLimits, sealResearchPackage, validateResearchPackageJSON,
  type ResearchDependencyDraft, type ResearchEntryDraft, type ResearchPackage, type ResearchPackageDraft, type ResearchPackageHash
} from '../../../packages/projects/src/research-package.ts';
import { ProjectStore, validatePortableProject, type ProjectServices, type PinnedPack, type ProjectEnvelope, type ProjectRun, type ProjectState } from '../../../packages/projects/src/store.ts';
import { assertOwnedProjectImportCompatible, assertProjectImportCompatible } from './project-import-compat.ts';
import { canonical, copy, freeze, ImportError, inspect, parseJSON } from '../../../packages/imports/src/json.ts';
import { missingNativeDependencies } from '../../../packages/projects/src/research-package-dependencies.ts';
import { isNativeSyntheticPackBundle, isReviewedSyntheticPack, verifyNativeSyntheticPackBundle, type NativeSyntheticPackBundle } from '../../../packages/projects/src/research-native-synthetic-pack.ts';
import { validatePackManifest } from '../../../packages/data/src/pack.ts';

export interface NativePackageDeclarations {
  readonly packageId: string; readonly createdAt: string;
  readonly producer: { readonly id: string; readonly version: string };
  readonly runtime?: { readonly id: string; readonly version: string; readonly sha256: string } | null;
  readonly dependencyInventory?: 'complete' | 'incomplete' | 'unknown';
}
export type RetainedPlaneExportPhase = 'WRAPPER_CURRENT' | 'RECORD_DEPENDENCY_DRAFT' | 'PACKAGE_SEAL' | 'POSTSEAL_BINDING'
  | 'DRAFT_DATA' | 'DRAFT_LICENSE' | 'DRAFT_OTHER_DEPENDENCY' | 'DRAFT_RIGHTS' | 'DRAFT_OTHER_ENTRY' | 'DRAFT_ENVELOPE';
export class RetainedPlaneExportPhaseCell {
  #phase: RetainedPlaneExportPhase = 'WRAPPER_CURRENT';
  get phase(): RetainedPlaneExportPhase { return this.#phase; }
  mark(phase: RetainedPlaneExportPhase): void { this.#phase = phase; }
}
export interface InertPackageRestoreOptions {
  readonly newProjectId: string; readonly packs: readonly PinnedPack[];
  readonly input: InputSnapshot; readonly signal: AbortSignal;
}
export interface ReplayIdentity {
  readonly kind: 'runtime' | 'data' | 'model' | 'license'; readonly id: string; readonly version: string; readonly sha256: string;
}
export interface ReplayIdentityInventory {
  readonly state: 'available' | 'unavailable'; readonly identities: readonly ReplayIdentity[];
}
export interface ReplayReadiness {
  readonly status: 'blocked' | 'identities-matched'; readonly blockers: readonly string[];
}
export type RetainedArtifactCapture =
  | { readonly artifactId: string; readonly status: 'unavailable'; readonly reason: 'not-retained' | 'not-accessible' | 'unsupported-format' | 'redacted' }
  | { readonly artifactId: string; readonly status: 'retained'; readonly summary: ArtifactSummary; readonly source: SourceSnapshot;
      readonly format: 'json' | 'table'; readonly kind: ArtifactSummary['kind']; readonly rowType: CollectionRef['rowType'];
      readonly provenance: Provenance; readonly value: JsonValue; readonly durability: 'memory' | 'indexeddb' };
export type RetainedRunCapture = {
  readonly runId: string;
  readonly events: { readonly status: 'retained'; readonly value: JsonValue }
    | { readonly status: 'unavailable'; readonly reason: 'not-retained' | 'not-accessible' | 'capture-budget' };
  readonly artifacts: readonly RetainedArtifactCapture[];
};
export type CaptureRetainedRun = (run: Readonly<ProjectRun>) => Promise<RetainedRunCapture>;
/** Detached evidence retains its original owner and never grants artifact selection. */
export interface ImportedArtifactEvidence {
  readonly originalProjectId: string; readonly runId: string; readonly summary: ArtifactSummary;
  readonly source: SourceSnapshot; readonly format: 'json' | 'table'; readonly kind: ArtifactSummary['kind'];
  readonly rowType: CollectionRef['rowType']; readonly provenance: Provenance; readonly value: JsonValue;
  readonly originalDurability: 'memory' | 'indexeddb';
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

// The fixed retained pack totals 452,146 bytes across its 12,946-byte manifest
// and 15 shards. Packages reference the pinned manifest and include no payload.
const retainedPlanePackBytes = 452146;
const retainedPlaneLicense = { id: 'jarvis-dft-6815699-v11', version: 'figshare-v11',
  sha256: 'f9e0a3309f0000d5de1ec9e49c93963109ea45e63f451103f8f6595d2eabf7f5' };
async function retainedPlanePackReference(raw: unknown) {
  try {
    const { verifyRetainedPlaneRecord } = await import('./retained-plane-project.ts');
    const checked = await verifyRetainedPlaneRecord(raw);
    const pack = checked.observation.result.inputs.projection.source.pack;
    if (pack.id !== 'crystal:real:curated-v1' || pack.version !== 'v1-219006b53c2f7b748c840adb4fac417f4d003e109f66b36c704f396514a21955' ||
      pack.manifestSHA256 !== '1a347d14de82845259eda5091a8dca05232888c6291fa7b070728703a40b79f3') throw Error();
    return { id: pack.id, version: pack.version, sha256: pack.manifestSHA256, bytes: retainedPlanePackBytes };
  } catch { throw new ResearchPackageError('VALIDATION_FAILED'); }
}
async function nativeReferences(project: Readonly<ProjectEnvelope>) {
  const packs = new Map<string, { id: string; version: string; sha256: string }>();
  const models = new Map<string, { id: string; version: string; sha256: string }>();
  const packDeclarations = new Map<string, { id: string; version: string; manifestSHA256: string }>();
  const modelDeclarations = new Map<string, { id: string; version: string; sha256: string }>();
  const retainedPlanePacks = new Map<string, { id: string; version: string; sha256: string; bytes: number }>();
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
  const nativePackDeclarations = new Map(packDeclarations), nativeConflicts = new Set(conflicts);
  const retainedRecords = new Map<string, unknown>();
  for (const revision of project.revisions) for (const raw of revision.document.authoredRecords) {
    if (raw.kind !== 'retained-jarvis-plane-study@1') continue;
    if (typeof raw.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(raw.sha256)) throw new ResearchPackageError('VALIDATION_FAILED');
    const previous = retainedRecords.get(raw.sha256);
    if (previous !== undefined) {
      if (canonical(previous) !== canonical(raw)) throw new ResearchPackageError('VALIDATION_FAILED');
      continue;
    }
    if (retainedRecords.size >= 16) throw new ResearchPackageError('RESOURCE_LIMIT');
    retainedRecords.set(raw.sha256, raw);
    const pack = await retainedPlanePackReference(raw);
    addReference(packs, { id: pack.id, version: pack.version, sha256: pack.manifestSHA256 }, conflicts, 'PACK');
    packDeclarations.set([pack.id, pack.version, pack.manifestSHA256].join('\0'),
      { id: pack.id, version: pack.version, manifestSHA256: pack.manifestSHA256 });
    retainedPlanePacks.set([pack.id, pack.version, pack.manifestSHA256].join('\0'),
      { id: pack.id, version: pack.version, sha256: pack.manifestSHA256, bytes: retainedPlanePackBytes });
  }
  return { packs, models, packDeclarations, modelDeclarations, nativePackDeclarations, nativeConflicts, retainedPlanePacks, conflicts };
}

// This exporter has no rights-decision service. Disclose that limitation for
// each dependency, including data and models whose schema has no rights field.
async function dependencyRightsRows(dependencies: readonly {
  kind: string; id: string; version: string; availability: string; unavailableReason?: string
}[], project: Readonly<ProjectEnvelope>, includeRetainedPlane = true) {
  const refs = await nativeReferences(project);
  return dependencies.map(({ kind, id, version, availability, unavailableReason }) => ({
    kind, id, version, availability, unavailableReason: unavailableReason ?? null,
    sourceDeclaredSHA256: [...new Set(kind === 'data'
      ? [...(includeRetainedPlane ? refs.packDeclarations : refs.nativePackDeclarations).values()]
        .filter(pin => pin.id === id && pin.version === version).map(pin => pin.manifestSHA256)
      : kind === 'model'
        ? [...refs.modelDeclarations.values()].filter(pin => pin.id === id && pin.version === version).map(pin => pin.sha256)
        : includeRetainedPlane && kind === 'license' && id === retainedPlaneLicense.id && version === retainedPlaneLicense.version && refs.retainedPlanePacks.size
          ? [retainedPlaneLicense.sha256] : [])].sort(),
    rightsStatus: 'unresolved', basis: 'not-assessed'
  }));
}

// These are the source's recorded notices, not a legal review or permission.
function syntheticSourceNotices(bundle: NativeSyntheticPackBundle) {
  const manifest = validatePackManifest(JSON.parse(bundle.manifest));
  return { basis: 'source-declaration-only', pack: { id: manifest.id, version: manifest.version },
    sources: manifest.sources.map(({ id, version, sha256, license, licenseURL, attribution }) =>
      ({ id, version, sha256, license, licenseURL, attribution })) };
}

const replayIdentityHash = /^[a-f0-9]{64}$/;
function captureReplayIdentityInventory(value: unknown): ReplayIdentityInventory | null {
  try {
    inspect(value);
    if (!exactFields(value, ['state', 'identities']) || typeof value.state !== 'string' || !['available', 'unavailable'].includes(value.state)
      || !Array.isArray(value.identities) || value.identities.length > researchPackageLimits.dependencies + 1) return null;
    const seen = new Set<string>();
    const identities: ReplayIdentity[] = [];
    for (const item of value.identities) {
      if (!exactFields(item, ['kind', 'id', 'version', 'sha256'])
        || typeof item.kind !== 'string' || !['runtime', 'data', 'model', 'license'].includes(item.kind) || typeof item.id !== 'string'
        || !/^[A-Za-z0-9][A-Za-z0-9:_.@/-]{0,159}$/.test(item.id) || typeof item.version !== 'string'
        || item.version.length < 1 || item.version.length > 200 || typeof item.sha256 !== 'string' || !replayIdentityHash.test(item.sha256)) return null;
      const key = item.kind + '\0' + item.id + '\0' + item.version;
      if (seen.has(key)) return null;
      seen.add(key);
      identities.push({ kind: item.kind as ReplayIdentity['kind'], id: item.id, version: item.version, sha256: item.sha256 });
    }
    if (value.state === 'unavailable' && identities.length !== 0) return null;
    return freeze({ state: value.state as ReplayIdentityInventory['state'], identities });
  } catch { return null; }
}
/** Compare only manifest runtime/dependency identities. A match never authorizes replay or scientific qualification. */
export function assessResearchPackageReplayReadiness(pkg: ResearchPackage, inventoryValue: unknown): ReplayReadiness {
  return assessReplayWithNativeBundles(pkg, inventoryValue, new Map());
}
function assessReplayWithNativeBundles(pkg: ResearchPackage, inventoryValue: unknown, verified: ReadonlyMap<string, string>): ReplayReadiness {
  const capturedInventory = inventoryValue === null ? null : captureReplayIdentityInventory(inventoryValue);
  const blockers = new Set(pkg.replayCompatibility.blockers);
  let blocked = blockers.size > 0;
  const block = (code: string) => { blocked = true; if (blockers.size < 64) blockers.add(code); };
  for (const reason of pkg.completeness.reasons) {
    if (['RIGHTS_NOT_ASSESSED', 'MODEL_BODY_INVENTORY_UNAVAILABLE', 'MODEL_NOT_QUALIFIED', 'SCIENTIFIC_MODEL_NOT_QUALIFIED'].includes(reason)) block(reason);
  }
  if (!capturedInventory) {
    block('REPLAY_IDENTITY_INVENTORY_INVALID');
    block('DEPENDENCY_UNAVAILABLE');
    return { status: 'blocked', blockers: [...blockers].sort() };
  }
  const inventory = capturedInventory;
  if (inventory.state === 'unavailable') {
    block('DEPENDENCY_UNAVAILABLE');
    block('REPLAY_IDENTITY_INVENTORY_UNAVAILABLE');
  }
  const compare = (expected: ReplayIdentity, kind: ReplayIdentity['kind']) => {
    const candidates = inventory.identities.filter(item => item.kind === kind && item.id === expected.id && item.version === expected.version);
    if (candidates.length !== 1) { block('DEPENDENCY_UNAVAILABLE'); block(kind === 'runtime' ? 'RUNTIME_IDENTITY_UNAVAILABLE' : kind.toUpperCase() + '_IDENTITY_UNAVAILABLE'); }
    else if (candidates[0].sha256 !== expected.sha256) { block('DEPENDENCY_UNAVAILABLE'); block(kind === 'runtime' ? 'RUNTIME_IDENTITY_MISMATCH' : kind.toUpperCase() + '_IDENTITY_MISMATCH'); }
  };
  const runtime = pkg.replayCompatibility.runtime;
  if (!runtime) { block('DEPENDENCY_UNAVAILABLE'); block('RUNTIME_NOT_PINNED'); }
  else compare({ kind: 'runtime', ...runtime }, 'runtime');
  for (const dependency of pkg.dependencies) {
    if (dependency.availability !== 'included' || !dependency.sha256) {
      block('DEPENDENCY_UNAVAILABLE');
      block(dependency.kind === 'data' ? 'DATA_DEPENDENCY_NOT_INCLUDED'
        : dependency.kind === 'model' ? 'MODEL_NOT_INCLUDED' : 'LICENSE_NOT_INCLUDED');
      continue;
    }
    // A verified native bundle has a separate package-payload digest. The
    // host inventory identifies its native manifest, not the bundle JSON.
    const entry = pkg.entries.find(item => item.id === dependency.entryId);
    if (dependency.kind === 'data' && (isReviewedSyntheticPack(dependency) || isNativeSyntheticPackBundle(entry?.data))) {
      const manifestHash = verified.get(dependency.id + '\0' + dependency.version);
      if (!manifestHash) { block('DEPENDENCY_UNAVAILABLE'); block('DATA_IDENTITY_UNAVAILABLE'); continue; }
      compare({ kind: 'data', id: dependency.id, version: dependency.version, sha256: manifestHash }, 'data');
    } else compare({ kind: dependency.kind, id: dependency.id, version: dependency.version, sha256: dependency.sha256 }, dependency.kind);
  }
  return { status: blocked ? 'blocked' : 'identities-matched', blockers: [...blockers].sort() };
}

/** Bind the manifest-only preflight to the validated native history. An inert import can still succeed. */
function assessNativeHistoryBindings(project: Readonly<ProjectEnvelope>, pkg: ResearchPackage,
  inventory: ReplayIdentityInventory | null, readiness: ReplayReadiness): ReplayReadiness {
  const blockers = new Set(readiness.blockers);
  let blocked = readiness.status === 'blocked';
  const block = (code: string) => {
    blocked = true;
    if (blockers.size < 64) blockers.add(code);
  };
  const bind = (kind: 'data' | 'model', id: string, version: string, sha256: string) => {
    const prefix = kind.toUpperCase();
    const declaration = pkg.dependencies.find(item => item.kind === kind && item.id === id && item.version === version);
    if (!declaration) { block(prefix + '_IDENTITY_UNAVAILABLE'); block('DEPENDENCY_UNAVAILABLE'); }
    // The native digest identifies the pack manifest or model, independently of the
    // canonical package entry's payload digest. Compare it only with native inventory.
    const identity = inventory?.state === 'available'
      ? inventory.identities.find(item => item.kind === kind && item.id === id && item.version === version) : undefined;
    if (!identity) { block(prefix + '_IDENTITY_UNAVAILABLE'); block('DEPENDENCY_UNAVAILABLE'); }
    else if (identity.sha256 !== sha256) { block(prefix + '_IDENTITY_MISMATCH'); block('DEPENDENCY_UNAVAILABLE'); }
  };
  for (const revision of project.revisions) for (const pack of revision.document.packs)
    bind('data', pack.id, pack.version, pack.manifestSHA256);
  for (const run of project.runs) {
    for (const pack of run.packs) bind('data', pack.id, pack.version, pack.manifestSHA256);
    for (const model of run.manifest.models) bind('model', model.id, model.version, model.sha256);
  }
  return { status: blocked ? 'blocked' : 'identities-matched', blockers: [...blockers].sort() };
}

const captureBytes = 512 * 1024, encoder = new TextEncoder();
function exactFields(value: unknown, fields: readonly string[]): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).sort().join(',') === [...fields].sort().join(','));
}
function validCaptureShape(value: unknown): value is RetainedRunCapture {
  if (!exactFields(value, ['runId', 'events', 'artifacts']) || typeof value.runId !== 'string' || !Array.isArray(value.artifacts)) return false;
  const events = value.events;
  const validEvents = exactFields(events, ['status', 'value']) && events.status === 'retained'
    || exactFields(events, ['status', 'reason']) && events.status === 'unavailable'
      && typeof events.reason === 'string' && ['not-retained', 'not-accessible', 'capture-budget'].includes(events.reason);
  if (!validEvents) return false;
  return value.artifacts.every(item => exactFields(item, ['artifactId', 'status', 'reason']) && item.status === 'unavailable'
    && typeof item.artifactId === 'string' && typeof item.reason === 'string'
      && ['not-retained', 'not-accessible', 'unsupported-format', 'redacted'].includes(item.reason)
    || exactFields(item, ['artifactId', 'status', 'summary', 'source', 'format', 'kind', 'rowType', 'provenance', 'value', 'durability'])
      && item.status === 'retained' && typeof item.artifactId === 'string');
}
function historyGap(value: JsonValue): boolean {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const record = value as Record<string, JsonValue>;
  return record.gap === true || record.truncated === true || Array.isArray(record.events)
    && record.events.some(event => Boolean(event && typeof event === 'object' && !Array.isArray(event) && (event as Record<string, JsonValue>).type === 'gap'))
    || Array.isArray(record.pages) && record.pages.some(page => historyGap(page));
}
function partialEventScope(value: JsonValue): boolean {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const record = value as Record<string, JsonValue>;
  return record.scope === 'retained-live-session-ring' || Array.isArray(record.pages) && record.pages.some(page => partialEventScope(page));
}

/** Seal only validated native project text plus explicit non-retained-content descriptors. */
export async function createProjectResearchPackage(store: ProjectStore, projectId: string,
  declarations: NativePackageDeclarations, hashText: ResearchPackageHash,
  captureRetainedRun?: CaptureRetainedRun, syntheticPacks: readonly NativeSyntheticPackBundle[] = [],
  retainedPlaneDiagnostic?: RetainedPlaneExportPhaseCell): Promise<{ manifest: ResearchPackage; text: string }> {
  retainedPlaneDiagnostic?.mark('RECORD_DEPENDENCY_DRAFT');
  inspect(declarations);
  const capturedDeclarations = copy(declarations);
  inspect(syntheticPacks);
  if (!Array.isArray(syntheticPacks) || syntheticPacks.length > 1) throw new ResearchPackageError('VALIDATION_FAILED');
  const capturedPacks = copy(syntheticPacks);
  const nativeText = await store.export(projectId), project = freeze(projectEnvelope(nativeText)), latest = latestDocument(project);
  const sourceText = JSON.stringify(latest.source), inputText = JSON.stringify(latest.input);
  if (typeof sourceText !== 'string' || typeof inputText !== 'string') throw new ResearchPackageError('VALIDATION_FAILED');
  const entries: ResearchEntryDraft[] = [
    { id: 'entry:native-project', kind: 'evidence', path: 'project/native-project.json.txt', required: true, availability: 'included', data: nativeText },
    { id: 'entry:source-snapshot', kind: 'source', path: 'source/current-snapshot.json.txt', required: true, availability: 'included', data: sourceText },
    { id: 'entry:input-snapshot', kind: 'inputs', path: 'inputs/current-snapshot.json.txt', required: true, availability: 'included', data: inputText }
  ];
  const { packs, models, packDeclarations, modelDeclarations, retainedPlanePacks, conflicts } = await nativeReferences(project);
  const dependencies: ResearchDependencyDraft[] = [];
  const includedPacks = new Set<string>();
  for (const bundle of capturedPacks) {
    const matches = [...packs.values()].filter(isReviewedSyntheticPack);
    if (matches.length !== 1 || conflicts.has('PACK_REFERENCE_IDENTITY_CONFLICT')) throw new ResearchPackageError('VALIDATION_FAILED');
    const pack = matches[0];
    const data = await verifyNativeSyntheticPackBundle(bundle, { id: pack.id, version: pack.version, manifestSHA256: pack.sha256 }, hashText);
    const entryId = 'entry:synthetic-native-pack';
    entries.push({ id: entryId, kind: 'dependency', dependencyKind: 'data', path: 'dependencies/synthetic-native-pack.json',
      required: true, availability: 'included', data: data as unknown as JsonValue });
    dependencies.push({ kind: 'data', id: pack.id, version: pack.version, availability: 'included', entryId });
    const notices = syntheticSourceNotices(data);
    entries.push({ id: 'entry:synthetic-source-notices', kind: 'evidence', path: 'evidence/synthetic-source-notices.json',
      required: true, availability: 'included', data: notices });
    for (const source of notices.sources) dependencies.push({ kind: 'license', id: source.id, version: source.version,
      availability: 'unavailable', unavailableReason: 'rights-unresolved', rightsStatus: 'unresolved' });
    includedPacks.add(pack.id + '\0' + pack.version);
  }
  for (const reference of packs.values()) if (!includedPacks.has(reference.id + '\0' + reference.version)) {
    const retained = retainedPlanePacks.get([reference.id, reference.version, reference.sha256].join('\0'));
    dependencies.push(retained
      ? { kind: 'data', id: reference.id, version: reference.version, availability: 'reference-only',
        sha256: retained.sha256, bytes: retained.bytes }
      : { kind: 'data', id: reference.id, version: reference.version,
        availability: 'unavailable', unavailableReason: 'not-accessible' });
  }
  if (retainedPlanePacks.size) dependencies.push({ kind: 'license', id: retainedPlaneLicense.id,
    version: retainedPlaneLicense.version, availability: 'unavailable', unavailableReason: 'rights-unresolved', rightsStatus: 'unresolved' });
  for (const reference of models.values()) dependencies.push({ kind: 'model', id: reference.id, version: reference.version,
    availability: 'unavailable', unavailableReason: 'not-accessible' });
  entries.push({ id: 'entry:dependency-rights', kind: 'evidence', path: 'evidence/dependency-rights.json',
    required: true, availability: 'included', data: { basis: 'exporter-disclosure-only', dependencies: await dependencyRightsRows(dependencies, project) } });
  if (!captureRetainedRun) entries.push({ id: 'entry:events', kind: 'events', path: 'events/session-log.json', required: true,
    availability: 'unavailable', unavailableReason: 'not-retained' });
  const artifactIndex = project.runs.map(run => ({ runId: run.runId, artifacts: run.artifacts }));
  entries.push({ id: 'entry:artifact-index', kind: 'evidence', path: 'artifacts/index.json.txt', required: true,
    availability: 'included', data: JSON.stringify(artifactIndex) });
  const completenessReasons = new Set<string>();
  let eventRows: JsonValue[] = [], eventBytes = 0, artifactBytes = 0, artifactOrdinal = 0;
  const coverageRuns: JsonValue[] = [];
  if (!captureRetainedRun) {
    completenessReasons.add('NATIVE_EVENT_LOG_NOT_RETAINED');
  } else {
    for (const run of project.runs) {
      let capture: RetainedRunCapture | undefined;
      try {
        const raw = await captureRetainedRun(run);
        if (exactFields(raw, ['runId', 'events', 'artifacts'])) {
          inspect(raw);
          if (raw.runId === run.runId && validCaptureShape(raw)) capture = copy(raw) as RetainedRunCapture;
        }
      } catch { /* individual missing/corrupt captures are described as unavailable below */ }
      let eventRow: JsonValue;
      if (capture?.events?.status === 'retained') {
        try {
          inspect(capture.events.value);
          const row: JsonValue = { runId: run.runId, status: 'retained', events: capture.events.value };
          const size = encoder.encode(canonical(row)).length;
          if (eventBytes + size <= captureBytes) { eventRow = row; eventBytes += size; }
          else { eventRow = { runId: run.runId, status: 'unavailable', reason: 'not-retained' }; completenessReasons.add('EVENT_CAPTURE_BUDGET_EXCEEDED'); }
          if (historyGap(capture.events.value)) completenessReasons.add('NATIVE_EVENT_HISTORY_GAP');
          if (partialEventScope(capture.events.value)) completenessReasons.add('NATIVE_EVENT_HISTORY_PARTIAL_SCOPE');
        } catch { eventRow = { runId: run.runId, status: 'unavailable', reason: 'not-accessible' }; completenessReasons.add('NATIVE_EVENT_LOG_NOT_RETAINED'); }
      } else {
        const reason = capture?.events?.status === 'unavailable' ? capture.events.reason : 'not-accessible';
        eventRow = { runId: run.runId, status: 'unavailable', reason: reason === 'capture-budget' ? 'not-retained' : reason };
        completenessReasons.add(reason === 'capture-budget' ? 'EVENT_CAPTURE_BUDGET_EXCEEDED' : 'NATIVE_EVENT_LOG_NOT_RETAINED');
      }
      eventRows.push(eventRow);
      const capturedArtifacts = new Map<string, RetainedArtifactCapture[]>();
      for (const item of capture?.artifacts ?? []) {
        const list = capturedArtifacts.get(item.artifactId) ?? []; list.push(item); capturedArtifacts.set(item.artifactId, list);
      }
      for (const summary of run.artifacts) {
        const ordinal = artifactOrdinal++, captures = capturedArtifacts.get(summary.id) ?? [];
        let draft: ResearchEntryDraft = { id: `entry:artifact-data:${ordinal}`, kind: 'artifact-data',
          path: `artifacts/run-${project.runs.indexOf(run)}/artifact-${run.artifacts.indexOf(summary)}.json`,
          required: false, availability: 'unavailable', unavailableReason: 'not-accessible' };
        if (captures.length === 1 && captures[0].status === 'unavailable') {
          draft = { id: `entry:artifact-data:${ordinal}`, kind: 'artifact-data', path: `artifacts/run-${project.runs.indexOf(run)}/artifact-${run.artifacts.indexOf(summary)}.json`,
            required: false, availability: 'unavailable', unavailableReason: captures[0].reason };
        } else if (captures.length === 1 && captures[0].status === 'retained') {
          const item = captures[0];
          try {
            const payload = { format: item.format, kind: item.kind, value: item.value, rowType: item.rowType,
              source: item.source, provenance: item.provenance };
            const valueBytes = encoder.encode(canonical(item.value)).length;
            if (canonical(item.summary) !== canonical(summary) || item.summary.id !== summary.id || item.summary.runId !== run.runId
              || canonical(item.source) !== canonical(run.source) || item.kind !== summary.kind || item.summary.kind !== item.kind
              || item.format !== 'json' && item.format !== 'table'
              || canonical(item.provenance) !== canonical(summary.provenance) || item.summary.bytes !== valueBytes
              || await hashText(canonical(payload)) !== summary.hash || !['memory', 'indexeddb'].includes(item.durability)) {
              throw new Error('capture identity mismatch');
            }
            const data = JSON.stringify({ summary: item.summary, source: item.source, format: item.format,
              kind: item.kind, rowType: item.rowType, provenance: item.provenance, value: item.value, durability: item.durability });
            const entryBytes = encoder.encode(data).length;
            if (entryBytes > captureBytes || artifactBytes + entryBytes > captureBytes) {
              draft = { id: `entry:artifact-data:${ordinal}`, kind: 'artifact-data', path: `artifacts/run-${project.runs.indexOf(run)}/artifact-${run.artifacts.indexOf(summary)}.json`,
                required: false, availability: 'unavailable', unavailableReason: 'not-retained' };
              completenessReasons.add('ARTIFACT_CAPTURE_BUDGET_EXCEEDED');
            } else {
              draft = { id: `entry:artifact-data:${ordinal}`, kind: 'artifact-data', path: `artifacts/run-${project.runs.indexOf(run)}/artifact-${run.artifacts.indexOf(summary)}.json`,
                required: false, availability: 'included', data };
              artifactBytes += entryBytes;
            }
          } catch { draft = { id: `entry:artifact-data:${ordinal}`, kind: 'artifact-data', path: `artifacts/run-${project.runs.indexOf(run)}/artifact-${run.artifacts.indexOf(summary)}.json`,
            required: false, availability: 'unavailable', unavailableReason: 'not-accessible' }; }
        }
        if (captures.length !== 1 || captures[0]?.status !== 'retained' && captures[0]?.status !== 'unavailable') completenessReasons.add('ARTIFACT_PAYLOADS_NOT_ACCESSIBLE');
        if (draft.availability !== 'included' && draft.unavailableReason !== 'not-retained') completenessReasons.add('ARTIFACT_PAYLOADS_NOT_ACCESSIBLE');
        entries.push(draft);
        coverageRuns.push({ runId: run.runId, artifactId: summary.id, status: draft.availability === 'included' ? 'included' : 'unavailable',
          ...(draft.availability === 'unavailable' ? { reason: draft.unavailableReason } : {}) });
      }
      if (capture?.artifacts.some(item => item.status === 'unavailable' && item.reason === 'not-retained')) completenessReasons.add('ARTIFACT_CAPTURE_BUDGET_EXCEEDED');
    }
    const eventsData = JSON.stringify(eventRows), eventDataBytes = encoder.encode(eventsData).length;
    const eventsEntry: ResearchEntryDraft = eventDataBytes <= captureBytes
      ? { id: 'entry:events', kind: 'events', path: 'events/session-log.json', required: true, availability: 'included', data: eventsData }
      : { id: 'entry:events', kind: 'events', path: 'events/session-log.json', required: true, availability: 'unavailable', unavailableReason: 'not-retained' };
    if (eventDataBytes > captureBytes) completenessReasons.add('EVENT_CAPTURE_BUDGET_EXCEEDED');
    entries.splice(3, 0, eventsEntry);
    entries.push({ id: 'entry:retained-evidence-coverage', kind: 'evidence', path: 'evidence/retained-capture-coverage.json', required: true,
      availability: 'included', data: JSON.stringify({ eventBudgetBytes: captureBytes, artifactBudgetBytes: captureBytes,
        eventBytes, artifactBytes, runs: coverageRuns, boundedCapture: true }) });
  }
  if (!captureRetainedRun) {
    completenessReasons.add('ARTIFACT_PAYLOADS_NOT_ACCESSIBLE');
    for (let runIndex = 0; runIndex < project.runs.length; runIndex++) {
      for (let artifactIndex = 0; artifactIndex < project.runs[runIndex].artifacts.length; artifactIndex++) {
        entries.push({ id: `entry:artifact-data:${artifactOrdinal++}`, kind: 'artifact-data',
          path: `artifacts/run-${runIndex}/artifact-${artifactIndex}.json`, required: false,
          availability: 'unavailable', unavailableReason: 'not-accessible' });
      }
    }
  }
  const dependencyDeclaration = JSON.stringify({ packs: [...packDeclarations.values()], models: [...modelDeclarations.values()],
    runtime: capturedDeclarations.runtime ?? null, dependencyInventory: capturedDeclarations.dependencyInventory ?? 'unknown',
    rightsAssessment: 'unresolved', conflicts: [...conflicts].sort(),
    ...(retainedPlanePacks.size ? { retainedPlanePackReferences: [...retainedPlanePacks.values()] } : {}) });
  entries.push({ id: 'entry:dependency-declarations', kind: 'evidence', path: 'dependencies/host-declarations.json.txt',
    required: true, availability: 'included', data: dependencyDeclaration });
  if (entries.length > researchPackageLimits.entries || dependencies.length > researchPackageLimits.dependencies) {
    throw new ResearchPackageError('RESOURCE_LIMIT');
  }
  const draft: ResearchPackageDraft = { packageId: capturedDeclarations.packageId, createdAt: capturedDeclarations.createdAt,
    producer: { ...capturedDeclarations.producer }, completeness: { requestedState: 'incomplete',
      dependencyInventory: capturedDeclarations.dependencyInventory ?? 'unknown', reasons: [
        ...completenessReasons, ...(captureRetainedRun ? ['RETAINED_EVIDENCE_CAPTURE_BOUNDED'] : []),
        'MODEL_BODY_INVENTORY_UNAVAILABLE', 'RIGHTS_NOT_ASSESSED', ...conflicts] }, replayCompatibility: { state: 'requires-dependencies' }, entries, dependencies };
  // The generic seal maps all JSON admission errors to VALIDATION_FAILED.
  // Narrow the failure for the hosted fixture without logging any content.
  if (retainedPlaneDiagnostic) {
    for (const dependency of dependencies) {
      retainedPlaneDiagnostic.mark(dependency.kind === 'data' ? 'DRAFT_DATA'
        : dependency.kind === 'license' ? 'DRAFT_LICENSE' : 'DRAFT_OTHER_DEPENDENCY');
      inspect(dependency);
    }
    for (const entry of entries) {
      retainedPlaneDiagnostic.mark(entry.id === 'entry:dependency-rights' ? 'DRAFT_RIGHTS' : 'DRAFT_OTHER_ENTRY');
      inspect(entry);
    }
    retainedPlaneDiagnostic.mark('DRAFT_ENVELOPE');
    inspect(draft);
    retainedPlaneDiagnostic.mark('PACKAGE_SEAL');
  }
  return sealResearchPackage(draft, hashText);
}

async function verifyIncludedArtifacts(project: Readonly<ProjectEnvelope>, pkg: ResearchPackage, hashText: ResearchPackageHash): Promise<{
  retained: readonly ImportedArtifactEvidence[]; missing: boolean;
}> {
  const expected = new Map<string, { run: ProjectRun; summary: ArtifactSummary; path: string }>();
  let ordinal = 0;
  for (const [runIndex, run] of project.runs.entries()) for (const [index, summary] of run.artifacts.entries()) {
    expected.set('entry:artifact-data:' + ordinal++, { run, summary, path: 'artifacts/run-' + runIndex + '/artifact-' + index + '.json' });
  }
  const retained: ImportedArtifactEvidence[] = [];
  let bytes = 0, missing = false;
  for (const entry of pkg.entries.filter(item => item.kind === 'artifact-data')) {
    const binding = expected.get(entry.id);
    if (!binding || entry.path !== binding.path || entry.required) throw new ResearchPackageError('VALIDATION_FAILED');
    expected.delete(entry.id);
    if (entry.availability !== 'included') { missing = true; continue; }
    if (typeof entry.data !== 'string') throw new ResearchPackageError('VALIDATION_FAILED');
    bytes += encoder.encode(entry.data).length;
    if (bytes > captureBytes) throw new ResearchPackageError('RESOURCE_LIMIT');
    let value: unknown;
    try { value = parseJSON(entry.data); } catch { throw new ResearchPackageError('VALIDATION_FAILED'); }
    if (!exactFields(value, ['summary', 'source', 'format', 'kind', 'rowType', 'provenance', 'value', 'durability'])
      || !['json', 'table'].includes(value.format as string)
      || !['material', 'structure', 'property', 'recipe', 'route', 'targetRouteOutcome', 'evaluation', 'cost', 'candidate', 'evidence', 'generic'].includes(value.rowType as string)
      || !['memory', 'indexeddb'].includes(value.durability as string)
      || value.kind !== binding.summary.kind || canonical(value.summary) !== canonical(binding.summary)
      || canonical(value.source) !== canonical(binding.run.source) || canonical(value.provenance) !== canonical(binding.summary.provenance)
      || value.format === 'table' && (!Array.isArray(value.value) || !value.value.every(row => row && typeof row === 'object' && !Array.isArray(row))))
      throw new ResearchPackageError('INTEGRITY_MISMATCH');
    const payload = { format: value.format, kind: value.kind, value: value.value, rowType: value.rowType,
      source: value.source, provenance: value.provenance };
    if (encoder.encode(canonical(value.value)).length !== binding.summary.bytes || await hashText(canonical(payload)) !== binding.summary.hash)
      throw new ResearchPackageError('INTEGRITY_MISMATCH');
    retained.push({ originalProjectId: project.id, runId: binding.run.runId, summary: value.summary,
      source: value.source, format: value.format, kind: value.kind, rowType: value.rowType,
      provenance: value.provenance, value: value.value, originalDurability: value.durability } as unknown as ImportedArtifactEvidence);
  }
  // Artifact payload declarations are optional in the package profile. An
  // omitted declaration does not invalidate the native history.
  return { retained: freeze(retained), missing: missing || expected.size > 0 };
}

/** Bind descriptive inventories to the embedded history. These checks establish
 * internal consistency only; the original project and declarations remain untrusted. */
async function verifyContentInventories(project: Readonly<ProjectEnvelope>, pkg: ResearchPackage) {
  const readInventory = (id: string, path: string): unknown | undefined => {
    const entry = pkg.entries.find(item => item.id === id);
    // Older packages may omit an inventory. Report the gap without inventing it.
    if (!entry) return undefined;
    if (entry.kind !== 'evidence' || entry.path !== path || !entry.required ||
      entry.availability !== 'included' || entry.data === undefined) throw new ResearchPackageError('INTEGRITY_MISMATCH');
    try { return typeof entry.data === 'string' ? parseJSON(entry.data) : entry.data; }
    catch { throw new ResearchPackageError('INTEGRITY_MISMATCH'); }
  };
  const index = readInventory('entry:artifact-index', 'artifacts/index.json.txt');
  if (index !== undefined && canonical(index) !== canonical(project.runs.map(run => ({ runId: run.runId, artifacts: run.artifacts }))))
    throw new ResearchPackageError('INTEGRITY_MISMATCH');
  const declarations = readInventory('entry:dependency-declarations', 'dependencies/host-declarations.json.txt');
  let retainedPlaneDeclaration = 'not-applicable' as 'not-applicable' | 'history-consistent' | 'legacy-unavailable';
  const refs = await nativeReferences(project);
  if (declarations !== undefined) {
    const hasRetainedDeclaration = exactFields(declarations,
      ['packs','models','runtime','dependencyInventory','rightsAssessment','conflicts','retainedPlanePackReferences']);
    const legacyDeclaration = exactFields(declarations, ['packs','models','runtime','dependencyInventory','rightsAssessment','conflicts']);
    if ((!hasRetainedDeclaration && !legacyDeclaration) ||
      canonical(declarations.packs) !== canonical(hasRetainedDeclaration
        ? [...refs.packDeclarations.values()] : [...refs.nativePackDeclarations.values()]) ||
      canonical(declarations.models) !== canonical([...refs.modelDeclarations.values()]) ||
      canonical(declarations.conflicts) !== canonical([...(hasRetainedDeclaration ? refs.conflicts : refs.nativeConflicts)].sort()) ||
      declarations.rightsAssessment !== 'unresolved' || declarations.dependencyInventory !== pkg.completeness.dependencyInventory)
      throw new ResearchPackageError('INTEGRITY_MISMATCH');
    if (hasRetainedDeclaration) {
      if (canonical(declarations.retainedPlanePackReferences) !== canonical([...refs.retainedPlanePacks.values()]))
        throw new ResearchPackageError('INTEGRITY_MISMATCH');
      retainedPlaneDeclaration = 'history-consistent';
    } else if (refs.retainedPlanePacks.size) retainedPlaneDeclaration = 'legacy-unavailable';
    for (const [kind, references] of [['data', refs.packs], ['model', refs.models]] as const) {
      const missing = [...references.values()].filter(ref => !pkg.dependencies.some(dep => dep.kind === kind && dep.id === ref.id && dep.version === ref.version));
      if (missing.some(ref => !(kind === 'data' && retainedPlaneDeclaration === 'legacy-unavailable' &&
        refs.retainedPlanePacks.has([ref.id, ref.version, ref.sha256].join('\0')))) )
        throw new ResearchPackageError('INTEGRITY_MISMATCH');
    }
  } else if (refs.retainedPlanePacks.size) retainedPlaneDeclaration = 'legacy-unavailable';
  const rights = readInventory('entry:dependency-rights', 'evidence/dependency-rights.json');
  if (rights !== undefined && canonical(rights) !== canonical({
    basis: 'exporter-disclosure-only', dependencies: await dependencyRightsRows(pkg.dependencies, project,
      retainedPlaneDeclaration !== 'legacy-unavailable')
  })) throw new ResearchPackageError('INTEGRITY_MISMATCH');
  return { artifactIndex: index === undefined ? 'legacy-unavailable' as const : 'history-consistent' as const,
    dependencyDeclarations: declarations === undefined ? 'legacy-unavailable' as const :
      retainedPlaneDeclaration === 'legacy-unavailable' ? 'legacy-unavailable' as const : 'history-consistent' as const,
    rightsDisclosure: rights === undefined ? 'legacy-unavailable' as const : 'manifest-consistent' as const };
}

/** Inspect only verified package evidence; no project import or artifact registration. */
export async function inspectProjectResearchPackageArtifacts(text: string, services: ProjectServices, hashText: ResearchPackageHash) {
  const checked = await validateResearchPackageJSON(text, hashText), entries = checked.manifest.entries;
  const entry = (id: string, kind: ResearchEntryDraft['kind']) => entries.find(item => item.id === id && item.kind === kind
    && item.required && item.availability === 'included' && typeof item.data === 'string')?.data;
  const nativeText = entry('entry:native-project', 'evidence'), sourceText = entry('entry:source-snapshot', 'source'), inputText = entry('entry:input-snapshot', 'inputs');
  if (typeof nativeText !== 'string' || typeof sourceText !== 'string' || typeof inputText !== 'string') throw new ResearchPackageError('VALIDATION_FAILED');
  projectEnvelope(nativeText);
  const original = await validatePortableProject(nativeText, services), latest = latestDocument(original as ProjectEnvelope);
  if (JSON.stringify(latest.source) !== sourceText || JSON.stringify(latest.input) !== inputText) throw new ResearchPackageError('INTEGRITY_MISMATCH');
  const inventories = await verifyContentInventories(original, checked.manifest);
  // The owned exporter only includes the reviewed synthetic pack. Check the
  // payload even when a historical package has no source-notice entry.
  for (const dependency of checked.manifest.dependencies.filter(item => item.kind === 'data' && item.availability === 'included')) {
    const pins = [...original.revisions.flatMap(row => row.document.packs), ...original.runs.flatMap(run => run.packs)]
      .filter(pin => pin.id === dependency.id && pin.version === dependency.version);
    const bundle = entries.find(item => item.id === dependency.entryId);
    if (!pins.length || pins.some(pin => pin.manifestSHA256 !== pins[0].manifestSHA256) ||
      !isReviewedSyntheticPack(pins[0]) || !bundle || bundle.kind !== 'dependency' || bundle.availability !== 'included')
      throw new ResearchPackageError('INTEGRITY_MISMATCH');
    await verifyNativeSyntheticPackBundle(bundle.data, pins[0], hashText);
  }
  const notices = entries.find(item => item.id === 'entry:synthetic-source-notices');
  if (notices) {
    const pack = [...original.revisions.flatMap(row => row.document.packs), ...original.runs.flatMap(row => row.packs)]
      .filter(isReviewedSyntheticPack);
    const dependency = checked.manifest.dependencies.find(item => item.kind === 'data' && item.availability === 'included'
      && pack.some(pin => pin.id === item.id && pin.version === item.version));
    const bundle = entries.find(item => item.id === dependency?.entryId);
    if (!notices.required || notices.kind !== 'evidence' || notices.availability !== 'included' || !pack.length
      || pack.some(pin => pin.manifestSHA256 !== pack[0].manifestSHA256) || !bundle)
      throw new ResearchPackageError('INTEGRITY_MISMATCH');
    const verified = await verifyNativeSyntheticPackBundle(bundle.data, pack[0], hashText);
    const expected = syntheticSourceNotices(verified);
    if (canonical(notices.data) !== canonical(expected) || expected.sources.some(source =>
      !checked.manifest.dependencies.some(item => item.kind === 'license' && item.id === source.id && item.version === source.version
        && item.availability === 'unavailable' && item.unavailableReason === 'rights-unresolved' && item.rightsStatus === 'unresolved')))
      throw new ResearchPackageError('INTEGRITY_MISMATCH');
  }
  const artifacts = await verifyIncludedArtifacts(original, checked.manifest, hashText);
  return { manifest: checked.manifest, original, nativeText, artifacts, inventories };
}

/** Validate the package and return detached evidence; import only the native project through the precommit gate. */
async function restoreProjectResearchPackage(store: ProjectStore, text: string,
  options: InertPackageRestoreOptions, hashText: ResearchPackageHash, currentInventory: unknown, purpose: 'r1' | 'owned'): Promise<{
    state: ProjectState; importedInert: true; executed: false; replayPerformed: false;
    replayBlockers: string[]; missingDependencies: ResearchPackage['dependencies']; scientificQualification: 'not-assessed';
  replayReadiness: ReplayReadiness; retainedArtifacts: readonly ImportedArtifactEvidence[];
  inventories: ReturnType<typeof verifyContentInventories>;
  }> {
  const own = (key: 'newProjectId' | 'packs' | 'input' | 'signal'): unknown => {
    const descriptor = Object.getOwnPropertyDescriptor(options, key);
    if (!descriptor || !Object.hasOwn(descriptor, 'value')) throw new ResearchPackageError('VALIDATION_FAILED');
    return descriptor.value;
  };
  const signal = own('signal') as AbortSignal;
  const plainOptions = { newProjectId: own('newProjectId'), packs: own('packs'), input: own('input') };
  const capturedInventory = currentInventory === null ? null : captureReplayIdentityInventory(currentInventory);
  inspect(plainOptions);
  const capturedOptions = copy(plainOptions) as Pick<InertPackageRestoreOptions, 'newProjectId' | 'packs' | 'input'>;
  const { manifest, original, nativeText, artifacts, inventories } = await inspectProjectResearchPackageArtifacts(text, store.services, hashText);
  // Validate the recognized bundle against native history before any store
  // mutation. Its payload hash was independently checked by package validation.
  const verified = new Map<string, string>();
  const nativePacks = original.revisions.flatMap(revision => revision.document.packs)
    .concat(original.runs.flatMap(run => run.packs));
  for (const dependency of manifest.dependencies) {
    if (dependency.kind !== 'data' || dependency.availability !== 'included') continue;
    const entry = manifest.entries.find(item => item.id === dependency.entryId);
    if (!isReviewedSyntheticPack(dependency) && !isNativeSyntheticPackBundle(entry?.data)) continue;
    const matching = nativePacks.filter(pack => pack.id === dependency.id && pack.version === dependency.version);
    if (!entry || entry.availability !== 'included' || !matching.length
      || matching.some(pack => pack.manifestSHA256 !== matching[0].manifestSHA256)) throw new ResearchPackageError('VALIDATION_FAILED');
    await verifyNativeSyntheticPackBundle(entry.data, matching[0], hashText);
    verified.set(dependency.id + '\0' + dependency.version, matching[0].manifestSHA256);
  }
  const manifestReadiness = assessReplayWithNativeBundles(manifest, capturedInventory, verified);
  let missingDependencies: ResearchPackage['dependencies'] = [];
  const state = await store.import(nativeText, capturedOptions.newProjectId,
    candidate => {
      const compatible = purpose === 'r1' ? assertProjectImportCompatible : assertOwnedProjectImportCompatible;
      compatible(candidate, capturedOptions.packs, capturedOptions.input, signal);
      missingDependencies = missingNativeDependencies(candidate, manifest);
    });
  let replayReadiness = assessNativeHistoryBindings(state.project, manifest, capturedInventory, manifestReadiness);
  if (artifacts.missing || Object.values(inventories).includes('legacy-unavailable')) {
    const blockers = new Set(replayReadiness.blockers);
    const block = (code: string) => {
      if (!blockers.has(code) && blockers.size >= 64) blockers.delete([...blockers].sort().at(-1)!);
      blockers.add(code);
    };
    if (artifacts.missing) block('ARTIFACT_PAYLOADS_NOT_ACCESSIBLE');
    if (Object.values(inventories).includes('legacy-unavailable')) block('RESEARCH_INVENTORY_UNAVAILABLE');
    replayReadiness = { status: 'blocked', blockers: [...blockers].sort() };
  }
  return { state, retainedArtifacts: artifacts.retained, inventories, importedInert: true, executed: false, replayPerformed: false,
    replayBlockers: [...replayReadiness.blockers],
    missingDependencies,
    scientificQualification: 'not-assessed', replayReadiness };
}

/** Existing startup imports retain the R1 input-shape check. */
export function restoreProjectResearchPackageInert(store: ProjectStore, text: string,
  options: InertPackageRestoreOptions, hashText: ResearchPackageHash, currentInventory: unknown) {
  return restoreProjectResearchPackage(store, text, options, hashText, currentInventory, 'r1');
}

/** Generic owned-project restoration checks identity without applying an R1 study schema. */
export function restoreOwnedProjectResearchPackageInert(store: ProjectStore, text: string,
  options: InertPackageRestoreOptions, hashText: ResearchPackageHash) {
  return restoreProjectResearchPackage(store, text, options, hashText, null, 'owned');
}
