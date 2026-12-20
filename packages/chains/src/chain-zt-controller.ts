import { createSyntheticZTCase, exportSyntheticZTProject, reopenSyntheticZTProject, runSyntheticZT,
  syntheticZTCases, type SyntheticZTCase } from './chain-zt.ts';

type Result = Awaited<ReturnType<typeof runSyntheticZT>>;

/** Owns one retained synthetic study. Imported evidence never becomes a native result. */
export class SyntheticZTController {
  #generation = 0;
  #abort: AbortController | null = null;
  #busy = false;
  #result: Result | null = null;
  #imported: string | null = null;
  get state() { return { busy: this.#busy, result: this.#result, imported: this.#imported !== null }; }
  #begin() {
    this.#abort?.abort(); this.#abort = new AbortController(); this.#busy = true;
    return { generation: ++this.#generation, signal: this.#abort.signal };
  }
  #finish(generation: number) { if (generation === this.#generation) { this.#busy = false; this.#abort = null; } }
  cancel() { this.#abort?.abort(); ++this.#generation; this.#busy = false; this.#abort = null; }
  async run(name: SyntheticZTCase) {
    if (!syntheticZTCases.includes(name)) throw new Error('Choose a declared synthetic ZT case.');
    const { generation, signal } = this.#begin();
    try {
      const result = await runSyntheticZT(createSyntheticZTCase(name), signal);
      if (generation !== this.#generation) return false;
      this.#result = result; this.#imported = null; return true;
    } catch (error) { if (generation !== this.#generation) return false; throw error; }
    finally { this.#finish(generation); }
  }
  async reopen(text: string) {
    const { generation } = this.#begin();
    try {
      const { result } = await reopenSyntheticZTProject(text);
      if (generation !== this.#generation) return false;
      this.#result = result; this.#imported = text; return true;
    } catch (error) { if (generation !== this.#generation) return false; throw error; }
    finally { this.#finish(generation); }
  }
  async export() {
    if (this.#busy || !this.#result) throw new Error('No retained study is available.');
    const generation = this.#generation, result = this.#result;
    const text = this.#imported ?? await exportSyntheticZTProject(result);
    return generation === this.#generation ? text : null;
  }
}
