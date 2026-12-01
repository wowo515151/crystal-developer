export interface SchedulerClock {
  after(milliseconds: number, callback: () => void): () => void;
}
export const nativeClock: SchedulerClock = {
  after(milliseconds, callback) { const timer = setTimeout(callback, milliseconds); return () => clearTimeout(timer); },
};
export interface NativeTaskOptions {
  readonly runId: string;
  readonly signal?: AbortSignal;
  readonly timeoutMs?: number;
  /** Trusted acknowledgment that the run-owned Worker has actually stopped. */
  readonly hardStop?: () => void | Promise<void>;
}
export class NativeTaskError extends Error {
  readonly code: 'CANCELLED' | 'TIMED_OUT' | 'RESOURCE_LIMIT';
  constructor(code: NativeTaskError['code'], message: string) { super(message); this.code = code; }
}
interface Entry {
  options: NativeTaskOptions;
  controller: AbortController;
  task(signal: AbortSignal): unknown | Promise<unknown>;
  resolve(value: unknown): void;
  reject(error: unknown): void;
  responded: boolean;
  running: boolean;
  released: boolean;
  clearTimer?: () => void;
  abort: () => void;
}

/** Coordination for small/cooperative jobs. Promises do not move CPU work off the main thread. */
export class NativeScheduler {
  #queue: Entry[] = [];
  #active = new Set<Entry>();
  #closed = false;
  #waiters: (() => void)[] = [];
  readonly concurrency: number;
  readonly maxQueued: number;
  readonly clock: SchedulerClock;
  constructor(options: { concurrency: number; maxQueued?: number; clock?: SchedulerClock }) {
    if (!Number.isSafeInteger(options.concurrency) || options.concurrency < 1 || options.concurrency > 4) throw new RangeError('Native concurrency must be 1..4');
    this.concurrency = options.concurrency; this.maxQueued = options.maxQueued ?? 64; this.clock = options.clock ?? nativeClock;
    if (!Number.isSafeInteger(this.maxQueued) || this.maxQueued < 0 || this.maxQueued > 10000) throw new RangeError('Invalid native queue limit');
  }
  snapshot() { return { running: this.#active.size, queued: this.#queue.length, closed: this.#closed }; }
  schedule<T>(task: (signal: AbortSignal) => T | Promise<T>, options: NativeTaskOptions): Promise<T> {
    if (this.#closed || options.signal?.aborted) return Promise.reject(new NativeTaskError('CANCELLED', 'Native task was cancelled'));
    if (typeof options.runId !== 'string' || !options.runId) return Promise.reject(new TypeError('Native tasks require a run identity'));
    if (options.timeoutMs !== undefined && (!Number.isSafeInteger(options.timeoutMs) || options.timeoutMs < 1 || options.timeoutMs > 300000))
      return Promise.reject(new RangeError('Invalid native task deadline'));
    if (this.#active.size >= this.concurrency && this.#queue.length >= this.maxQueued)
      return Promise.reject(new NativeTaskError('RESOURCE_LIMIT', 'Native task queue is full'));
    return new Promise<T>((resolve, reject) => {
      const entry: Entry = { options, controller: new AbortController(), task, resolve: value => resolve(value as T), reject,
        responded: false, running: false, released: false, abort: () => this.#cancel(entry, 'CANCELLED') };
      options.signal?.addEventListener('abort', entry.abort, { once: true });
      if (options.timeoutMs !== undefined) entry.clearTimer = this.clock.after(options.timeoutMs, () => this.#cancel(entry, 'TIMED_OUT'));
      this.#queue.push(entry); this.#pump();
    });
  }
  cancelRun(runId: string): void {
    for (const entry of [...this.#queue, ...this.#active]) if (entry.options.runId === runId) this.#cancel(entry, 'CANCELLED');
  }
  close(): void {
    if (this.#closed) return; this.#closed = true;
    for (const entry of [...this.#queue, ...this.#active]) this.#cancel(entry, 'CANCELLED');
    this.#idle();
  }
  /** A cancelled uncooperative task occupies its slot until actual settlement or hard-stop acknowledgment. */
  drained(): Promise<void> {
    return !this.#active.size && !this.#queue.length ? Promise.resolve() : new Promise(resolve => this.#waiters.push(resolve));
  }
  #respond(entry: Entry, error?: unknown, value?: unknown): void {
    if (entry.responded) return; entry.responded = true;
    entry.clearTimer?.(); entry.options.signal?.removeEventListener('abort', entry.abort);
    if (error !== undefined) entry.reject(error); else entry.resolve(value);
  }
  #cancel(entry: Entry, code: 'CANCELLED' | 'TIMED_OUT'): void {
    if (entry.released || entry.responded) return;
    entry.controller.abort(); this.#respond(entry, new NativeTaskError(code, code === 'CANCELLED' ? 'Native task was cancelled' : 'Native task deadline exceeded'));
    if (!entry.running) { this.#queue = this.#queue.filter(item => item !== entry); entry.released = true; this.#pump(); return; }
    if (entry.options.hardStop) {
      // Only a successful, trusted hard-stop acknowledgment can release an uncooperative slot.
      void Promise.resolve().then(() => entry.options.hardStop!()).then(() => this.#release(entry), () => {});
    }
  }
  #release(entry: Entry): void {
    if (entry.released) return; entry.released = true; this.#active.delete(entry); this.#pump();
  }
  #pump(): void {
    while (!this.#closed && this.#active.size < this.concurrency && this.#queue.length) {
      const entry = this.#queue.shift()!;
      if (entry.responded) continue;
      entry.running = true; this.#active.add(entry);
      void Promise.resolve().then(() => {
        if (entry.controller.signal.aborted) throw new NativeTaskError('CANCELLED', 'Native task was cancelled before starting');
        return entry.task(entry.controller.signal);
      }).then(value => { this.#respond(entry, undefined, value); this.#release(entry); }, reason => {
        this.#respond(entry, reason); this.#release(entry);
      });
    }
    this.#idle();
  }
  #idle(): void {
    if (!this.#active.size && !this.#queue.length) for (const resolve of this.#waiters.splice(0)) resolve();
  }
}
