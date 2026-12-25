import { geometryContentHash } from './chain-a.ts';
import { acquiredCampaignReport } from './chain-campaign-coverage.ts';
import { type ChainAStudy } from './chain-a-study.ts';
import { prepareAcquiredCampaign, campaignMethod, campaignMethodBundleSHA256, runChainCampaign, resumeChainCampaign, createCachedChainCampaign,
  saveDeclaredCheckpoint, readDeclaredCheckpoint, type CampaignManifest, type CampaignProgress } from './chain-campaign.ts';
import { exportCampaignProject, reopenCampaignProject } from './chain-campaign-project.ts';
import { freezeChain } from './chain-executor.ts';
import { canonical } from '../../imports/src/json.ts';

/** Hand-authored mathematical points only. No external source is resolved. */
export async function syntheticCampaignManifest(): Promise<CampaignManifest> {
  const definition: CampaignManifest['entries'][number]['definition'] = { schemaVersion: 1, id: 'finiteChain', nodes: [
    { id: 'project', operator: 'project-finite-points@1', parameters: { indices: [0,1,2], name: 'triangle', binEdgesAngstrom: [0,3,4,5] }, binding: { input: 'geometry' } },
    { id: 'histogram', operator: 'pair-distance-histogram@1', parameters: {}, binding: { node: 'project', port: 'result' } }
  ], outputs: ['histogram'], limits: { maxNodes: 4, concurrency: 1, timeoutMs: 1000, runTimeoutMs: 5000 } };
  async function geometry(id: string, x: number, y: number) {
    const points = { coordinatesAngstrom: [[0,0,0],[x,0,0],[0,y,0]], siteLabels: ['A','B','C'] };
    return { ...points, source: { id, representation: 'synthetic:' + id, dimensionality: 'finite-3d' as const,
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
type Handle = Awaited<ReturnType<typeof runChainCampaign>>;
type Evidence = Handle['evidence'];
type Services = { manifest: typeof syntheticCampaignManifest; run: typeof runChainCampaign; resume: typeof resumeChainCampaign;
  export: typeof exportCampaignProject; reopen: typeof reopenCampaignProject };
const native: Services = { manifest: syntheticCampaignManifest, run: runChainCampaign, resume: resumeChainCampaign,
  export: exportCampaignProject, reopen: reopenCampaignProject };

export class CampaignController {
  #generation = 0;
  #abort: AbortController | null = null;
  #operation: 'run' | 'reopen' | 'compare' | 'checkpoint' | null = null;
  #handle: Handle | null = null;
  #evidence: Evidence | null = null;
  #importedText: string | null = null;
  #progress: CampaignProgress | null = null;
  #cacheEnabled = false;
  #cache: ReturnType<typeof createCachedChainCampaign> | null = null;
  #handleCached = false;
  private readonly services: Services;
  private readonly changed: () => void;
  constructor(services: Services = native, changed: () => void = () => {}) { this.services = services; this.changed = changed; }
  get state() { return { busy: !!this.#operation, operation: this.#operation, evidence: this.#evidence, imported: this.#importedText !== null,
    cacheEnabled: this.#cacheEnabled, cache: this.#cache?.snapshot() ?? null, resumeCached: this.#handleCached,
    canResume: !this.#operation && !!this.#handle && this.#handle.evidence.rows.some(row => row.status === 'cancelled' || row.status === 'skipped'), progress: this.#progress }; }
  /** Select reuse for new runs only. Resumption keeps the original host owner. */
  setCacheEnabled(enabled: boolean) {
    if (this.#operation || this.services !== native) throw new Error('Cache selection unavailable.');
    if (typeof enabled !== 'boolean') throw new Error('Invalid cache selection.');
    if (enabled && !this.#cache) this.#cache = createCachedChainCampaign();
    this.#cacheEnabled = enabled; this.changed();
  }
  clearCache() {
    this.#cache?.clear(); this.changed();
  }
  #begin(operation: 'run' | 'reopen' | 'compare' | 'checkpoint') {
    this.#abort?.abort(); this.#abort = new AbortController(); this.#operation = operation; this.#progress = null;
    const generation = ++this.#generation; this.changed(); return { generation, signal: this.#abort.signal };
  }
  #finish(generation: number) {
    if (generation === this.#generation) { this.#operation = null; this.#abort = null; this.changed(); }
  }
  /** Run cancellation retains completed rows when the native operation settles. */
  cancel() {
    if (this.#operation === 'run') { this.#abort?.abort(); this.changed(); }
    else if (this.#operation) { this.#abort?.abort(); ++this.#generation; this.#operation = null; this.#abort = null; this.changed(); }
  }
  async run() { return this.#execute(false); }
  /** Explicit new work from a locally retained Chain A study. */
  async runAcquired(study: ChainAStudy) { return this.#execute(false, study); }
  /** A fresh local handle stays private to this check. Never install it, even on success. */
  async compareAcquired(snapshot: () => ChainAStudy) {
    const prior = this.#evidence;
    if (this.services !== native || this.#operation || this.#importedText === null ||
        prior?.schemaVersion !== 2 || !prior.acquiredCoverage)
      throw Error('Inspect an acquired campaign project before comparing.');
    const study = snapshot();
    const { generation, signal } = this.#begin('compare');
    try {
      const manifest = await prepareAcquiredCampaign(study);
      if (generation !== this.#generation || signal.aborted) return null;
      // Includes the ordered capture, selected CID and output hash, policy,
      // method and projection versions, both bundles and every definition.
      if (snapshot() !== study || canonical(manifest) !== canonical(prior.manifest))
        throw Error('The local capture, selection or installed campaign method differs.');
      const fresh = (await runChainCampaign(manifest, signal)).evidence;
      if (generation !== this.#generation || signal.aborted) return null;
      if (snapshot() !== study || fresh.manifestSHA256 !== prior.manifestSHA256)
        throw Error('Local study or manifest changed during comparison.');
      const rows = prior.acquiredCoverage.map((row, index) => {
        const other = fresh.acquiredCoverage?.[index];
        if (!other || other.cid !== row.cid) throw Error('Requested cohort changed.');
        const comparable = row.status === 'succeeded' && other.status === 'succeeded' &&
          !!row.artifactSHA256 && !!other.artifactSHA256;
        return { cid: row.cid, retained: row.status, current: other.status,
          outcome: !comparable ? 'unknown' : row.artifactSHA256 === other.artifactSHA256 ? 'match' : 'different',
          retainedSHA256: row.artifactSHA256, currentSHA256: other.artifactSHA256 };
      });
      return freezeChain({ scope:'explicit-current-native-comparison', importedTrust:'untrusted',
        independentValidation:'unknown', cache:'bypassed', manifestSHA256:fresh.manifestSHA256,
        retainedSHA256:prior.evidenceSHA256, currentSHA256:fresh.evidenceSHA256,
        requested:rows.length, matched:rows.filter(r=>r.outcome === 'match').length,
        different:rows.filter(r=>r.outcome === 'different').length,
        unknown:rows.filter(r=>r.outcome === 'unknown').length, rows });
    } finally { this.#finish(generation); }
  }
  async saveCheckpoint(build: string) {
    if (this.services !== native || !this.state.canResume || this.#handleCached || this.#importedText !== null)
      throw Error('Only an interrupted native example without cache can be saved.');
    const handle = this.#handle!;
    const { generation, signal } = this.#begin('checkpoint');
    try {
      const manifest = await syntheticCampaignManifest();
      if (canonical(manifest) !== canonical(handle.evidence.manifest)) throw Error('Only the declared synthetic example is eligible.');
      return await saveDeclaredCheckpoint(handle, build, signal);
    } finally { this.#finish(generation); }
  }
  async restoreCheckpoint(build: string, receipt: string) {
    if (this.services !== native || this.#operation) throw Error('Recovery unavailable.');
    const { generation, signal } = this.#begin('checkpoint');
    try {
      const manifest = await syntheticCampaignManifest();
      if (signal.aborted) return false;
      const handle = await readDeclaredCheckpoint(build, receipt, manifest);
      if (generation !== this.#generation || signal.aborted) return false;
      this.#handle = handle;
      this.#handleCached = false;
      this.#evidence = handle.evidence;
      this.#importedText = null;
      return true;
    } finally { this.#finish(generation); }
  }
  async resume() {
    if (!this.state.canResume) throw new Error('No local incomplete campaign is available.');
    return this.#execute(true);
  }
  async #execute(resume: boolean, study?: ChainAStudy) {
    const prior = this.#handle, cached = resume ? this.#handleCached : this.#cacheEnabled, { generation, signal } = this.#begin('run');
    try {
      const manifest = resume ? prior!.evidence.manifest : study ? await prepareAcquiredCampaign(study) : await this.services.manifest();
      if (generation !== this.#generation) return false;
      const settlement = (row: CampaignProgress) => {
        if (generation === this.#generation) { this.#progress = row; this.changed(); }
      };
      const handle = cached
        ? resume ? await this.#cache!.resume(prior!, manifest, signal, undefined, settlement) : await this.#cache!.run(manifest, signal, undefined, settlement)
        : resume ? await this.services.resume(prior!, manifest, signal, undefined, settlement) : await this.services.run(manifest, signal, undefined, settlement);
      if (generation !== this.#generation) return false;
      this.#handle = handle; this.#handleCached = cached; this.#evidence = handle.evidence; this.#importedText = null; return true;
    } catch (error) { if (generation !== this.#generation) return false; throw error; }
    finally { this.#finish(generation); }
  }
  async reopen(text: string) {
    const { generation } = this.#begin('reopen');
    try {
      const imported = await this.services.reopen(text);
      if (generation !== this.#generation) return false;
      this.#handle = null; this.#handleCached = false; this.#evidence = imported.evidence; this.#importedText = text; return true;
    } catch (error) { if (generation !== this.#generation) return false; throw error; }
    finally { this.#finish(generation); }
  }
  async export() {
    if (this.#operation || !this.#evidence) throw new Error('No retained campaign is available.');
    const generation = this.#generation;
    const text = this.#importedText ?? await this.services.export(this.#evidence);
    return generation === this.#generation ? text : null;
  }
}
/** Read retained evidence only. */
export function inspectCampaign(evidence: Evidence) {
  const acquisition = evidence.manifest.acquisition;
  const sources = acquisition ? acquisition.capture.records.map(record => 'unavailable' in record
    ? { cid: record.cid, unavailable: record.unavailable }
    : { cid: record.cid, sourceUrl: record.sourceUrl, retrievalUrl: record.retrievalUrl, retrievedAt: record.retrievedAt,
      rights: record.rights, representation: record.representation, dimension: record.dimension,
      identityCheck: record.identityCheck, sha256: record.sha256 }) : null;
  return freezeChain({ coverageReport: acquiredCampaignReport(evidence), scope: evidence.scope, acquiredCoverage: evidence.acquiredCoverage ?? null, sources,
    sourceCaptureSHA256: acquisition?.captureSHA256 ?? null, sourceStudySHA256: acquisition?.studySHA256 ?? null,
    sourceSelection: acquisition?.selection ?? null, manifestSHA256: evidence.manifestSHA256, method: evidence.manifest.method,
    methodBundleSHA256: evidence.manifest.methodBundleSHA256, policy: evidence.manifest.policy,
    denominator: evidence.manifest.entries.length, counts: evidence.counts,
    rows: evidence.rows.map((row, index) => ({ id: row.id, source: evidence.manifest.entries[index].geometry?.source ?? null,
      inputSHA256: row.inputSHA256, definitionSHA256: row.definitionSHA256, status: row.status,
      duplicateOf: row.duplicateOf ?? null, code: row.code ?? null,
      steps: row.result?.results.map(node => ({ id: node.id, status: node.status, code: node.code ?? null,
        artifactSHA256: node.artifact?.sha256 ?? null, value: node.artifact?.value ?? null, receipt: node.receipt ?? null })) ?? [] })) });
}
