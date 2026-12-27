import { parseJSON } from '../../imports/src/json.ts';
import { ResearchPackageError, researchPackageLimits, type ResearchPackage } from './research-package.ts';
import type { ProjectEnvelope } from './store.ts';

export interface DeclaredPackageDependencyIdentity {
  readonly kind: 'data' | 'model'; readonly id: string; readonly version: string;
  readonly availability: 'included' | 'reference-only' | 'unavailable' | 'undeclared';
  /** Hashes of source declarations, not proof of payload identity or rights. */
  readonly declared: readonly { readonly basis: 'pack-manifest' | 'model-declaration'; readonly sha256: string }[];
  readonly conflict: boolean;
}

/** A missing package dependency paired with the exact native source pins that name it.
 * These hashes trace declarations only; they do not verify payloads, rights, or replay. */
export interface ImportedDependencyTrace {
  readonly dependency: ResearchPackage['dependencies'][number];
  readonly sourceDeclarations: readonly DeclaredPackageDependencyIdentity['declared'][number][];
  readonly sourceIdentityStatus: 'declared' | 'absent';
  readonly sourceIdentityConflict: boolean;
}

/** Read source pins from the exact embedded native history. All declarations remain untrusted. */
export function inspectResearchPackageDeclaredIdentities(pkg: ResearchPackage): readonly DeclaredPackageDependencyIdentity[] {
  const native = pkg.entries.find(item => item.id === 'entry:native-project' && item.kind === 'evidence'
    && item.required && item.availability === 'included' && typeof item.data === 'string')?.data;
  if (typeof native !== 'string') throw new ResearchPackageError('VALIDATION_FAILED');
  try {
    const value = parseJSON(native);
    if (!value || typeof value !== 'object' || Array.isArray(value))
      throw new Error('Invalid native project');
    const project = value as unknown as ProjectEnvelope;
    if (!Array.isArray(project.revisions) || !Array.isArray(project.runs)) throw new Error('Invalid native project');
    const rows = new Map<string, { kind: 'data' | 'model'; id: string; version: string; availability: DeclaredPackageDependencyIdentity['availability'];
      declared: { basis: 'pack-manifest' | 'model-declaration'; sha256: string }[] }>();
    const add = (kind: 'data' | 'model', id: string, version: string, sha256: string, basis: 'pack-manifest' | 'model-declaration') => {
      if (typeof id !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9:_.@/-]{0,159}$/.test(id) || typeof version !== 'string'
        || !version.length || version.length > 200 || typeof sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(sha256)) throw new Error('Invalid pin');
      const key = [kind, id, version].join('\0');
      let row = rows.get(key);
      if (!row) {
        if (rows.size >= researchPackageLimits.dependencies) throw new ResearchPackageError('RESOURCE_LIMIT');
        const dep = pkg.dependencies.find(d => d.kind === kind && d.id === id && d.version === version);
        row = { kind, id, version, availability: dep?.availability ?? 'undeclared', declared: [] }; rows.set(key, row);
      }
      if (!row.declared.some(pin => pin.basis === basis && pin.sha256 === sha256)) {
        if (row.declared.length >= researchPackageLimits.dependencies) throw new ResearchPackageError('RESOURCE_LIMIT');
        row.declared.push({ basis, sha256 });
      }
    };
    for (const revision of project.revisions) for (const pack of revision.document.packs)
      add('data', pack.id, pack.version, pack.manifestSHA256, 'pack-manifest');
    for (const run of project.runs) {
      for (const pack of run.packs) add('data', pack.id, pack.version, pack.manifestSHA256, 'pack-manifest');
      for (const model of run.manifest.models) add('model', model.id, model.version, model.sha256, 'model-declaration');
    }
    return [...rows.values()].map(row => ({ ...row, declared: row.declared.sort((a, b) => a.sha256.localeCompare(b.sha256)), conflict: row.declared.length > 1 }));
  } catch (error) {
    if (error instanceof ResearchPackageError) throw error;
    throw new ResearchPackageError('VALIDATION_FAILED');
  }
}

/** Report omitted native references and licenses without retained rights evidence. */
export function missingNativeDependencies(project: Readonly<ProjectEnvelope>, pkg: ResearchPackage): ResearchPackage['dependencies'] {
  const missing = pkg.dependencies.filter(item => item.availability !== 'included' || (item.kind === 'license'
    && (item.rightsStatus !== 'evidence-recorded' || !pkg.entries.some(entry => entry.id === item.rightsEvidenceEntryId
      && entry.kind === 'evidence' && entry.availability === 'included'))));
  const key = (kind: string, id: string, version: string) => [kind, id, version].join('\0');
  const declared = new Set(pkg.dependencies.map(item => key(item.kind, item.id, item.version)));
  const add = (kind: 'data' | 'model', id: string, version: string) => {
    const identity = key(kind, id, version);
    if (declared.has(identity)) return;
    if (missing.length >= researchPackageLimits.dependencies) throw new ResearchPackageError('RESOURCE_LIMIT');
    declared.add(identity);
    missing.push({ kind, id, version, availability: 'unavailable', sha256: null, bytes: null, unavailableReason: 'not-retained' });
  };
  for (const revision of project.revisions) for (const pack of revision.document.packs) add('data', pack.id, pack.version);
  for (const run of project.runs) {
    for (const pack of run.packs) add('data', pack.id, pack.version);
    for (const model of run.manifest.models) add('model', model.id, model.version);
  }
  return missing;
}

/**
 * Inspect the exact original manifest after a successful native inert restore.
 * Package validation alone does not validate the embedded native project. This
 * helper grants no import, replay, or scientific authority.
 */
export function inspectImportedResearchPackageDependencies(pkg: ResearchPackage): ResearchPackage['dependencies'] {
  const native = pkg.entries.find(item => item.id === 'entry:native-project' && item.kind === 'evidence'
    && item.required && item.availability === 'included' && typeof item.data === 'string')?.data;
  if (typeof native !== 'string') throw new ResearchPackageError('VALIDATION_FAILED');
  let project: ProjectEnvelope;
  try {
    const value = parseJSON(native);
    if (!value || typeof value !== 'object' || Array.isArray(value) || !Array.isArray(value.revisions) || !Array.isArray(value.runs))
      throw new Error('Invalid native project');
    project = value as unknown as ProjectEnvelope;
    return missingNativeDependencies(project, pkg);
  } catch (error) {
    if (error instanceof ResearchPackageError) throw error;
    throw new ResearchPackageError('VALIDATION_FAILED');
  }
}

/** Return missing/unavailable dependencies with their native history hashes alongside them. */
export function inspectImportedResearchPackageDependencyTraces(pkg: ResearchPackage): readonly ImportedDependencyTrace[] {
  const missing = inspectImportedResearchPackageDependencies(pkg);
  const identities = inspectResearchPackageDeclaredIdentities(pkg);
  return Object.freeze(missing.map(dependency => {
    const source = identities.find(item => item.kind === dependency.kind && item.id === dependency.id && item.version === dependency.version);
    return Object.freeze({ dependency,
      sourceDeclarations: Object.freeze([...(source?.declared ?? [])]),
      sourceIdentityStatus: source ? 'declared' as const : 'absent' as const,
      sourceIdentityConflict: source?.conflict ?? false });
  }));
}
