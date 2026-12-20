import { inspectJson } from '../../contracts/src/json.ts';
import { ChainAController } from './chain-a-controller.ts';
import { type CapturedCohort, validateChainACohort } from './chain-a-study.ts';
import { CampaignController } from './chain-campaign-controller.ts';
import { reopenCampaignProject } from './chain-campaign-project.ts';

export interface AcquiredCampaignRequest {
  capture: CapturedCohort;
  selectedCID: string;
  cacheEnabled: boolean;
}
function check(value: unknown): asserts value {
  if (!value) throw Object.assign(new Error('Invalid bounded acquired campaign request.'), { code: 'VALIDATION_FAILED' });
}
function active(signal?: AbortSignal) {
  if (signal?.aborted) throw Object.assign(new Error('Acquired campaign cancelled.'), { code: 'CANCELLED' });
}
function snapshot(raw: unknown, maxBytes: number): any {
  inspectJson(raw, { maxBytes, maxDepth: 24, maxNodes: 25000 });
  return JSON.parse(JSON.stringify(raw));
}
function exact(value: any, keys: string[]) {
  check(value && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key)));
}
export function acquiredCampaignSummary(evidence: import('./chain-campaign.ts').CampaignEvidence) {
  check(evidence.schemaVersion === 2 && evidence.manifest.acquisition && evidence.acquiredCoverage);
  return { manifestSHA256: evidence.manifestSHA256, evidenceSHA256: evidence.evidenceSHA256,
      methodBundleSHA256: evidence.manifest.methodBundleSHA256,
      captureSHA256: evidence.manifest.acquisition.captureSHA256,
      selection: evidence.manifest.acquisition.selection, requested: evidence.manifest.acquisition.rows.length,
      coverage: evidence.acquiredCoverage };
}
export function acquiredCampaignWire(trust: 'native-produced' | 'integrity-checked-untrusted', project: string,
  evidence: import('./chain-campaign.ts').CampaignEvidence) {
  const result = { kind: 'acquired-chain-a-campaign-wire' as const, version: 1 as const, trust,
    sourceCaptureTrust: 'caller-supplied-unverified' as const, scientificallyQualified: 0 as const, project,
    summary: acquiredCampaignSummary(evidence) };
  inspectJson(result, { maxBytes: 1046528, maxDepth: 32, maxNodes: 25000 });
  return result;
}
/** Capture and validate the closed request before any asynchronous work. */
export function snapshotDeclaredAcquiredCampaign(raw: AcquiredCampaignRequest): AcquiredCampaignRequest {
  const request = snapshot(raw, 263168) as AcquiredCampaignRequest;
  exact(request, ['capture','selectedCID','cacheEnabled']);
  const ids = validateChainACohort(request.capture);
  check(typeof request.selectedCID === 'string' && ids.includes(request.selectedCID) && typeof request.cacheEnabled === 'boolean');
  return request;
}
/** New native work from caller data. No provider access or serialized resume authority. */
export async function runDeclaredAcquiredChainACampaign(raw: AcquiredCampaignRequest, signal?: AbortSignal) {
  const request = snapshotDeclaredAcquiredCampaign(raw);
  active(signal);
  const study = new ChainAController(), campaign = new CampaignController();
  const cancel = () => { study.cancel(); campaign.cancel(); };
  signal?.addEventListener('abort', cancel, { once: true });
  try {
    await study.run(request.capture);
    active(signal);
    study.select(request.selectedCID);
    campaign.setCacheEnabled(request.cacheEnabled);
    await campaign.runAcquired(study.campaignSnapshot());
    const evidence = campaign.state.evidence;
    check(evidence);
    const project = await campaign.export();
    check(typeof project === 'string');
    return acquiredCampaignWire('native-produced', project, evidence);
  } finally {
    signal?.removeEventListener('abort', cancel);
    campaign.clearCache();
  }
}
/** Portable inspection does not issue the controller's local study or resume handle. */
export async function inspectDeclaredAcquiredChainACampaignProject(raw: { project: string }, signal?: AbortSignal) {
  const request = snapshot(raw, 1046528);
  exact(request, ['project']);
  check(typeof request.project === 'string' && request.project.length > 0);
  active(signal);
  const opened = await reopenCampaignProject(request.project);
  active(signal);
  return acquiredCampaignWire(opened.trust, request.project, opened.evidence);
}
