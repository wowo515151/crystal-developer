import { conditionProjection } from '../generated-discovery/condition-history.mjs';
import { createGeneratedDiscoveryProject } from '../../../apps/headless/src/generated-discovery-project-core.ts';
import { canonical } from '../../../packages/imports/src/json.ts';
import { sha256Text } from '../../../packages/chains/src/sha256.ts';
import { workbenchBuildIdentity } from './assets.mjs';
import { generatedDiscoverySourcePins } from './generated-discovery-source-pins.mjs';

// The checked source list is a declared subset. The build identity binds emitted
// bytes, not the browser binary or external model bodies.
async function sourceIdentity() {
  return { format: generatedDiscoverySourcePins.format, sha256: await sha256Text(canonical(generatedDiscoverySourcePins)),
    manifest: generatedDiscoverySourcePins, runtime: { id: 'browser', version: 'unavailable',
      engineVersion: 'unavailable', binaryIdentity: 'unavailable', build: workbenchBuildIdentity } };
}
export const { inspectGeneratedDiscoveryEvidence, planGeneratedDiscoveryEvidence, saveGeneratedDiscoveryEvidence,
  exportGeneratedDiscoveryPackage, inspectGeneratedDiscoveryPackage } = createGeneratedDiscoveryProject(sourceIdentity, conditionProjection);
