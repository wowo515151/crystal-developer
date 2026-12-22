import type { JsonValue } from '../../contracts/generated/dtos.js';
import { inspectJson } from '../../contracts/src/json.ts';
import { canonical, copy, freeze, ImportError, parseJSON } from '../../imports/src/json.ts';

export const researchPackageLimits = Object.freeze({ bytes: 2_097_152, entries: 256, dependencies: 256, pathLength: 240 });
export type ResearchEntryKind = 'source' | 'inputs' | 'events' | 'artifact-data' | 'evidence' | 'dependency';
export type ResearchDependencyKind = 'data' | 'model' | 'license';
export type ResearchAvailability = 'included' | 'reference-only' | 'unavailable';
export type ResearchPackageErrorCode = 'VALIDATION_FAILED' | 'RESOURCE_LIMIT' | 'INTEGRITY_MISMATCH' | 'REFERENCE_UNRESOLVED';

export class ResearchPackageError extends Error {
  readonly code: ResearchPackageErrorCode;
  constructor(code: ResearchPackageErrorCode) { super('Research package rejected: ' + code); this.name = 'ResearchPackageError'; this.code = code; }
}

export interface ResearchReference {
  dependencyKind: ResearchDependencyKind; id: string; version: string; sha256: string; bytes: number;
}
export interface ResearchPackageEntry {
  id: string; kind: ResearchEntryKind; path: string; required: boolean; availability: ResearchAvailability;
  sha256: string | null; bytes: number | null; data?: JsonValue; reference?: ResearchReference;
  /** A producer declaration about omission, never a verified rights determination. */
  unavailableReason?: 'not-retained' | 'not-accessible' | 'rights-unresolved' | 'not-redistributable' | 'unsupported-format' | 'redacted';
  dependencyKind?: ResearchDependencyKind;
}
export interface ResearchDependency {
  kind: ResearchDependencyKind; id: string; version: string; availability: ResearchAvailability;
  sha256: string | null; bytes: number | null; entryId?: string;
  unavailableReason?: ResearchPackageEntry['unavailableReason'];
  rightsStatus?: 'unresolved' | 'evidence-recorded'; rightsEvidenceEntryId?: string;
}
export interface ResearchPackage {
  schema: 1; format: 'crystal-research-package'; packageVersion: 1; packageId: string; createdAt: string;
  /** Optional for historical v1 packages. Included in the canonical manifest digest when present. */
  formatCapability?: 'unavailable-reason:not-redistributable@1';
  producer: { id: string; version: string };
  completeness: { requestedState: 'complete' | 'incomplete' | 'abstained'; state: 'complete' | 'incomplete' | 'abstained'; dependencyInventory: 'complete' | 'incomplete' | 'unknown'; reasons: string[] };
  replayCompatibility: { state: 'not-assessed' | 'requires-dependencies' | 'declared-compatible'; runtime: { id: string; version: string; sha256: string } | null; blockers: string[] };
  entries: ResearchPackageEntry[]; dependencies: ResearchDependency[];
  integrity: { sha256: string; bytes: number };
}

type EntryDraftBase = { id: string; kind: ResearchEntryKind; path: string; required: boolean; dependencyKind?: ResearchDependencyKind };
export type ResearchEntryDraft =
  | (EntryDraftBase & { availability: 'included'; data: JsonValue })
  | (EntryDraftBase & { availability: 'reference-only'; reference: ResearchReference })
  | (EntryDraftBase & { availability: 'unavailable'; unavailableReason: NonNullable<ResearchPackageEntry['unavailableReason']> });
type DependencyDraftBase = { kind: ResearchDependencyKind; id: string; version: string; rightsStatus?: 'unresolved' | 'evidence-recorded'; rightsEvidenceEntryId?: string };
export type ResearchDependencyDraft =
  | (DependencyDraftBase & { availability: 'included'; entryId: string })
  | (DependencyDraftBase & { availability: 'reference-only'; sha256: string; bytes: number })
  | (DependencyDraftBase & { availability: 'unavailable'; unavailableReason: NonNullable<ResearchPackageEntry['unavailableReason']> });
