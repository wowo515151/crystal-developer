import type { ProjectStore } from '../../../packages/projects/src/store.ts';
import { sha256Text } from '../../../packages/chains/src/sha256.ts';
import { inspectJson } from '../../../packages/contracts/src/json.ts';
import { restoreOwnedProjectResearchPackageInert, type InertPackageRestoreOptions } from './project-research-package.ts';
import { inspectGeneratedDiscoveryPackage, inspectGeneratedDiscoveryEvidence } from './generated-discovery-project.ts';

/** Explicit inert restore. Evidence identities remain those of the original project. */
export async function restoreGeneratedDiscoveryPackageInert(store: ProjectStore, text: string, options: InertPackageRestoreOptions) {
  const own = (key: keyof InertPackageRestoreOptions) => {
    const descriptor = Object.getOwnPropertyDescriptor(options, key);
    if (!descriptor || !Object.hasOwn(descriptor, 'value')) throw Object.assign(Error('Invalid restore options'), { code: 'VALIDATION_FAILED' });
    return descriptor.value;
  };
  const data = { newProjectId: own('newProjectId'), packs: own('packs'), input: own('input') };
  inspectJson(data, { maxBytes: 8388608, maxDepth: 64, maxNodes: 200000 });
  const captured = { ...structuredClone(data), signal: own('signal') } as InertPackageRestoreOptions;
  const inspected = await inspectGeneratedDiscoveryPackage(text);
  if (!inspected.evidence.entries.length || inspected.evidence.entries.some(entry => entry.status !== 'integrity-checked-untrusted')) {
    throw Object.assign(Error('Generated discovery evidence is unavailable or invalid.'), { code: 'VALIDATION_FAILED' });
  }
  // No current replay inventory is asserted. The shared service checks package
  // compatibility and cancellation before its project-store commit.
  const restored = await restoreOwnedProjectResearchPackageInert(store, text, captured, sha256Text);
  const latest = restored.state.project.revisions.at(-1);
  const evidence = await inspectGeneratedDiscoveryEvidence(latest?.document.authoredRecords ?? []);
  return { ...restored, evidence, dependencyDisclosure: inspected.dependencyDisclosure,
    originalProjectId: inspected.originalProjectId };
}
