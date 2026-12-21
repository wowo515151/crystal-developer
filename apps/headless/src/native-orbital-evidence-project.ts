import { createOrbitalEvidenceProject } from './orbital-evidence-project-core.ts';
import { readIssuedNativeOrbitalEvidence } from './native-orbital-evidence-issuance.mjs';
export const { inspectNativeOrbitalEvidence, planNativeOrbitalEvidence, saveNativeOrbitalEvidence,
  exportNativeOrbitalResearchPackage, inspectNativeOrbitalResearchPackage } = createOrbitalEvidenceProject(readIssuedNativeOrbitalEvidence);