export interface ResearchPackageDraft {
  packageId: string; createdAt: string; producer: { id: string; version: string };
  completeness: { requestedState: 'complete' | 'incomplete' | 'abstained'; dependencyInventory: 'complete' | 'incomplete' | 'unknown'; reasons: string[] };
  replayCompatibility: { state: 'not-assessed' } | { state: 'requires-dependencies' } | { state: 'declared-compatible'; runtime: { id: string; version: string; sha256: string } };
  entries: ResearchEntryDraft[]; dependencies: ResearchDependencyDraft[];
}
/** Describes entries whose payload is not embedded in a validated package. */
export type ResearchPackageContentGap = Readonly<Pick<ResearchPackageEntry, 'id' | 'kind' | 'path' | 'required'> &
  ({ availability: 'unavailable'; reason: NonNullable<ResearchPackageEntry['unavailableReason']> }
   | { availability: 'reference-only'; reason: null })>;

export function researchPackageContentGaps(manifest: ResearchPackage): readonly ResearchPackageContentGap[] {
  const gaps: ResearchPackageContentGap[] = [];
  for (const entry of manifest.entries) {
    const { id, kind, path, required, availability } = entry;
    if (availability === 'unavailable') gaps.push({ id, kind, path, required, availability, reason: entry.unavailableReason! });
    else if (availability === 'reference-only') gaps.push({ id, kind, path, required, availability, reason: null });
  }
  return freeze(gaps);
}

export interface ResearchPackageHash { (canonicalUTF8Text: string): Promise<string> }
export interface ValidatedResearchPackage {
  manifest: ResearchPackage;
  validation: { state: 'validated-inert-data'; stages: readonly ['raw-json', 'schema-and-paths', 'payload-integrity', 'reference-closure', 'manifest-integrity']; includedEntries: number; referencedEntries: number; unavailableEntries: number };
}

