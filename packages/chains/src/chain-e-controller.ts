import { chainEDefinition, sealChainERecord, prepareExternalChainERecord, runChainE, exportChainEProject, reopenChainEProject } from './chain-e.ts';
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
  #importedText: string | null = null;
  readonly services: Services;
  constructor(services: Services = native) { this.services = services; }
  get state() { return { busy: this.#busy, result: this.#result, imported: this.#importedText !== null }; }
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
      this.#result = result; this.#importedText = null; return true;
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
      this.#result = result; this.#importedText = null; return true;
    } catch (error) { if (generation !== this.#generation) return false; throw error; }
    finally { this.#finish(generation); }
  }
  async reopen(text: string) {
    const { generation } = this.#begin();
    try {
      const imported = await this.services.reopen(text);
      if (generation !== this.#generation) return false;
      this.#result = imported.result; this.#importedText = text; return true;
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
