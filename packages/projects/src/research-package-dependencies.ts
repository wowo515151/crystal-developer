import { parseJSON } from '../../imports/src/json.ts';
import { ResearchPackageError, researchPackageLimits, type ResearchPackage } from './research-package.ts';
import type { ProjectEnvelope } from './store.ts';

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
