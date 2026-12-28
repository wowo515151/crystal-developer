import { sha256Text } from '../../chains/src/sha256.ts';
import {
  createResearchCampaignCustody as create,
  inspectResearchCampaignCustodyIndex as inspectIndex,
  inspectResearchCampaignCustodyReceipt as inspectReceipt,
  inspectResearchCampaignCustody as inspect,
  inspectResearchCampaignCustodyPart as inspectPart,
  restoreResearchCampaignCustodyInert as restoreInert,
  researchCampaignCustodyLimits
} from '../../../apps/headless/src/research-campaign-custody.ts';
import { createOwnedProjectContracts } from '../../projects/src/owned-project-contracts.ts';

export { researchCampaignCustodyLimits };

function ownedServices(hash = sha256Text) {
  return Object.freeze({ hash, timestamp: () => new Date().toISOString(), contracts: createOwnedProjectContracts() });
}

/** Seal bounded ordinary packages into a multi-part inert campaign custody record. */
export function createResearchCampaignCustody(store, request, captureRetainedRun) {
  return create(store, request, sha256Text, captureRetainedRun);
}

/** Verify an ordered index and its independent package bodies without merging them into one text value. */
export function inspectResearchCampaignCustody(bundle) {
  return inspect(bundle, ownedServices(), sha256Text);
}

/** Verify one included package against the full digest-pinned index for incremental review. */
export function inspectResearchCampaignCustodyPart(index, indexSHA256, part, signal) {
  return inspectPart(index, indexSHA256, part, ownedServices(), sha256Text, signal);
}

/** Validate only an index and receipt pin; no package bodies are retained. */
export function inspectResearchCampaignCustodyIndex(index, indexSHA256) {
  return inspectIndex(index, indexSHA256, sha256Text);
}

export function inspectResearchCampaignCustodyReceipt(index, indexSHA256, text) {
  return inspectReceipt(index, indexSHA256, text, sha256Text);
}

/** Restore all included project packages in a fresh memory store. No caller store is changed. */
export function restoreResearchCampaignCustodyInert(bundle, signal) {
  return restoreInert(bundle, ownedServices(), sha256Text, signal);
}
