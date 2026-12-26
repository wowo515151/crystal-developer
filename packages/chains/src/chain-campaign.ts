import { canonical } from '../../imports/src/json.ts';
import { inspectJson } from '../../contracts/src/json.ts';
import { sha256Text } from './sha256.ts';
import { createCachedChainAExecutor, executeChain, planChain, geometryContentHash, type ChainDefinition, type GeometryCapture } from './chain-a.ts';
import { freezeChain } from './chain-executor.ts';
import { requireLocalCampaignStudy } from './chain-a-controller.ts';
import { chainADefinition, inspectChainAStudy, projectPubChemCapture, validateChainACohort, validatePubChemCapture,
  type CapturedCohort, type ChainAStudy } from './chain-a-study.ts';
import { validateSolverResult } from '../../../dataviewer/solvers/adapter-contract.mjs';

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
export const acquiredCampaignMethod = 'acquired-finite-point-chain-a@1';
export const acquiredProjectionMethod = 'pubchem-v2000-finite-points@1';
export const acquiredProjectionBundleSHA256 = '3d50d26b901ce7e21057a78a5654da091a1fe27c0ed35613868797ecd6de6d9d';
export const priorAcquiredProjectionBundleSHA256 = 'e35dd0f13ffca23094a190a41b53abd125b3f0d306c8f9f02f6f6b3cefeb5f26';
/** SHA-256 of the reviewed LF-normalized Chain A runtime source inventory. */
export const campaignMethodBundleSHA256 = 'fe054bcfc49b4359a510b4d74026ba9eb8575853285d45dc83c0143ac5819b13';
/** Prior current runtime before bounded Chain executor output validation. Inspection only. */
export const priorCurrentCampaignMethodBundleSHA256 = '7a5e10df7b349d0915d792f3852cd61823e46db262aef6206e247b30967a7b69';
/** Prior runtime identity before tracked v1 slot ownership. Inspection only. */
export const supersededCampaignMethodBundleSHA256 = '97b75a25e8455a5c1e264fccb00dfc8caaa3a9165837ae46299151ec3127e231';
export const precedingCampaignMethodBundleSHA256 = '71871f6c6f25d825e7c9fd0a877305f0893db7db292080a39bdf5f95beb4c56e';
/** The preceding operator inventory remains available for inert inspection only. */
export const previousCampaignMethodBundleSHA256 = 'faf0b80a1b248a8526ecd239351b4ff3990d9ae9b4233e9a3fa8524d474ad9b7';
/** Historical inventory before opt-in Chain A cache support. Inspection only. */
export const historicalCampaignMethodBundleSHA256 = '3581c2dd1777f6fbea47658a2f434aabe316a041f957df0021a8910a79b73d8c';
export function campaignMethodAvailability(bundle: string) {
  if (bundle === campaignMethodBundleSHA256) return 'current-native' as const;
  if (bundle === priorCurrentCampaignMethodBundleSHA256 || bundle === supersededCampaignMethodBundleSHA256 || bundle === precedingCampaignMethodBundleSHA256 || bundle === historicalCampaignMethodBundleSHA256 || bundle === previousCampaignMethodBundleSHA256) return 'historical-unavailable-for-replay' as const;
  throw Object.assign(new Error('Campaign method bundle is unavailable'), { code: 'CAMPAIGN_METHOD_UNAVAILABLE' });
}
export interface CampaignEntry { id: string; geometry: GeometryCapture; definition: ChainDefinition }
export interface CampaignManifest {
  schemaVersion: 1 | 2; id: string; method: typeof campaignMethod | typeof acquiredCampaignMethod; methodBundleSHA256: string;
  acquisition?: AcquisitionBinding;
  policy: { duplicates: 'first-content-and-definition'; concurrency: 1; minStartIntervalMs: number };
  entries: CampaignEntry[];
}
/** The one fixed synthetic manifest allowed to use the declared tab checkpoint path. */
export async function syntheticCampaignManifest(): Promise<CampaignManifest> {
  const definition: CampaignManifest['entries'][number]['definition'] = { schemaVersion: 1, id: 'finiteChain', nodes: [
    { id: 'project', operator: 'project-finite-points@1', parameters: { indices: [0,1,2], name: 'triangle', binEdgesAngstrom: [0,3,4,5] }, binding: { input: 'geometry' } },
    { id: 'histogram', operator: 'pair-distance-histogram@1', parameters: {}, binding: { node: 'project', port: 'result' } }
  ], outputs: ['histogram'], limits: { maxNodes: 4, concurrency: 1, timeoutMs: 1000, runTimeoutMs: 5000 } };
  async function geometry(sourceId: string, x: number, y: number) {
    const points = { coordinatesAngstrom: [[0,0,0],[x,0,0],[0,y,0]], siteLabels: ['A','B','C'] };
    return { ...points, source: { id: sourceId, representation: 'synthetic:' + sourceId, dimensionality: 'finite-3d' as const,
      sha256: await geometryContentHash(points, 'finite-3d') } };
  }
  const triangle = await geometry('triangle345', 3, 4), other = await geometry('triangleEqual', 2, 2);
  const invalid = { ...triangle, source: { ...triangle.source, sha256: '0'.repeat(64) } };
  const failed = await geometry('outsideOperatorRange', 201, 4);
  return freezeChain({ schemaVersion: 1, id: 'declaredCampaign', method: campaignMethod, methodBundleSHA256: campaignMethodBundleSHA256,
    policy: { duplicates: 'first-content-and-definition', concurrency: 1, minStartIntervalMs: 750 }, entries: [
      { id: 'triangle', geometry: triangle, definition }, { id: 'repeat', geometry: triangle, definition },
      { id: 'equal', geometry: other, definition }, { id: 'invalid', geometry: invalid, definition },
      { id: 'outside', geometry: failed, definition }
    ] });
}
type AcquisitionRow = { cid: string; state: 'eligible' | 'unavailable' | 'ineligible'; sourceSHA256: string | null;
  reason: string | null };
