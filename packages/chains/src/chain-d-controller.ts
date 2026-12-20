import { chainDDefinition, sealChainDRecord, runChainD, exportChainDProject, type ChainDRecord } from './chain-d.ts';
import { runChainDAcquired, exportChainDAcquiredProject, reopenAnyChainDProject, type PreparedChainDAcquisition } from './chain-d-acquired.ts';
import { freezeChain } from './chain-executor.ts';

/** Declared mathematical sites only. No source acquisition or editable coordinates. */
export const chainDFixtures = freezeChain({
  line: { source: { id: 'synthetic:line', representation: 'declared-synthetic-sites@1' as const }, frame: 'cartesian' as const,
    coordinateUnits: 'angstrom' as const, sites: [{ id: 'A', position: [0,0,0] }, { id: 'B', position: [1,0,0] },
      { id: 'C', position: [2,0,0] }, { id: 'Unused', position: [8,0,0] }] },
  coincident: { source: { id: 'synthetic:coincident', representation: 'declared-synthetic-sites@1' as const }, frame: 'cartesian' as const,
    coordinateUnits: 'angstrom' as const, sites: [{ id: 'A', position: [0,0,0] }, { id: 'B', position: [0,0,0] },
      { id: 'C', position: [2,0,0] }, { id: 'Unused', position: [8,0,0] }] }
});
export type ChainDFixture = keyof typeof chainDFixtures;
type SyntheticResult = Awaited<ReturnType<typeof runChainD>>;
type AcquiredResult = Awaited<ReturnType<typeof runChainDAcquired>>;
type Result = SyntheticResult | AcquiredResult;
type Services = { run: typeof runChainD; export: typeof exportChainDProject; reopen: typeof reopenAnyChainDProject };
const native: Services = { run: runChainD, export: exportChainDProject, reopen: reopenAnyChainDProject };
export class ChainDController {
  #generation = 0;
  #abort: AbortController | null = null;
  #busy = false;
  #result: Result | null = null;
  #input: ChainDRecord | null = null;
  #acquired: PreparedChainDAcquisition | null = null;
  #alternatives: Result[] = [];
  #selection = 0;
  #importedText: string | null = null;
  readonly services: Services;
  constructor(services: Services = native) { this.services = services; }
  get state() { return { busy: this.#busy, result: this.#result, imported: this.#importedText !== null,
    canCompare: this.#input !== null || this.#acquired !== null, alternatives: [...this.#alternatives], selection: this.#selection }; }
  #begin() {
    this.#abort?.abort(); this.#abort = new AbortController(); this.#busy = true;
    return { generation: ++this.#generation, signal: this.#abort.signal };
  }
  #finish(generation: number) { if (generation === this.#generation) { this.#busy = false; this.#abort = null; } }
  cancel() { this.#abort?.abort(); ++this.#generation; this.#busy = false; this.#abort = null; }
  async run(fixture: ChainDFixture, siteIds: string[], cutoff: number, modes: number) {
    if (!Object.hasOwn(chainDFixtures, fixture) || !Array.isArray(siteIds) || siteIds.length > 64)
      throw new Error('Choose a declared fixture and bounded site selection.');
    const selected = [...siteIds], { generation, signal } = this.#begin();
    try {
      const input = await sealChainDRecord(chainDFixtures[fixture]);
      if (generation !== this.#generation) return false;
      const result = await this.services.run(chainDDefinition(selected, cutoff, modes), input, signal);
      if (generation !== this.#generation) return false;
      this.#result = result; this.#input = input; this.#acquired = null; this.#alternatives = [result]; this.#selection = 0;
      this.#importedText = null; return true;
    } catch (error) { if (generation !== this.#generation) return false; throw error; }
    finally { this.#finish(generation); }
  }
  async runAcquired(input: PreparedChainDAcquisition, siteIds: string[], cutoff: number, modes: number,
    isCurrent: () => boolean = () => true, beforePublish?: (result: AcquiredResult) => Promise<void>) {
    const selected = [...siteIds], { generation, signal } = this.#begin();
    try {
      const result = await runChainDAcquired(input, selected, cutoff, modes, signal);
      if (generation !== this.#generation || !isCurrent()) return false;
      if (beforePublish) await beforePublish(result);
      if (generation !== this.#generation || !isCurrent()) return false;
      this.#result = result; this.#input = null; this.#acquired = input;
      this.#alternatives = [result]; this.#selection = 0; this.#importedText = null; return true;
    } catch (error) { if (generation !== this.#generation) return false; throw error; }
    finally { this.#finish(generation); }
  }
  /** Run a cutoff/mode alternative for the baseline's exact source and site order. */
  async compare(cutoff: number, modes: number) {
    if (this.#busy || (!this.#input && !this.#acquired) || !this.#alternatives.length || this.#importedText !== null)
      throw new Error('A native retained source is required for comparison.');
    const first = this.#alternatives[0], parameters = first.definition.nodes[0].parameters;
    if (parameters.cutoffAngstrom === cutoff && parameters.modeCount === modes)
      throw new Error('Choose a different cutoff or mode count.');
    const input = this.#input, acquired = this.#acquired, { generation, signal } = this.#begin();
    try {
      const ids = [...parameters.siteIds as string[]];
      const result = acquired ? await runChainDAcquired(acquired, ids, cutoff, modes, signal)
        : await this.services.run(chainDDefinition(ids, cutoff, modes), input!, signal);
      if (generation !== this.#generation) return false;
      this.#alternatives = [first, result]; this.#selection = 1; this.#result = result; return true;
    } catch (error) { if (generation !== this.#generation) return false; throw error; }
    finally { this.#finish(generation); }
  }
  selectAlternative(index: number) {
    if (this.#busy || this.#importedText !== null || !Number.isSafeInteger(index) || !this.#alternatives[index])
      throw new Error('No native comparison alternative is available.');
    ++this.#generation; this.#selection = index; this.#result = this.#alternatives[index];
  }
  async reopen(text: string) {
    const { generation } = this.#begin();
    try {
      const imported = await this.services.reopen(text);
      if (generation !== this.#generation) return false;
      this.#result = imported.result; this.#importedText = text;
      this.#input = null; this.#acquired = null; this.#alternatives = []; this.#selection = 0; return true;
    } catch (error) { if (generation !== this.#generation) return false; throw error; }
    finally { this.#finish(generation); }
  }
  async export() {
    if (this.#busy || !this.#result) throw new Error('No retained result is available.');
    const generation = this.#generation, result = this.#result;
    const text = this.#importedText ?? (result.inputs.record.source.representation === 'retained-pubchem-sdf@1'
      ? await exportChainDAcquiredProject(result as AcquiredResult) : await this.services.export(result as SyntheticResult));
    return generation === this.#generation ? text : null;
  }
}

/** Read retained model lineage only. Failed models have no inferred metrics. */
export function inspectChainDComparison(results: Result[]) {
  return freezeChain(results.map(result => {
    const contacts = result.results.find(node => node.id === 'contacts'), model = result.results.find(node => node.id === 'gnm');
    const projection = contacts?.artifact?.value as any, value = model?.artifact?.value as any;
    const parameters = result.definition.nodes[0].parameters;
    return { source: result.inputs.record.source, frame: result.inputs.record.frame,
      coordinateUnits: result.inputs.record.coordinateUnits, siteIds: parameters.siteIds,
      cutoffAngstrom: parameters.cutoffAngstrom, modeCount: parameters.modeCount, contactRule: parameters.contactRule,
      definitionSHA256: result.definitionSHA256, inputsSHA256: result.inputsSHA256,
      mapping: projection?.mapping ?? null, edges: projection?.edges ?? null,
      projectionSHA256: contacts?.artifact?.sha256 ?? null, artifactSHA256: model?.artifact?.sha256 ?? null,
      status: model?.status ?? 'unavailable', code: model?.code ?? null,
      metrics: model?.status === 'succeeded' ? value?.result?.metrics ?? null : null,
      receipts: result.results.map(node => ({ id: node.id, status: node.status, code: node.code ?? null,
        artifactSHA256: node.artifact?.sha256 ?? null, receipt: node.receipt ?? null })) };
  }));
}
/** Inspect retained mapping and results without calculating contacts or modes. */
export function inspectChainD(result: Result) {
  const projection = result.results.find(node => node.id === 'contacts')?.artifact?.value as any;
  const model = result.results.find(node => node.id === 'gnm')?.artifact?.value as any;
  return freezeChain({ source: result.inputs.record.source, sites: result.inputs.record.sites,
    capture: 'capture' in result.inputs.record ? result.inputs.record.capture : null,
    geometry: 'geometry' in result.inputs.record ? result.inputs.record.geometry : null,
    parameters: result.definition.nodes[0].parameters, mapping: projection?.mapping ?? [], edges: projection?.edges ?? [],
    model: model?.result ?? null, steps: result.results.map(node => ({ id: node.id, status: node.status, code: node.code ?? null,
      artifactSHA256: node.artifact?.sha256 ?? null, receipt: node.receipt ?? null })) });
}
