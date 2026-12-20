import { inspectJson } from '../../contracts/src/json.ts';
import { ChainAController } from './chain-a-controller.ts';
import { CampaignController } from './chain-campaign-controller.ts';
import { acquiredCampaignSummary, acquiredCampaignWire, snapshotDeclaredAcquiredCampaign,
  type AcquiredCampaignRequest } from './chain-acquired-campaign-sdk-service.ts';

export interface AcquiredCampaignReference {
  token: string;
  manifestSHA256: string;
  captureSHA256: string;
  methodBundleSHA256: string;
  evidenceSHA256: string;
}
type Summary = ReturnType<typeof acquiredCampaignSummary>;
type CampaignSchedule = (signal: AbortSignal, work: () => Promise<unknown>) => Promise<unknown>;
const immediate: CampaignSchedule = (_signal, work) => work();
type Slot = {
  phase: 'running' | 'ready' | 'closing';
  study: ChainAController;
  campaign: CampaignController;
  abort: AbortController;
  reference: AcquiredCampaignReference | null;
};
function fail(code: string, message: string): never { throw Object.assign(new Error(message), { code }); }
function active(signal?: AbortSignal) {
  if (signal?.aborted) fail('CANCELLED', 'Acquired campaign operation cancelled.');
}
function token() {
  return Array.from(crypto.getRandomValues(new Uint8Array(32)), n => n.toString(16).padStart(2, '0')).join('');
}
function referenceRequest(raw: unknown): AcquiredCampaignReference {
  inspectJson(raw, { maxBytes: 1024, maxDepth: 3, maxNodes: 12 });
  const request = JSON.parse(JSON.stringify(raw));
  const keys = ['token','manifestSHA256','captureSHA256','methodBundleSHA256','evidenceSHA256'];
  if (!request || typeof request !== 'object' || Array.isArray(request) ||
    Object.keys(request).length !== 1 || !Object.hasOwn(request, 'reference') ||
    !request.reference || typeof request.reference !== 'object' || Array.isArray(request.reference) ||
    Object.keys(request.reference).length !== keys.length ||
    !keys.every(key => Object.hasOwn(request.reference, key) && typeof request.reference[key] === 'string' &&
      /^[a-f0-9]{64}$/.test(request.reference[key]))) fail('VALIDATION_FAILED', 'Invalid campaign owner reference.');
  return request.reference;
}
function matches(a: AcquiredCampaignReference, b: AcquiredCampaignReference) {
  return a.token === b.token && a.manifestSHA256 === b.manifestSHA256 && a.captureSHA256 === b.captureSHA256 &&
    a.methodBundleSHA256 === b.methodBundleSHA256 && a.evidenceSHA256 === b.evidenceSHA256;
}

/** One process-local slot per native owner. Serialized references cannot create a slot. */
export class AcquiredCampaignSession {
  #slot: Slot | null = null;
  #task: Promise<unknown> | null = null;
  #closed = false;

