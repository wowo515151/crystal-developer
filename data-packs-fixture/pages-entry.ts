import { artifactPreservationProof, clearCatalogueCache, loadAndQuery, originPolicyProbe, preparePreservation, verifyPreservation } from './catalogue.ts';
const probe = { ready: true, origins: originPolicyProbe, load: loadAndQuery, preserve: artifactPreservationProof, preparePreservation, verifyPreservation, clear: clearCatalogueCache };
// Hosted automation injects only this reviewed first-party probe into its own fresh actual-origin context.
// It does not execute guest study code, change CSP/headers, or install a public application capability.
Object.defineProperty(window, 'catalogueBrowserProbe', { value: probe, configurable: true });
