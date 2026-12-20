import { canonical, parseJSON } from '../../imports/src/json.ts';
import { inspectJson } from '../../contracts/src/json.ts';
import { sha256Text } from './sha256.ts';
import { inspectSyntheticSLME, runSyntheticSLME, selectSyntheticSLME } from './chain-slme.ts';

export const syntheticSLMECases = Object.freeze(['complete','missing-coverage','context-mismatch'] as const);
export type SyntheticSLMECase = typeof syntheticSLMECases[number];
const issued = new WeakSet<object>();
type Result = Awaited<ReturnType<typeof runSyntheticSLME>>;
const digest = (value: unknown) => sha256Text(canonical(value));
function requireEvidence(value: unknown): asserts value {
  if (!value) throw new Error('Invalid synthetic SLME evidence.');
}

/** Inspect portable evidence without issuing native execution authority. */
export async function inspectSyntheticSLMEProject(text: string) {
  requireEvidence(typeof text === 'string' && text.length <= 140000);
  const envelope = parseJSON(text) as Record<string, any>;
  inspectJson(envelope, { maxBytes:140000, maxDepth:28, maxNodes:8300, maxArrayLength:1024, maxProperties:64 });
  requireEvidence(envelope && Object.keys(envelope).length === 4 &&
    ['schemaVersion','kind','result','sha256'].every(k => Object.hasOwn(envelope,k)));
  const { sha256, ...body } = envelope;
  requireEvidence(body.schemaVersion === 1 && body.kind === 'synthetic-slme-evidence' && await digest(body) === sha256);
  return inspectSyntheticSLME(body.result);
}

/** One closed native selection and an inert portable envelope. Imported data never runs. */
export class SyntheticSLMEController {
  #generation = 0;
  #abort: AbortController | null = null;
  #busy = false;
  #result: Result | null = null;
  #imported: string | null = null;
  get state() { return { busy:this.#busy, result:this.#result, imported:this.#imported !== null }; }
  #begin() {
    this.#abort?.abort(); this.#abort = new AbortController(); this.#busy = true;
    return { generation:++this.#generation, signal:this.#abort.signal };
  }
  #finish(generation: number) {
    if (generation === this.#generation) { this.#busy = false; this.#abort = null; }
  }
  cancel() { this.#abort?.abort(); ++this.#generation; this.#busy = false; this.#abort = null; }
  async run(name: SyntheticSLMECase) {
    requireEvidence(syntheticSLMECases.includes(name));
    const { generation, signal } = this.#begin();
    try {
      const result = await runSyntheticSLME(selectSyntheticSLME(name), signal);
      if (generation !== this.#generation) return false;
      issued.add(result); this.#result = result; this.#imported = null; return true;
    } catch (error) { if (generation !== this.#generation) return false; throw error; }
    finally { this.#finish(generation); }
  }
  async reopen(text: string) {
    const { generation } = this.#begin();
    try {
      const inspected = await inspectSyntheticSLMEProject(text);
      if (generation !== this.#generation) return false;
      this.#result = inspected.result as Result; this.#imported = text; return true;
    } catch (error) { if (generation !== this.#generation) return false; throw error; }
    finally { this.#finish(generation); }
  }
  async export() {
    requireEvidence(!this.#busy && this.#result);
    const generation = this.#generation, result = this.#result, imported = this.#imported;
    if (imported !== null) return imported;
    requireEvidence(issued.has(result));
    const body = { schemaVersion:1, kind:'synthetic-slme-evidence', result };
    const text = JSON.stringify({ ...body, sha256:await digest(body) });
    return generation === this.#generation ? text : null;
  }
}
