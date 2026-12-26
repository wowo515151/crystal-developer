import { executeChainAGraph, inspectChainAGraph, syntheticChainAGraph } from './chain-a-graph.ts';
import { geometryContentHash } from './chain-a.ts';
import { canonical } from '../../imports/src/json.ts';
import { inspectJson } from '../../contracts/src/json.ts';
import { sha256Text } from './sha256.ts';
import { observedGraphInspection } from './graph-study-observation.ts';

const kind = 'chain-a-typed-graph-evidence';
const maxBytes = 8 * 1024 * 1024;
export const chainAGraphPresets = Object.freeze(['triangles','range-failure','invalid-port'] as const);
export type ChainAGraphPreset = typeof chainAGraphPresets[number];
type GraphResult = Awaited<ReturnType<typeof executeChainAGraph>>;
/** Host-side execution capability. Never accepted in a graph request or package. */
export type ChainAGraphExecutor = (...args: [
  definition: Parameters<typeof executeChainAGraph>[0],
  inputs: Parameters<typeof executeChainAGraph>[1],
  signal?: AbortSignal
]) => ReturnType<typeof executeChainAGraph>;
type Selection = { node: string; status: string; artifactSHA256: string | null };
type Evidence = { result: GraphResult; selection: Selection; imported: boolean };

function select(result: GraphResult, id: string): Selection {
  const node = result.results.find(item => item.id === id);
  if (!node) throw new Error('Unknown graph node.');
  return { node: id, status: node.status, artifactSHA256: node.artifact?.sha256 ?? null };
}

/** Fixed mathematical fixtures. Failure uses the existing operator range check. */
async function fixture(preset: string) {
  if (!(chainAGraphPresets as readonly string[]).includes(preset)) throw new Error('Unknown graph fixture.');
  const { definition, inputs } = structuredClone(await syntheticChainAGraph());
  if (preset === 'range-failure') {
    inputs.right.coordinatesAngstrom[1][0] = 201;
    inputs.right.source.sha256 = await geometryContentHash(inputs.right, 'finite-3d');
  }
  if (preset === 'invalid-port') definition.nodes[4].bindings[1].port = 'left';
  return { definition, inputs };
}

export async function exportChainAGraphEvidence(evidence: Evidence): Promise<string> {
  const body = { schemaVersion: 1, kind, result: evidence.result, selection: evidence.selection };
  const text = canonical({ ...body, sha256: await sha256Text(canonical(body)) });
  if (new TextEncoder().encode(text).length > maxBytes) throw new Error('Graph package exceeds the byte limit.');
  return text;
}

/** Imported data never supplies a native execution handle or a runnable definition. */
export async function reopenChainAGraphEvidence(text: string): Promise<Evidence> {
  if (typeof text !== 'string' || new TextEncoder().encode(text).length > maxBytes) throw new Error('Graph package exceeds the byte limit.');
  const raw = JSON.parse(text);
  inspectJson(raw, { maxBytes, maxDepth: 28, maxNodes: 1000000, maxArrayLength: 1024, maxProperties: 64 });
  if (!raw || Object.keys(raw).length !== 5 || raw.schemaVersion !== 1 || raw.kind !== kind ||
      typeof raw.sha256 !== 'string' || !raw.result || !raw.selection || typeof raw.selection.node !== 'string')
    throw new Error('Invalid graph package.');
  const body = { schemaVersion: 1, kind, result: raw.result, selection: raw.selection };
  if (await sha256Text(canonical(body)) !== raw.sha256) throw new Error('Graph package hash mismatch.');
  const inspected = await inspectChainAGraph(raw.result, raw.result.definition, raw.result.inputs);
  const selection = select(inspected.result as GraphResult, raw.selection.node);
  if (canonical(selection) !== canonical(raw.selection)) throw new Error('Graph selection binding mismatch.');
  return { result: inspected.result as GraphResult, selection, imported: true };
}

/** One view owns its cancellation and publication state. No serialized authority. */
export class ChainAGraphController {
  #execute: ChainAGraphExecutor;
  #generation = 0;
  #abort: AbortController | null = null;
  #busy = false;
  #operation: 'run' | 'reopen' | null = null;
  #evidence: Evidence | null = null;
  #inspection: ReturnType<typeof observedGraphInspection> = null;
  constructor(execute: ChainAGraphExecutor = executeChainAGraph) { this.#execute = execute; }
  get state() { return { busy: this.#busy, evidence: this.#evidence, inspection: this.#inspection }; }
  #begin(operation: 'run' | 'reopen') {
    this.#abort?.abort();
    this.#abort = new AbortController(); this.#busy = true; this.#operation = operation;
    return { generation: ++this.#generation, signal: this.#abort.signal };
  }
  #finish(generation: number) {
    if (generation === this.#generation) { this.#busy = false; this.#abort = null; this.#operation = null; }
  }
  async run(preset: string) {
    const { generation, signal } = this.#begin('run');
    try {
      const { definition, inputs } = await fixture(preset);
      if (generation !== this.#generation) return false;
      const result = await this.#execute(definition, inputs, signal);
      if (generation !== this.#generation) return false;
      this.#inspection = observedGraphInspection(result, signal);
      if (signal.aborted || this.#inspection?.outputsWithheld) {
        this.#evidence = null;
        return true;
      }
      this.#evidence = { result, selection: select(result, 'compare'), imported: false }; return true;
    } catch (error) { if (generation !== this.#generation) return false; throw error; }
    finally { this.#finish(generation); }
  }
  async reopen(text: string) {
    const { generation } = this.#begin('reopen');
    try {
      const evidence = await reopenChainAGraphEvidence(text);
      if (generation !== this.#generation) return false;
      this.#inspection = null;
      this.#evidence = evidence; return true;
    } catch (error) { if (generation !== this.#generation) return false; throw error; }
    finally { this.#finish(generation); }
  }
  select(id: string) {
    if (this.#busy || !this.#evidence) throw new Error('Graph selection unavailable.');
    this.#evidence = { ...this.#evidence, selection: select(this.#evidence.result, id) };
    ++this.#generation;
  }
  async export() {
    if (this.#busy || !this.#evidence) throw new Error('Graph evidence unavailable.');
    const generation = this.#generation, evidence = this.#evidence;
    const text = await exportChainAGraphEvidence(evidence);
    return generation === this.#generation ? text : null;
  }
  cancel() {
    this.#abort?.abort();
    if (this.#operation === 'reopen') {
      ++this.#generation; this.#busy = false; this.#abort = null; this.#operation = null;
    }
  }
  dispose() { this.#abort?.abort(); ++this.#generation; this.#busy = false; this.#abort = null; this.#operation = null; }
}
