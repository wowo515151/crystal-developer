/**
 * Opt-in programmatic native host. Bindings must be native-admitted objects;
 * serialized agent requests cannot create hosts or issue resume handles.
 */
export { createNativeGeneratedDiscovery, generatedDiscoveryMethod, readIssuedGeneratedDiscovery,
  type DiscoveryRequest } from '../../chains/src/generated-discovery-campaign.ts';
// List the same fixed native selections without loading the browser build inspector.
export { declaredCandidateChoices } from '../../chains/src/candidate-proposal-service.ts';
// Project custody likewise requires the original live handle and an owned session.
export { inspectGeneratedDiscoveryEvidence, planGeneratedDiscoveryEvidence, saveGeneratedDiscoveryEvidence,
  exportGeneratedDiscoveryPackage, inspectGeneratedDiscoveryPackage } from '../../../apps/headless/src/generated-discovery-project.ts';
