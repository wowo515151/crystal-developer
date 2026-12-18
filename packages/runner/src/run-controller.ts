import type { ArtifactSummary, Diagnostic, InputSnapshot, RunBudget, RunEvent, RunRecord, RunState, SourceSnapshot } from '../../contracts/generated/dtos.js';
import type { CompilerService } from '../../compiler/src/compiler-service.ts';
import type { ResearchCompilationResult } from '../../compiler/src/research-policy.ts';
import { researchSourceProblem } from '../../compiler/src/research-policy.ts';
import { inspectJson } from '../../contracts/src/json.ts';
import { RuntimeClient, type RuntimeClientOptions } from './runtime-client.ts';
import { defaultRuntimeBudget, validateRuntimeRequest } from './runtime-core.ts';
import type { RuntimeBudget, RuntimeExecutionOptions, RuntimeRequest, RuntimeResult } from './types.ts';
import { NativeScheduler, nativeClock, type SchedulerClock } from './scheduler.ts';
import { BridgeFault } from './bridge.ts';

export type TerminalRunState = Extract<RunState, 'succeeded' | 'failed' | 'cancelled' | 'timed_out'>;
export interface RunSubmission extends Pick<RunRecord, 'runId' | 'mode'> {
  readonly source: Readonly<SourceSnapshot>;
  readonly input: Readonly<InputSnapshot>;
  readonly budget: Readonly<RunBudget>;
  readonly seed: number;
  readonly jobBudget?: Readonly<Partial<Pick<RuntimeBudget, 'maxJobs' | 'jobsPerTurn' | 'turnMillis'>>>;
}
export type FrozenRun = Readonly<RunSubmission>;
export interface ControllerClock extends SchedulerClock { now(): number; timestamp(): string }
export interface RuntimeExecutor {
  execute(request: RuntimeRequest, options?: RuntimeExecutionOptions): Promise<RuntimeResult>;
  cancel(runId?: string): void;
}
export type NativeRunEventType = Exclude<RunEvent['type'], 'state' | 'gap'>;
export interface RunContext {
  readonly run: FrozenRun; readonly signal: AbortSignal; readonly scheduler: NativeScheduler;
  isCurrent(): boolean;
  emit(type: NativeRunEventType, payload: RunEvent['payload']): RunEvent;
}
export interface FinalizerContext extends RunContext { readonly runtime?: RuntimeResult; readonly terminalState: TerminalRunState }
export interface ControllerFailure { readonly code: string; readonly message: string; readonly phase: RunState }
export interface ControlledRunResult {
  readonly run: FrozenRun;
  readonly state: TerminalRunState;
  readonly events: readonly RunEvent[];
  readonly diagnostics: readonly Diagnostic[];
  readonly artifacts: readonly ArtifactSummary[];
  readonly compilation?: ResearchCompilationResult;
  readonly runtime?: RuntimeResult;
  readonly failure?: ControllerFailure;
  readonly cleanup: { readonly compilerDisposed: boolean | null; readonly runtimeSettled: boolean | null; readonly finalizerSettled: boolean | null; readonly nativeDrained: boolean };
}
export interface RunHandle {
  readonly runId: string;
  readonly completion: Promise<ControlledRunResult>;
  stop(): Promise<ControlledRunResult>;
}
export interface RunControllerOptions {
  createCompiler(context: RunContext): CompilerService | Promise<CompilerService>;
  createRuntime?(context: RunContext): RuntimeExecutor;
  runtimeOptions?: RuntimeClientOptions | ((context: RunContext) => RuntimeClientOptions);
  validate?(context: RunContext): void | Promise<void>;
  finalize?(context: FinalizerContext): { artifacts?: readonly ArtifactSummary[] } | void | Promise<{ artifacts?: readonly ArtifactSummary[] } | void>;
  onEvent?(event: Readonly<RunEvent>): void;
  clock?: ControllerClock;
  phaseTimeouts?: { validationMs?: number; initializationMs?: number; finalizationMs?: number };
  historyLimit?: number;
}