const digest = /^[a-f0-9]{64}$/;
const identifier = /^[A-Za-z0-9][A-Za-z0-9:_.@/-]{0,159}$/;
const reasonCodes = /^[A-Z][A-Z0-9_]{0,63}$/;
const unavailableReasons = new Set(['not-retained', 'not-accessible', 'rights-unresolved', 'not-redistributable', 'unsupported-format', 'redacted']);
const nonRedistributableCapability = 'unavailable-reason:not-redistributable@1' as const;
const encoder = new TextEncoder();
function fail(code: ResearchPackageErrorCode): never { throw new ResearchPackageError(code); }
function record(value: unknown): value is Record<string, unknown> { return Boolean(value && typeof value === 'object' && !Array.isArray(value)); }
function exact(value: unknown, keys: readonly string[]): asserts value is Record<string, unknown> {
  if (!record(value) || Object.keys(value).sort().join(',') !== [...keys].sort().join(',')) fail('VALIDATION_FAILED');
}
function text(value: unknown, max = 200): asserts value is string {
  if (typeof value !== 'string' || !value.trim() || value.length > max) fail('VALIDATION_FAILED');
}
function id(value: unknown): asserts value is string { text(value, 160); if (!identifier.test(value)) fail('VALIDATION_FAILED'); }
function hash(value: unknown): asserts value is string { if (typeof value !== 'string' || !digest.test(value)) fail('VALIDATION_FAILED'); }
function byteCount(value: unknown): asserts value is number { if (!Number.isSafeInteger(value) || (value as number) < 0) fail('VALIDATION_FAILED'); }
function member(value: unknown, choices: readonly string[]): boolean { return typeof value === 'string' && choices.includes(value); }
function pathValue(value: unknown): asserts value is string {
  text(value, researchPackageLimits.pathLength);
  if (value.startsWith('/') || value.includes('\\') || value.includes(':') || value.includes('%') || value.includes('\0')
    || !/^[A-Za-z0-9._/-]+$/.test(value) || value.split('/').some(part => !part || part === '.' || part === '..')) fail('VALIDATION_FAILED');
}
function reasonList(value: unknown): asserts value is string[] {
  if (!Array.isArray(value) || value.length > 64 || value.some(item => typeof item !== 'string' || !reasonCodes.test(item))) fail('VALIDATION_FAILED');
}
function canonicalBytes(value: unknown): { text: string; bytes: number } {
  inspectJson(value, { maxBytes: researchPackageLimits.bytes, maxDepth: 40, maxNodes: 100_000, maxArrayLength: 10_000, maxProperties: 128 });
  const text = canonical(value);
  const bytes = encoder.encode(text).length;
  if (bytes > researchPackageLimits.bytes) fail('RESOURCE_LIMIT');
  return { text, bytes };
}
function ensureHash(value: string): void { if (!digest.test(value)) fail('INTEGRITY_MISMATCH'); }
function safeParse(textValue: string): unknown {
  try { return parseJSON(textValue); }
  catch (error) {
    if (error instanceof ImportError && error.code === 'RESOURCE_LIMIT') fail('RESOURCE_LIMIT');
    fail('VALIDATION_FAILED');
  }
}
function reasonOfDependency(item: ResearchDependency): string | null {
  if (item.availability !== 'included') return item.kind === 'model' ? 'MODEL_NOT_INCLUDED' : item.kind === 'license' ? 'LICENSE_NOT_INCLUDED' : 'DATA_DEPENDENCY_NOT_INCLUDED';
  if (item.kind === 'license' && item.rightsStatus !== 'evidence-recorded') return 'RIGHTS_EVIDENCE_MISSING';
  return null;
}
function coverageBlockers(requestedState: 'complete' | 'incomplete' | 'abstained', dependencyInventory: 'complete' | 'incomplete' | 'unknown',
  entries: readonly ResearchPackageEntry[], dependencies: readonly ResearchDependency[]): string[] {
  const blockers = new Set<string>();
  if (requestedState === 'incomplete') blockers.add('DECLARED_INCOMPLETE');
  if (dependencyInventory !== 'complete') blockers.add('DEPENDENCY_INVENTORY_INCOMPLETE');
  if (entries.some(entry => entry.required && entry.availability !== 'included')) blockers.add('REQUIRED_CONTENT_NOT_INCLUDED');
  if (dependencies.some(dependency => dependency.availability !== 'included')) blockers.add('DEPENDENCY_CONTENT_NOT_INCLUDED');
  return [...blockers].sort();
}
function replayBlockers(pkg: Omit<ResearchPackage, 'integrity'>, runtime: { id: string; version: string; sha256: string } | null): string[] {
  const blockers = new Set<string>();
  if (pkg.completeness.state !== 'complete') blockers.add('PACKAGE_CONTENT_INCOMPLETE');
  if (pkg.completeness.dependencyInventory !== 'complete') blockers.add('DEPENDENCY_INVENTORY_INCOMPLETE');
  for (const dependency of pkg.dependencies) { const reason = reasonOfDependency(dependency); if (reason) blockers.add(reason); }
  if (!pkg.dependencies.some(item => item.kind === 'license')) blockers.add('LICENSE_INVENTORY_MISSING');
  for (const dependency of pkg.dependencies.filter(item => item.kind === 'license' && item.rightsStatus === 'evidence-recorded')) {
    const evidence = pkg.entries.find(entry => entry.id === dependency.rightsEvidenceEntryId && entry.kind === 'evidence');
    if (!evidence || evidence.availability !== 'included') blockers.add('RIGHTS_EVIDENCE_NOT_INCLUDED');
  }
  if (!runtime) blockers.add('RUNTIME_NOT_PINNED');
  return [...blockers].sort();
}

