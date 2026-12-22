import { exportChainAStudy, reopenChainAStudy, runCapturedCohort, selectChainAResult, type ChainAStudy, type CapturedCohort, type ChainAProgress } from './chain-a-study.ts';
import { researchPackageLimits } from '../../projects/src/research-package.ts';

/** Read only a user-selected bounded JSON package. No URL or executable content is resolved. */
export async function readChainAFile(file: Pick<Blob, 'size' | 'arrayBuffer'>): Promise<string> {
  if (!file || !Number.isSafeInteger(file.size) || file.size < 1 || file.size > researchPackageLimits.bytes)
    throw new RangeError('Choose a JSON package within the 2 MiB limit.');
  const raw = new Uint8Array(await file.arrayBuffer());
  if (raw.length !== file.size) throw new Error('Package byte length changed.');
  const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(raw);
  const encoded = new TextEncoder().encode(text);
  if (encoded.length !== raw.length || encoded.some((byte, index) => byte !== raw[index])) throw new Error('Invalid UTF-8 package.');
  return text;
}

type Services = { run: typeof runCapturedCohort; reopen: typeof reopenChainAStudy; export: typeof exportChainAStudy };
const native: Services = { run: runCapturedCohort, reopen: reopenChainAStudy, export: exportChainAStudy };
const locallyRunStudies = new WeakSet<object>();
/** Only a locally completed native controller study can seed an acquired campaign. */
export function requireLocalCampaignStudy(study: ChainAStudy) {
  if (!locallyRunStudies.has(study)) throw new Error('Imported or unissued studies cannot seed a campaign.');
}
/** Host-owned publication state. Superseded operations cannot replace the retained selection. */
export class ChainAController {
  #generation = 0;
  #abort: AbortController | null = null;
  #busy = false;
  #operation: 'run' | 'reopen' | null = null;
  #study: ChainAStudy | null = null;
  #imported = false;
  readonly services: Services;
  constructor(services: Services = native) { this.services = services; }
  get state() { return { busy: this.#busy, study: this.#study, imported: this.#imported }; }
  #begin(operation: 'run' | 'reopen') {
    this.#abort?.abort(); this.#abort = new AbortController(); this.#busy = true;
    this.#operation = operation;
    return { generation: ++this.#generation, signal: this.#abort.signal };
  }
  #finish(generation: number) {
    if (generation === this.#generation) { this.#busy = false; this.#abort = null; this.#operation = null; }
  }
  async run(capture: CapturedCohort, progress?: (value: ChainAProgress) => void) {
    const { generation, signal } = this.#begin('run');
    try {
      const study = await this.services.run(capture, signal, value => {
        if (generation === this.#generation) progress?.(value);
      });
      if (generation !== this.#generation) return false;
      this.#study = study; this.#imported = false;
      if (this.services === native) locallyRunStudies.add(study);
      return true;
    } catch (error) { if (generation !== this.#generation) return false; throw error; }
    finally { this.#finish(generation); }
  }
  /** Return only this view's locally run study for an explicit new campaign. Imports remain inert. */
  campaignSnapshot() {
    if (this.#busy || !this.#study || this.#imported) throw new Error('A locally run Chain A study is required.');
    return this.#study;
  }
  cancel() {
    this.#abort?.abort();
    if (this.#operation === 'reopen') {
      this.#generation++; this.#busy = false; this.#abort = null; this.#operation = null;
    }
  }
  async #reopen(read: () => Promise<string>) {
    const { generation } = this.#begin('reopen');
    try {
      const text = await read();
      if (generation !== this.#generation) return false;
      const result = await this.services.reopen(text);
      if (generation !== this.#generation) return false;
      this.#study = result.study; this.#imported = true; return true;
    } catch (error) { if (generation !== this.#generation) return false; throw error; }
    finally { this.#finish(generation); }
  }
  reopen(text: string) { return this.#reopen(async () => text); }
  reopenFile(file: Pick<Blob, 'size' | 'arrayBuffer'>) { return this.#reopen(() => readChainAFile(file)); }
  select(cid: string) {
    if (this.#busy || !this.#study) throw new Error('Selection is unavailable');
    this.#generation++; this.#study = selectChainAResult(this.#study, cid);
    if (!this.#imported && this.services === native) locallyRunStudies.add(this.#study);
  }
  async export() {
    if (this.#busy || !this.#study) throw new Error('Study is unavailable');
    const generation = this.#generation, study = this.#study;
    const result = await this.services.export(study);
    return generation === this.#generation ? result : null;
  }
}