export const defaultRunBudget: Readonly<RunBudget> = Object.freeze({
  sourceBytes: 262144, inputBytes: 2097152, rpcBytes: 1048576, guestHeapBytes: 64 * 1024 * 1024,
  guestStackBytes: 256 * 1024, pendingCalls: 32, logEvents: 2000, logBytes: 1048576,
  wallTimeMs: 30000, compileTimeMs: 15000, artifactBytes: 16 * 1024 * 1024, nativeWorkers: 2,
});
const phases: readonly RunState[] = ['queued', 'validating', 'compiling', 'initializing', 'running', 'finalizing'];
const terminal = (state: RunState): state is TerminalRunState => !phases.includes(state);
const defaultClock: ControllerClock = { ...nativeClock, now: () => performance.now(), timestamp: () => new Date().toISOString() };
const utf8 = new TextEncoder();

class ControllerFault extends Error {
  readonly failure: ControllerFailure;
  constructor(failure: ControllerFailure) { super(failure.message); this.failure = failure; }
}
function freeze<T>(value: T): T {
  const stack: unknown[] = [value];
  while (stack.length) {
    const item = stack.pop();
    if (item && typeof item === 'object' && !Object.isFrozen(item)) { stack.push(...Object.values(item)); Object.freeze(item); }
  }
  return value;
}
function copy<T>(value: T): T { return freeze(JSON.parse(JSON.stringify(value)) as T); }
function milliseconds(value: number | undefined, fallback: number): number {
  const result = value ?? fallback;
  if (!Number.isSafeInteger(result) || result < 1 || result > 300000) throw new RangeError('Invalid controller phase deadline');
  return result;
}
async function digest(text: string): Promise<string> {
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', utf8.encode(text))), byte => byte.toString(16).padStart(2, '0')).join('');
}
function failure(reason: unknown, phase: RunState): ControllerFailure {
  if (reason instanceof ControllerFault) return reason.failure;
  const code = reason && typeof reason === 'object' && 'code' in reason && typeof reason.code === 'string' ? reason.code : 'INTERNAL_ERROR';
  return { code: /^[A-Z][A-Z0-9_]{1,63}$/.test(code) ? code : 'INTERNAL_ERROR',
    message: (reason instanceof Error ? reason.message : 'Run coordination failed.').slice(0, 4096), phase };
}
function budgetCheck(budget: RunBudget): void {
  // Narrower engine limits are explicit: the current profile cannot promise larger heaps/stacks.
  const ranges: Record<keyof RunBudget, readonly [number, number]> = {
    sourceBytes: [1, 262144], inputBytes: [1, 2097152], rpcBytes: [1, 1048576],
    guestHeapBytes: [1048576, 128 * 1024 * 1024], guestStackBytes: [65536, 1048576],
    pendingCalls: [1, 32], logEvents: [1, 2000], logBytes: [1, 1048576],
    wallTimeMs: [1, 300000], compileTimeMs: [1, 60000], artifactBytes: [1, 268435456], nativeWorkers: [1, 4],
  };
  if (Object.keys(budget).length !== Object.keys(ranges).length) throw new Error('Incomplete or extended run budget');
  for (const key of Object.keys(ranges) as (keyof RunBudget)[]) {
    const value = budget[key], [minimum, maximum] = ranges[key];
    if (!Number.isSafeInteger(value) || value < minimum || value > maximum) throw new Error('Unsupported run budget: ' + key);
  }
}

interface Entry {
  run: FrozenRun; state: RunState; events: RunEvent[]; diagnostics: Diagnostic[]; abort: AbortController;
  scheduler: NativeScheduler; completion: Promise<ControlledRunResult>; resolve(result: ControlledRunResult): void;
  halt: Promise<never>; rejectHalt(reason: ControllerFault): void; stopReason?: ControllerFailure; target?: TerminalRunState;
  clearPhase?: () => void; clearWall?: () => void; compiler?: CompilerService; runtime?: RuntimeExecutor;
  compilerReady?: Promise<CompilerService>; runtimeReady?: Promise<RuntimeResult>;
}

