// Unit-only worker double. It models completion messages separately from
// caller cancellation, so a cancelled computation can remain leased.
let active;
class FixtureWorker {
  listeners = new Map();
  terminateCalls = 0;
  constructor(url, options) { this.url = url; this.options = options; }
  addEventListener(type, listener) { this.listeners.set(type, listener); }
  terminate() { this.terminateCalls++; }
  postMessage(request) {
    const fixture = active;
    if (!fixture) throw Error('No active worker fixture.');
    fixture.workers.push(this); this.request = request; this.mutationError = undefined;
    if (fixture.mutateRequest) {
      try { request.input.coordinatesAngstrom[0][0] = 199; } catch (error) { this.mutationError = error; }
    }
    this.complete = () => {
      this.listeners.get('message')?.({ data: { type: 'started', requestId: request.requestId } });
      const data = fixture.fail
        ? { type: 'error', requestId: request.requestId, code: 'FIRST_PARTY_PAIR_DISTANCE_HISTOGRAM_INPUT_REJECTED', message: 'Rejected.' }
        : { type: 'result', requestId: request.requestId, result: fixture.makeResult(request.input) };
      this.listeners.get('message')?.({ data });
    };
    if (!fixture.silent) queueMicrotask(() => this.complete());
  }
}
export function installPairHistogramWorkerFixture(options) {
  if (active) throw Error('Worker fixture already active.');
  const previous = globalThis.Worker;
  const fixture = { ...options, workers: [] };
  active = fixture; globalThis.Worker = FixtureWorker;
  return { workers: fixture.workers, restore() { active = undefined; globalThis.Worker = previous; } };
}
