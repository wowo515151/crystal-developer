import { createOrbitalEvidenceProject } from './orbital-evidence-project-core.ts';
import { readIssuedWorkbenchOrbitalEvidence } from './workbench-orbital-source.ts';
export const { inspectNativeOrbitalEvidence, saveNativeOrbitalEvidence, exportNativeOrbitalResearchPackage,
  inspectNativeOrbitalResearchPackage } = createOrbitalEvidenceProject(readIssuedWorkbenchOrbitalEvidence);
