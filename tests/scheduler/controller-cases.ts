import { RunController, defaultRunBudget } from '../../packages/runner/src/run-controller.ts';
import type { ControllerClock, RunContext, RunControllerOptions } from '../../packages/runner/src/run-controller.ts';
import type { RunEvent } from '../../packages/contracts/generated/dtos.js';
import { NativeScheduler } from '../../packages/runner/src/scheduler.ts';
import { RuntimeClient } from '../../packages/runner/src/runtime-client.ts';
import { defaultRuntimeBudget } from '../../packages/runner/src/runtime-core.ts';
import type { RuntimeExecutionOptions, RuntimeRequest, RuntimeResult } from '../../packages/runner/src/types.ts';
import type { CompilerService } from '../../packages/compiler/src/compiler-service.ts';
import type { ResearchCompilationResult, ResearchSourceSnapshot } from '../../packages/compiler/src/research-policy.ts';
import type { CapabilityBroker } from '../../packages/runner/src/bridge.ts';

function check(condition: unknown, message: string): asserts condition { if (!condition) throw new Error(message); }
function equal(actual: unknown, expected: unknown, message: string): void { check(JSON.stringify(actual) === JSON.stringify(expected), message + ': ' + JSON.stringify(actual)); }
function gate<T>() { let resolve!: (value: T) => void, reject!: (reason: unknown) => void; const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; }
async function flush() { for (let index = 0; index < 20; index++) await Promise.resolve(); }
async function rejected(promise: Promise<unknown>, code: string) { try { await promise; throw new Error('Expected rejection: ' + code); } catch (error) { equal((error as { code?: string }).code, code, 'Rejection code'); } }
function denied(action: () => unknown, code: string) { let caught = false; try { action(); } catch (error) { caught = true; equal((error as { code?: string }).code, code, 'Native emission rejection'); } check(caught, 'Expected denied native emission'); }
function nativeEventTypeBoundary(context: RunContext) {
  // @ts-expect-error Lifecycle state authority is not exposed to native hooks.
  context.emit('state', { state: 'succeeded' });
  // @ts-expect-error Gap authority belongs to the controller/event reader.
  context.emit('gap', {});
}
void nativeEventTypeBoundary;
export class FakeClock implements ControllerClock {
  value = 0; next = 1; timers = new Map<number, { at: number; callback(): void }>();
  now() { return this.value; }
  timestamp() { return new Date(this.value).toISOString(); }
  after(milliseconds: number, callback: () => void) { const id = this.next++; this.timers.set(id, { at: this.value + milliseconds, callback }); return () => { this.timers.delete(id); }; }
  advance(milliseconds: number) {
    const end = this.value + milliseconds;
    for (;;) {
      const next = [...this.timers].filter(([, timer]) => timer.at <= end).sort((a, b) => a[1].at - b[1].at || a[0] - b[0])[0];
      if (!next) break; this.value = next[1].at; this.timers.delete(next[0]); next[1].callback();
    }
    this.value = end;
  }
}
async function hash(value: string) { return [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value)))].map(byte => byte.toString(16).padStart(2, '0')).join(''); }
async function submission(runId: string) {
  const source = 'import type { StudyContext } from "@crystal/sdk";\nexport default async function main(ctx: StudyContext): Promise<void> {}';
  const inputs = { nested: { value: 42 } };
  return { runId, mode: 'headless' as const, source: { documentId: 'document:scheduler', revision: 1, source, hash: await hash(source) },
    input: { revision: 1, schemaId: 'schema:fixture', schemaVersion: '1', schemaHash: 'a'.repeat(64), inputs, hash: await hash(JSON.stringify(inputs)) },
    budget: { ...defaultRunBudget }, seed: 1 };
}
function compiled(source: ResearchSourceSnapshot): ResearchCompilationResult {
  return { documentId: source.documentId, revision: source.revision, hash: source.hash, compilerVersion: '5.9.3', accepted: true, diagnostics: [],
    emitted: { javascript: 'export default async function main(ctx){}', sourceMap: JSON.stringify({ version: 3, sources: ['research.ts'], sourcesContent: [source.source], names: [], mappings: '' }) } };
}
function runtimeResult(request: RuntimeRequest, state: RuntimeResult['state'] = 'succeeded'): RuntimeResult {
  return { protocolVersion: 1, runId: request.runId, state, stats: { elapsedMs: 0, jobsExecuted: 0, turns: 0,
    vmCreated: true, disposed: true, workerTerminated: true, seed: request.seed, randomAlgorithm: 'mulberry32-v1',
    sourceHash: request.source.hash, sourceRevision: request.source.revision, limits: { ...defaultRuntimeBudget, ...request.budget } },
    ...(state === 'succeeded' ? {} : { error: { code: state === 'failed' ? 'RUNTIME_ERROR' as const : state === 'timed_out' ? 'TIMED_OUT' as const : 'CANCELLED' as const,
      category: 'runtime' as const, message: 'Fake runtime ' + state } }) };
}
class FakeRuntime {
  request?: RuntimeRequest; options?: RuntimeExecutionOptions; resolve?: (result: RuntimeResult) => void; cancelled = false; calls = 0;
  hold?: 'initializing' | 'running'; resultState: RuntimeResult['state'] = 'succeeded';
  execute(request: RuntimeRequest, options?: RuntimeExecutionOptions): Promise<RuntimeResult> {
    this.calls++; this.request = request; this.options = options;
    return new Promise(resolve => {
      this.resolve = resolve;
      if (this.hold === 'initializing') return;
      options?.onPhase?.('running'); if (this.cancelled || this.hold === 'running') return;
      options?.onPhase?.('finalizing'); if (!this.cancelled) resolve(runtimeResult(request, this.resultState));
    });
  }
  cancel() { this.cancelled = true; if (this.request) this.resolve?.(runtimeResult(this.request, 'cancelled')); }
}
function fakeCompiler(hold?: ReturnType<typeof gate<ResearchCompilationResult>>, onCompile?: () => void): CompilerService {
  let disposed = false;
  return { mode: 'standalone', compilerVersion: '5.9.3', get disposed() { return disposed; }, getCompilerVersion: () => '5.9.3',
    setEditorSource() {}, getSource: () => '', compile(source) { onCompile?.(); return hold?.promise ?? Promise.resolve(compiled(source)); },
    dispose() { if (disposed) return; disposed = true; hold?.reject(Object.assign(new Error('Disposed fake compiler'), { code: 'COMPILER_DISPOSED' })); } };
}
function states(events: readonly { type: string; payload: unknown }[]) { return events.filter(event => event.type === 'state').map(event => (event.payload as { state: string }).state); }
function validSequence(events: readonly { sequence: number; type: string; payload: unknown }[]) {
  equal(events.map(event => event.sequence), events.map((_, index) => index + 1), 'Numbered event order');
  equal(states(events).filter(state => ['succeeded', 'failed', 'cancelled', 'timed_out'].includes(state)).length, 1, 'Exactly one terminal event');
}

