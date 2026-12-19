import { writeFile } from 'node:fs/promises';
import { geometryContentHash } from '../packages/chains/src/chain-a.ts';
import { campaignMethod, campaignMethodBundleSHA256, runChainCampaign } from '../packages/chains/src/chain-campaign.ts';
import { exportCampaignProject, reopenCampaignProject } from '../packages/chains/src/chain-campaign-project.ts';

// Explicit local fixture capture. No provider, network or external solver is used.
const geometry = { coordinatesAngstrom: [[0,0,0],[3,0,0],[0,4,0]], siteLabels: ['A','B','C'] };
geometry.source = { id: 'triangle', representation: 'synthetic:3-4-5 triangle', dimensionality: 'finite-3d',
  sha256: await geometryContentHash(geometry, 'finite-3d') };
const definition = { schemaVersion: 1, id: 'triangleChain', nodes: [
  { id: 'project', operator: 'project-finite-points@1', parameters: { indices: [0,1,2], name: 'triangle', binEdgesAngstrom: [0,3,4,5] }, binding: { input: 'geometry' } },
  { id: 'histogram', operator: 'pair-distance-histogram@1', parameters: {}, binding: { node: 'project', port: 'result' } }
], outputs: ['histogram'], limits: { maxNodes: 4, concurrency: 1, timeoutMs: 1000, runTimeoutMs: 5000 } };
const entry = { id: 'triangle', geometry, definition };
const duplicate = structuredClone(entry); duplicate.id = 'duplicate';
const invalid = structuredClone(entry); invalid.id = 'invalid'; invalid.geometry.source.sha256 = '0'.repeat(64);
const failed = structuredClone(entry); failed.id = 'failed'; failed.geometry.coordinatesAngstrom[1][0] = 201;
failed.geometry.source.sha256 = await geometryContentHash(failed.geometry, 'finite-3d');
const manifest = { schemaVersion: 1, id: 'syntheticCampaign', method: campaignMethod, methodBundleSHA256: campaignMethodBundleSHA256,
  policy: { duplicates: 'first-content-and-definition', concurrency: 1, minStartIntervalMs: 0 }, entries: [entry, duplicate, invalid, failed] };
const { evidence } = await runChainCampaign(manifest);
const project = await exportCampaignProject(evidence);
const reopened = await reopenCampaignProject(project);
if (reopened.evidence.evidenceSHA256 !== evidence.evidenceSHA256) throw new Error('Project readback mismatch');
await writeFile(new URL('../docs/verification/synthetic-chain-campaign.json', import.meta.url), JSON.stringify(evidence, null, 2) + '\n');
await writeFile(new URL('../docs/verification/synthetic-chain-campaign-project.json', import.meta.url), project + '\n');
process.stdout.write(JSON.stringify({ counts: evidence.counts, evidenceSHA256: evidence.evidenceSHA256, projectReadback: reopened.trust }) + '\n');