function validatePathAndDescriptors(value: unknown): asserts value is ResearchPackage {
  const hasCapability = record(value) && Object.hasOwn(value, 'formatCapability');
  exact(value, ['schema', 'format', 'packageVersion', 'packageId', 'createdAt', 'producer', 'completeness', 'replayCompatibility', 'entries', 'dependencies', 'integrity',
    ...(hasCapability ? ['formatCapability'] : [])]);
  if (value.schema !== 1 || value.format !== 'crystal-research-package' || value.packageVersion !== 1) fail('VALIDATION_FAILED');
  if (hasCapability && value.formatCapability !== nonRedistributableCapability) fail('VALIDATION_FAILED');
  id(value.packageId); text(value.createdAt, 64); if (!Number.isFinite(Date.parse(value.createdAt))) fail('VALIDATION_FAILED');
  exact(value.producer, ['id', 'version']); id(value.producer.id); text(value.producer.version);
  exact(value.completeness, ['requestedState', 'state', 'dependencyInventory', 'reasons']);
  if (!member(value.completeness.requestedState, ['complete', 'incomplete', 'abstained'])
    || !member(value.completeness.state, ['complete', 'incomplete', 'abstained'])
    || !member(value.completeness.dependencyInventory, ['complete', 'incomplete', 'unknown'])) fail('VALIDATION_FAILED');
  reasonList(value.completeness.reasons);
  exact(value.replayCompatibility, ['state', 'runtime', 'blockers']);
  if (!member(value.replayCompatibility.state, ['not-assessed', 'requires-dependencies', 'declared-compatible'])) fail('VALIDATION_FAILED');
  reasonList(value.replayCompatibility.blockers);
  if (value.replayCompatibility.runtime !== null) { exact(value.replayCompatibility.runtime, ['id', 'version', 'sha256']); id(value.replayCompatibility.runtime.id); text(value.replayCompatibility.runtime.version); hash(value.replayCompatibility.runtime.sha256); }
  if (!Array.isArray(value.entries) || value.entries.length < 3 || value.entries.length > researchPackageLimits.entries) fail('RESOURCE_LIMIT');
  if (!Array.isArray(value.dependencies) || value.dependencies.length > researchPackageLimits.dependencies) fail('RESOURCE_LIMIT');
  exact(value.integrity, ['sha256', 'bytes']); hash(value.integrity.sha256); byteCount(value.integrity.bytes);

  const entryIds = new Set<string>(), paths = new Set<string>();
  const entryById = new Map<string, ResearchPackageEntry>();
  const requiredCounts = { source: 0, inputs: 0, events: 0 };
  for (const item of value.entries) {
    if (!record(item)) fail('VALIDATION_FAILED');
    if (!member(item.kind, ['source', 'inputs', 'events', 'artifact-data', 'evidence', 'dependency'])) fail('VALIDATION_FAILED');
    if (!member(item.availability, ['included', 'reference-only', 'unavailable'])) fail('VALIDATION_FAILED');
    const kind = item.kind as ResearchEntryKind, availability = item.availability as ResearchAvailability;
    const keys = ['id', 'kind', 'path', 'required', 'availability', 'sha256', 'bytes'];
    if (kind === 'dependency') keys.push('dependencyKind');
    if (availability === 'included') keys.push('data');
    else if (availability === 'reference-only') keys.push('reference');
    else keys.push('unavailableReason');
    exact(item, keys); id(item.id); pathValue(item.path);
    if (typeof item.required !== 'boolean' || entryIds.has(item.id) || paths.has(item.path)) fail('VALIDATION_FAILED');
    entryIds.add(item.id); paths.add(item.path);
    if (kind === 'dependency') {
      if (!member(item.dependencyKind, ['data', 'model', 'license'])) fail('VALIDATION_FAILED');
    } else if (Object.hasOwn(item, 'dependencyKind')) fail('VALIDATION_FAILED');
    if (kind === 'source' || kind === 'inputs' || kind === 'events') {
      requiredCounts[kind]++;
      if (!item.required) fail('VALIDATION_FAILED');
    }
    if (availability === 'included') { hash(item.sha256); byteCount(item.bytes); }
    else if (availability === 'reference-only') {
      hash(item.sha256); byteCount(item.bytes); exact(item.reference, ['dependencyKind', 'id', 'version', 'sha256', 'bytes']);
      if (!member(item.reference.dependencyKind, ['data', 'model', 'license'])) fail('VALIDATION_FAILED');
      id(item.reference.id); text(item.reference.version); hash(item.reference.sha256); byteCount(item.reference.bytes);
      if (item.sha256 !== item.reference.sha256 || item.bytes !== item.reference.bytes || kind === 'dependency') fail('VALIDATION_FAILED');
    } else {
      if (item.sha256 !== null || item.bytes !== null || typeof item.unavailableReason !== 'string' || !unavailableReasons.has(item.unavailableReason)) fail('VALIDATION_FAILED');
    }
    if (kind === 'dependency' && availability !== 'included') fail('VALIDATION_FAILED');
    entryById.set(item.id, item as unknown as ResearchPackageEntry);
  }
  if (requiredCounts.source !== 1 || requiredCounts.inputs !== 1 || requiredCounts.events !== 1) fail('VALIDATION_FAILED');

  const dependencyKeys = new Set<string>();
  for (const dependency of value.dependencies) {
    if (!record(dependency) || !member(dependency.kind, ['data', 'model', 'license'])
      || !member(dependency.availability, ['included', 'reference-only', 'unavailable'])) fail('VALIDATION_FAILED');
    const kind = dependency.kind as ResearchDependencyKind, availability = dependency.availability as ResearchAvailability;
    const keys = ['kind', 'id', 'version', 'availability', 'sha256', 'bytes'];
    if (availability === 'included') keys.push('entryId');
    else if (availability === 'unavailable') keys.push('unavailableReason');
    if (kind === 'license') { keys.push('rightsStatus'); if (dependency.rightsStatus === 'evidence-recorded') keys.push('rightsEvidenceEntryId'); }
    exact(dependency, keys); id(dependency.id); text(dependency.version);
    const key = kind + '\0' + dependency.id + '\0' + dependency.version;
    if (dependencyKeys.has(key)) fail('VALIDATION_FAILED'); dependencyKeys.add(key);
    if (availability === 'included') {
      id(dependency.entryId); hash(dependency.sha256); byteCount(dependency.bytes);
      const entry = entryById.get(dependency.entryId);
      if (!entry || entry.kind !== 'dependency' || entry.dependencyKind !== kind
        || entry.availability !== 'included' || entry.sha256 !== dependency.sha256 || entry.bytes !== dependency.bytes) fail('REFERENCE_UNRESOLVED');
    } else if (availability === 'reference-only') { hash(dependency.sha256); byteCount(dependency.bytes); }
    else if (dependency.sha256 !== null || dependency.bytes !== null || typeof dependency.unavailableReason !== 'string' || !unavailableReasons.has(dependency.unavailableReason)) fail('VALIDATION_FAILED');
    if (kind === 'license') {
      if (!member(dependency.rightsStatus, ['unresolved', 'evidence-recorded'])) fail('VALIDATION_FAILED');
      if (dependency.rightsStatus === 'evidence-recorded') {
        id(dependency.rightsEvidenceEntryId);
        const evidence = entryById.get(dependency.rightsEvidenceEntryId);
        if (!evidence || evidence.kind !== 'evidence') fail('REFERENCE_UNRESOLVED');
      }
    } else if (Object.hasOwn(dependency, 'rightsStatus') || Object.hasOwn(dependency, 'rightsEvidenceEntryId')) fail('VALIDATION_FAILED');
  }
  for (const entry of value.entries) {
    if (entry.kind === 'dependency' && !value.dependencies.some(dep => dep.kind === entry.dependencyKind && dep.entryId === entry.id && dep.availability === 'included')) fail('REFERENCE_UNRESOLVED');
    if (entry.availability === 'reference-only') {
      const reference = entry.reference!;
      const target = value.dependencies.find(dep => dep.kind === reference.dependencyKind && dep.id === reference.id && dep.version === reference.version);
      if (!target || target.availability === 'unavailable' || target.sha256 !== reference.sha256 || target.bytes !== reference.bytes) fail('REFERENCE_UNRESOLVED');
    }
  }

  // Structural fields are checked above; now evaluate cross-field rules.
  const checked = value as unknown as ResearchPackage;
  if (hasCapability && ![...checked.entries, ...checked.dependencies].some(item => item.unavailableReason === 'not-redistributable')) fail('VALIDATION_FAILED');
  const expectedCoverage = checked.completeness.requestedState === 'abstained' ? 'abstained'
    : checked.completeness.requestedState === 'complete' && coverageBlockers(checked.completeness.requestedState, checked.completeness.dependencyInventory, checked.entries, checked.dependencies).length === 0 ? 'complete' : 'incomplete';
  if (checked.completeness.state !== expectedCoverage) fail('VALIDATION_FAILED');
  const coverageReasons = new Set(checked.completeness.reasons);
  const expectedCoverageReasons = coverageBlockers(checked.completeness.requestedState, checked.completeness.dependencyInventory, checked.entries, checked.dependencies);
  if (expectedCoverageReasons.some(reason => !coverageReasons.has(reason)) || checked.completeness.state === 'abstained' && coverageReasons.size === 0) fail('VALIDATION_FAILED');
  const blockers = replayBlockers(checked, checked.replayCompatibility.runtime);
  if (checked.replayCompatibility.state === 'declared-compatible' && blockers.length) fail('VALIDATION_FAILED');
  if (checked.replayCompatibility.state === 'requires-dependencies' && !blockers.length) fail('VALIDATION_FAILED');
  if (checked.replayCompatibility.state === 'not-assessed' && checked.replayCompatibility.runtime !== null) fail('VALIDATION_FAILED');
  if (checked.replayCompatibility.state === 'declared-compatible' && canonical(blockers) !== canonical(checked.replayCompatibility.blockers)) fail('VALIDATION_FAILED');
  if (checked.replayCompatibility.state !== 'declared-compatible' && canonical(blockers) !== canonical(checked.replayCompatibility.blockers)) fail('VALIDATION_FAILED');
}

