import type * as DTO from '../../../packages/contracts/generated/dtos.js';
import { AutomationFault, automationCopy } from './automation-common.ts';
import { limits } from './automation-profile.mjs';

const bytes = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).length;
const terminal = (state: DTO.RunState) => ['succeeded', 'failed', 'cancelled', 'timed_out'].includes(state);
interface Entry {
  record: DTO.RunRecord;
  events: DTO.RunEvent[];
  eventBytes: number;
  droppedThrough: number;
  lastSequence: number;
  cancelRequested: boolean;
}
interface Key { signature: string; run: Promise<string> }

import type * as ContractValidators from '../../../packages/contracts/generated/validators.mjs';

export function createAutomationLedger(validators: typeof ContractValidators) {
/** Native metadata only. No emitted program, source map or ControlledRunResult is retained. */
class AutomationLedger {
  #entries = new Map<string, Entry>();
  #keys = new Map<string, Key>();
  #reserved = 0;
  lookup(key: string, signature: string): Promise<DTO.RunRecord> | undefined {
    const previous = this.#keys.get(key);
    if (!previous) return undefined;
    if (previous.signature !== signature) throw new AutomationFault('IDEMPOTENCY_CONFLICT', 'This key is bound to a different immutable submission.');
    return previous.run.then(id => this.get(id));
  }
  reserve(key: string, signature: string, prepare: () => Promise<{ record: DTO.RunRecord; start: () => void }>): Promise<DTO.RunRecord> {
    const duplicate = this.lookup(key, signature);
    if (duplicate) return duplicate;
    if (this.#keys.size >= limits.maxIdempotencyKeys || this.#entries.size + this.#reserved >= limits.maxRuns) {
      throw new AutomationFault('RESOURCE_LIMIT', 'Session run/key capacity reached; existing submissions are retained.');
    }
    this.#reserved++;
    const run = Promise.resolve().then(prepare).then(({ record, start }) => {
      this.register(record);
      start();
      return record.runId;
    }).finally(() => { this.#reserved--; });
    // Reservation exists before prepare can yield or a concurrent retry can run.
    this.#keys.set(key, { signature, run });
    return run.then(id => this.get(id));
  }
  register(record: DTO.RunRecord): void {
    if (this.#entries.has(record.runId) || this.#entries.size >= limits.maxRuns) throw new AutomationFault('RESOURCE_LIMIT', 'Run metadata capacity reached.');
    if (!validators.validateRunRecord(record)) throw new AutomationFault('VALIDATION_FAILED', 'Run metadata failed its generated contract.');
    this.#entries.set(record.runId, { record: automationCopy(record, limits.runMetadataBytes), events: [],
      eventBytes: 0, droppedThrough: 0, lastSequence: 0, cancelRequested: false });
  }
  has(runId: string): boolean { return this.#entries.has(runId); }
  #entry(runId: string): Entry {
    const entry = this.#entries.get(runId);
    if (!entry) throw new AutomationFault('RUN_NOT_FOUND', 'This session has no such retained run.');
    return entry;
  }
  get(runId: string): DTO.RunRecord { return automationCopy(this.#entry(runId).record); }
  update(runId: string, change: Partial<DTO.RunRecord>): void {
    const entry = this.#entry(runId), next = { ...entry.record, ...change };
    if (!validators.validateRunRecord(next)) throw new AutomationFault('VALIDATION_FAILED', 'Run metadata failed its generated contract.');
    entry.record = automationCopy(next, limits.runMetadataBytes);
  }
  event(event: DTO.RunEvent): void {
    const entry = this.#entries.get(event.runId);
    if (!entry || event.sequence <= entry.lastSequence) return;
    let captured: DTO.RunEvent;
    try {
      captured = automationCopy(event, limits.eventBytes);
      if (!validators.validateRunEvent(captured)) throw new Error('Invalid event');
    } catch {
      captured = { runId: event.runId, sequence: event.sequence, type: 'gap', timestamp: new Date().toISOString(),
        payload: { reason: 'Event exceeded the validated automation payload bound.', droppedCount: 1 } };
    }
    entry.lastSequence = captured.sequence;
    entry.events.push(captured);
    entry.eventBytes += bytes(captured);
    while (entry.events.length > limits.eventsPerRun || entry.eventBytes > limits.eventBytesPerRun) {
      const dropped = entry.events.shift()!;
      entry.eventBytes -= bytes(dropped);
      entry.droppedThrough = dropped.sequence;
    }
    if (captured.type === 'state' && captured.payload && typeof captured.payload === 'object' && !Array.isArray(captured.payload)
      && validators.validateRunState(captured.payload.state) && !terminal(captured.payload.state)) {
      entry.record = { ...entry.record, state: captured.payload.state };
    }
  }
  readEvents(request: DTO.ReadEventsRequest): DTO.JsonRecord {
    const entry = this.#entry(request.runId);
    const gap = request.after < entry.droppedThrough;
    const events: DTO.RunEvent[] = gap ? [{ runId: request.runId, sequence: entry.droppedThrough, type: 'gap',
      timestamp: entry.events[0]?.timestamp ?? new Date().toISOString(),
      payload: { after: request.after, droppedThrough: entry.droppedThrough, reason: 'Bounded event ring truncated older sequences.' } }] : [];
    for (const event of entry.events) {
      if (event.sequence > request.after && events.length < Math.min(request.limit, limits.eventsPerRun)) events.push(event);
    }
    const nextAfter = events.at(-1)?.sequence ?? request.after;
    return automationCopy({ runId: request.runId, events, after: request.after, nextAfter,
      latestSequence: entry.lastSequence, earliestAvailable: entry.events[0]?.sequence ?? null,
      truncated: nextAfter < entry.lastSequence, gap, retained: entry.events.length });
  }
  requestCancel(runId: string): boolean {
    const entry = this.#entry(runId);
    if (entry.cancelRequested || terminal(entry.record.state)) return false;
    entry.cancelRequested = true;
    return true;
  }
  cancelled(runId: string): boolean { return this.#entry(runId).cancelRequested; }
}
  return AutomationLedger;
}
