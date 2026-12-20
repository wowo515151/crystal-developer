import { canonical } from '../../imports/src/json.ts';
import { createOwnedProjectStore, ownedProjectSchemaPins } from '../../projects/src/owned-project-contracts.ts';
import { MemoryProjectBackend, validatePortableProject, type ProjectDocument } from '../../projects/src/store.ts';
import { sha256Text } from './sha256.ts';
import { verifyCampaignEvidence, type CampaignEvidence } from './chain-campaign.ts';

const services = { hash: sha256Text, timestamp: () => new Date().toISOString() };
const projectId = 'synthetic-chain-campaign';
const acquiredProjectId = 'acquired-chain-campaign';
function check(condition: unknown): asserts condition {
  if (!condition) throw Object.assign(new Error('Campaign project binding mismatch'), { code: 'CAMPAIGN_VALIDATION_FAILED' });
}
/** Store a bounded campaign as an authored project record. No executable capability is stored. */
export async function exportCampaignProject(raw: CampaignEvidence) {
  const evidence = await verifyCampaignEvidence(raw);
  const acquired = evidence.schemaVersion === 2;
  const source = canonical(evidence.manifest);
  const inputs = { manifestSHA256: evidence.manifestSHA256, methodBundleSHA256: evidence.manifest.methodBundleSHA256 };
  const doc: ProjectDocument = {
    source: { documentId: 'campaign-manifest', revision: 1, source, hash: await sha256Text(source) },
    input: { revision: 1, schemaId: 'urn:crystal:v1:JsonRecord', schemaVersion: '1.0.0', schemaHash: ownedProjectSchemaPins.JsonRecord,
      inputs, hash: await sha256Text(JSON.stringify(inputs)) },
    packs: [], priceOverrides: {}, authoredRecords: [{ kind: acquired ? 'acquired-chain-campaign' : 'synthetic-chain-campaign', evidence: JSON.parse(JSON.stringify(evidence)),
      sha256: await sha256Text(canonical(evidence)) }], preferences: {}
  };
  const store = createOwnedProjectStore(new MemoryProjectBackend(), services);
  const id = acquired ? acquiredProjectId : projectId;
  await store.create(id, acquired ? 'Acquired finite-point campaign' : 'Synthetic finite-point campaign', doc);
  return store.export(id);
}
/** Reopen for inspection only. Imported records never acquire a local restart handle. */
export async function reopenCampaignProject(text: string) {
  const store = createOwnedProjectStore(new MemoryProjectBackend(), services);
  let evidence: CampaignEvidence | undefined;
  const envelope = await validatePortableProject(text, store.services);
  check(envelope.id === projectId || envelope.id === acquiredProjectId);
  const id = envelope.id;
  await store.import(text, id, async project => {
    const doc = project.revisions[project.revisions.length - 1].document;
    check(project.id === id && doc.authoredRecords.length === 1);
    const record = doc.authoredRecords[0];
    check(record.kind === (id === acquiredProjectId ? 'acquired-chain-campaign' : 'synthetic-chain-campaign') &&
      typeof record.sha256 === 'string');
    const verified = await verifyCampaignEvidence(record.evidence);
    check((verified.schemaVersion === 2) === (id === acquiredProjectId));
    check(record.sha256 === await sha256Text(canonical(verified)) && doc.source.source === canonical(verified.manifest) &&
      doc.input.schemaId === 'urn:crystal:v1:JsonRecord' && doc.input.schemaHash === ownedProjectSchemaPins.JsonRecord &&
      doc.input.inputs.manifestSHA256 === verified.manifestSHA256 && doc.input.inputs.methodBundleSHA256 === verified.manifest.methodBundleSHA256);
    evidence = verified;
  });
  check(evidence);
  return Object.freeze({ evidence, trust: 'integrity-checked-untrusted' as const });
}
