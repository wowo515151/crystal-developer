import { chainDDefinition, sealChainDRecord, runChainD, exportChainDProject, reopenChainDProject } from './chain-d.ts';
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
type Result = Awaited<ReturnType<typeof runChainD>>;
type Services = { run: typeof runChainD; export: typeof exportChainDProject; reopen: typeof reopenChainDProject };
const native: Services = { run: runChainD, export: exportChainDProject, reopen: reopenChainDProject };
export class ChainDController {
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
/** Inspect retained mapping and results without calculating contacts or modes. */
export function inspectChainD(result: Result) {
  const projection = result.results.find(node => node.id === 'contacts')?.artifact?.value as any;
  const model = result.results.find(node => node.id === 'gnm')?.artifact?.value as any;
  return freezeChain({ source: result.inputs.record.source, sites: result.inputs.record.sites,
    parameters: result.definition.nodes[0].parameters, mapping: projection?.mapping ?? [], edges: projection?.edges ?? [],
    model: model?.result ?? null, steps: result.results.map(node => ({ id: node.id, status: node.status, code: node.code ?? null,
      artifactSHA256: node.artifact?.sha256 ?? null, receipt: node.receipt ?? null })) });
}