  status() {
    const slot = this.#slot;
    if (this.#closed || slot?.phase === 'closing') return { state: 'closing' as const, reference: null, summary: null };
    if (!slot) return { state: 'empty' as const, reference: null, summary: null };
    if (slot.phase !== 'ready' || !slot.reference || !slot.campaign.state.evidence)
      return { state: 'running' as const, reference: null, summary: null };
    return { state: 'ready' as const, reference: { ...slot.reference },
      summary: acquiredCampaignSummary(slot.campaign.state.evidence) };
  }
  #available() {
    if (this.#closed) fail('CANCELLED', 'Campaign owner is closed.');
  }
  #owned(reference: AcquiredCampaignReference) {
    this.#available();
    const slot = this.#slot;
    if (!slot || slot.phase !== 'ready' || !slot.reference || !matches(slot.reference, reference))
      fail('HANDLE_INVALID', 'A current settled campaign owner reference is required.');
    return slot;
  }
  #release(slot: Slot) {
    slot.campaign.clearCache();
    if (this.#slot === slot) this.#slot = null;
  }
  #launch(slot: Slot, signal: AbortSignal | undefined, schedule: CampaignSchedule, request?: AcquiredCampaignRequest) {
    const combined = signal ? AbortSignal.any([signal, slot.abort.signal]) : slot.abort.signal;
    // Reserve before entering the shared scientific queue. A queued cancellation
    // also settles through this path, even when work never starts.
    const scheduled = schedule(combined, () => this.#execute(slot, combined, request));
    const settle = () => {
      const evidence = slot.campaign.state.evidence;
      // Publish a reference only after the scientific queue has settled.
      if (!this.#closed && slot.phase !== 'closing' && slot.campaign.state.canResume && evidence) {
        const summary = acquiredCampaignSummary(evidence);
        slot.reference = { token: token(), manifestSHA256: summary.manifestSHA256,
          captureSHA256: summary.captureSHA256, methodBundleSHA256: summary.methodBundleSHA256,
          evidenceSHA256: summary.evidenceSHA256 };
        slot.phase = 'ready';
      } else if (slot.phase !== 'closing') this.#release(slot);
    };
    const task = scheduled.then(project => {
      settle();
      active(combined);
      const evidence = slot.campaign.state.evidence;
      if (typeof project !== 'string' || !evidence) fail('CANCELLED', 'Campaign result is unavailable.');
      return { kind: 'acquired-chain-a-campaign-session-result' as const, version: 1 as const,
        result: acquiredCampaignWire('native-produced', project, evidence),
        reference: this.#slot === slot && slot.phase === 'ready' ? { ...slot.reference! } : null };
    }, error => { settle(); throw error; });
    this.#task = task;
    const clear = () => { if (this.#task === task) this.#task = null; };
    void task.then(clear, clear);
    return task;
  }
  async #execute(slot: Slot, combined: AbortSignal, request?: AcquiredCampaignRequest) {
    const cancel = () => { slot.study.cancel(); slot.campaign.cancel(); };
    combined.addEventListener('abort', cancel, { once: true });
    try {
      active(combined);
      if (request) {
        await slot.study.run(request.capture);
        active(combined);
        slot.study.select(request.selectedCID);
        slot.campaign.setCacheEnabled(request.cacheEnabled);
        await slot.campaign.runAcquired(slot.study.campaignSnapshot());
      } else {
        await slot.campaign.resume();
      }
      active(combined);
      const project = await slot.campaign.export();
      active(combined);
      return project;
    } finally {
      combined.removeEventListener('abort', cancel);
    }
  }
  start(raw: AcquiredCampaignRequest, signal?: AbortSignal, schedule: CampaignSchedule = immediate) {
    active(signal); this.#available();
    const request = snapshotDeclaredAcquiredCampaign(raw);
    if (this.#slot) fail('RESOURCE_LIMIT', 'This owner already has a campaign slot.');
    const slot: Slot = { phase: 'running', study: new ChainAController(), campaign: new CampaignController(),
      abort: new AbortController(), reference: null };
    this.#slot = slot;
    return this.#launch(slot, signal, schedule, request);
  }
  resume(raw: unknown, signal?: AbortSignal, schedule: CampaignSchedule = immediate) {
    active(signal);
    const slot = this.#owned(referenceRequest(raw));
    slot.phase = 'running';
    return this.#launch(slot, signal, schedule);
  }
  async close() {
    this.#available();
    const slot = this.#slot;
    if (!slot) return this.status();
    if (slot.phase === 'closing') fail('RESOURCE_LIMIT', 'Campaign close is already in progress.');
    slot.phase = 'closing';
    slot.abort.abort();
    await this.#task?.catch(() => {});
    if (this.#slot === slot) this.#release(slot);
    return this.status();
  }
  async dispose() {
    this.#closed = true;
    const slot = this.#slot;
    if (slot) { slot.phase = 'closing'; slot.abort.abort(); }
    await this.#task?.catch(() => {});
    if (slot && this.#slot === slot) this.#release(slot);
  }
}
export type AcquiredCampaignSessionSummary = Summary;
