/** Isolated host-owned SDK/agent entry. No guest capability is enabled. */
export { runDeclaredCandidateProposal, runDeclaredCandidateScreen, runDeclaredCandidateTerminal, declaredTerminalDemo, declaredCandidateChoices, type DeclaredCandidateRequest } from '../../chains/src/candidate-proposal-service.ts';
export { reviewIssuedTerminalSourceFit, issueTerminalSourceFitRecord, readIssuedTerminalSourceFitRecord, issueAndReviewTerminalSourceFit } from './terminal-source-fit.ts';
export { runDeclaredCandidateReferenceContext } from '../../chains/src/candidate-proposal-service.ts';
// Inspection accepts inert data only. Saving requires an active host project
// and the original live native result, and is not a serialized SDK method.
export { inspectCandidateTerminalEvidence, inspectCandidateTerminalResearchPackage } from '../../../apps/headless/src/candidate-terminal-project.ts';