/** One current run; replacements cannot begin until the previous run's owned cleanup settles. */
export class RunController {
  #options: RunControllerOptions;
  #clock: ControllerClock;
  #latest?: Entry;
  #active?: Entry;
  #tail: Promise<unknown> = Promise.resolve();
  #pendingFinalizer?: Promise<void>;
  #entries = new Map<string, Entry>();
  #seen = new Set<string>();
  #history: ControlledRunResult[] = [];
  #closed = false;
  #historyLimit: number;
  constructor(options: RunControllerOptions) {
    this.#options = options; this.#clock = options.clock ?? defaultClock; this.#historyLimit = options.historyLimit ?? 10;
    if (!Number.isSafeInteger(this.#historyLimit) || this.#historyLimit < 0 || this.#historyLimit > 100) throw new RangeError('Invalid controller history limit');
    for (const value of Object.values(options.phaseTimeouts ?? {})) milliseconds(value, 5000);
  }
  get activeRunId(): string | undefined { return this.#latest && !terminal(this.#latest.state) ? this.#latest.run.runId : undefined; }
  history(): readonly ControlledRunResult[] { return [...this.#history]; }
  submit(input: RunSubmission): RunHandle {
    if (this.#closed) throw new Error('Run controller is closed');
    if (this.#pendingFinalizer) throw new BridgeFault('RESOURCE_LIMIT', 'Previous finalizer has not settled.');
    inspectJson(input, { maxBytes: 3 * 1024 * 1024, maxDepth: 40, maxNodes: 30000 });
    const run = copy(input);
    if (!/^[A-Za-z0-9:._-]{1,128}$/.test(run.runId) || this.#seen.has(run.runId) || this.#seen.size >= 10000) throw new Error('Run identity is invalid, reused, or exhausted');
    budgetCheck(run.budget);
    this.#seen.add(run.runId);
    let resolve!: Entry['resolve'], rejectHalt!: Entry['rejectHalt'];
    const completion = new Promise<ControlledRunResult>(done => { resolve = done; });
    const halt = new Promise<never>((_, reject) => { rejectHalt = reject; }); void halt.catch(() => {});
    const entry: Entry = { run, state: 'queued', events: [], diagnostics: [], abort: new AbortController(),
      scheduler: new NativeScheduler({ concurrency: run.budget.nativeWorkers, clock: this.#clock }), completion, resolve, halt, rejectHalt };
    const previous = this.#tail;
    this.#tail = previous.catch(() => {}).then(() => this.#execute(entry));
    this.#entries.set(run.runId, entry); this.#latest = entry;
    this.#event(entry, 'state', { state: 'queued' });
    for (const old of this.#entries.values()) if (old !== entry && !terminal(old.state)) this.#halt(old, 'cancelled', 'Run replaced by a newer immutable snapshot.');
    return { runId: run.runId, completion, stop: () => { this.#halt(entry, 'cancelled', 'Study stopped.'); return completion; } };
  }
  async stop(runId = this.#latest?.run.runId): Promise<ControlledRunResult | undefined> {
    const entry = runId === undefined ? undefined : this.#entries.get(runId);
    if (!entry) return this.#history.find(result => result.run.runId === runId);
    this.#halt(entry, 'cancelled', 'Study stopped.'); return entry.completion;
  }
  async dispose(): Promise<void> {
    this.#closed = true;
    for (const entry of this.#entries.values()) this.#halt(entry, 'cancelled', 'Run controller disposed.');
    await this.#tail;
  }
  #context(entry: Entry): RunContext {
    const isCurrent = () => this.#latest === entry && this.#active === entry && !entry.abort.signal.aborted && !terminal(entry.state);
    return { run: entry.run, signal: entry.abort.signal, scheduler: entry.scheduler, isCurrent,
      emit: (type, payload) => {
        if (!isCurrent()) throw new BridgeFault('CANCELLED', 'Native event belongs to a stopped or stale run.');
        if (!['diagnostic', 'log', 'capability-started', 'capability-finished', 'artifact', 'view'].includes(type))
          throw new BridgeFault('INVALID_REQUEST', 'Native hooks cannot emit lifecycle state or gap events.');
        inspectJson(payload, { maxBytes: entry.run.budget.rpcBytes, maxDepth: 32 });
        return this.#event(entry, type, copy(payload), entry.run.budget.rpcBytes);
      } };
  }
  #event(entry: Entry, type: RunEvent['type'], payload: RunEvent['payload'], wireLimit?: number): RunEvent {
    const event: RunEvent = freeze({ runId: entry.run.runId, sequence: entry.events.length + 1, type, timestamp: this.#clock.timestamp(), payload });
    if (wireLimit !== undefined) inspectJson(event, { maxBytes: wireLimit, maxDepth: 32 });
    entry.events.push(event);
    try { this.#options.onEvent?.(event); } catch { /* Observers cannot alter lifecycle settlement. */ }
    return event;
  }
  #state(entry: Entry, state: RunState): void {
    if (terminal(entry.state) || state === entry.state) return;
    if (!terminal(state) && phases.indexOf(state) <= phases.indexOf(entry.state)) return;
    entry.clearPhase?.(); entry.clearPhase = undefined;
    entry.state = state; this.#event(entry, 'state', { state });
    if (terminal(state)) return;
    const timeouts = this.#options.phaseTimeouts;
    const delay = state === 'validating' ? milliseconds(timeouts?.validationMs, 5000)
      : state === 'compiling' ? entry.run.budget.compileTimeMs
      : state === 'initializing' ? milliseconds(timeouts?.initializationMs, 10000)
      : state === 'finalizing' ? milliseconds(timeouts?.finalizationMs, 5000) : undefined;
    if (delay !== undefined && !entry.stopReason) entry.clearPhase = this.#clock.after(delay, () => this.#halt(entry, 'timed_out', state + ' deadline exceeded.'));
    if (state === 'initializing') entry.clearWall = this.#clock.after(entry.run.budget.wallTimeMs, () => this.#halt(entry, 'timed_out', 'Study wall deadline exceeded.'));
  }
  #halt(entry: Entry, state: 'cancelled' | 'timed_out', message: string): void {
    if (terminal(entry.state) || entry.stopReason) return;
    entry.target = state; entry.stopReason = { code: state === 'cancelled' ? 'CANCELLED' : 'TIMED_OUT', message, phase: entry.state };
    entry.clearPhase?.(); entry.clearWall?.();
    entry.abort.abort(); entry.compiler?.dispose(); entry.runtime?.cancel(entry.run.runId); entry.scheduler.close();
    entry.rejectHalt(new ControllerFault(entry.stopReason));
  }
  async #guard<T>(entry: Entry, value: Promise<T>): Promise<T> {
    if (entry.stopReason) throw new ControllerFault(entry.stopReason);
    const result = await Promise.race([value, entry.halt]);
    if (entry.stopReason || this.#latest !== entry) throw new ControllerFault(entry.stopReason ?? { code: 'CANCELLED', message: 'Stale run completion discarded.', phase: entry.state });
    return result;
  }
  #diagnostic(entry: Entry, problem: ControllerFailure): void {
    const diagnostic: Diagnostic = freeze({ code: problem.code, severity: 'error', message: problem.message.slice(0, 4096), sourceRevision: entry.run.source.revision, evidenceIds: [] });
    if (entry.diagnostics.length < 256) entry.diagnostics.push(diagnostic);
    this.#event(entry, 'diagnostic', { code: diagnostic.code, message: diagnostic.message, phase: problem.phase });
  }
  async #execute(entry: Entry): Promise<void> {
    // A queued entry has acquired no resources. Do not run its hooks while
    // an earlier finalizer may still be writing to storage.
    const blocked = !!this.#pendingFinalizer;
    if (blocked) this.#halt(entry, 'cancelled', 'Previous finalizer has not settled.');
    this.#active = entry;
    const context = this.#context(entry), run = entry.run;
    let compilation: ResearchCompilationResult | undefined, runtime: RuntimeResult | undefined, problem: ControllerFailure | undefined;
    let artifacts: readonly ArtifactSummary[] = [], finalizerSettled: boolean | null = null;
    let compilerDisposed: boolean | null = null, runtimeSettled: boolean | null = null;
    try {
      if (entry.stopReason) throw new ControllerFault(entry.stopReason);
      this.#state(entry, 'validating');
      if (entry.stopReason) throw new ControllerFault(entry.stopReason);
      const sourceError = researchSourceProblem(run.source.source);
      if (sourceError || utf8.encode(run.source.source).length > run.budget.sourceBytes) throw new ControllerFault({ code: 'RESOURCE_LIMIT', message: sourceError ?? 'Source exceeds this run budget.', phase: entry.state });
      inspectJson(run.input.inputs, { maxBytes: run.budget.inputBytes, maxDepth: 32 });
      if (!Number.isSafeInteger(run.input.revision) || run.input.revision < 0 || !Number.isSafeInteger(run.source.revision) || run.source.revision < 0 ||
        !Number.isSafeInteger(run.seed) || run.seed < 0 || run.seed > 0xffffffff) throw new Error('Invalid immutable revision or seed');
      if (await this.#guard(entry, digest(run.source.source)) !== run.source.hash ||
        await this.#guard(entry, digest(JSON.stringify(run.input.inputs))) !== run.input.hash)
        throw new ControllerFault({ code: 'SOURCE_HASH_MISMATCH', message: 'Source/input hash does not identify the exact immutable snapshot.', phase: entry.state });
      if (this.#options.validate) await this.#guard(entry, Promise.resolve().then(() => this.#options.validate!(context)));
      this.#state(entry, 'compiling');
      if (entry.stopReason) throw new ControllerFault(entry.stopReason);
      entry.compilerReady = Promise.resolve().then(() => this.#options.createCompiler(context));
      // A factory settling after Stop must dispose its adapter before replacement proceeds.
      void entry.compilerReady.then(service => { if (entry.abort.signal.aborted) service.dispose(); }, () => {});
      entry.compiler = await this.#guard(entry, entry.compilerReady);
      compilation = await this.#guard(entry, entry.compiler.compile(run.source, { signal: entry.abort.signal }));
      if (compilation.documentId !== run.source.documentId || compilation.hash !== run.source.hash || compilation.revision !== run.source.revision || compilation.compilerVersion !== entry.compiler.compilerVersion)
        throw new ControllerFault({ code: 'INTERNAL_ERROR', message: 'Stale compiler result discarded.', phase: entry.state });
      for (const item of compilation.diagnostics.slice(0, 200)) entry.diagnostics.push(freeze({
        code: typeof item.code === 'number' ? 'TS_' + item.code : item.code,
        severity: item.severity, message: item.message.slice(0, 4096), path: item.fileName, sourceRevision: run.source.revision,
        ...(item.start ? { line: item.start.line, column: item.start.column } : {}), evidenceIds: [],
      }));
      if (!compilation.accepted || !compilation.emitted) throw new ControllerFault({ code: 'VALIDATION_FAILED', message: 'Study did not pass compilation.', phase: entry.state });
      const map = JSON.parse(compilation.emitted.sourceMap) as { sourcesContent?: unknown[] };
      if (map.sourcesContent?.length !== 1 || map.sourcesContent[0] !== run.source.source) throw new Error('Compiler source map does not identify this snapshot');
      entry.compiler.dispose(); compilerDisposed = true; entry.compiler = undefined;
      const request: RuntimeRequest = { protocolVersion: 1, runId: run.runId, javascript: compilation.emitted.javascript,
        source: { hash: run.source.hash, revision: run.source.revision }, inputs: run.input.inputs, seed: run.seed,
        budget: { ...defaultRuntimeBudget, ...run.jobBudget, timeoutMs: run.budget.wallTimeMs, memoryBytes: run.budget.guestHeapBytes, stackBytes: run.budget.guestStackBytes },
        bridgeLimits: { maxPending: run.budget.pendingCalls, maxMessageBytes: run.budget.rpcBytes } };
      validateRuntimeRequest(request);
      const nativeOptions = typeof this.#options.runtimeOptions === 'function' ? this.#options.runtimeOptions(context) : this.#options.runtimeOptions;
      entry.runtime = this.#options.createRuntime?.(context) ?? new RuntimeClient(nativeOptions);
      this.#state(entry, 'initializing');
      if (entry.stopReason) throw new ControllerFault(entry.stopReason);
      entry.runtimeReady = entry.runtime.execute(request, { onPhase: phase => {
        if (!context.isCurrent()) return;
        if (phase === 'running' && entry.state === 'initializing') this.#state(entry, 'running');
        if (phase === 'finalizing' && entry.state === 'running') this.#state(entry, 'finalizing');
      } });
      runtime = await this.#guard(entry, entry.runtimeReady); runtimeSettled = true;
      if (runtime.runId !== run.runId || runtime.stats.sourceHash !== run.source.hash || runtime.stats.sourceRevision !== run.source.revision)
        throw new ControllerFault({ code: 'INTERNAL_ERROR', message: 'Stale runtime result discarded.', phase: entry.state });
      entry.target = runtime.state;
      if (runtime.error) problem = { code: runtime.error.code, message: runtime.error.message, phase: entry.state };
      if (runtime.state !== 'succeeded') { entry.abort.abort(); entry.scheduler.close(); }
    } catch (reason) {
      problem = entry.stopReason ?? failure(reason, entry.state); entry.target ??= 'failed';
      entry.abort.abort(); entry.scheduler.close();
    } finally {
      entry.compiler?.dispose(); if (entry.compiler) compilerDisposed = true;
      // Required factory contract: abort settles startup after terminating its owned resources.
      if (entry.compilerReady) { try { const service = await entry.compilerReady; service.dispose(); compilerDisposed = true; } catch { compilerDisposed ??= null; } }
      if (entry.runtimeReady && !runtimeSettled) {
        entry.runtime?.cancel(run.runId);
        try { const result = await entry.runtimeReady; runtimeSettled = true;
          if (result.runId === run.runId && result.stats.sourceHash === run.source.hash && result.stats.sourceRevision === run.source.revision) runtime = result;
        } catch { runtimeSettled = true; }
      }
    }
    this.#state(entry, 'finalizing');
    if (!blocked && this.#options.finalize) {
      let clear: (() => void) | undefined;
      try {
        const finalization = Promise.resolve().then(() => this.#options.finalize!({ ...context, runtime, terminalState: entry.target ?? 'failed' }));
        finalizerSettled = false; void finalization.then(() => { finalizerSettled = true; }, () => { finalizerSettled = true; });
        const deadline = new Promise<never>((_, reject) => { clear = this.#clock.after(milliseconds(this.#options.phaseTimeouts?.finalizationMs, 5000), () => {
          if (!finalizerSettled) {
            const pending = finalization.then(() => {}, () => {});
            this.#pendingFinalizer = pending;
            void pending.then(() => { if (this.#pendingFinalizer === pending) this.#pendingFinalizer = undefined; });
          }
          reject(new ControllerFault({ code: 'TIMED_OUT', message: 'Finalization deadline exceeded.', phase: 'finalizing' }));
        }); });
        let result: Awaited<typeof finalization>;
        try { result = await Promise.race(entry.stopReason ? [finalization, deadline] : [finalization, deadline, entry.halt]); }
        catch (reason) {
          // A cancelled storage finalizer may still finish its atomic downgrade.
          // Give it the same bounded cleanup window; never start a replacement first.
          if (!entry.stopReason) throw reason;
          result = await Promise.race([finalization, deadline]);
        }
        if (result?.artifacts) {
          inspectJson(result.artifacts, { maxBytes: Math.min(run.budget.artifactBytes + 524288, 4 * 1024 * 1024), maxArrayLength: 10000 });
          let bytes = 0;
          for (const artifact of result.artifacts) {
            if (artifact.runId !== run.runId || !Number.isSafeInteger(artifact.bytes) || artifact.bytes < 0 ||
              ((entry.target !== 'succeeded' || entry.stopReason) && artifact.status === 'complete')) throw new Error('Finalizer returned an invalid run artifact status/identity');
            bytes += artifact.bytes;
          }
          if (bytes > run.budget.artifactBytes) throw new Error('Finalized artifact bytes exceed the run budget');
          artifacts = copy(result.artifacts);
        }
      } catch (reason) {
        if (!entry.stopReason) { problem = failure(reason, 'finalizing'); entry.target = problem.code === 'TIMED_OUT' ? 'timed_out' : 'failed'; entry.abort.abort(); }
      } finally { clear?.(); }
    }
    entry.scheduler.close(); await entry.scheduler.drained();
    entry.clearPhase?.(); entry.clearWall?.();
    problem = entry.stopReason ?? problem;
    const state = entry.stopReason ? entry.target! : entry.target ?? 'failed';
    if (problem) this.#diagnostic(entry, problem);
    this.#state(entry, state);
    const outcome: ControlledRunResult = freeze({ run, state, events: [...entry.events], diagnostics: [...entry.diagnostics], artifacts,
      ...(compilation ? { compilation } : {}), ...(runtime ? { runtime } : {}), ...(problem ? { failure: problem } : {}),
      cleanup: { compilerDisposed, runtimeSettled, finalizerSettled, nativeDrained: true } });
    this.#history.unshift(outcome); this.#history.length = Math.min(this.#history.length, this.#historyLimit);
    this.#entries.delete(run.runId); if (this.#active === entry) this.#active = undefined;
    entry.resolve(outcome);
  }
}
