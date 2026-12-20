import { chainEDefinition, sealChainERecord, prepareExternalChainERecord, runChainE, exportChainEProject, reopenChainEProject, type ChainERecord } from './chain-e.ts';
import { freezeChain } from './chain-executor.ts';

/** Declared mathematical fixtures, with no measured material or external source. */
export const chainEFixtures = freezeChain({
  cubic: { source: { id: 'synthetic:cubic', representation: 'declared-synthetic-optimade-xyz@1' },
    frame: 'cartesian', record: { format: 'xyz', data: '2\nSynthetic cubic\nH 0 0 0\nH 1 2 3\n',
      metadata: { sourceFormat: 'OPTIMADE JSON', coordinateUnits: 'angstrom', dimensionTypes: [1,1,1],
        latticeVectors: [[4,0,0],[0,4,0],[0,0,4]] } } },
  orthorhombic: { source: { id: 'synthetic:orthorhombic', representation: 'declared-synthetic-optimade-xyz@1' },
    frame: 'cartesian', record: { format: 'xyz', data: '2\nSynthetic orthorhombic\nH 0 0 0\nH 1 1.5 3\n',
      metadata: { sourceFormat: 'OPTIMADE JSON', coordinateUnits: 'angstrom', dimensionTypes: [1,1,1],
        latticeVectors: [[2,0,0],[0,3,0],[0,0,6]] } } }
} as const);
export type ChainEFixtureId = keyof typeof chainEFixtures;
type Result = Awaited<ReturnType<typeof runChainE>>;
type Services = { run: typeof runChainE; reopen: typeof reopenChainEProject; export: typeof exportChainEProject };
const native: Services = { run: runChainE, reopen: reopenChainEProject, export: exportChainEProject };

