import type { ChainFCase, ChainFService, ChainFSource } from './chain-f.ts';
import type { ChainFComparisonRequest } from './chain-f-comparison.ts';
import type { reopenChainFComparison } from './chain-f.ts';

export interface ChainFChoice { readonly source: ChainFSource; readonly unknowns: readonly string[] }
export interface ChainFPresentation {
  readonly trust: 'native-produced' | 'integrity-checked-untrusted';
  readonly evidence: {
    readonly kind: 'chain-f-native'; readonly case: ChainFCase;
    readonly sourceStudy: unknown; readonly effective: unknown;
    readonly result: Awaited<ReturnType<ChainFService['run']>>;
  };
  readonly project: string;
}
export interface ChainFClient {
  prepareReplay?(project: string, signal: AbortSignal): Promise<unknown>;
  choices(signal: AbortSignal): Promise<ChainFChoice[]>;
  run(studyId: string, unknowns: string[], signal: AbortSignal): Promise<ChainFPresentation>;
  inspect(project: string, signal: AbortSignal): Promise<ChainFPresentation>;
  compare(request: ChainFComparisonRequest, signal: AbortSignal): Promise<ChainFComparisonPresentation>;
  inspectComparison(project: string, signal: AbortSignal): Promise<ChainFComparisonPresentation>;
}
export interface ChainFComparisonPresentation {
  readonly trust: 'native-produced' | 'integrity-checked-untrusted';
  readonly evidence: Awaited<ReturnType<typeof reopenChainFComparison>>['evidence'];
  readonly project: string;
}
function immutable<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const child of Object.values(value)) immutable(child);
    Object.freeze(value);
  }
  return value;
}
/** Shared publication state. The host owns all case issuance and calculations. */
export class ChainFController {
  #generation = 0;
  #abort: AbortController | null = null;
  #busy = false;
  #choices: ChainFChoice[] = [];
  #presentation: ChainFPresentation | null = null;
  #comparison: ChainFComparisonPresentation | null = null;
  readonly client: ChainFClient;
  constructor(client: ChainFClient) { this.client = client; }
  get state() { return { busy: this.#busy, choices: this.#choices, presentation: this.#presentation, comparison: this.#comparison }; }
  #begin() {
    this.#abort?.abort(); this.#abort = new AbortController(); this.#busy = true;
    return { generation: ++this.#generation, signal: this.#abort.signal };
  }
  #finish(generation: number) {
    if (generation === this.#generation) { this.#busy = false; this.#abort = null; }
  }
  cancel() { this.#abort?.abort(); this.#generation++; this.#busy = false; this.#abort = null; }
  async load() {
    const { generation, signal } = this.#begin();
    try {
      const choices = await this.client.choices(signal);
      if (generation !== this.#generation) return false;
      this.#choices = immutable(choices); return true;
    } catch (error) { if (generation !== this.#generation) return false; throw error; }
    finally { this.#finish(generation); }
  }
  async run(studyId: string, unknowns: string[]) {
    const selected = [...unknowns], { generation, signal } = this.#begin();
    try {
      const result = await this.client.run(studyId, selected, signal);
      if (generation !== this.#generation) return false;
      this.#presentation = immutable(result); return true;
    } catch (error) { if (generation !== this.#generation) return false; throw error; }
    finally { this.#finish(generation); }
  }
  async reopen(project: string) {
    const { generation, signal } = this.#begin();
    try {
      const result = await this.client.inspect(project, signal);
      if (generation !== this.#generation) return false;
      this.#presentation = immutable(result); return true;
    } catch (error) { if (generation !== this.#generation) return false; throw error; }
    finally { this.#finish(generation); }
  }
  export() {
    if (this.#busy || !this.#presentation) throw new Error('No retained project is available.');
    return this.#presentation.project;
  }
  async compare(request: ChainFComparisonRequest) {
    const selected = JSON.parse(JSON.stringify(request)) as ChainFComparisonRequest;
    const { generation, signal } = this.#begin();
    try {
      const result = await this.client.compare(selected, signal);
      if (generation !== this.#generation) return false;
      this.#comparison = immutable(result); return true;
    } catch (error) { if (generation !== this.#generation) return false; throw error; }
    finally { this.#finish(generation); }
  }
  async reopenComparison(project: string) {
    const { generation, signal } = this.#begin();
    try {
      const result = await this.client.inspectComparison(project, signal);
      if (generation !== this.#generation) return false;
      this.#comparison = immutable(result); return true;
    } catch (error) { if (generation !== this.#generation) return false; throw error; }
    finally { this.#finish(generation); }
  }
  exportComparison() {
    if (this.#busy || !this.#comparison) throw new Error('No retained comparison is available.');
    return this.#comparison.project;
  }
}
/** Inspection reads the retained evidence only and never invokes the planner. */
export function inspectChainF(presentation: ChainFPresentation) {
  const { evidence, trust } = presentation;
  return immutable({ trust, source: evidence.case.source, case: evidence.case,
    sourceStudy: evidence.sourceStudy, effective: evidence.effective,
    steps: evidence.result.results.map(node => ({ id: node.id, status: node.status, code: node.code ?? null,
      receipt: node.receipt ?? null, artifact: node.artifact ?? null })) });
}