type AcquisitionBinding = { projectionMethod: typeof acquiredProjectionMethod; projectionBundleSHA256: string; study: ChainAStudy; capture: CapturedCohort; captureSHA256: string; studySHA256: string;
  selection: ChainAStudy['selection']; rows: AcquisitionRow[] };
type AcquiredCoverage = { cid: string; sourceSHA256: string | null; status: Status | 'unavailable' | 'ineligible';
  reason: string | null; inputSHA256: string | null; definitionSHA256: string | null; artifactSHA256: string | null;
  selected: boolean }[];
type ChainResult = Awaited<ReturnType<typeof executeChain>>;
type Status = 'succeeded' | 'validation-failed' | 'operator-failed' | 'cancelled' | 'skipped' | 'duplicate';
export interface CampaignRow {
  id: string; status: Status; inputSHA256: string; definitionSHA256: string;
  duplicateOf?: string; code?: string; result?: ChainResult;
}
export interface CampaignEvidence {
  schemaVersion: 1 | 2; scope: 'synthetic-finite-point-distances' | 'acquired-finite-point-distances'; manifest: CampaignManifest;
  acquiredCoverage?: AcquiredCoverage;
  manifestSHA256: string; rows: CampaignRow[]; counts: Record<Status, number>; evidenceSHA256: string;
}
export interface CampaignProgress {
  id: string; status: Status; disposition: 'preflight-rejected' | 'retained' | 'duplicate' | 'skipped' | 'executed';
  settled: number; executable: number; requested: number;
}
// Only locally issued handles can resume. Portable projects never supply a handle.
const issued = new WeakMap<object, { evidence: CampaignEvidence; owner?: object }>();
const preparedAcquisitions = new WeakSet<object>();
const statuses: Status[] = ['succeeded','validation-failed','operator-failed','cancelled','skipped','duplicate'];
type Progress = (row: Readonly<Pick<CampaignRow, 'id' | 'status'>>) => void;
type Settlement = (row: Readonly<CampaignProgress>) => void;
async function preflight(entry: CampaignEntry, acquired = false) {
  requireValue((acquired ? entry.geometry?.source?.id?.startsWith('pubchem') :
    entry.geometry?.source?.representation?.startsWith('synthetic:')) &&
    entry.definition?.nodes?.length <= 4 && entry.definition.outputs.length === 1 &&
    entry.definition.nodes.find(node => node.id === entry.definition.outputs[0])?.operator === 'pair-distance-histogram@1', 'Eligible finite-point histogram required');
  return planChain(entry.definition, { geometry: entry.geometry });
}
// Project only the maintained capture representation. No provider request or chemistry inference occurs.
async function projectAcquisition(raw: CapturedCohort) {
  const cids = validateChainACohort(raw), rows: AcquisitionRow[] = [], entries: CampaignEntry[] = [];
  requireValue(cids.length <= 16, 'Acquired campaign permits at most sixteen records');
  for (const record of raw.records) {
    if ('unavailable' in record) {
      fields(record, ['cid','unavailable']); fields(record.unavailable, ['code','message']);
      requireValue(typeof record.unavailable.code === 'string' && /^[A-Za-z0-9_-]{1,80}$/.test(record.unavailable.code) &&
        typeof record.unavailable.message === 'string' && record.unavailable.message.length <= 350, 'Invalid unavailable capture');
      rows.push({ cid: record.cid, state: 'unavailable', sourceSHA256: null, reason: record.unavailable.code }); continue;
    }
    try {
      await validatePubChemCapture(record);
      const geometry = await projectPubChemCapture(record);
      const definition = chainADefinition(geometry.coordinatesAngstrom.length);
      entries.push({ id: 'cid' + record.cid, geometry, definition });
      rows.push({ cid: record.cid, state: 'eligible', sourceSHA256: record.sha256, reason: null });
    } catch (error) {
      // An invalid capture cannot be promoted to an eligible source.
      const reason = String((error as Error).message).slice(0, 160);
      rows.push({ cid: record.cid, state: 'ineligible', sourceSHA256: pin(record.sha256) ? record.sha256 : null, reason });
    }
  }
  requireValue(rows.length === cids.length, 'Acquisition denominator mismatch');
  return { rows, entries };
}
async function verifyAcquisition(manifest: CampaignManifest) {
  const binding = manifest.acquisition;
  requireValue(binding, 'Acquisition binding required');
  fields(binding, ['projectionMethod','projectionBundleSHA256','study','capture','captureSHA256','studySHA256','selection','rows']);
  fields(binding.selection, ['cid','artifactSHA256']);
  const expectedProjection = manifest.methodBundleSHA256 === campaignMethodBundleSHA256 || manifest.methodBundleSHA256 === priorCurrentCampaignMethodBundleSHA256 || manifest.methodBundleSHA256 === supersededCampaignMethodBundleSHA256
    ? acquiredProjectionBundleSHA256 : priorAcquiredProjectionBundleSHA256;
  requireValue(binding.projectionMethod === acquiredProjectionMethod && binding.projectionBundleSHA256 === expectedProjection &&
    pin(binding.studySHA256) && pin(binding.captureSHA256) &&
    await hash(binding.capture) === binding.captureSHA256 &&
    validateChainACohort(binding.capture).includes(binding.selection.cid) &&
    (binding.selection.artifactSHA256 === null || pin(binding.selection.artifactSHA256)), 'Invalid acquisition identity');
  const study = await inspectChainAStudy(binding.study);
  requireValue(await hash(study) === binding.studySHA256 && canonical(study.capture) === canonical(binding.capture) &&
    study.captureSHA256 === binding.captureSHA256 && canonical(study.selection) === canonical(binding.selection),
    'Retained study binding mismatch');
  const projected = await projectAcquisition(binding.capture);
  requireValue(canonical(projected.rows) === canonical(binding.rows) &&
    canonical(projected.entries) === canonical(manifest.entries), 'Acquisition projection mismatch');
}
/** Snapshot a locally retained study for an explicit new campaign. No acquisition or chain execution occurs. */
export async function prepareAcquiredCampaign(study: ChainAStudy): Promise<CampaignManifest> {
  requireLocalCampaignStudy(study);
  const snapshot = capture(study);
  const projected = await projectAcquisition(snapshot.capture);
  const manifest: CampaignManifest = capture({ schemaVersion: 2, id: 'acquiredCampaign', method: acquiredCampaignMethod,
    methodBundleSHA256: campaignMethodBundleSHA256, policy: { duplicates: 'first-content-and-definition', concurrency: 1, minStartIntervalMs: 0 },
    entries: projected.entries, acquisition: { projectionMethod: acquiredProjectionMethod,
      projectionBundleSHA256: acquiredProjectionBundleSHA256, study: snapshot, capture: snapshot.capture, captureSHA256: snapshot.captureSHA256,
      studySHA256: await hash(snapshot), selection: snapshot.selection, rows: projected.rows } });
  await verifyAcquisition(manifest);
  preparedAcquisitions.add(manifest);
  return manifest;
}
function acquiredCoverage(manifest: CampaignManifest, rows: CampaignRow[]): AcquiredCoverage {
  const binding = manifest.acquisition!;
  return binding.rows.map(source => {
    const row = rows.find(item => item.id === 'cid' + source.cid);
    const output = row?.result?.outputs[0];
    return { cid: source.cid, sourceSHA256: source.sourceSHA256, status: row?.status ?? source.state as 'unavailable' | 'ineligible',
      reason: row?.code ?? source.reason, inputSHA256: row?.inputSHA256 ?? null, definitionSHA256: row?.definitionSHA256 ?? null,
      artifactSHA256: output?.artifact?.sha256 ?? null, selected: binding.selection.cid === source.cid };
  });
}
async function duplicateKey(entry: CampaignEntry, definitionSHA256: string) {
  return hash({ coordinatesAngstrom: entry.geometry.coordinatesAngstrom, siteLabels: entry.geometry.siteLabels,
    dimensionality: entry.geometry.source.dimensionality, definitionSHA256 });
}
async function seal(manifest: CampaignManifest, rows: CampaignRow[]) {
  const counts = Object.fromEntries(statuses.map(status => [status, rows.filter(row => row.status === status).length])) as Record<Status, number>;
  const acquired = manifest.schemaVersion === 2;
  const body = { schemaVersion: acquired ? 2 as const : 1 as const,
    scope: acquired ? 'acquired-finite-point-distances' as const : 'synthetic-finite-point-distances' as const, manifest,
    manifestSHA256: await hash(manifest), rows, counts,
    ...(acquired ? { acquiredCoverage: acquiredCoverage(manifest, rows) } : {}) };
  return freezeChain({ ...body, evidenceSHA256: await hash(body) });
}
function issue(evidence: CampaignEvidence, owner?: object) {
  const handle = Object.freeze({ evidence }); issued.set(handle, { evidence, owner }); return handle;
}
function validateManifest(manifest: CampaignManifest, inspection = false) {
  const acquired = manifest?.schemaVersion === 2;
  fields(manifest, ['schemaVersion','id','method','methodBundleSHA256','policy','entries', ...(acquired ? ['acquisition'] : [])]);
  fields(manifest.policy, ['duplicates','concurrency','minStartIntervalMs']);
  const availability = campaignMethodAvailability(manifest.methodBundleSHA256);
  requireValue(inspection || availability === 'current-native', 'Historical campaign method unavailable for execution');
  requireValue((acquired ? manifest.method === acquiredCampaignMethod : manifest.schemaVersion === 1 && manifest.method === campaignMethod) &&
    id(manifest.id) && pin(manifest.methodBundleSHA256) &&
    manifest.policy.duplicates === 'first-content-and-definition' && manifest.policy.concurrency === 1 &&
    Number.isSafeInteger(manifest.policy.minStartIntervalMs) && manifest.policy.minStartIntervalMs >= 0 && manifest.policy.minStartIntervalMs <= 1000 &&
    Array.isArray(manifest.entries) && (acquired || manifest.entries.length > 0) && manifest.entries.length <= 16, 'Invalid campaign manifest');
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
async function perform(raw: CampaignManifest, signal?: AbortSignal, prior?: CampaignEvidence, progress?: Progress,
  execute: typeof executeChain = executeChain, owner?: object, settlement?: Settlement) {
  const manifest = capture(raw); validateManifest(manifest);
  if (manifest.schemaVersion === 2) await verifyAcquisition(manifest);
  if (prior) {
    requireValue(await hash(manifest) === prior.manifestSHA256 && canonical(manifest) === canonical(prior.manifest), 'Restart context mismatch');
    await verifyCampaignEvidence(prior);
  }
  const rows: CampaignRow[] = [], seen = new Map<string, string>();
  let settled = 0;
  // Settlement counts cover native manifest entries only; captured unavailable/ineligible source rows are not entry executions.
  const requested = manifest.entries.length;
  const retain = (row: CampaignRow, disposition: CampaignProgress['disposition'], executed = false) => {
    rows.push(row); settled++;
    if (executed) {
      try { progress?.(Object.freeze({ id: row.id, status: row.status })); } catch { /* observer only */ }
    }
    try { settlement?.(Object.freeze({ id: row.id, status: row.status, disposition, settled,
      executable: manifest.entries.length, requested })); } catch { /* observer only */ }
  };
  let lastStart: number | undefined;
  for (const [index, entry] of manifest.entries.entries()) {
    const inputSHA256 = await hash(entry.geometry), definitionSHA256 = await hash(entry.definition);
    // Source identity remains pinned in each row; deduplication compares physical content and full definition.
    const base = { id: entry.id, inputSHA256, definitionSHA256 };
    const old = prior?.rows[index];
    try {
      await preflight(entry, manifest.schemaVersion === 2);
    }
    catch { retain(old ?? { ...base, status: 'validation-failed', code: 'VALIDATION_FAILED' }, old ? 'retained' : 'preflight-rejected'); continue; }
    const key = await duplicateKey(entry, definitionSHA256);
    const first = seen.get(key); if (!first) seen.set(key, entry.id);
    if (old && !['cancelled','skipped'].includes(old.status)) { retain(old, 'retained'); continue; }
    if (first) { retain({ ...base, status: 'duplicate', duplicateOf: first }, 'duplicate'); continue; }
    if (signal?.aborted) { retain({ ...base, status: 'skipped', code: 'CANCELLED_BEFORE_START' }, 'skipped'); continue; }
    if (lastStart !== undefined) await waitInterval(Math.max(0, manifest.policy.minStartIntervalMs - (performance.now() - lastStart)), signal);
    if (signal?.aborted) { retain({ ...base, status: 'skipped', code: 'CANCELLED_BEFORE_START' }, 'skipped'); continue; }
    lastStart = performance.now();
    try {
      const result = await execute(entry.definition, { geometry: entry.geometry }, signal);
      // Cancellation can win after the executor detaches its listener, before this row settles.
      if (signal?.aborted) {
        retain({ ...base, status: 'cancelled', code: 'CHAIN_FAILED' }, 'executed', true);
        continue;
      }
      const state = result.outputs[0].status;
      const status: Status = state === 'succeeded' ? 'succeeded' : state === 'cancelled' ? 'cancelled' : 'operator-failed';
      retain({ ...base, status, result }, 'executed', true);
    } catch { retain({ ...base, status: signal?.aborted ? 'cancelled' : 'operator-failed', code: 'CHAIN_FAILED' }, 'executed', true); }
  }
  return issue(await seal(manifest, rows), owner);
}
/** Run only the fixed native Chain A implementation. The bundle pin identifies the host's reviewed method build. */
export function runChainCampaign(manifest: CampaignManifest, signal?: AbortSignal, progress?: Progress, settlement?: Settlement) {
  requireValue(manifest.schemaVersion !== 2 || preparedAcquisitions.has(manifest), 'Acquired campaign requires a fresh local snapshot');
  return perform(manifest, signal, undefined, progress, executeChain, undefined, settlement);
}
/** Resume only locally issued evidence, with identical manifest and method identity. */
export function resumeChainCampaign(handle: object, manifest: CampaignManifest, signal?: AbortSignal, progress?: Progress, settlement?: Settlement) {
  const record = issued.get(handle); requireValue(record && !record.owner, 'Imported or separately owned evidence cannot authorize execution');
  return perform(manifest, signal, record.evidence, progress, executeChain, undefined, settlement);
}
// One explicit synthetic checkpoint per workbench path. The host must keep the
// original receipt separately. Neither portable project text nor a cache owner
// can supply the native handle needed to save a checkpoint.
function checkpointContext(build: string) {
  requireValue(pin(build) && globalThis.isSecureContext === true, 'Secure workbench build required');
  const key = 'declared-campaign-restart@1:' + location.pathname;
  return { key, build, origin: location.origin, runtime: navigator.userAgent };
}
async function requireDeclaredSyntheticManifest(manifest: CampaignManifest) {
  validateManifest(manifest);
  // Capture the caller's identity before yielding; never reread mutable caller data after await.
  const requested = canonical(manifest);
  requireValue(requested === canonical(await syntheticCampaignManifest()), 'Only the declared synthetic example is eligible.');
  return requested;
}
/** Compare stored checkpoint metadata to the immutable fixture identity captured before async work. */
export function declaredCheckpointMatches(evidence: Pick<CampaignEvidence, 'schemaVersion' | 'manifest' | 'rows'>,
  expectedManifestCanonical: string) {
  return evidence.schemaVersion === 1 && canonical(evidence.manifest) === expectedManifestCanonical &&
    evidence.rows.some(row => row.status === 'cancelled' || row.status === 'skipped');
}
export async function saveDeclaredCheckpoint(handle: object, build: string, signal: AbortSignal) {
  const record = issued.get(handle);
  requireValue(record && !record.owner && record.evidence.schemaVersion === 1, 'Native uncached example required');
  const context = checkpointContext(build);
  const evidence = await verifyCampaignEvidence(record.evidence);
  requireValue(evidence.rows.some(row => row.status === 'cancelled' || row.status === 'skipped'), 'No missing entries');
  await requireDeclaredSyntheticManifest(evidence.manifest);
  const receipt = await hash({ ...context, evidenceSHA256: evidence.evidenceSHA256 });
  const text = JSON.stringify(evidence);
  requireValue(text.length <= 8388608, 'Example exceeds tab checkpoint capacity');
  signal.throwIfAborted();
  requireValue(sessionStorage.getItem(context.key) === null, 'Clear the prior tab checkpoint first');
  sessionStorage.setItem(context.key, text);
  return receipt;
}
export async function readDeclaredCheckpoint(build: string, receipt: string, manifest: CampaignManifest) {
  const context = checkpointContext(build);
  requireValue(pin(receipt), 'Enter the original checkpoint receipt');
  const declaredManifestCanonical = await requireDeclaredSyntheticManifest(manifest);
  const text = sessionStorage.getItem(context.key);
  requireValue(text && text.length <= 8388608, 'Tab checkpoint absent or oversized');
  const evidence = await verifyCampaignEvidence(JSON.parse(text));
  requireValue(declaredCheckpointMatches(evidence, declaredManifestCanonical) &&
    await hash({ ...context, evidenceSHA256: evidence.evidenceSHA256 }) === receipt,
    'Checkpoint receipt, example or runtime differs');
  requireValue(sessionStorage.getItem(context.key) === text, 'Checkpoint changed during verification');
  return issue(evidence);
}
export function clearDeclaredCheckpoint(build: string) {
  sessionStorage.removeItem(checkpointContext(build).key);
}
/** Explicit host-owned process-local reuse. Portable evidence cannot seed this cache or resume it. */
export function createCachedChainCampaign(options: { maxEntries?: number; maxBytes?: number } = {}) {
  const cache = createCachedChainAExecutor(options), owner = {};
  let generation = 0;
  function run(manifest: CampaignManifest, signal?: AbortSignal, progress?: Progress, prior?: CampaignEvidence, settlement?: Settlement) {
    const started = generation;
    // A clear also prevents later entries of an already-running campaign from repopulating the cache.
    const execute: typeof executeChain = (raw, inputs, taskSignal) => started === generation
      ? cache.execute(raw, inputs, taskSignal) : executeChain(raw, inputs, taskSignal);
    return perform(manifest, signal, prior, progress, execute, owner, settlement);
  }
  return Object.freeze({
    run(manifest: CampaignManifest, signal?: AbortSignal, progress?: Progress, settlement?: Settlement) {
      requireValue(manifest.schemaVersion !== 2 || preparedAcquisitions.has(manifest), 'Acquired campaign requires a fresh local snapshot');
      return run(manifest, signal, progress, undefined, settlement);
    },
    resume(handle: object, manifest: CampaignManifest, signal?: AbortSignal, progress?: Progress, settlement?: Settlement) {
      const record = issued.get(handle);
      requireValue(record && record.owner === owner, 'Imported or separately owned evidence cannot authorize execution');
      return run(manifest, signal, progress, record.evidence, settlement);
    },
    snapshot() { return cache.snapshot(); },
    clear() { generation++; cache.clear(); }
  });
}
async function verifyChainResult(result: ChainResult, entry: CampaignEntry, plan: Awaited<ReturnType<typeof planChain>>) {
  fields(result, ['schemaVersion','executionKind','definition','inputs','definitionSHA256','inputsSHA256','results','outputs']);
  requireValue(result.schemaVersion === 1 && result.executionKind === 'native' &&
    result.definitionSHA256 === plan.definitionSHA256 && result.inputsSHA256 === plan.inputsSHA256 &&
    canonical(result.definition) === canonical(entry.definition) && canonical(result.inputs) === canonical(plan.inputs) &&
    Array.isArray(result.results) && result.results.length === plan.order.length && Array.isArray(result.outputs) && result.outputs.length === 1,
  'Chain binding mismatch');
  const prior = new Map<string, ChainResult['results'][number]>();
  for (const [index, node] of result.results.entries()) {
    requireValue(node.id === plan.order[index], 'Chain result order mismatch');
    const definition = entry.definition.nodes.find(item => item.id === node.id)!;
    const parent = 'node' in definition.binding ? prior.get(definition.binding.node) : undefined;
    if (node.status === 'succeeded') {
      fields(node, ['id','status','artifact','receipt']); fields(node.artifact, ['sha256','value']);
      requireValue((!parent || parent.status === 'succeeded') && pin(node.artifact!.sha256) &&
        await hash(node.artifact!.value) === node.artifact!.sha256, 'Artifact digest or dependency mismatch');
      const receipt = node.receipt as Record<string, any>;
      if (definition.operator === 'project-finite-points@1') {
        fields(receipt, ['method','source','inputSHA256','outputSHA256','siteIndices','informationLoss']);
        const indices = definition.parameters.indices as number[];
        const expected = { name: definition.parameters.name, coordinatesAngstrom: indices.map(i => entry.geometry.coordinatesAngstrom[i]),
          siteLabels: indices.map(i => entry.geometry.siteLabels[i]), binEdgesAngstrom: definition.parameters.binEdgesAngstrom };
        requireValue(receipt.method === 'explicit-index-projection@1' && canonical(receipt.source) === canonical(entry.geometry.source) &&
          receipt.inputSHA256 === await hash(entry.geometry) && receipt.outputSHA256 === node.artifact!.sha256 &&
          canonical(receipt.siteIndices) === canonical(indices) && receipt.informationLoss === 'unselected sites omitted' &&
          canonical(node.artifact!.value) === canonical(expected), 'Projection binding mismatch');
      } else {
        fields(receipt, ['method','inputSHA256','outputSHA256']);
        requireValue(parent?.artifact && receipt.method === 'first-party-pair-distance-histogram@1' &&
          receipt.inputSHA256 === parent.artifact.sha256 && receipt.outputSHA256 === node.artifact!.sha256,
        'Histogram binding mismatch');
        const value = node.artifact!.value as Record<string, any>;
        const input = parent.artifact.value as { siteLabels: string[]; binEdgesAngstrom: number[] };
        fields(value, ['summary','metrics','network','pairMeasurement','provenance']);
        validateSolverResult(value);
        const count = input.siteLabels.length, bins = input.binEdgesAngstrom.length - 1;
        requireValue(canonical(value.network.nodeLabels) === canonical(input.siteLabels) && value.metrics.length === 10 + bins &&
          value.metrics[0].label === 'Point count' && value.metrics[0].value === count &&
          value.metrics[1].label === 'Total unordered pair count' && value.metrics[1].value === count * (count - 1) / 2 &&
          value.pairMeasurement.firstLabel === input.siteLabels[value.pairMeasurement.firstIndex] &&
          value.pairMeasurement.secondLabel === input.siteLabels[value.pairMeasurement.secondIndex], 'Histogram input binding mismatch');
      }
    } else {
      fields(node, ['id','status','code']);
      requireValue(['failed','cancelled','timed-out','skipped'].includes(node.status) && typeof node.code === 'string' &&
        /^[A-Z][A-Z0-9_]{0,63}$/.test(node.code), 'Invalid chain state');
      if (node.status === 'failed') requireValue(!parent || parent.status === 'succeeded', 'Invalid failed dependency');
      if (node.status === 'skipped') requireValue(node.code === 'DEPENDENCY_FAILED' && parent && parent.status !== 'succeeded', 'Invalid skipped dependency');
      if (node.status === 'cancelled') requireValue(node.code === 'CANCELLED', 'Invalid cancellation');
      if (node.status === 'timed-out') requireValue(node.code === 'TIMED_OUT', 'Invalid timeout');
    }
    prior.set(node.id, node);
  }
  const output = result.outputs[0];
  requireValue(output.id === entry.definition.outputs[0] && canonical(output) === canonical(prior.get(output.id)), 'Output binding mismatch');
  return output.status;
}
/** Inspect serialized evidence without scheduling any work or granting restart authority. */
export async function verifyCampaignEvidence(raw: unknown): Promise<CampaignEvidence> {
  const evidence = capture(raw, 8388608) as CampaignEvidence;
  const acquired = evidence.schemaVersion === 2;
  fields(evidence, ['schemaVersion','scope','manifest','manifestSHA256','rows','counts','evidenceSHA256', ...(acquired ? ['acquiredCoverage'] : [])]);
  validateManifest(evidence.manifest, true);
  if (acquired) await verifyAcquisition(evidence.manifest);
  requireValue((acquired ? evidence.manifest.schemaVersion === 2 && evidence.scope === 'acquired-finite-point-distances' :
    evidence.schemaVersion === 1 && evidence.manifest.schemaVersion === 1 && evidence.scope === 'synthetic-finite-point-distances') &&
    await hash(evidence.manifest) === evidence.manifestSHA256 && Array.isArray(evidence.rows) &&
    evidence.rows.length === evidence.manifest.entries.length, 'Evidence manifest mismatch');
  const { evidenceSHA256, ...body } = evidence;
  requireValue(await hash(body) === evidenceSHA256, 'Evidence digest mismatch');
  fields(evidence.counts, statuses);
  const seen = new Map<string, string>();
  for (const [index, row] of evidence.rows.entries()) {
    const entry = evidence.manifest.entries[index];
    requireValue(row.id === entry.id && statuses.includes(row.status) && row.inputSHA256 === await hash(entry.geometry) &&
      row.definitionSHA256 === await hash(entry.definition), 'Evidence row binding mismatch');
    let plan: Awaited<ReturnType<typeof planChain>> | undefined;
    try { plan = await preflight(entry, acquired); } catch { /* invalid source or definition */ }
    const base = ['id','status','inputSHA256','definitionSHA256'];
    if (!plan) {
      fields(row, [...base,'code']);
      requireValue(row.status === 'validation-failed' && row.code === 'VALIDATION_FAILED', 'Invalid validation state');
      continue;
    }
    const key = await duplicateKey(entry, row.definitionSHA256);
    const first = seen.get(key); if (!first) seen.set(key, entry.id);
    if (first) {
      fields(row, [...base,'duplicateOf']);
      requireValue(row.status === 'duplicate' && row.duplicateOf === first, 'Invalid duplicate binding');
    } else if (row.status === 'skipped') {
      fields(row, [...base,'code']); requireValue(row.code === 'CANCELLED_BEFORE_START', 'Invalid skipped state');
    } else if ((row.status === 'operator-failed' || row.status === 'cancelled') && Object.hasOwn(row, 'code')) {
      fields(row, [...base,'code']); requireValue(row.code === 'CHAIN_FAILED', 'Invalid chain failure');
    } else {
      fields(row, [...base,'result']); requireValue(row.result, 'Missing chain result');
      const outputStatus = await verifyChainResult(row.result, entry, plan);
      const expected = outputStatus === 'succeeded' ? 'succeeded' : outputStatus === 'cancelled' ? 'cancelled' : 'operator-failed';
      requireValue(row.status === expected, 'Campaign result status mismatch');
    }
  }
  for (const status of statuses) requireValue(evidence.counts[status] === evidence.rows.filter(row => row.status === status).length, 'Coverage mismatch');
  if (acquired) requireValue(canonical(evidence.acquiredCoverage) === canonical(acquiredCoverage(evidence.manifest, evidence.rows)),
    'Acquired coverage mismatch');
  return evidence;
}
