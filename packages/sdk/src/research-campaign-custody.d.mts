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
  part: ResearchCampaignCustodyBundle['parts'][number], signal?: AbortSignal): Promise<VerifiedCampaignPart>;
export function inspectResearchCampaignCustodyIndex(index: ResearchCampaignCustodyBundle['index'], indexSHA256: string): Promise<{
  campaignId: string; indexSHA256: string; externalReceipt: ResearchCampaignCustodyBundle['index']['externalReceipt'];
  parts: readonly ResearchCampaignCustodyBundle['index']['parts'][number][]; trust: 'validated-index-only';
  authority: 'none'; scientificQualification: 'not-assessed';
}>;
export function inspectResearchCampaignCustodyReceipt(index: ResearchCampaignCustodyBundle['index'], indexSHA256: string,
  text?: string): Promise<{ availability: string; id: string; version: string; sha256: string | null; bytes: number | null;
    state: 'verified-included' | 'verified-reference-only' | 'explicitly-unavailable' }>;
export function restoreResearchCampaignCustodyInert(bundle: ResearchCampaignCustodyBundle,
  signal?: AbortSignal): Promise<unknown>;
