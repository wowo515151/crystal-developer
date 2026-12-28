import type { ProjectStore } from '../../projects/src/store.ts';
import type {
  ResearchCampaignCustodyBundle, ResearchCampaignCustodyRequest, VerifiedCampaignPart
} from '../../../apps/headless/src/research-campaign-custody.ts';

export { researchCampaignCustodyLimits } from '../../../apps/headless/src/research-campaign-custody.ts';
export function createResearchCampaignCustody(store: ProjectStore, request: ResearchCampaignCustodyRequest,
  captureRetainedRun?: Parameters<typeof import('../../../apps/headless/src/research-campaign-custody.ts').createResearchCampaignCustody>[3]): Promise<ResearchCampaignCustodyBundle>;
export function inspectResearchCampaignCustody(bundle: ResearchCampaignCustodyBundle): Promise<{
  campaignId: string; indexSHA256: string; parts: readonly VerifiedCampaignPart[];
  trust: 'validated-inert-data'; authority: 'none'; scientificQualification: 'not-assessed'; imported: false;
}>;
export function inspectResearchCampaignCustodyPart(index: ResearchCampaignCustodyBundle['index'], indexSHA256: string,
  part: ResearchCampaignCustodyBundle['parts'][number]): Promise<VerifiedCampaignPart>;
export function restoreResearchCampaignCustodyInert(bundle: ResearchCampaignCustodyBundle,
  signal?: AbortSignal): Promise<unknown>;
