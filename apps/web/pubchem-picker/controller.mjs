export function validateCids(values) {
  if (!Array.isArray(values) || !values.length || values.length > 16 ||
    values.some(x => typeof x !== 'string' || !/^[1-9]\d{0,9}$/.test(x)) ||
    new Set(values).size !== values.length) throw new TypeError('Choose 1–16 unique positive numeric CIDs.');
  return [...values];
}
/** A generation owns publication even when a transport ignores cancellation. */
export class PickerController {
  #generation = 0;
  #abort;
  cancel() { this.#generation++; this.#abort?.abort(); this.#abort = undefined; }
  async run(operation, publish) {
    this.cancel();
    const generation = this.#generation, abort = new AbortController();
    this.#abort = abort;
    try {
      const result = await operation(abort.signal);
      if (generation === this.#generation && !abort.signal.aborted) publish({ result });
    } catch (error) {
      if (generation === this.#generation && !abort.signal.aborted) publish({ error: String(error.message ?? error).slice(0, 200) });
    } finally {
      if (generation === this.#generation) this.#abort = undefined;
    }
  }
}
