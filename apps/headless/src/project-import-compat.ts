import type { InputSnapshot } from '../../../packages/contracts/generated/dtos.js';
import type { PinnedPack, ProjectEnvelope } from '../../../packages/projects/src/store.ts';

function reject(message: string, code: 'DEPENDENCY_UNAVAILABLE' | 'CANCELLED'): never {
  throw Object.assign(new Error(message), { code });
}

function samePacks(a: readonly PinnedPack[], b: readonly PinnedPack[]): boolean {
  return a.length === b.length && a.every(pack => b.some(other =>
    pack.id === other.id && pack.version === other.version && pack.manifestSHA256 === other.manifestSHA256));
}

/** Check the validated project identity before an inert import. */
export function assertOwnedProjectImportCompatible(project: Readonly<ProjectEnvelope>, packs: readonly PinnedPack[], input: InputSnapshot,
  signal: AbortSignal): void {
  if (signal.aborted) reject('Workbench startup cancelled', 'CANCELLED');
  const document = project.revisions.at(-1)?.document;
  if (!document) reject('Portable project has no current revision', 'DEPENDENCY_UNAVAILABLE');
  if (!samePacks(document.packs, packs)) {
    const omitted = document.packs.filter(saved => !packs.some(current => current.id === saved.id
      && current.version === saved.version && current.manifestSHA256 === saved.manifestSHA256));
    const names = omitted.map(pack => `${pack.id}@${pack.version}`).join(', ');
    reject(names
      ? `Saved pack dependencies are unavailable in this build: ${names}; no newer pack was substituted`
      : 'The supplied pack set does not match the saved project; no newer pack was substituted', 'DEPENDENCY_UNAVAILABLE');
  }
  const savedInput = document.input;
  if (savedInput.schemaId !== input.schemaId || savedInput.schemaVersion !== input.schemaVersion || savedInput.schemaHash !== input.schemaHash) {
    reject('Saved input-schema version/hash is unavailable in this build', 'DEPENDENCY_UNAVAILABLE');
  }
  if (signal.aborted) reject('Workbench startup cancelled', 'CANCELLED');
}

/** R1 startup additionally requires its declared cost-scenario input shape. */
export function assertProjectImportCompatible(project: Readonly<ProjectEnvelope>, packs: readonly PinnedPack[], input: InputSnapshot,
  signal: AbortSignal): void {
  assertOwnedProjectImportCompatible(project, packs, input, signal);
  const savedInput = project.revisions.at(-1)!.document.input;
  const values = savedInput.inputs, scenarios = values.costScenarios;
  if (Object.keys(values).join(',') !== 'costScenarios' || !scenarios || typeof scenarios !== 'object' || Array.isArray(scenarios)
    || Object.keys(scenarios).length < 1 || Object.keys(scenarios).length > 16
    || Object.entries(scenarios).some(([key, value]) => !key.length || key.length > 128 || !value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).length > 128)) {
    reject('Saved inputs do not match the approved R1 static input schema', 'DEPENDENCY_UNAVAILABLE');
  }
  if (signal.aborted) reject('Workbench startup cancelled', 'CANCELLED');
}
