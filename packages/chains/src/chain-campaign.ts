import { canonical } from '../../imports/src/json.ts';
import { inspectJson } from '../../contracts/src/json.ts';
import { sha256Text } from './sha256.ts';
import { executeChain, planChain, type ChainDefinition, type GeometryCapture } from './chain-a.ts';
import { freezeChain } from './chain-executor.ts';

const hash = (value: unknown) => sha256Text(canonical(value));
const copy = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
const pin = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const id = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z][A-Za-z0-9_-]{0,47}$/.test(value);
function requireValue(condition: unknown, message: string): asserts condition {
  if (!condition) throw Object.assign(new Error(message), { code: 'CAMPAIGN_VALIDATION_FAILED' });
}
function capture<T>(value: T, maxBytes = 1048576): T {
  inspectJson(value, { maxBytes, maxDepth: 24, maxNodes: 500000, maxArrayLength: 1024, maxProperties: 64 });
  return freezeChain(copy(value));
}
function fields(value: unknown, keys: string[]): asserts value is Record<string, any> {
  requireValue(value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length === keys.length &&
    keys.every(key => Object.hasOwn(value, key)), 'Unexpected campaign fields');
}
export const campaignMethod = 'synthetic-finite-point-chain-a@1';
/** SHA-256 of the reviewed LF-normalized Chain A runtime source inventory. */
export const campaignMethodBundleSHA256 = '3581c2dd1777f6fbea47658a2f434aabe316a041f957df0021a8910a79b73d8c';
export interface CampaignEntry { id: string; geometry: GeometryCapture; definition: ChainDefinition }
export interface CampaignManifest {
  schemaVersion: 1; id: string; method: typeof campaignMethod; methodBundleSHA256: string;
  policy: { duplicates: 'first-content-and-definition'; concurrency: 1; minStartIntervalMs: number };
  entries: CampaignEntry[];
}
type ChainResult = Awaited<ReturnType<typeof executeChain>>;
type Status = 'succeeded' | 'validation-failed' | 'operator-failed' | 'cancelled' | 'skipped' | 'duplicate';
export interface CampaignRow {
  id: string; status: Status; inputSHA256: string; definitionSHA256: string;
  duplicateOf?: string; code?: string; result?: ChainResult;
}
export interface CampaignEvidence {
  schemaVersion: 1; scope: 'synthetic-finite-point-distances'; manifest: CampaignManifest;
  manifestSHA256: string; rows: CampaignRow[]; counts: Record<Status, number>; evidenceSHA256: string;
}
// Only locally issued handles can resume. Serialized evidence remains inert even when its hashes match.
const issued = new WeakMap<object, CampaignEvidence>();
const statuses: Status[] = ['succeeded','validation-failed','operator-failed','cancelled','skipped','duplicate'];
async function seal(manifest: CampaignManifest, rows: CampaignRow[]) {
  const counts = Object.fromEntries(statuses.map(status => [status, rows.filter(row => row.status === status).length])) as Record<Status, number>;
  const body = { schemaVersion: 1 as const, scope: 'synthetic-finite-point-distances' as const, manifest,
    manifestSHA256: await hash(manifest), rows, counts };
  return freezeChain({ ...body, evidenceSHA256: await hash(body) });
}
function issue(evidence: CampaignEvidence) {
  const handle = Object.freeze({ evidence }); issued.set(handle, evidence); return handle;
}
function validateManifest(manifest: CampaignManifest) {
  fields(manifest, ['schemaVersion','id','method','methodBundleSHA256','policy','entries']);
  fields(manifest.policy, ['duplicates','concurrency','minStartIntervalMs']);
  requireValue(manifest.schemaVersion === 1 && id(manifest.id) && manifest.method === campaignMethod && pin(manifest.methodBundleSHA256) &&
    manifest.methodBundleSHA256 === campaignMethodBundleSHA256 &&
    manifest.policy.duplicates === 'first-content-and-definition' && manifest.policy.concurrency === 1 &&
    Number.isSafeInteger(manifest.policy.minStartIntervalMs) && manifest.policy.minStartIntervalMs >= 0 && manifest.policy.minStartIntervalMs <= 1000 &&
    Array.isArray(manifest.entries) && manifest.entries.length > 0 && manifest.entries.length <= 16, 'Invalid campaign manifest');
  const ids = new Set<string>();
  for (const entry of manifest.entries) {
    fields(entry, ['id','geometry','definition']);
    requireValue(id(entry.id) && !ids.has(entry.id), 'Duplicate or invalid entry identity'); ids.add(entry.id);
  }
}
async function waitInterval(ms: number, signal?: AbortSignal) {
  if (!ms || signal?.aborted) return;
  await new Promise<void>(resolve => {
    const finish = () => { clearTimeout(timer); signal?.removeEventListener('abort', finish); resolve(); };
    const timer = setTimeout(finish, ms); signal?.addEventListener('abort', finish, { once: true });
  });
}
async function perform(raw: CampaignManifest, signal?: AbortSignal, prior?: CampaignEvidence) {
  const manifest = capture(raw); validateManifest(manifest);
  if (prior) {
    requireValue(await hash(manifest) === prior.manifestSHA256 && canonical(manifest) === canonical(prior.manifest), 'Restart context mismatch');
    await verifyCampaignEvidence(prior);
  }
  const rows: CampaignRow[] = [], seen = new Map<string, string>();
  let lastStart: number | undefined;
  for (const [index, entry] of manifest.entries.entries()) {
    const inputSHA256 = await hash(entry.geometry), definitionSHA256 = await hash(entry.definition);
    // Source identity remains pinned in each row; deduplication compares physical content and full definition.
    const key = await hash({ coordinatesAngstrom: entry.geometry?.coordinatesAngstrom ?? null,
      siteLabels: entry.geometry?.siteLabels ?? null, dimensionality: entry.geometry?.source?.dimensionality ?? null, definitionSHA256 });
    const base = { id: entry.id, inputSHA256, definitionSHA256 };
    const old = prior?.rows[index];
    try {
      requireValue(entry.geometry?.source?.representation?.startsWith('synthetic:') &&
        entry.definition?.nodes?.length <= 4 && entry.definition.outputs.length === 1 &&
        entry.definition.nodes.find(node => node.id === entry.definition.outputs[0])?.operator === 'pair-distance-histogram@1', 'Synthetic histogram required');
      await planChain(entry.definition, { geometry: entry.geometry });
    }
    catch { rows.push(old ?? { ...base, status: 'validation-failed', code: 'VALIDATION_FAILED' }); continue; }
    const first = seen.get(key); if (!first) seen.set(key, entry.id);
    if (old && !['cancelled','skipped'].includes(old.status)) { rows.push(old); continue; }
    if (first) { rows.push({ ...base, status: 'duplicate', duplicateOf: first }); continue; }
    if (signal?.aborted) { rows.push({ ...base, status: 'skipped', code: 'CANCELLED_BEFORE_START' }); continue; }
    if (lastStart !== undefined) await waitInterval(Math.max(0, manifest.policy.minStartIntervalMs - (performance.now() - lastStart)), signal);
    if (signal?.aborted) { rows.push({ ...base, status: 'skipped', code: 'CANCELLED_BEFORE_START' }); continue; }
    lastStart = performance.now();
    try {
      const result = await executeChain(entry.definition, { geometry: entry.geometry }, signal);
      const state = result.outputs[0].status;
      const status: Status = state === 'succeeded' ? 'succeeded' : state === 'cancelled' ? 'cancelled' : 'operator-failed';
      rows.push({ ...base, status, result });
    } catch { rows.push({ ...base, status: signal?.aborted ? 'cancelled' : 'operator-failed', code: 'CHAIN_FAILED' }); }
  }
  return issue(await seal(manifest, rows));
}
/** Run only the fixed native Chain A implementation. The bundle pin identifies the host's reviewed method build. */
export function runChainCampaign(manifest: CampaignManifest, signal?: AbortSignal) { return perform(manifest, signal); }
/** Resume only locally issued evidence, with identical manifest and method identity. */
export function resumeChainCampaign(handle: object, manifest: CampaignManifest, signal?: AbortSignal) {
  const prior = issued.get(handle); requireValue(prior, 'Imported evidence cannot authorize execution');
  return perform(manifest, signal, prior);
}
/** Inspect serialized evidence without scheduling any work or granting restart authority. */
export async function verifyCampaignEvidence(raw: unknown): Promise<CampaignEvidence> {
  const evidence = capture(raw, 8388608) as CampaignEvidence;
  fields(evidence, ['schemaVersion','scope','manifest','manifestSHA256','rows','counts','evidenceSHA256']);
  validateManifest(evidence.manifest);
  requireValue(evidence.schemaVersion === 1 && evidence.scope === 'synthetic-finite-point-distances' &&
    await hash(evidence.manifest) === evidence.manifestSHA256 && Array.isArray(evidence.rows) &&
    evidence.rows.length === evidence.manifest.entries.length, 'Evidence manifest mismatch');
  const { evidenceSHA256, ...body } = evidence;
  requireValue(await hash(body) === evidenceSHA256, 'Evidence digest mismatch');
  for (const [index, row] of evidence.rows.entries()) {
    const entry = evidence.manifest.entries[index];
    requireValue(row.id === entry.id && statuses.includes(row.status) && row.inputSHA256 === await hash(entry.geometry) &&
      row.definitionSHA256 === await hash(entry.definition), 'Evidence row binding mismatch');
    if (row.result) {
      requireValue(row.result.definitionSHA256 === row.definitionSHA256 && canonical(row.result.definition) === canonical(entry.definition) &&
        canonical(row.result.inputs) === canonical({ geometry: entry.geometry }) && await hash(row.result.inputs) === row.result.inputsSHA256,
      'Chain binding mismatch');
      for (const node of row.result.results) if (node.artifact) requireValue(await hash(node.artifact.value) === node.artifact.sha256, 'Artifact digest mismatch');
      for (const output of row.result.outputs) requireValue(canonical(output) === canonical(row.result.results.find(node => node.id === output.id)), 'Output binding mismatch');
    }
  }
  for (const status of statuses) requireValue(evidence.counts[status] === evidence.rows.filter(row => row.status === status).length, 'Coverage mismatch');
  return evidence;
}