/** Publication state shared by the focused view and future host surfaces. */
export class ChainEController {
  #generation = 0;
  #abort: AbortController | null = null;
  #busy = false;
  #result: Result | null = null;
  #input: ChainERecord | null = null;
  #alternatives: Result[] = [];
  #selection = 0;
  #importedText: string | null = null;
  readonly services: Services;
  constructor(services: Services = native) { this.services = services; }
  get state() { return { busy: this.#busy, result: this.#result, imported: this.#importedText !== null,
    canCompare: this.#input !== null, alternatives: [...this.#alternatives], selection: this.#selection }; }
  #retain(input: ChainERecord, result: Result) {
    this.#input = input; this.#alternatives = [result]; this.#selection = 0;
    this.#result = result; this.#importedText = null;
  }
  #begin() {
    this.#abort?.abort(); this.#abort = new AbortController(); this.#busy = true;
    return { generation: ++this.#generation, signal: this.#abort.signal };
  }
  #finish(generation: number) {
    if (generation === this.#generation) { this.#busy = false; this.#abort = null; }
  }
  cancel() {
    this.#abort?.abort(); this.#generation++; this.#busy = false; this.#abort = null;
  }
  async run(fixture: ChainEFixtureId, indices: number[]) {
    if (!Object.hasOwn(chainEFixtures, fixture)) throw new Error('Unknown declared fixture.');
    const selected = [...indices], { generation, signal } = this.#begin();
    try {
      const input = await sealChainERecord(chainEFixtures[fixture] as any);
      if (generation !== this.#generation) return false;
      const result = await this.services.run(chainEDefinition(selected), input, signal);
      if (generation !== this.#generation) return false;
      this.#retain(input, result); return true;
    } catch (error) { if (generation !== this.#generation) return false; throw error; }
    finally { this.#finish(generation); }
  }
  /** The host supplies a selected, project-owned retained reference, never pasted project JSON. */
  async runExternal(reference: Record<string, any>, projectId: string, indices: number[]) {
    const selected = [...indices], { generation, signal } = this.#begin();
    try {
      const input = await prepareExternalChainERecord(reference, projectId);
      if (generation !== this.#generation) return false;
      const result = await this.services.run(chainEDefinition(selected), input, signal);
      if (generation !== this.#generation) return false;
      this.#retain(input, result); return true;
    } catch (error) { if (generation !== this.#generation) return false; throw error; }
    finally { this.#finish(generation); }
  }
  /** Deliberate new execution from a freshly prepared retained source.
   * Check ownership both before and after asynchronous comparison. */
  async runPreparedExternal(input: ChainERecord, definition: ReturnType<typeof chainEDefinition>,
    isCurrent: () => boolean, beforePublish: (result: Result) => Promise<void>) {
    const selected = JSON.parse(JSON.stringify(definition)) as ReturnType<typeof chainEDefinition>;
    const { generation, signal } = this.#begin();
    try {
      if (!isCurrent()) return false;
      const result = await this.services.run(selected, input, signal);
      if (generation !== this.#generation || !isCurrent()) return false;
      await beforePublish(result);
      if (generation !== this.#generation || !isCurrent()) return false;
      this.#retain(input, result); return true;
    } catch (error) { if (generation !== this.#generation) return false; throw error; }
    finally { this.#finish(generation); }
  }
  /** Compare one additional native plane against the first retained source snapshot. */
  async compare(indices: number[]) {
    if (this.#busy || !this.#input || !this.#alternatives.length || this.#importedText !== null)
      throw new Error('A native retained source is required for comparison.');
    const selected = [...indices], input = this.#input, first = this.#alternatives[0];
    const original = first.definition.nodes.find(node => node.id === 'plane')!.parameters.millerIndices;
    if (JSON.stringify(original) === JSON.stringify(selected)) throw new Error('Choose a different HKL.');
    const { generation, signal } = this.#begin();
    try {
      const result = await this.services.run(chainEDefinition(selected), input, signal);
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
      this.#input = null; this.#alternatives = []; this.#selection = 0; return true;
    } catch (error) { if (generation !== this.#generation) return false; throw error; }
    finally { this.#finish(generation); }
  }
  async export() {
    if (this.#busy || !this.#result) throw new Error('No retained result is available.');
    const generation = this.#generation, result = this.#result;
    const text = this.#importedText ?? await this.services.export(result);
    return generation === this.#generation ? text : null;
  }
}

/** Read-only lineage for each retained alternative. Missing planes have no spacing. */
export function inspectChainEComparison(results: Result[]) {
  return freezeChain(results.map(result => {
    const plane = result.results.find(node => node.id === 'plane');
    const value = plane?.artifact?.value as any;
    const definition = result.definition.nodes.find(node => node.id === 'plane');
    return { source: result.inputs.record.source, definitionSHA256: result.definitionSHA256,
      inputsSHA256: result.inputsSHA256, millerIndices: definition?.parameters.millerIndices,
      reciprocalConvention: definition?.parameters.reciprocalConvention,
      reciprocalUnits: definition?.parameters.reciprocalUnits, spacingUnits: 'angstrom',
      status: plane?.status ?? 'unavailable', code: plane?.code ?? null,
      dSpacingAngstrom: plane?.status === 'succeeded' ? value?.plane?.dSpacingAngstrom ?? null : null,
      artifactSHA256: plane?.artifact?.sha256 ?? null, receipt: plane?.receipt ?? null };
  }));
}

/** View data only. No geometry or plane calculation occurs during inspection. */
export function inspectChainE(result: Result) {
  const geometry = result.results.find(node => node.id === 'geometry')?.artifact?.value as any;
  const plane = result.results.find(node => node.id === 'plane')?.artifact?.value as any;
  return freezeChain({ source: result.inputs.record.source, original: result.inputs.record.record,
    externalReference: result.inputs.record.externalReference ?? null,
    frame: result.inputs.record.frame, geometry: geometry ?? null, plane: plane?.plane ?? null,
    steps: result.results.map(node => {
      const definition = result.definition.nodes.find(item => item.id === node.id);
      return { id: node.id, operator: definition?.operator ?? 'unknown', parameters: definition?.parameters ?? {},
        binding: definition?.binding ?? null, status: node.status, code: node.code ?? null,
        receipt: node.receipt ?? null, artifactSHA256: node.artifact?.sha256 ?? null };
    }) });
}