export async function runFinalizerQuarantineCases() {
  for (const settlement of ['resolve', 'reject'] as const) {
    const clock = new FakeClock(), entered = gate<void>(), held = gate<void>();
    const started: string[] = [], finalized: string[] = [];
    const controller = new RunController({ clock, phaseTimeouts: { finalizationMs: 3 },
      validate(context) { started.push(context.run.runId); },
      createCompiler: () => fakeCompiler(), createRuntime: () => new FakeRuntime(),
      finalize(context) {
        finalized.push(context.run.runId);
        if (context.run.runId.endsWith(':old')) { entered.resolve(); return held.promise; }
      } });
    const old = controller.submit(await submission('quarantine:' + settlement + ':old'));
    await entered.promise;
    const next = controller.submit(await submission('quarantine:' + settlement + ':queued'));
    const stopped = settlement === 'reject' ? next.stop() : next.completion;
    clock.advance(3);
    const [before, after] = await Promise.all([old.completion, stopped]);
    equal(before.cleanup.finalizerSettled, false, 'Timed-out finalizer reported settled');
    equal(before.state, 'cancelled', 'Replacement cancellation');
    equal(after.state, 'cancelled', 'Queued Stop');
    equal(after.cleanup.finalizerSettled, null, 'Unstarted finalizer was invoked');
    validSequence(before.events); validSequence(after.events);
    equal(started, [old.runId], 'Queued validation started while finalizer pending');
    equal(finalized, [old.runId], 'Queued finalizer started while old finalizer pending');
    let blocked = false;
    try { controller.submit(await submission('quarantine:' + settlement + ':blocked')); }
    catch (error) { blocked = (error as { code?: string }).code === 'RESOURCE_LIMIT'; }
    check(blocked, 'New work accepted while finalizer pending');
    if (settlement === 'resolve') held.resolve(); else held.reject(new Error('Late finalizer failure'));
    await flush();
    const recovered = await controller.submit(await submission('quarantine:' + settlement + ':recovered')).completion;
    equal(recovered.state, 'succeeded', 'Recovery after actual finalizer settlement');
    equal(before.cleanup.finalizerSettled, false, 'Published cleanup snapshot was rewritten');
    await controller.dispose();
  }
  {
    const clock = new FakeClock(), entered = gate<void>(), held = gate<void>();
    const controller = new RunController({ clock, phaseTimeouts: { finalizationMs: 3 },
      createCompiler: () => fakeCompiler(), createRuntime: () => new FakeRuntime(),
      finalize() { entered.resolve(); return held.promise; } });
    const handle = controller.submit(await submission('quarantine:timeout'));
    await entered.promise; clock.advance(3);
    const result = await handle.completion;
    equal(result.state, 'timed_out', 'Uncooperative finalizer deadline');
    equal(result.cleanup.finalizerSettled, false, 'Uncooperative finalizer cleanup');
    await controller.dispose();
    held.resolve(); await flush();
  }
}