async function validateObject(value: unknown, hashText: ResearchPackageHash): Promise<ValidatedResearchPackage> {
  validatePathAndDescriptors(value);
  const pkg = value as ResearchPackage;
  for (const entry of pkg.entries) {
    if (entry.availability !== 'included') continue;
    const canonicalData = canonicalBytes(entry.data);
    if (canonicalData.bytes !== entry.bytes || await hashText(canonicalData.text) !== entry.sha256) fail('INTEGRITY_MISMATCH');
  }
  const body = { ...pkg } as Record<string, unknown>; delete body.integrity;
  const canonicalBody = canonicalBytes(body);
  if (canonicalBody.bytes !== pkg.integrity.bytes || await hashText(canonicalBody.text) !== pkg.integrity.sha256) fail('INTEGRITY_MISMATCH');
  return freeze({
    manifest: freeze(pkg),
    validation: { state: 'validated-inert-data', stages: ['raw-json', 'schema-and-paths', 'payload-integrity', 'reference-closure', 'manifest-integrity'],
      includedEntries: pkg.entries.filter(item => item.availability === 'included').length,
      referencedEntries: pkg.entries.filter(item => item.availability === 'reference-only').length,
      unavailableEntries: pkg.entries.filter(item => item.availability === 'unavailable').length }
  });
}

