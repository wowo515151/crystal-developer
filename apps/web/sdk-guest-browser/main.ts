import sdkDeclarations from './sdk.d.ts.txt?raw';
import { RunController, defaultRunBudget } from '../../../packages/runner/src/run-controller.ts';
import { createStandaloneCompilerService } from '../../../packages/compiler/src/standalone-adapter.ts';
import { createR0NativeRun, r0Contracts } from '../../headless/src/r0-native.ts';
import { ArtifactStore, MemoryArtifactBackend } from '../../../packages/artifacts/src/store.ts';
import { tutorialStructure } from '../src/tutorial.ts';

const check = (condition: unknown): asserts condition => { if (!condition) throw new Error('PROBE_ASSERTION'); };
const sha = async (text: string) => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))), b => b.toString(16).padStart(2, '0')).join('');
const source = `import type { StudyContext } from "@crystal/sdk";
export default async function main(ctx: StudyContext): Promise<void> {
  const sample = ctx.random();
  await ctx.log({level:"info",message:"authored",data:sample});
  await ctx.output.json({name:"authored-result",value:{sample,scope:"synthetic"}});
}`;
const loop = `import type { StudyContext } from "@crystal/sdk";
export default async function main(ctx: StudyContext): Promise<void> { while (true) {} }`;
const invalid = `import type { StudyContext } from "@crystal/sdk";
export default async function main(ctx: StudyContext): Promise<void> { await ctx.log({level:"debug",message:"invalid"}); }`;

async function run() {
  const catalogHash = await sha(JSON.stringify(tutorialStructure));
  const store = new ArtifactStore({ projectId: 'project:sdk-browser', backend: new MemoryArtifactBackend(),
    validators: r0Contracts.validators, authorizeSelection: () => true });
  const nativeRuns = new Map<string, ReturnType<typeof createR0NativeRun>>();
  let workers = 0, terminated = 0, loopRunning: (() => void) | undefined;
  const controller = new RunController({
    createCompiler: ctx => createStandaloneCompilerService({ sdkDeclarations, signal: ctx.signal }),
    validate: ctx => { nativeRuns.set(ctx.run.runId, createR0NativeRun({ runId: ctx.run.runId, source: ctx.run.source,
      catalogHash, budget: ctx.run.budget, store, signal: ctx.signal, emitLog: payload => ctx.emit('log', payload) })); },
    runtimeOptions: ctx => ({
      createWorker: () => {
        const worker = new Worker(new URL('../../headless/src/r0-runtime.worker.ts', import.meta.url), { type: 'module' });
        workers++;
        const terminate = worker.terminate.bind(worker);
        worker.terminate = () => { terminated++; terminate(); };
        return worker;
      },
      brokerFactory: ({ capabilityToken }) => nativeRuns.get(ctx.run.runId)!.createBroker(capabilityToken),
    }),
    finalize: async ctx => ({ artifacts: await nativeRuns.get(ctx.run.runId)!.finish(ctx.terminalState) }),
    onEvent: event => { if (event.runId === 'run:browser-loop' && event.type === 'state' && event.payload.state === 'running') loopRunning?.(); },
  });
  async function submit(runId: string, code: string) {
    return controller.submit({ runId, mode: 'headless', seed: 17, budget: defaultRunBudget,
      source: { documentId: 'document:sdk-browser', revision: 1, source: code, hash: await sha(code) },
      input: { revision: 1, schemaId: 'inputs:r0-empty', schemaVersion: '1.0.0', schemaHash: await sha('{}'), inputs: {}, hash: await sha('{}') } });
  }
  async function positive(id: string) {
    const result = await (await submit(id, source)).completion;
    check(result.state === 'succeeded' && result.runtime?.stats.disposed && result.runtime.stats.workerTerminated);
    check(result.runtime.bridge?.issued === 2 && result.artifacts.length === 1);
    const log = result.events.find(e => e.type === 'log');
    check(log && log.payload.message === 'authored');
    const selection = await store.select(result.artifacts[0].id);
    const value = store.read(selection, { offset: 0, limit: 1 }).rows[0].value as { sample: number; scope: string };
    check(value.scope === 'synthetic' && value.sample === log.payload.data && value.sample >= 0 && value.sample < 1);
    return value.sample;
  }
  try {
    const sample = await positive('run:browser-positive');
    const before = workers;
    const bad = await (await submit('run:browser-invalid', invalid)).completion;
    check(bad.state === 'failed' && bad.failure?.code === 'VALIDATION_FAILED' && workers === before);
    const running = new Promise<void>(resolve => { loopRunning = resolve; });
    const looping = await submit('run:browser-loop', loop);
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([running, new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('RUN_START_TIMEOUT')), 30000); })]);
    } finally { clearTimeout(timer); }
    await new Promise(resolve => setTimeout(resolve, 50));
    const stopped = await looping.stop();
    check(stopped.state === 'cancelled' && stopped.runtime?.stats.hardStop && stopped.runtime.stats.workerTerminated);
    check(stopped.artifacts.length === 0 && terminated === workers);
    check(await positive('run:browser-recovered') === sample && terminated === workers);
    return { passed: true, workers, terminated };
  } finally { await controller.dispose(); }
}
Object.defineProperty(window, 'sdkGuestProbe', { value: Object.freeze({ run }), configurable: false });