export async function runSchedulerCases(onCase: (observation: { name: string; passed: true; [key: string]: unknown }) => void = () => {}) {
  const observations: { name: string; passed: true; [key: string]: unknown }[] = [];
  const passed = (name: string, fields: Record<string, unknown> = {}) => { const observation = { name, passed: true as const, ...fields }; observations.push(observation); onCase(observation); };
  await runFinalizerQuarantineCases();
  passed('finalizer-quarantine-and-actual-settlement');
  {
    const scheduler = new NativeScheduler({ concurrency: 2 }); const gates = [gate<number>(), gate<number>(), gate<number>()]; let running = 0, peak = 0;
    const jobs = gates.map((item, index) => scheduler.schedule(async () => { peak = Math.max(peak, ++running); try { return await item.promise; } finally { running--; } }, { runId: 'native:bounded' }));
    await flush(); equal(scheduler.snapshot().running, 2, 'Concurrency'); equal(scheduler.snapshot().queued, 1, 'Queued work');
    gates[0].resolve(0); await jobs[0]; await flush(); equal(scheduler.snapshot().running, 2, 'Released slot reused');
    gates[1].resolve(1); gates[2].resolve(2); equal(await Promise.all(jobs), [0, 1, 2], 'Native results'); equal(peak, 2, 'Peak concurrency'); await scheduler.drained();
    passed('native-concurrency-and-queue', { peak });
  }
  {
    const clock = new FakeClock(), scheduler = new NativeScheduler({ concurrency: 1, clock, maxQueued: 1 }); const active = gate<number>();
    const first = scheduler.schedule(() => active.promise, { runId: 'native:a' });
    const abort = new AbortController(); let queuedStarted = false;
    const second = scheduler.schedule(() => { queuedStarted = true; return 2; }, { runId: 'native:b', signal: abort.signal });
    abort.abort(); await rejected(second, 'CANCELLED'); check(!queuedStarted, 'Cancelled queued task started');
    scheduler.cancelRun('native:a'); await rejected(first, 'CANCELLED'); equal(scheduler.snapshot().running, 1, 'Uncooperative work released its slot early');
    let drained = false; void scheduler.drained().then(() => { drained = true; }); await flush(); check(!drained, 'False native drain');
    active.resolve(1); await scheduler.drained(); passed('native-queued-cancel-and-honest-drain');
  }
  {
    const clock = new FakeClock(), scheduler = new NativeScheduler({ concurrency: 1, clock }); const active = gate<number>(), stopped = gate<void>();
    let hardStops = 0;
    const first = scheduler.schedule(() => active.promise, { runId: 'native:deadline', timeoutMs: 3, hardStop: () => { hardStops++; return stopped.promise; } });
    await flush(); clock.advance(3); await rejected(first, 'TIMED_OUT'); await flush(); equal(hardStops, 1, 'Hard-stop invocation');
    equal(scheduler.snapshot().running, 1, 'Hard stop not yet acknowledged'); stopped.resolve(); await scheduler.drained();
    passed('native-timeout-hard-stop-acknowledgment');
  }
  {
    const scheduler = new NativeScheduler({ concurrency: 1, maxQueued: 0 }); const active = gate<number>();
    const first = scheduler.schedule(() => active.promise, { runId: 'native:full' });
    await rejected(scheduler.schedule(() => 2, { runId: 'native:full' }), 'RESOURCE_LIMIT');
    scheduler.close(); await rejected(first, 'CANCELLED'); await rejected(scheduler.schedule(() => 3, { runId: 'native:closed' }), 'CANCELLED');
    active.resolve(1); await scheduler.drained(); passed('native-queue-cap-and-close');
  }
  for (const phase of ['queued', 'validating', 'compiling', 'initializing', 'running', 'finalizing']) {
    const clock = new FakeClock(); let runtimeCalls = 0; let controller!: RunController;
    controller = new RunController({ clock, createCompiler: () => fakeCompiler(), createRuntime: () => {
      const runtime = new FakeRuntime(); const execute = runtime.execute.bind(runtime); runtime.execute = (...args) => { runtimeCalls++; return execute(...args); }; return runtime;
    }, onEvent: event => { if (event.type === 'state' && (event.payload as { state: string }).state === phase) void controller.stop(event.runId); } });
    const handle = controller.submit(await submission('stop:' + phase)); const result = await handle.completion;
    equal(result.state, 'cancelled', 'Stop in ' + phase); validSequence(result.events);
    if (['queued', 'validating', 'compiling', 'initializing'].includes(phase)) equal(runtimeCalls, 0, 'Runtime started after early Stop');
    passed('stop-in-' + phase, { states: states(result.events) }); await controller.dispose();
  }
  for (const stage of ['validating', 'compiler-startup', 'compiler-work', 'initializing', 'running', 'finalizing']) {
    const clock = new FakeClock(), reached = gate<void>(), hold = gate<ResearchCompilationResult>();
    const options: RunControllerOptions = { clock, phaseTimeouts: { validationMs: 3, initializationMs: 3, finalizationMs: 3 },
      createCompiler(context) {
        if (!context.run.runId.endsWith(':first')) return fakeCompiler();
        if (stage === 'compiler-startup') return new Promise((_, reject) => { context.signal.addEventListener('abort', () => reject(new Error('Startup aborted')), { once: true }); reached.resolve(); });
        return fakeCompiler(stage === 'compiler-work' ? hold : undefined, () => { if (stage === 'compiler-work') reached.resolve(); });
      }, createRuntime(context) {
        const runtime = new FakeRuntime(); if (context.run.runId.endsWith(':first') && (stage === 'initializing' || stage === 'running')) runtime.hold = stage;
        return runtime;
      }, onEvent(event) { if (event.type === 'state' && event.runId.endsWith(':first') && (event.payload as { state: string }).state === stage) reached.resolve(); },
      validate(context) { if (stage === 'validating' && context.run.runId.endsWith(':first')) return new Promise((_, reject) => context.signal.addEventListener('abort', () => reject(new Error('Validation aborted')), { once: true })); },
      finalize(context) {
        if (stage === 'finalizing' && context.run.runId.endsWith(':first')) {
          reached.resolve(); return new Promise((_, reject) => context.signal.addEventListener('abort', () => reject(new Error('Finalization aborted')), { once: true }));
        }
      },
    };
    const controller = new RunController(options); const request = await submission('deadline:' + stage + ':first');
    request.budget.compileTimeMs = 3; request.budget.wallTimeMs = 5;
    const first = controller.submit(request); await reached.promise; await flush(); clock.advance(stage === 'running' ? 5 : 3);
    const result = await first.completion; equal(result.state, 'timed_out', 'Deadline in ' + stage); validSequence(result.events);
    const recovery = await controller.submit(await submission('deadline:' + stage + ':recovery')).completion;
    equal(recovery.state, 'succeeded', 'Recovery after ' + stage); validSequence(recovery.events);
    passed('deadline-and-recovery-' + stage, { failurePhase: result.failure?.phase }); await controller.dispose();
  }
  {
    const clock = new FakeClock(), compiling = gate<void>(), hold = gate<ResearchCompilationResult>(); let firstRuntime: FakeRuntime | undefined;
    const controller = new RunController({ clock, createCompiler: context => fakeCompiler(context.run.runId.endsWith(':old') ? hold : undefined, () => compiling.resolve()),
      createRuntime() { const runtime = new FakeRuntime(); firstRuntime ??= runtime; return runtime; } });
    const source = await submission('replace:old'); const original = source.source.source;
    const old = controller.submit(source); source.source.source = 'mutated'; source.input.inputs.nested.value = 999; source.budget.nativeWorkers = 4;
    await compiling.promise; const next = controller.submit(await submission('replace:new'));
    const [before, after] = await Promise.all([old.completion, next.completion]);
    equal(before.state, 'cancelled', 'Replacement cancellation'); equal(after.state, 'succeeded', 'Replacement success');
    equal(before.run.source.source, original, 'Source was not snapshotted'); equal((before.run.input.inputs as { nested: { value: number } }).nested.value, 42, 'Input was not snapshotted'); equal(before.run.budget.nativeWorkers, 2, 'Budget was not snapshotted');
    firstRuntime?.options?.onPhase?.('running'); equal(controller.history()[0].state, 'succeeded', 'Late callback changed history');
    passed('immutable-replacement-and-stale-callback'); await controller.dispose();
  }
  {
    const clock = new FakeClock(); let runtimeCreated = 0;
    const controller = new RunController({ clock, createCompiler: () => fakeCompiler(), createRuntime: () => { runtimeCreated++; return new FakeRuntime(); } });
    const request = await submission('hash:wrong'); request.input.hash = '0'.repeat(64);
    const result = await controller.submit(request).completion;
    equal(result.state, 'failed', 'Wrong input hash'); equal(result.failure?.code, 'SOURCE_HASH_MISMATCH', 'Hash mismatch failure'); equal(runtimeCreated, 0, 'Wrong hash reached runtime');
    passed('input-hash-validation-before-compile'); await controller.dispose();
  }
  {
    const clock = new FakeClock(); let finalizers = 0;
    const controller = new RunController({ clock, createCompiler: () => ({ ...fakeCompiler(), compile: async source => ({ ...compiled(source), hash: '0'.repeat(64) }) }),
      createRuntime: () => { throw new Error('Stale compile reached VM'); }, finalize: () => { finalizers++; } });
    const result = await controller.submit(await submission('stale:compiler')).completion;
    equal(result.state, 'failed', 'Stale compile accepted'); equal(result.failure?.code, 'INTERNAL_ERROR', 'Stale compile failure'); equal(finalizers, 1, 'Cleanup finalizer missing');
    passed('stale-compiler-result-rejected'); await controller.dispose();
  }
  {
    let phaseCallbacks = 0, nativeDispatches = 0, brokerClosed = 0, terminated = 0;
    const fakeWorker = { onmessage: null as ((event: MessageEvent) => void) | null, onerror: null as ((event: ErrorEvent) => void) | null,
      postMessage() {}, terminate() { terminated++; } };
    const client = new RuntimeClient({ createWorker: () => fakeWorker as unknown as Worker, hardStopGraceMs: 10,
      brokerFactory: () => ({ close() { brokerClosed++; }, cancel() {}, dispatch() { nativeDispatches++; return Promise.resolve({}); } }) as unknown as CapabilityBroker });
    const request: RuntimeRequest = { protocolVersion: 1, runId: 'phase:client', javascript: 'export default async function main(){}', source: { hash: 'a'.repeat(64), revision: 1 }, inputs: {}, seed: 1 };
    const pending = client.execute(request, { onPhase: () => { phaseCallbacks++; } });
    const send = (data: unknown) => fakeWorker.onmessage?.({ data } as MessageEvent);
    send({ protocolVersion: 1, type: 'phase', runId: request.runId, source: { ...request.source, hash: 'b'.repeat(64) }, phase: 'running' });
    send({ protocolVersion: 1, type: 'phase', runId: request.runId, source: request.source, phase: 'running' });
    send({ protocolVersion: 1, type: 'phase', runId: request.runId, source: request.source, phase: 'initializing' });
    equal(phaseCallbacks, 1, 'Stale/reverse phases forwarded'); client.cancel(request.runId); equal(brokerClosed, 1, 'Broker not closed immediately on Stop');
    send({ protocolVersion: 1, type: 'bridge-request', runId: request.runId, request: {} });
    send({ protocolVersion: 1, type: 'phase', runId: request.runId, source: request.source, phase: 'finalizing' });
    send({ protocolVersion: 1, type: 'result', runId: request.runId, result: runtimeResult(request) });
    equal((await pending).state, 'cancelled', 'Cancelled result revival'); equal(nativeDispatches, 0, 'Native dispatch after Stop'); equal(phaseCallbacks, 1, 'Phase after Stop'); equal(terminated, 1, 'Worker cleanup');
    passed('runtime-client-phase-fence-and-immediate-broker-stop');
  }
  {
    const clock = new FakeClock(), running = gate<void>(); let context!: RunContext;
    const observed: RunEvent[] = [];
    const controller = new RunController({ clock, createCompiler: () => fakeCompiler(), createRuntime(value) {
      context = value; const runtime = new FakeRuntime(); runtime.hold = 'running'; return runtime;
    }, onEvent(event) { observed.push(event); if (event.type === 'state' && (event.payload as { state: string }).state === 'running') running.resolve(); } });
    const request = await submission('events:owned'); request.budget.rpcBytes = 512;
    const handle = controller.submit(request); await running.promise;
    const payload = { level: 'info', message: 'Native log', details: { value: 42 } };
    const before = observed.length, event = context.emit('log', payload); payload.details.value = 999;
    equal(event.sequence, before + 1, 'Native log did not share state event numbering'); equal(event.runId, request.runId, 'Native event run identity');
    equal(observed.at(-1), event, 'Native event not published to controller stream');
    equal((event.payload as { details: { value: number } }).details.value, 42, 'Native payload retained mutable alias');
    check(Object.isFrozen(event) && Object.isFrozen(event.payload) && Object.isFrozen((event.payload as { details: object }).details), 'Native event not deeply immutable');
    const unchecked = context.emit as (type: string, payload: RunEvent['payload']) => RunEvent;
    denied(() => unchecked('state', { state: 'succeeded' }), 'INVALID_REQUEST'); denied(() => unchecked('gap', {}), 'INVALID_REQUEST');
    denied(() => context.emit('log', { message: 'x'.repeat(513) }), 'RESOURCE_LIMIT');
    let getters = 0;
    const accessor = Object.defineProperty({}, 'message', { enumerable: true, get() { getters++; return 'hidden'; } });
    denied(() => context.emit('log', accessor), 'SERIALIZATION_INVALID'); equal(getters, 0, 'Native event inspection invoked a getter');
    equal(observed.length, before + 1, 'Denied emission consumed sequence/event');
    const completion = handle.stop(); denied(() => context.emit('log', { message: 'after Stop' }), 'CANCELLED');
    const result = await completion; denied(() => context.emit('log', { message: 'after terminal' }), 'CANCELLED');
    equal(result.events.filter(item => item.type === 'log').length, 1, 'Native log missing from run record'); validSequence(result.events);
    passed('native-event-sequence-immutability-and-authority', { sequence: event.sequence }); await controller.dispose();
  }
  return observations;
}

export const runtimeQuotaCases = [
  { name: 'settling-exact-job-bound', javascript: 'export default async function main(){while(true)await Promise.resolve();}', phase: 'running' },
  { name: 'finalization-exact-job-bound', javascript: 'export default async function main(){const loop=()=>Promise.resolve().then(loop);Promise.resolve().then(loop);}', phase: 'finalizing' },
] as const;