/** Seal inert JSON entries. The injected hash follows the workbench SHA-256-over-UTF8-text convention. */
export async function sealResearchPackage(rawDraft: ResearchPackageDraft, hashText: ResearchPackageHash): Promise<{ manifest: ResearchPackage; text: string }> {
  let draft: ResearchPackageDraft;
  try {
    inspectJson(rawDraft, { maxBytes: researchPackageLimits.bytes, maxDepth: 40, maxNodes: 100_000, maxArrayLength: 10_000, maxProperties: 128 });
    draft = copy(rawDraft);
  }
  catch { fail('VALIDATION_FAILED'); }
  if (!record(draft)) fail('VALIDATION_FAILED');
  exact(draft, ['packageId', 'createdAt', 'producer', 'completeness', 'replayCompatibility', 'entries', 'dependencies']);
  id(draft.packageId); text(draft.createdAt, 64); if (!Number.isFinite(Date.parse(draft.createdAt))) fail('VALIDATION_FAILED');
  exact(draft.producer, ['id', 'version']); id(draft.producer.id); text(draft.producer.version);
  exact(draft.completeness, ['requestedState', 'dependencyInventory', 'reasons']);
  if (!member(draft.completeness.requestedState, ['complete', 'incomplete', 'abstained'])
    || !member(draft.completeness.dependencyInventory, ['complete', 'incomplete', 'unknown'])) fail('VALIDATION_FAILED');
  reasonList(draft.completeness.reasons);
  if (!Array.isArray(draft.entries) || draft.entries.length > researchPackageLimits.entries
    || !Array.isArray(draft.dependencies) || draft.dependencies.length > researchPackageLimits.dependencies) fail('RESOURCE_LIMIT');
  const entries: ResearchPackageEntry[] = [];
  for (const item of draft.entries) {
    if (!record(item) || !member(item.kind, ['source', 'inputs', 'events', 'artifact-data', 'evidence', 'dependency'])
      || !member(item.availability, ['included', 'reference-only', 'unavailable'])) fail('VALIDATION_FAILED');
    const kind = item.kind, availability = item.availability;
    const keys = ['id', 'kind', 'path', 'required', 'availability'];
    if (kind === 'dependency') keys.push('dependencyKind');
    if (availability === 'included') keys.push('data'); else if (availability === 'reference-only') keys.push('reference'); else keys.push('unavailableReason');
    exact(item, keys); id(item.id); pathValue(item.path);
    if (typeof item.required !== 'boolean') fail('VALIDATION_FAILED');
    if (kind === 'dependency' && !member(item.dependencyKind, ['data', 'model', 'license'])) fail('VALIDATION_FAILED');
    if (kind !== 'dependency' && Object.hasOwn(item, 'dependencyKind')) fail('VALIDATION_FAILED');
    if (availability === 'included') {
      const payload = canonicalBytes(item.data), sha256 = await hashText(payload.text); ensureHash(sha256);
      entries.push({ id: item.id, kind, path: item.path, required: item.required, availability, sha256, bytes: payload.bytes, data: item.data as JsonValue,
        ...(kind === 'dependency' ? { dependencyKind: item.dependencyKind as ResearchDependencyKind } : {}) });
    } else if (availability === 'reference-only') {
      exact(item.reference, ['dependencyKind', 'id', 'version', 'sha256', 'bytes']);
      const ref = item.reference as unknown as ResearchReference;
      if (kind === 'dependency') fail('VALIDATION_FAILED');
      if (!member(ref.dependencyKind, ['data', 'model', 'license'])) fail('VALIDATION_FAILED');
      id(ref.id); text(ref.version); hash(ref.sha256); byteCount(ref.bytes);
      entries.push({ id: item.id, kind, path: item.path, required: item.required, availability, sha256: ref.sha256, bytes: ref.bytes, reference: { ...ref } });
    } else {
      if (typeof item.unavailableReason !== 'string' || !unavailableReasons.has(item.unavailableReason)) fail('VALIDATION_FAILED');
      entries.push({ id: item.id, kind, path: item.path, required: item.required, availability, sha256: null, bytes: null,
        unavailableReason: item.unavailableReason as ResearchPackageEntry['unavailableReason'],
        ...(kind === 'dependency' ? { dependencyKind: item.dependencyKind as ResearchDependencyKind } : {}) });
    }
  }
  const byEntryId = new Map(entries.map(entry => [entry.id, entry]));
  const dependencies: ResearchDependency[] = [];
  for (const item of draft.dependencies) {
    if (!record(item) || !member(item.kind, ['data', 'model', 'license'])
      || !member(item.availability, ['included', 'reference-only', 'unavailable'])) fail('VALIDATION_FAILED');
    const kind = item.kind, availability = item.availability;
    const keys = ['kind', 'id', 'version', 'availability'];
    if (availability === 'included') keys.push('entryId');
    else if (availability === 'reference-only') keys.push('sha256', 'bytes');
    else keys.push('unavailableReason');
    if (kind === 'license') { keys.push('rightsStatus'); if (item.rightsStatus === 'evidence-recorded') keys.push('rightsEvidenceEntryId'); }
    exact(item, keys); id(item.id); text(item.version);
    const data: ResearchDependency = { kind, id: item.id, version: item.version, availability, sha256: null, bytes: null };
    if (availability === 'included') {
      id(item.entryId); const entry = byEntryId.get(item.entryId);
      if (!entry || entry.kind !== 'dependency' || entry.dependencyKind !== kind || entry.availability !== 'included') fail('REFERENCE_UNRESOLVED');
      data.entryId = item.entryId; data.sha256 = entry.sha256; data.bytes = entry.bytes;
    } else if (availability === 'reference-only') {
      hash(item.sha256); byteCount(item.bytes); data.sha256 = item.sha256; data.bytes = item.bytes;
    } else {
      if (typeof item.unavailableReason !== 'string' || !unavailableReasons.has(item.unavailableReason)) fail('VALIDATION_FAILED');
      data.unavailableReason = item.unavailableReason as ResearchDependency['unavailableReason'];
    }
    if (kind === 'license') {
      if (!member(item.rightsStatus, ['unresolved', 'evidence-recorded'])) fail('VALIDATION_FAILED');
      data.rightsStatus = item.rightsStatus as ResearchDependency['rightsStatus'];
      if (item.rightsStatus === 'evidence-recorded') { id(item.rightsEvidenceEntryId); data.rightsEvidenceEntryId = item.rightsEvidenceEntryId; }
    } else if (Object.hasOwn(item, 'rightsStatus') || Object.hasOwn(item, 'rightsEvidenceEntryId')) fail('VALIDATION_FAILED');
    dependencies.push(data);
  }
  const blockers = coverageBlockers(draft.completeness.requestedState, draft.completeness.dependencyInventory, entries, dependencies);
  const reasons = [...new Set([...draft.completeness.reasons, ...blockers])].sort();
  if (draft.completeness.requestedState === 'abstained' && reasons.length === 0) fail('VALIDATION_FAILED');
  const completeness: ResearchPackage['completeness'] = {
    requestedState: draft.completeness.requestedState,
    state: draft.completeness.requestedState === 'abstained' ? 'abstained' : blockers.length === 0 ? 'complete' : 'incomplete',
    dependencyInventory: draft.completeness.dependencyInventory, reasons
  };
  if (!record(draft.replayCompatibility)) fail('VALIDATION_FAILED');
  let runtime: ResearchPackage['replayCompatibility']['runtime'] = null;
  const replayState = draft.replayCompatibility.state;
  if (!member(replayState, ['not-assessed', 'requires-dependencies', 'declared-compatible'])) fail('VALIDATION_FAILED');
  if (replayState === 'declared-compatible') {
    exact(draft.replayCompatibility, ['state', 'runtime']); exact(draft.replayCompatibility.runtime, ['id', 'version', 'sha256']);
    runtime = { id: draft.replayCompatibility.runtime.id as string, version: draft.replayCompatibility.runtime.version as string, sha256: draft.replayCompatibility.runtime.sha256 as string };
    id(runtime.id); text(runtime.version); hash(runtime.sha256);
  } else exact(draft.replayCompatibility, ['state']);
  const provisional: Omit<ResearchPackage, 'integrity'> = {
    schema: 1, format: 'crystal-research-package', packageVersion: 1, packageId: draft.packageId, createdAt: draft.createdAt,
    ...([...entries, ...dependencies].some(item => item.unavailableReason === 'not-redistributable')
      ? { formatCapability: nonRedistributableCapability } : {}),
    producer: { id: draft.producer.id, version: draft.producer.version }, completeness, entries, dependencies,
    replayCompatibility: { state: replayState as ResearchPackage['replayCompatibility']['state'], runtime, blockers: [] }
  };
  const replayReasons = replayBlockers(provisional, runtime);
  if (replayState === 'declared-compatible' && replayReasons.length) fail('VALIDATION_FAILED');
  if (replayState === 'requires-dependencies' && replayReasons.length === 0) fail('VALIDATION_FAILED');
  provisional.replayCompatibility.blockers = replayReasons;
  const bodyText = canonical(provisional), bodyBytes = encoder.encode(bodyText).length;
  if (bodyBytes > researchPackageLimits.bytes) fail('RESOURCE_LIMIT');
  const manifestHash = await hashText(bodyText); ensureHash(manifestHash);
  const sealed = { ...provisional, integrity: { sha256: manifestHash, bytes: bodyBytes } };
  const textValue = canonical(sealed);
  if (encoder.encode(textValue).length > researchPackageLimits.bytes) fail('RESOURCE_LIMIT');
  const validated = await validateResearchPackageJSON(textValue, hashText);
  return freeze({ manifest: validated.manifest, text: textValue });
}

/** Parse and verify all stages before exposing an inert manifest; this module has no restore hook. */
export async function validateResearchPackageJSON(textValue: string, hashText: ResearchPackageHash): Promise<ValidatedResearchPackage> {
  if (typeof textValue !== 'string') fail('VALIDATION_FAILED');
  const rawBytes = encoder.encode(textValue).length;
  if (rawBytes > researchPackageLimits.bytes) fail('RESOURCE_LIMIT');
  const value = safeParse(textValue);
  return validateObject(value, hashText);
}
